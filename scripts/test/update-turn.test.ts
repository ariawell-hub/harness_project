// 갱신 차례(ADR-0008 F3, 4.5절). 계획 20261129-update-turn step1.
// 로컬 bare 원격 하나와 클론 둘(다른 기기의 작업자 둘)로 잡기·풀기·넘겨받기와 경합을 본다.
import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ConfigError, loadConfig, type HarnessConfig } from '../lib/config.ts';
import type { GitHubPort, PullRequest } from '../lib/github.ts';
import {
  TURN_BRANCH,
  acquireTurn,
  advance,
  isStale,
  prOpenIn,
  readTurn,
  releaseStaleTurn,
  releaseTurn,
} from '../lib/update-turn.ts';
import { commitAll, fixtureConfig, gitInit, sh, tmp, write } from './helpers.ts';

const NOW = Date.UTC(2026, 11, 9, 0, 0, 0);
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const cfg = {
  github: { remote: 'origin', defaultBranch: 'main' },
  limits: { updateTurnMin: 90 },
} as HarnessConfig;
const open = () => true;

/** bare 원격 하나와 클론 둘. 원격에는 main만 있다 */
function setup() {
  const dir = tmp('harness-turn-');
  const remote = path.join(dir, 'remote.git');
  sh('git', ['init', '-q', '--bare', '-b', 'main', remote], dir);
  const clone = (name: string): string => {
    const root = path.join(dir, name);
    gitInit(root);
    sh('git', ['remote', 'add', 'origin', remote], root);
    return root;
  };
  const a = clone('a');
  write(a, 'README.md', 'x\n');
  commitAll(a, 'init');
  sh('git', ['push', '-q', 'origin', 'main'], a);
  const b = clone('b');
  sh('git', ['pull', '-q', 'origin', 'main'], b);
  return { dir, remote, a, b };
}

/** 원격의 차례 브랜치 끝. 없으면 null */
const tipOf = (remote: string): string | null =>
  sh('git', ['for-each-ref', '--format=%(objectname)', `refs/heads/${TURN_BRANCH}`], remote) ||
  null;
const subjectOf = (remote: string) =>
  sh('git', ['log', '-1', '--format=%s', `refs/heads/${TURN_BRANCH}`], remote);
/** `old`가 지금 끝의 조상인가(force push가 없었다) */
const descends = (remote: string, old: string) =>
  sh('git', ['merge-base', '--is-ancestor', old, `refs/heads/${TURN_BRANCH}`], remote);

const take = (cwd: string, pr: number, now = NOW, prOpen: (n: number) => boolean = open) =>
  acquireTurn(cwd, cfg, { pr, owner: `w${pr}`, now, prOpen });

/** 원격 끝에 임의의 메시지를 이어 붙인다 */
function putMessage(t: ReturnType<typeof setup>, message: string): string {
  assert.equal(advance(t.a, 'origin', readTurn(t.a, 'origin').tip, message), true);
  return tipOf(t.remote)!;
}

test('첫 도입: 브랜치가 없으면 비었음으로 읽고, 첫 잡기가 성공한다. 작업 트리와 다른 브랜치는 그대로다', () => {
  const t = setup();
  const head = sh('git', ['rev-parse', 'HEAD'], t.a);
  assert.deepEqual(readTurn(t.a, 'origin'), { tip: null, holder: null });
  assert.deepEqual(take(t.a, 7), { ok: true, stale: null });
  assert.equal(subjectOf(t.remote), `turn #7 by w7 at ${iso(NOW)}`);
  const r = readTurn(t.b, 'origin');
  assert.deepEqual(r, { tip: tipOf(t.remote), holder: { pr: 7, owner: 'w7', at: iso(NOW) } });
  // 빈 트리의 커밋이다. 작업 트리와 main은 바뀌지 않는다
  assert.equal(sh('git', ['ls-tree', '-r', `refs/heads/${TURN_BRANCH}`], t.remote), '');
  assert.equal(sh('git', ['rev-parse', 'HEAD'], t.a), head);
  assert.equal(sh('git', ['rev-parse', 'refs/heads/main'], t.remote), head);
  assert.equal(sh('git', ['status', '--porcelain'], t.a), '');
});

test('한 쪽이 잡으면 다른 PR은 쥔 PR을 돌려받고, 같은 PR은 다시 잡아도 된다', () => {
  const t = setup();
  assert.equal(take(t.a, 7).ok, true);
  const tip = tipOf(t.remote);
  const r = take(t.b, 8, NOW + MIN);
  assert.equal(r.ok, false);
  assert.deepEqual(r.holder, { pr: 7, owner: 'w7', at: iso(NOW) });
  assert.match(r.ok ? '' : r.reason, /PR #7/);
  assert.equal(tipOf(t.remote), tip, '원격은 그대로다');
  assert.deepEqual(take(t.b, 7, NOW + MIN), { ok: true, stale: null });
  assert.equal(tipOf(t.remote), tip, '이미 쥔 PR은 원격을 바꾸지 않는다');
});

test('이미 쥔 PR의 차례가 시간이 지나 낡았으면 다시 잡으며 시각을 새로 쓴다(다른 PR이 바로 넘겨받지 못한다)', () => {
  const t = setup();
  take(t.a, 7);
  const later = NOW + 100 * MIN;
  assert.deepEqual(take(t.a, 7, later), { ok: true, stale: null });
  assert.equal(subjectOf(t.remote), `turn #7 by w7 at ${iso(later)}`);
  assert.equal(take(t.b, 8, later + MIN).ok, false);
});

test('releaseTurn: 쥔 PR만 풀고, 풀린 차례는 다른 PR이 잡는다', () => {
  const t = setup();
  take(t.a, 7);
  const tip = tipOf(t.remote)!;
  assert.equal(releaseTurn(t.b, cfg, { pr: 8, owner: 'w8', now: NOW }), false);
  assert.equal(tipOf(t.remote), tip, '쥐지 않은 PR은 바꾸지 않는다');
  assert.equal(releaseTurn(t.a, cfg, { pr: 7, owner: 'w7', now: NOW + MIN }), true);
  assert.equal(subjectOf(t.remote), `free by w7 at ${iso(NOW + MIN)}`);
  assert.equal(readTurn(t.b, 'origin').holder, null);
  assert.equal(releaseTurn(t.a, cfg, { pr: 7, owner: 'w7', now: NOW }), false, '이미 풀렸다');
  descends(t.remote, tip);
  assert.deepEqual(take(t.b, 8, NOW + 2 * MIN), { ok: true, stale: null });
  descends(t.remote, tip);
});

test('isStale: 시간이 지났거나, PR이 열려 있지 않거나, 번호·시각을 읽지 못하면 낡았다', () => {
  const h = { pr: 7, owner: 'w7', at: iso(NOW) };
  assert.equal(isStale(h, NOW + 89 * MIN, 90, open), false);
  assert.equal(isStale(h, NOW + 90 * MIN, 90, open), true);
  assert.equal(
    isStale(h, NOW, 90, (n) => n !== 7),
    true,
  );
  assert.equal(isStale({ ...h, pr: null }, NOW, 90, open), true);
  assert.equal(isStale({ ...h, at: 'yesterday' }, NOW, 90, open), true);
});

test('낡은 차례는 다른 PR이 넘겨받고, 결과에 옛 차례가 담긴다', () => {
  for (const [name, message, now, prOpen] of [
    ['시간', `turn #7 by w7 at ${iso(NOW)}`, NOW + 90 * MIN, open],
    ['닫힌 PR', `turn #7 by w7 at ${iso(NOW)}`, NOW, (n: number) => n !== 7],
    ['메시지', '사람이 손으로 쓴 커밋', NOW, open],
    ['시각', 'turn #7 by w7 at 언젠가', NOW, open],
    ['번호', `turn #0 by w7 at ${iso(NOW)}`, NOW, open],
  ] as const) {
    const t = setup();
    const old = putMessage(t, message);
    const r = take(t.b, 8, now, prOpen);
    assert.equal(r.ok, true, name);
    assert.ok(r.ok && r.stale, `${name}: 넘겨받은 차례를 알린다`);
    assert.equal(readTurn(t.a, 'origin').holder?.pr, 8, name);
    descends(t.remote, old);
  }
});

test('작업자 이름의 줄바꿈·제어 문자는 공백이 되어, 메시지가 읽히는 한 줄로 남는다', () => {
  const t = setup();
  acquireTurn(t.a, cfg, { pr: 7, owner: 'w\n7\u001b[31m', now: NOW, prOpen: open });
  assert.deepEqual(readTurn(t.a, 'origin').holder, { pr: 7, owner: 'w 7 [31m', at: iso(NOW) });
});

test('releaseStaleTurn: 낡은 차례만 비우고 옛 차례를 돌려준다', () => {
  const t = setup();
  const o = { owner: 'cleaner', prOpen: open };
  assert.equal(releaseStaleTurn(t.b, cfg, { ...o, now: NOW }), null, '브랜치가 없다');
  assert.equal(tipOf(t.remote), null, '없는 브랜치를 만들지 않는다');
  take(t.a, 7);
  const tip = tipOf(t.remote)!;
  assert.equal(releaseStaleTurn(t.b, cfg, { ...o, now: NOW + MIN }), null);
  assert.equal(tipOf(t.remote), tip, '낡지 않은 차례는 그대로다');
  assert.deepEqual(releaseStaleTurn(t.b, cfg, { ...o, now: NOW + 91 * MIN }), {
    pr: 7,
    owner: 'w7',
    at: iso(NOW),
  });
  assert.equal(subjectOf(t.remote), `free by cleaner at ${iso(NOW + 91 * MIN)}`);
  descends(t.remote, tip);
  const free = tipOf(t.remote);
  assert.equal(releaseStaleTurn(t.b, cfg, { ...o, now: NOW + 91 * MIN }), null, '빈 차례');
  assert.equal(tipOf(t.remote), free);
});

test('경합: 같은 낡은 차례를 읽은 둘 가운데 먼저 넘겨받은 쪽이 계속 쥔다. 늦은 넘겨받기·풀기는 거부된다', () => {
  const t = setup();
  take(t.a, 7);
  const now = NOW + 91 * MIN;
  const seenByB = readTurn(t.b, 'origin');
  assert.equal(take(t.a, 8, now).ok, true);
  const tip = tipOf(t.remote)!;
  descends(t.remote, seenByB.tip!);
  // B는 A가 바꾸기 전의 끝을 들고 있다
  for (const message of [`turn #9 by w9 at ${iso(now)}`, `free by w9 at ${iso(now)}`]) {
    assert.equal(advance(t.b, 'origin', seenByB.tip, message), false, message);
    assert.equal(tipOf(t.remote), tip, 'A의 차례가 그대로다');
  }
  const r = take(t.b, 9, now);
  assert.equal(r.ok, false);
  assert.equal(r.holder?.pr, 8);
  assert.equal(tipOf(t.remote), tip);
});

test('경합: 브랜치가 없을 때 둘이 함께 만들면 하나만 성공한다', () => {
  const t = setup();
  assert.equal(readTurn(t.a, 'origin').tip, null);
  assert.equal(readTurn(t.b, 'origin').tip, null);
  assert.equal(advance(t.a, 'origin', null, `turn #7 by w7 at ${iso(NOW)}`), true);
  const tip = tipOf(t.remote);
  assert.equal(advance(t.b, 'origin', null, `turn #8 by w8 at ${iso(NOW)}`), false);
  assert.equal(tipOf(t.remote), tip);
  assert.equal(readTurn(t.b, 'origin').holder?.pr, 7);
});

test('조회 장애: 원격 주소가 틀리면 읽기는 예외이고, 잡기는 이유와 함께 실패한다', () => {
  const t = setup();
  take(t.a, 7);
  const tip = tipOf(t.remote);
  sh('git', ['remote', 'set-url', 'origin', path.join(t.dir, 'gone.git')], t.b);
  assert.throws(() => readTurn(t.b, 'origin'), /갱신 차례/);
  const r = take(t.b, 8);
  assert.equal(r.ok, false);
  assert.equal(r.holder, null);
  assert.match(r.ok ? '' : r.reason, /갱신 차례/);
  assert.throws(() => releaseTurn(t.b, cfg, { pr: 7, owner: 'w', now: NOW }), /갱신 차례/);
  assert.equal(tipOf(t.remote), tip);
});

test('잡으려는 PR이 더 열려 있지 않으면 차례를 주지 않는다(이미 쥐었어도)', () => {
  const t = setup();
  const closed = (n: number) => n !== 7;
  const r = take(t.a, 7, NOW, closed);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /PR #7이 닫혔거나/);
  assert.equal(tipOf(t.remote), null);
  take(t.a, 7);
  const tip = tipOf(t.remote);
  assert.equal(take(t.a, 7, NOW + MIN, closed).ok, false);
  assert.equal(tipOf(t.remote), tip);
});

test('prOpenIn: 판단한 PR은 열려 있고 head도 같아야 한다. 다른 PR은 열려 있기만 하면 된다', () => {
  const of = (number: number, state: string, headSha: string) =>
    ({ number, state, headSha }) as PullRequest;
  let prs = [of(7, 'open', 'aaa'), of(8, 'open', 'bbb'), of(9, 'merged', 'ccc')];
  const gh = { getPR: (n: number) => prs.find((p) => p.number === n) ?? null } as GitHubPort;
  const is = prOpenIn(gh, of(7, 'open', 'aaa'));
  assert.deepEqual([7, 8, 9, 10].map(is), [true, true, false, false]);
  prs = [of(7, 'open', 'new'), of(8, 'open', 'new')];
  assert.deepEqual([7, 8].map(is), [false, true]);
  assert.equal(prOpenIn(gh)(7), true, '판단한 PR을 주지 않으면 열려 있는지만 본다');
});

test('쥔 PR의 상태를 조회하지 못하면 넘겨받지 않는다', () => {
  const t = setup();
  take(t.a, 7);
  const tip = tipOf(t.remote);
  const r = take(t.b, 8, NOW + MIN, () => {
    throw new Error('GitHub 조회 실패');
  });
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /GitHub 조회 실패/);
  assert.equal(tipOf(t.remote), tip);
});

test('원격이 차례 push를 거부하면 잡지 못한다', () => {
  const t = setup();
  write(t.remote, 'hooks/update', '#!/bin/sh\nexit 1\n');
  chmodSync(path.join(t.remote, 'hooks', 'update'), 0o755);
  const r = take(t.a, 7);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.reason, /거부/);
  assert.equal(tipOf(t.remote), null);
});

test('loadConfig: limits.updateTurnMin은 없으면 90이고, 양수가 아니면 ConfigError다', () => {
  const dir = tmp('harness-turn-cfg-');
  const base = fixtureConfig() as { limits: Record<string, unknown> };
  const put = (limits: Record<string, unknown>) =>
    writeFileSync(
      path.join(dir, 'harness.config.json'),
      JSON.stringify({ ...base, limits: { ...base.limits, ...limits } }),
    );
  put({});
  assert.equal(loadConfig(dir).limits.updateTurnMin, 90);
  put({ updateTurnMin: 30 });
  assert.equal(loadConfig(dir).limits.updateTurnMin, 30);
  for (const bad of [0, -1, '90']) {
    put({ updateTurnMin: bad });
    assert.throws(
      () => loadConfig(dir),
      (e: unknown) => e instanceof ConfigError && /limits\.updateTurnMin은 양수/.test(e.message),
    );
  }
});
