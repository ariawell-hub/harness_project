// runner의 갱신 차례와 충돌한 PR의 갱신
import assert from 'node:assert/strict';
import { chmodSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { readAttempts } from '../lib/attempts.ts';
import { readApprovalMarker } from '../lib/approval.ts';
import { loadConfig } from '../lib/config.ts';
import { repoInfo } from '../lib/git.ts';
import { acquireTurn, releaseTurn } from '../lib/update-turn.ts';
import { advanceRemote, sh, write } from './helpers.ts';
import { setup, type T, run, openPr, setAll, pick } from './runner-pr-fixture.ts';

// ---------- 갱신 차례(ADR-0008 F3, 계획 20261129-update-turn step1) ----------

const turnSubject = (t: T) =>
  sh('git', ['log', '-1', '--format=%s', 'refs/heads/update-turn'], t.fx.remote);
const takeTurn = (t: T, pr: number, owner: string) => {
  const o = { pr, owner, now: Date.now(), prOpen: () => true };
  assert.equal(acquireTurn(t.fx.root, loadConfig(t.fx.root), o).ok, true);
};
const events = (root: string, name: string) =>
  readFileSync(path.join(repoInfo(root).commonDir, 'harness', 'runner.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>)
    .filter((e) => e.event === name);

test('runner: 뒤처진 PR은 갱신 차례를 잡고 갱신하며, 다른 열린 PR이 쥐었으면 기다린다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    const head = pr.head();
    advanceRemote(t.fx, 'other.txt', 'main moves\n');
    t.patchPr((p) => (p.autoMerge = false));
    setAll(t, head);
    const other = t.gh.createPR({ head: 'feat/other', base: 'main', title: 'o', body: '' }).number;
    takeTurn(t, other, 'other');
    const before = turnSubject(t);
    const p = pick(t.fx.root);
    assert.notEqual(p.task.kind, 'update');
    await run(t.fx.root);
    assert.equal(pr.head(), head, '다른 PR의 차례 동안에는 갱신하지 않는다');
    assert.equal(turnSubject(t), before);
    // 차례가 풀리면 잡고 갱신한다. 갱신 뒤에도(CI 대기) 쥔 채 둔다
    const o = { pr: other, owner: 'other', now: Date.now() };
    assert.equal(releaseTurn(t.fx.root, loadConfig(t.fx.root), o), true);
    await run(t.fx.root);
    assert.notEqual(pr.head(), head);
    assert.match(turnSubject(t), new RegExp(`^turn #${pr.number} by runner-1 at `));
    const held = turnSubject(t);
    await run(t.fx.root);
    assert.equal(turnSubject(t), held, 'CI 대기(wait-ci) 동안 차례를 쥔다');
  } finally {
    t.fx.cleanup();
  }
});

test('runner: 할 일을 고른 뒤 다른 PR이 먼저 차례를 잡으면 push하지 않고 실패로 세지 않는다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    const head = pr.head();
    advanceRemote(t.fx, 'other.txt', 'main moves\n');
    t.patchPr((p) => (p.autoMerge = false));
    setAll(t, head);
    const other = t.gh.createPR({ head: 'feat/other', base: 'main', title: 'o', body: '' }).number;
    // 원격이 차례 push를 받는 순간 다른 작업자의 차례가 먼저 들어간 것으로 만든다
    const tree = sh('git', ['hash-object', '-w', '-t', 'tree', '/dev/null'], t.fx.remote);
    const message = `turn #${other} by other at ${new Date().toISOString()}`;
    const won = sh('git', ['commit-tree', tree, '-m', message], t.fx.remote, {
      GIT_AUTHOR_NAME: 'other',
      GIT_AUTHOR_EMAIL: 'other@example.invalid',
      GIT_COMMITTER_NAME: 'other',
      GIT_COMMITTER_EMAIL: 'other@example.invalid',
    });
    write(
      t.fx.remote,
      'hooks/update',
      `#!/bin/sh\n[ "$1" = refs/heads/update-turn ] || exit 0\ngit update-ref "$1" ${won}\nexit 1\n`,
    );
    chmodSync(path.join(t.fx.remote, 'hooks', 'update'), 0o755);
    assert.equal(pick(t.fx.root).task.kind, 'update', '고를 때는 차례가 비었다');
    await run(t.fx.root, true);
    assert.equal(pr.head(), head, 'PR 브랜치를 push하지 않는다');
    assert.equal(turnSubject(t), message, '다른 작업자의 차례가 그대로다');
    const waits = events(t.fx.root, 'update-wait');
    assert.equal(waits.length, 1);
    assert.equal(waits[0].holder, other);
    assert.equal(waits[0].pr, pr.number);
    assert.deepEqual(
      readAttempts(repoInfo(pr.worktree)).filter((a) => a.key === 'pr:update'),
      [],
      '실패로 세지 않는다',
    );
  } finally {
    t.fx.cleanup();
  }
});

test('runner: 차례를 쥔 내 PR이 할 일을 만들지 않는 승인 대기면, 할 일을 고르기 전에 차례를 푼다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    setAll(t, pr.head(), { 'risk-gate': 'failure' });
    assert.equal(await run(t.fx.root), 'human', '승인을 요청하고 기다린다');
    assert.equal(readApprovalMarker(repoInfo(pr.worktree)), pr.head());
    takeTurn(t, pr.number, 'runner-1');
    assert.equal(await run(t.fx.root), 'human');
    assert.match(turnSubject(t), /^free by runner-1 at /);
    assert.equal(events(t.fx.root, 'turn-released').at(-1)?.pr, pr.number);
  } finally {
    t.fx.cleanup();
  }
});

test('runner: 차례를 쥔 내 PR이 CI를 기다리면(wait-ci) 한 순환 뒤에도 쥔 채 둔다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    takeTurn(t, pr.number, 'runner-1');
    const held = turnSubject(t);
    assert.equal(await run(t.fx.root), 'idle');
    assert.equal(turnSubject(t), held);
  } finally {
    t.fx.cleanup();
  }
});

test('runner: 충돌(DIRTY)로 표시된 PR은 다른 체크와 관계없이 바로 갱신한다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    const head = pr.head();
    advanceRemote(t.fx, 'other.txt', 'main moves\n');
    t.patchPr((p) => (p.mergeState = 'DIRTY'));
    // 충돌은 갱신 차례에 묶지 않는다: 다른 PR이 차례를 쥐었어도 바로 푼다
    const other = t.gh.createPR({ head: 'feat/other', base: 'main', title: 'o', body: '' }).number;
    takeTurn(t, other, 'other');
    const held = turnSubject(t);
    assert.equal(pick(t.fx.root).task.kind, 'update');
    await run(t.fx.root);
    assert.notEqual(pr.head(), head);
    assert.equal(turnSubject(t), held, '남의 차례를 건드리지 않는다');
  } finally {
    t.fx.cleanup();
  }
});
