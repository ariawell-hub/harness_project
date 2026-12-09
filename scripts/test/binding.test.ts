// 승인 결속(scripts/ci/binding.ts, 10.3절): patch-id와 승인 이어받기.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  carryOver,
  changedOnBaseSince,
  fetchCandidates,
  samePrContent,
  patchId,
  patchOf,
  planCarry,
  withPatch,
  type Candidate,
} from '../ci/binding.ts';
import { oneLine, recordReview } from '../ci/record.ts';
import type { StatusPayload } from '../ci/results.ts';
import { commitAll, gitInit, sh, tmp, write } from './helpers.ts';

const BOT = 'harness-recorder[bot]';
const CTX = 'review/claude';

/** main에 a.txt·b.txt, PR 브랜치가 a.txt를 바꾼 리포 */
function repo(): { root: string; oldHead: string } {
  const root = path.join(tmp('binding-'), 'pr');
  gitInit(root);
  write(root, 'a.txt', 'a1\na2\na3\n');
  write(root, 'b.txt', 'b1\n');
  commitAll(root, 'init');
  sh('git', ['checkout', '-q', '-b', 'feat/x'], root);
  write(root, 'a.txt', 'a1\na2 changed\na3\n');
  const oldHead = commitAll(root, 'pr change');
  return { root, oldHead };
}
function mainCommit(root: string, file: string, content: string): void {
  sh('git', ['checkout', '-q', 'main'], root);
  write(root, file, content);
  commitAll(root, `main ${file}`);
  sh('git', ['checkout', '-q', 'feat/x'], root);
}
const mergeBase = (root: string) => sh('git', ['merge-base', 'main', 'HEAD'], root);

test('patchId: main 병합으로 갱신해도 같다. 변경이 없으면 빈 문자열', () => {
  const { root } = repo();
  const before = patchId(root, mergeBase(root));
  assert.match(before, /^[0-9a-f]{40}$/);
  mainCommit(root, 'b.txt', 'b1\nb2\n');
  sh('git', ['merge', '-q', '--no-edit', 'main'], root);
  assert.equal(patchId(root, mergeBase(root)), before);
  assert.equal(patchId(root, 'HEAD'), '');
});

test('patchId: 충돌을 해결하며 PR 변경이 바뀌면 달라진다', () => {
  const { root } = repo();
  const before = patchId(root, mergeBase(root));
  mainCommit(root, 'a.txt', 'a1\na2 main\na3\n');
  assert.throws(() => sh('git', ['merge', '-q', '--no-edit', 'main'], root));
  write(root, 'a.txt', 'a1\na2 resolved\na3\n');
  commitAll(root, 'resolve');
  assert.notEqual(patchId(root, mergeBase(root)), before);
});

test('withPatch·patchOf: description 끝에 patch 전체(40자)를 붙이고 140자를 넘기지 않는다', () => {
  const id = 'ab12'.repeat(10);
  const d = withPatch('승인 (지적 없음)', id);
  assert.equal(d, `승인 (지적 없음) patch:${id}`);
  assert.equal(patchOf(d), id);
  // 잘린 id는 붙이지도 읽지도 않는다(앞부분만 같은 다른 diff를 만들 수 있다)
  assert.equal(withPatch('승인', id.slice(0, 16)), '승인');
  assert.equal(patchOf(`승인 patch:${id.slice(0, 16)}`), null);
  const long = withPatch('가'.repeat(200), id);
  assert.ok(long.length <= 140);
  assert.equal(patchOf(long), id);
  assert.equal(patchOf('승인 (지적 없음)'), null);
  assert.equal(patchOf(`patch:${id} 뒤에 글`), null);
  assert.equal(patchOf(`x patch:ZZ${id.slice(2)}`), null);
  assert.equal(withPatch('승인', ''), '승인');
});

test('changedOnBaseSince: 옛 head 이후 main에서 바뀐 파일. 옛 head가 조상이 아니면 null', () => {
  const { root, oldHead } = repo();
  mainCommit(root, 'b.txt', 'b1\nb2\n');
  sh('git', ['merge', '-q', '--no-edit', 'main'], root);
  assert.deepEqual(changedOnBaseSince(root, 'main', oldHead), ['b.txt']);
  assert.deepEqual(changedOnBaseSince(root, 'main', sh('git', ['rev-parse', 'HEAD'], root)), []);
  // 다른 계보(강제 push 흉내): main에만 있는 커밋은 PR head의 조상이 아니다
  mainCommit(root, 'c.txt', 'c\n');
  assert.equal(changedOnBaseSince(root, 'main', sh('git', ['rev-parse', 'main'], root)), null);
  assert.equal(changedOnBaseSince(root, 'main', 'f'.repeat(40)), null);
});

const PATCH = 'c0ffee00'.repeat(5);
const ok = (over: Partial<Candidate['statuses'][number]> = {}) => ({
  context: CTX,
  state: 'success',
  description: withPatch('승인 (지적 없음)', PATCH),
  creator: BOT,
  ...over,
});
function carry(over: Partial<Parameters<typeof carryOver>[0]> = {}) {
  return carryOver({
    patch: PATCH,
    prFiles: ['a.txt'],
    candidates: [{ sha: '1'.repeat(40), statuses: [ok()] }],
    changedOnBaseSince: () => ['b.txt'],
    samePrContent: () => true,
    recorderBot: BOT,
    context: CTX,
    ...over,
  });
}

test('carryOver: patch가 같고 main 변경과 겹치지 않으면 이어받는다(위험도는 보지 않는다)', () => {
  assert.deepEqual(carry(), { from: '1'.repeat(40) });
  // 이어받은 상태에서 다시 이어받을 수 있다
  const chained = carry({
    candidates: [
      {
        sha: '2'.repeat(40),
        statuses: [ok({ description: withPatch('이어받음 111111111111', PATCH) })],
      },
    ],
  });
  assert.deepEqual(chained, { from: '2'.repeat(40) });
});

test('carryOver: patch 없음·다름, 겹침, 조회 실패는 이어받지 않는다', () => {
  const no = (r: ReturnType<typeof carry>) => ('no' in r ? r.no : '');
  assert.match(no(carry({ patch: '' })), /patch/);
  assert.match(no(carry({ patch: 'deadbeef'.repeat(5) })), /patch/);
  // 앞 16자만 같은 patch는 다른 변경이다
  assert.match(no(carry({ patch: PATCH.slice(0, 16) + 'deadbeef'.repeat(3) })), /patch/);
  assert.match(no(carry({ changedOnBaseSince: () => ['x.txt', 'a.txt'] })), /겹친다/);
  assert.match(no(carry({ changedOnBaseSince: () => null })), /조회|조상/);
  // patch-id는 공백을 무시한다. PR 파일이 바이트 단위로 같지 않으면 이어받지 않는다
  assert.match(no(carry({ samePrContent: () => false })), /내용이 다르다/);
  assert.match(no(carry({ candidates: [] })), /없다/);
  assert.match(no(carry({ recorderBot: '' })), /recorderBot/);
});

test('carryOver: 검증 App 봇이 쓴 상태만, 그 context의 마지막 상태만 본다', () => {
  const no = (r: ReturnType<typeof carry>) => ('no' in r ? r.no : '');
  // 봇 PAT이 쓴 같은 이름의 상태는 근거가 아니다
  assert.ok(
    no(
      carry({ candidates: [{ sha: '1'.repeat(40), statuses: [ok({ creator: 'harness-bot' })] }] }),
    ),
  );
  // 마지막(목록의 첫 항목) 상태가 failure면 그 앞의 success는 쓰지 않는다
  assert.match(
    no(
      carry({ candidates: [{ sha: '1'.repeat(40), statuses: [ok({ state: 'failure' }), ok()] }] }),
    ),
    /success가 아니다/,
  );
  // 다른 context의 success는 쓰지 않는다
  assert.ok(
    no(
      carry({ candidates: [{ sha: '1'.repeat(40), statuses: [ok({ context: 'review/codex' })] }] }),
    ),
  );
  // 가장 최근에 판정된 head만 본다: 최근 head가 실패면 더 옛 head의 승인을 쓰지 않는다
  assert.ok(
    no(
      carry({
        candidates: [
          { sha: '3'.repeat(40), statuses: [ok({ state: 'failure' })] },
          { sha: '1'.repeat(40), statuses: [ok()] },
        ],
      }),
    ),
  );
  // 지금 head가 이미 실패 판정을 받았으면(같은 head 재실행) 옛 승인을 쓰지 않는다
  assert.ok(
    no(
      carry({
        candidates: [
          { sha: '9'.repeat(40), statuses: [ok({ state: 'failure' })] },
          { sha: '1'.repeat(40), statuses: [ok()] },
        ],
      }),
    ),
  );
  // 판정 기록이 없는 head(중간 커밋)는 건너뛴다
  assert.deepEqual(
    carry({
      candidates: [
        { sha: '3'.repeat(40), statuses: [ok({ creator: 'someone' })] },
        { sha: '1'.repeat(40), statuses: [ok()] },
      ],
    }),
    { from: '1'.repeat(40) },
  );
});

// ---------- 기록 ----------

const SHA = 'a'.repeat(40);
function rec(over: Partial<Parameters<typeof recordReview>[0]>): Promise<StatusPayload> {
  return recordReview({
    context: CTX,
    needed: true,
    raw: JSON.stringify({ verdict: 'approve', risk: 'low', summary: 'ok', findings: [] }),
    secrets: [],
    headSha: SHA,
    repo: 'owner/repo',
    post: async () => {},
    ...over,
  });
}

test('recordReview: 승인에는 patch를 붙이고, 실패에는 붙이지 않는다', async () => {
  const a = await rec({ patch: PATCH });
  assert.equal(a.state, 'success');
  assert.equal(patchOf(a.description), PATCH);
  const f = await rec({
    patch: PATCH,
    raw: JSON.stringify({ verdict: 'request_changes', risk: 'low', summary: 'x', findings: [] }),
  });
  assert.equal(f.state, 'failure');
  assert.equal(patchOf(f.description), null);
  // patch 형식이 틀리면 붙이지 않는다(이어받을 수 없을 뿐 판정은 유효)
  const bad = await rec({ patch: 'not-hex' });
  assert.equal(bad.state, 'success');
  assert.equal(patchOf(bad.description), null);
});

test('recordReview: 이어받기는 판정 없이 success, 원래 SHA와 patch를 적는다', async () => {
  const c = await rec({ raw: null, carriedFrom: '1'.repeat(40), patch: PATCH });
  assert.equal(c.state, 'success');
  assert.equal(c.description, `이어받음 111111111111 patch:${PATCH}`);
  // 원래 SHA나 patch가 없거나 틀리면 error
  assert.equal((await rec({ raw: null, carriedFrom: 'zzz', patch: PATCH })).state, 'error');
  assert.equal((await rec({ raw: null, carriedFrom: '1'.repeat(40) })).state, 'error');
  // 필요 없는 검증자는 이어받기보다 "해당 없음"이 먼저다
  const n = await rec({ needed: false, raw: null, carriedFrom: '1'.repeat(40), patch: PATCH });
  assert.match(n.description, /해당 없음/);
});

test('recordReview: 검사를 통과한 판정의 지적을 onVerdict로 넘긴다(기록 job 로그용)', async () => {
  const seen: unknown[] = [];
  const raw = JSON.stringify({
    verdict: 'request_changes',
    risk: 'normal',
    summary: '요약',
    findings: [
      {
        severity: 'P1',
        file: 'a.ts',
        line: 3,
        title: '제목',
        evidence: '근거',
        suggestion: '제안',
      },
    ],
  });
  await rec({ raw, onVerdict: (v) => seen.push(v) });
  assert.equal(seen.length, 1);
  // 형식 오류·이어받기·해당 없음에서는 부르지 않는다
  await rec({ raw: '{"verdict":"x"}', onVerdict: (v) => seen.push(v) });
  await rec({
    raw: null,
    carriedFrom: '1'.repeat(40),
    patch: PATCH,
    onVerdict: (v) => seen.push(v),
  });
  assert.equal(seen.length, 1);
});

test('samePrContent: main 병합 갱신은 같고, 공백만 바꾼 커밋은 patch-id가 같아도 다르다', () => {
  const { root, oldHead } = repo();
  const before = patchId(root, mergeBase(root));
  mainCommit(root, 'b.txt', 'b1\nb2\n');
  sh('git', ['merge', '-q', '--no-edit', 'main'], root);
  assert.equal(samePrContent(root, oldHead, ['a.txt']), true);
  // 공백만 바꾼 후속 커밋: patch-id는 그대로다
  write(root, 'a.txt', 'a1\na2    changed\na3\n');
  commitAll(root, 'whitespace only');
  assert.equal(patchId(root, mergeBase(root)), before);
  assert.equal(samePrContent(root, oldHead, ['a.txt']), false);
  assert.equal(samePrContent(root, 'f'.repeat(40), ['a.txt']), false);
  assert.equal(samePrContent(root, oldHead, []), false);
});

test('patchId: 바이너리 파일의 내용이 바뀌면 달라진다', () => {
  const { root } = repo();
  write(root, 'bin.dat', 'x\u0000y1');
  commitAll(root, 'bin');
  const one = patchId(root, mergeBase(root));
  write(root, 'bin.dat', 'x\u0000y2');
  commitAll(root, 'bin2');
  assert.notEqual(patchId(root, mergeBase(root)), one);
});

test('fetchCandidates: 최신이 먼저(지금 head 포함), 판정된 head를 찾으면 멈춘다', async () => {
  const sha = (c: string) => c.repeat(40);
  const calls: string[] = [];
  const statuses: Record<string, unknown[]> = {
    [sha('3')]: [{ context: 'check', state: 'success', description: '', creator: { login: 'x' } }],
    [sha('2')]: [
      { context: CTX, state: 'success', description: 'd', creator: { login: BOT } },
      { context: CTX, state: 'success', description: 'forged', creator: { login: 'harness-bot' } },
    ],
    [sha('1')]: [{ context: CTX, state: 'success', description: 'old', creator: { login: BOT } }],
  };
  const api = async (p: string) => {
    calls.push(p);
    if (p.includes('/pulls/7/commits')) return ['1', '2', '3', '4'].map((c) => ({ sha: sha(c) }));
    const m = /commits\/([0-9a-f]{40})\/statuses/.exec(p);
    return m ? (statuses[m[1]] ?? []) : null;
  };
  const o = { api, repo: 'o/r', number: 7, recorderBot: BOT, contexts: [CTX] };
  const got = await fetchCandidates(o);
  assert.deepEqual(
    got.map((c) => c.sha),
    [sha('4'), sha('3'), sha('2')],
  );
  assert.deepEqual(got[2].statuses[0], {
    context: CTX,
    state: 'success',
    description: 'd',
    creator: BOT,
  });
  // 지금 head도 본다: 같은 head를 다시 돌릴 때 그 head의 실패 판정을 건너뛰고 옛 승인을 되살리지 않게
  assert.ok(!calls.some((c) => c.includes(sha('1'))));
  // limit
  assert.equal((await fetchCandidates({ ...o, limit: 1 })).length, 1);
  // 응답 형식이 다르면 예외(이어받지 않는다)
  await assert.rejects(fetchCandidates({ ...o, api: async () => ({}) }), /배열이 아니다/);
});

test('oneLine: 줄바꿈·제어 문자를 공백으로(기록 job 로그에 워크플로 명령 줄이 생기지 않게)', () => {
  assert.equal(oneLine('a\n::add-mask::x\r\n\u001b[31mb\tc'), 'a ::add-mask::x [31mb c');
});

test('samePrContent: 파일 이름을 pathspec으로 해석하지 않는다(`:!a.txt` 같은 이름으로 우회 불가)', () => {
  const { root } = repo();
  // Windows는 `:`·`*`가 든 파일을 만들 수 없다. 작업 트리를 거치지 않고 인덱스에 바로 넣어 커밋한다(Issue #99)
  const blob = sh('git', ['rev-parse', 'HEAD:b.txt'], root);
  const files = ['a.txt', ':!a.txt', ':!*', '[id].txt'];
  for (const name of files.slice(1))
    sh(
      'git',
      [
        '-c',
        'core.protectNTFS=false',
        'update-index',
        '--add',
        '--cacheinfo',
        `100644,${blob},${name}`,
      ],
      root,
    );
  sh('git', ['commit', '-q', '-m', 'odd names'], root);
  const approved = sh('git', ['rev-parse', 'HEAD'], root);
  assert.deepEqual(
    sh('git', ['ls-tree', '--name-only', '-z', 'HEAD'], root).split('\0').filter(Boolean).sort(),
    [...files, 'b.txt'].sort(),
  );
  assert.equal(samePrContent(root, approved, files), true);
  write(root, 'a.txt', 'a1\na2      changed\na3\n');
  sh('git', ['add', 'a.txt'], root);
  sh('git', ['commit', '-q', '-m', 'whitespace only'], root);
  assert.deepEqual(sh('git', ['diff', '--name-only', approved, 'HEAD'], root).split('\n'), [
    'a.txt',
  ]);
  assert.equal(samePrContent(root, approved, files), false);
});

test('patchId: UTF-8이 아닌 텍스트의 바이트 차이도 구분한다', () => {
  const { root } = repo();
  writeFileSync(path.join(root, 'latin.txt'), Buffer.from([0x61, 0xe9, 0x0a]));
  commitAll(root, 'latin1');
  const one = patchId(root, mergeBase(root));
  writeFileSync(path.join(root, 'latin.txt'), Buffer.from([0x61, 0xe8, 0x0a]));
  commitAll(root, 'latin2');
  assert.notEqual(patchId(root, mergeBase(root)), one);
});

// ---------- review-plan의 이어받기 판정 (plan job) ----------

function carryRepo() {
  const { root, oldHead } = repo();
  const patch = patchId(root, mergeBase(root));
  mainCommit(root, 'b.txt', 'b1\nb2\n');
  sh('git', ['merge', '-q', '--no-edit', 'main'], root);
  const head = sh('git', ['rev-parse', 'HEAD'], root);
  const calls: string[] = [];
  const api = async (p: string) => {
    calls.push(p);
    if (p.includes('/pulls/7/commits')) return [{ sha: oldHead }, { sha: head }];
    if (p.includes(`${oldHead}/statuses`))
      return [CTX, 'review/codex'].map((context) => ({
        context,
        state: 'success',
        description: withPatch('승인 (지적 없음)', patch),
        creator: { login: BOT },
      }));
    return [];
  };
  const o = {
    root,
    base: mergeBase(root),
    baseSha: sh('git', ['rev-parse', 'main'], root),
    number: 7,
    repo: 'o/r',
    risk: 'normal' as const,
    need: { claude: true, codex: true },
    recorderBot: BOT,
    api,
  };
  return { o, oldHead, patch, calls };
}

test('planCarry: main 병합 갱신 뒤 두 검증자의 승인을 이어받는다', async () => {
  const { o, oldHead, patch } = carryRepo();
  const r = await planCarry(o);
  assert.deepEqual([r.patch, r.claude, r.codex], [patch, oldHead, oldHead]);
  assert.equal(r.notes.length, 2);
  // 필요한 검증자만 판정한다
  const one = await planCarry({ ...o, need: { claude: false, codex: true } });
  assert.deepEqual([one.claude, one.codex], ['', oldHead]);
});

test('planCarry: 위험도 높음도 조건을 모두 만족하면 이어받고 로그 줄에 적는다(ADR-0008 F4)', async () => {
  const { o, oldHead, patch, calls } = carryRepo();
  const high = await planCarry({ ...o, risk: 'high' });
  assert.deepEqual([high.patch, high.claude, high.codex], [patch, oldHead, oldHead]);
  assert.ok(calls.length > 0);
  assert.equal(high.notes.length, 2);
  for (const n of high.notes)
    assert.match(n, /이어받음 ← .*위험도 높음도 조건을 모두 만족해 이어받았다/);
  // 위험도가 낮음·보통이면 그 말을 붙이지 않는다
  const normal = await planCarry(o);
  for (const n of normal.notes) assert.doesNotMatch(n, /위험도 높음/);
  // 위험도 높음이어도 조건을 어기면 다시 검증한다: patch는 같게 두고 PR 파일과 겹치는 main 변경.
  // 앞선 승인의 patch를 지금 patch로 두어, patch 비교가 아니라 겹침 검사가 막는지 본다
  const { o: o2, oldHead: old2 } = carryRepo();
  mainCommit(o2.root, 'a.txt', 'main이 PR 파일을 바꿨다\n');
  sh('git', ['merge', '-q', '--no-edit', '-X', 'ours', 'main'], o2.root);
  const base2 = mergeBase(o2.root);
  const patch2 = patchId(o2.root, base2);
  const head2 = sh('git', ['rev-parse', 'HEAD'], o2.root);
  const overlap = await planCarry({
    ...o2,
    risk: 'high',
    base: base2,
    baseSha: sh('git', ['rev-parse', 'main'], o2.root),
    api: async (p: string) => {
      if (p.includes('/pulls/7/commits')) return [{ sha: old2 }, { sha: head2 }];
      if (p.includes(`${old2}/statuses`))
        return [CTX, 'review/codex'].map((context) => ({
          context,
          state: 'success',
          description: withPatch('승인 (지적 없음)', patch2),
          creator: { login: BOT },
        }));
      return [];
    },
  });
  assert.equal(overlap.patch, patch2);
  assert.deepEqual([overlap.claude, overlap.codex], ['', '']);
  assert.equal(overlap.notes.filter((n) => /다시 검증 — .*겹친다/.test(n)).length, 2);
});

test('planCarry: 봇 설정 없음은 API를 부르지 않고, 조회 실패는 patch만 남긴다', async () => {
  const { o, patch, calls } = carryRepo();
  const noBot = await planCarry({ ...o, recorderBot: '' });
  assert.deepEqual([noBot.claude, noBot.codex], ['', '']);
  assert.equal(calls.length, 0);
  const failed = await planCarry({
    ...o,
    api: async () => {
      throw new Error('HTTP 500\n상세');
    },
  });
  assert.deepEqual([failed.patch, failed.claude, failed.codex], [patch, '', '']);
  assert.match(failed.notes.join('\n'), /판정하지 못했다.*HTTP 500$/);
});

test('planCarry: patch-id를 재지 못하면 patch가 비고 이어받지 않는다', async () => {
  const { o, calls } = carryRepo();
  const notRepo = tmp('norepo');
  const r = await planCarry({ ...o, root: notRepo });
  assert.deepEqual([r.patch, r.claude, r.codex], ['', '', '']);
  assert.equal(calls.length, 0);
  assert.match(r.notes.join('\n'), /판정하지 못했다/);
});
