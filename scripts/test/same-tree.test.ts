// main의 같은 트리 생략(ADR-0010 결정 5, 계획 20261228-local-first-review step4).
// 확인하지 못한 경우는 모두 전체 check를 돌리는 쪽이어야 한다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ACTIONS_APP_ID } from '../ci/protection.ts';
import { targetCheckOf } from '../ci/revert-evidence.ts';
import { decideRevert, runOf } from '../ci/revert.ts';
import { sameTree } from '../ci/same-tree.ts';
import { loadConfig } from '../lib/config.ts';
import { runSync } from '../lib/exec.ts';
import { HARNESS_ROOT, commitAll, fixtureConfig, gitInit, sh, tmp, write } from './helpers.ts';

const HEAD = 'c'.repeat(40);
const OTHER = 'd'.repeat(40);

/** main에 squash 병합 커밋 하나를 얹은 리포. files는 그 커밋이 바꾼 파일이다 */
function merged(files: Record<string, string> = { 'src/a.ts': 'export const a = 2;\n' }) {
  const root = path.join(tmp(), 'r');
  gitInit(root);
  write(
    root,
    'harness.config.json',
    JSON.stringify(
      fixtureConfig({
        testInertPaths: ['lab/**', 'scripts/notes/**'],
        protectedPaths: ['scripts/**'],
      }),
    ),
  );
  write(root, 'src/a.ts', 'export const a = 1;\n');
  const parent = commitAll(root, 'base');
  for (const [f, text] of Object.entries(files)) write(root, f, text);
  const sha = commitAll(root, 'feat: 변경 (#7)');
  return { root, parent, sha, tree: sh('git', ['rev-parse', 'HEAD^{tree}'], root) };
}
type Merged = ReturnType<typeof merged>;

const checkRun = (over: Record<string, unknown> = {}) => ({
  id: 41,
  name: 'check',
  status: 'completed',
  conclusion: 'success',
  started_at: '2026-12-30T01:00:00Z',
  app: { id: ACTIONS_APP_ID },
  ...over,
});
/** 모두 확인되는 응답. 경로마다 바꿔 하나씩 어긋나게 한다 */
const routes = (m: Merged) => ({
  pulls: [`repos/o/r/commits/${m.sha}/pulls?per_page=100`, [mergedPr(m)]],
  pr: ['repos/o/r/pulls/7', { number: 7, head: { sha: HEAD } }],
  tree: [`repos/o/r/git/commits/${HEAD}`, { sha: HEAD, tree: { sha: m.tree } }],
  compare: [
    `repos/o/r/compare/${m.parent}...${HEAD}?per_page=1`,
    { status: 'ahead', merge_base_commit: { sha: m.parent } },
  ],
  runs: [
    `repos/o/r/commits/${HEAD}/check-runs?check_name=check&per_page=100`,
    { check_runs: [checkRun()] },
  ],
  marks: [
    'repos/o/r/check-runs/41/annotations?per_page=100',
    [{ title: 'harness-check', message: `tree=${m.tree} base=${m.parent} test=ran` }],
  ],
});
const mergedPr = (m: Merged, over: Record<string, unknown> = {}) => ({
  number: 7,
  title: 't',
  merged_at: '2026-12-30T02:00:00Z',
  merge_commit_sha: m.sha,
  head: { ref: 'feat/x' },
  base: { ref: 'main' },
  ...over,
});
type Route = keyof ReturnType<typeof routes>;

function ask(m: Merged, over: Partial<Record<Route, unknown>> = {}) {
  const table = new Map<string, unknown>();
  for (const [k, [url, body]] of Object.entries(routes(m)))
    table.set(url as string, k in over ? over[k as Route] : body);
  return sameTree({
    root: m.root,
    cfg: loadConfig(m.root),
    repo: 'o/r',
    api: async (p) => {
      const v = table.get(p);
      if (v === undefined || v instanceof Error) throw v ?? new Error(`HTTP 404 ${p}`);
      return v;
    },
  });
}

test('sameTree: 병합 커밋의 트리가 PR head의 check에서 test까지 통과한 트리와 같으면 생략한다', async () => {
  const m = merged();
  const r = await ask(m);
  assert.equal(r.same, true, r.reason);
  assert.match(r.reason, /PR #7/);
  assert.match(r.reason, new RegExp(HEAD.slice(0, 12)));
});

test('sameTree: 하나라도 어긋나면 생략하지 않는다', async () => {
  const m = merged();
  const runs = (...list: unknown[]) => ({ runs: { check_runs: list } });
  const good = `tree=${m.tree} base=${m.parent} test=ran`;
  const mark = (over: Record<string, unknown>) => ({
    marks: [{ title: 'harness-check', message: good, ...over }],
  });
  const cases: [string, Partial<Record<Route, unknown>>, RegExp][] = [
    ['병합한 PR이 없다', { pulls: [] }, /PR을 찾지 못했다/],
    ['병합되지 않은 PR', { pulls: [mergedPr(m, { merged_at: null })] }, /PR을 찾지 못했다/],
    [
      '다른 커밋으로 병합된 PR',
      { pulls: [mergedPr(m, { merge_commit_sha: OTHER })] },
      /PR을 찾지 못했다/,
    ],
    ['다른 트리', { tree: { sha: HEAD, tree: { sha: OTHER } } }, /트리가 다르다/],
    ['뒤처진 head', { compare: { merge_base_commit: { sha: OTHER } } }, /부모.*들어 있지 않다/],
    ['check가 없다', runs(), /check/],
    ['check 실패', runs(checkRun({ conclusion: 'failure' })), /check/],
    ['check 진행 중', runs(checkRun({ status: 'in_progress', conclusion: null })), /check/],
    ['건너뛴 check', runs(checkRun({ conclusion: 'skipped' })), /check/],
    [
      '이름이 바뀐 건너뛴 check',
      runs(checkRun({ name: 'check (생략)', conclusion: 'skipped' })),
      /check/,
    ],
    ['다른 App이 흉내 낸 check', runs(checkRun({ app: { id: 999 } })), /check/],
    [
      '통과한 뒤 다시 돌려 실패한 check',
      runs(
        checkRun(),
        checkRun({ id: 42, conclusion: 'failure', started_at: '2026-12-30T01:30:00Z' }),
      ),
      /check/,
    ],
    [
      '통과한 뒤 다시 돌려 아직 시작하지 않은 check',
      runs(checkRun(), checkRun({ id: 42, status: 'queued', conclusion: null, started_at: null })),
      /check/,
    ],
    ['표시가 없다(test를 건너뛰었다)', { marks: [] }, /test까지/],
    ['다른 트리의 표시', mark({ message: `tree=${OTHER} base=${m.parent} test=ran` }), /test까지/],
    // PR의 대상 브랜치를 바꾸면 트리는 같아도 test-effect 등이 본 범위가 다르다
    [
      '트리는 같지만 다른 base와 비교한 표시',
      mark({ message: `tree=${m.tree} base=${OTHER} test=ran` }),
      /test까지/,
    ],
    ['base가 없는 표시', mark({ message: `tree=${m.tree} test=ran` }), /test까지/],
    ['다른 제목의 알림', mark({ title: 'notice' }), /test까지/],
    ['표시에 덧붙은 글', mark({ message: `${good} x` }), /test까지/],
  ];
  for (const [name, over, reason] of cases) {
    const r = await ask(m, over);
    assert.equal(r.same, false, name);
    assert.match(r.reason, reason, name);
  }
});

test('sameTree: 조회가 실패하거나 응답의 꼴이 틀리면 생략하지 않는다', async () => {
  const m = merged();
  for (const k of Object.keys(routes(m)) as Route[])
    for (const bad of [new Error('GitHub 조회 실패: HTTP 502'), null, {}, [null]]) {
      const r = await ask(m, { [k]: bad });
      assert.equal(r.same, false, `${k}: ${JSON.stringify(bad)}`);
      assert.ok(r.reason, k);
    }
});

test('sameTree: test 건너뛰기 대상만 바꾼 병합은 main에서 전부 돌린다', async () => {
  const inert = await ask(merged({ 'lab/x/result.json': '{}\n' }));
  assert.equal(inert.same, false);
  assert.match(inert.reason, /testInertPaths/);
  // 보호 경로는 목록에 들어도 test를 돌린다(check.ts의 testInert와 같은 판단)
  assert.equal(
    (await ask(merged({ 'lab/x/result.json': '{}\n', 'src/a.ts': 'export {};\n' }))).same,
    true,
  );
  assert.equal((await ask(merged({ 'scripts/notes/a.md': 'x\n' }))).same, true);
});

test('sameTree: 부모가 없는 커밋(첫 커밋, 얕은 체크아웃)이면 생략하지 않는다', async () => {
  const m = merged();
  const shallow = path.join(tmp(), 'shallow');
  sh('git', ['clone', '-q', '--depth', '1', `file://${m.root}`, shallow], m.root);
  const r = await ask({ ...m, root: shallow });
  assert.equal(r.same, false);
  assert.match(r.reason, /부모/);
});

// ---------- check가 남기는 표시 ----------

/** `check`를 따로 띄운 출력. test 명령은 code로 끝난다 */
function checkOutput(
  root: string,
  o: { base: string; ci?: boolean; actions?: string; code?: number },
): string {
  const cfg = fixtureConfig({ testInertPaths: ['lab/**'] });
  (cfg.commands as Record<string, unknown>).test = {
    run: `"${process.execPath}" -e "process.exit(${o.code ?? 0})"`,
    timeoutSec: 60,
  };
  write(root, 'harness.config.json', JSON.stringify(cfg));
  const env = { ...process.env, GITHUB_REF: '', GITHUB_ACTIONS: o.actions ?? 'true' };
  const args = ['check', '--only', 'test', '--no-cache', '--base', o.base];
  return runSync(
    process.execPath,
    [path.join(HARNESS_ROOT, 'scripts/harness.ts'), ...args, ...(o.ci === false ? [] : ['--ci'])],
    { cwd: root, env },
  ).stdout;
}

test('check --ci: test를 돌려 통과한 때만 본 트리와 비교 기준을 알림으로 남긴다', () => {
  const m = merged();
  sh('git', ['checkout', '-q', '-b', 'feat/x'], m.root);
  const line = `::notice title=harness-check::tree=${m.tree} base=${m.parent} test=ran`;
  const out = checkOutput(m.root, { base: m.parent });
  assert.ok(out.split('\n').includes(line), out);
  // 실패한 실행, CI가 아닌 실행, GitHub Actions 밖의 실행에는 없다
  for (const o of [{ code: 1 }, { ci: false }, { actions: '' }]) {
    const other = checkOutput(m.root, { base: m.parent, ...o });
    assert.match(other, /^[✓✗] test /m);
    assert.doesNotMatch(other, /::notice/);
  }
  // test를 건너뛴 실행에도 없다
  const inert = merged({ 'lab/x/result.json': '{}\n' });
  sh('git', ['checkout', '-q', '-b', 'feat/x'], inert.root);
  // 설정 파일의 변경이 섞이지 않게 픽스처의 설정을 먼저 커밋한다
  checkOutput(inert.root, { base: inert.parent });
  const base = commitAll(inert.root, 'config');
  write(inert.root, 'lab/x/result.json', '{ "a": 1 }\n');
  commitAll(inert.root, 'lab');
  const skipped = checkOutput(inert.root, { base });
  assert.match(skipped, /test \(건너뜀\)/);
  assert.doesNotMatch(skipped, /::notice/);
});

// ---------- 명령과 revert 흐름 ----------

test('same-tree 명령: 확인하지 못하면 skip=false를 쓰고 종료 코드는 0이다', () => {
  const m = merged();
  const output = path.join(tmp(), 'output');
  writeFileSync(output, '');
  const r = runSync(
    process.execPath,
    [path.join(HARNESS_ROOT, 'scripts/harness.ts'), 'same-tree'],
    {
      cwd: m.root,
      env: {
        ...process.env,
        GITHUB_OUTPUT: output,
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_API_URL: 'http://127.0.0.1:9',
        GH_TOKEN: 'x',
      },
    },
  );
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'skip=false\n');
  assert.match(r.stdout, /same-tree: 전체 check를 돌린다/);
});

test('revert 흐름: main에서 check를 생략한 실행은 되돌리지 않고, 그 커밋은 실패한 check가 있는 것으로 읽히지 않는다', async () => {
  // same-tree 성공 + check 건너뜀이면 실행의 결론은 success다
  const run = runOf({
    workflow_run: {
      id: 1,
      head_sha: HEAD,
      run_attempt: 2,
      conclusion: 'success',
      event: 'push',
      head_branch: 'main',
    },
  })!;
  const o = { defaultBranch: 'main', onMain: true, source: null, exists: false };
  assert.equal(decideRevert({ run, ...o, irreversible: false }).action, 'skip');
  const of = (...runs: unknown[]) => targetCheckOf(async () => ({ check_runs: runs }), 'o/r', HEAD);
  const small = checkRun({ id: 1, name: 'same-tree' });
  assert.equal(await of(small, checkRun({ name: 'check (생략)', conclusion: 'skipped' })), 'none');
  // 전부 돌린 때는 지금과 같다: 작은 job의 결과는 보지 않는다
  assert.equal(await of(small, checkRun({ conclusion: 'failure' })), 'failure');
  assert.equal(await of(checkRun({ ...small, conclusion: 'failure' }), checkRun()), 'success');
});
