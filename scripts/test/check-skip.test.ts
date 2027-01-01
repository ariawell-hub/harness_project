// check의 test 건너뛰기(6절, Issue #129): 바뀐 파일이 모두 testInertPaths 안일 때만 test를 돌리지 않는다.
// 픽스처의 test 명령은 항상 실패한다. 돌았으면 실패, 건너뛰었으면 통과로 구분된다.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { classify } from '../adopt/manifest.ts';
import { cacheKey, runCheck, testInert, testSkip } from '../commands/check.ts';
import { ConfigError, loadConfig } from '../lib/config.ts';
import { harnessStateDir, repoInfo } from '../lib/git.ts';
import { HARNESS_ROOT, commitAll, fixtureConfig, gitInit, sh, tmp, write } from './helpers.ts';

const INERT = ['plans/**', 'lab/**'];
const PROTECTED = ['scripts/**', 'harness.config.json', 'plans/TEMPLATE*.md'];
const FAILING_TEST = { run: `"${process.execPath}" -e "process.exit(1)"`, timeoutSec: 60 };

function config(over: Record<string, unknown> = {}): string {
  const c = fixtureConfig({ testInertPaths: INERT, protectedPaths: PROTECTED, ...over });
  (c.commands as Record<string, unknown>).test = FAILING_TEST;
  return JSON.stringify(c, null, 2);
}

/** main에 base 커밋을 두고 작업 브랜치로 옮긴 리포 */
function repo(over: Record<string, unknown> = {}): { root: string; base: string } {
  const root = path.join(tmp(), 'r');
  gitInit(root);
  write(root, 'harness.config.json', config(over));
  write(root, 'scripts/a.ts', 'export const a = 1;\n');
  write(root, 'plans/TEMPLATE.md', '# 틀\n');
  write(root, 'plans/p1.md', '# 계획\n');
  const base = commitAll(root, 'base');
  sh('git', ['checkout', '-q', '-b', 'feat/x'], root);
  return { root, base };
}

const check = (
  root: string,
  base: string | null,
  o: { ci?: boolean; env?: NodeJS.ProcessEnv } = {},
) =>
  runCheck(repoInfo(root), loadConfig(root), {
    base,
    ci: o.ci,
    env: o.env ?? {},
    only: ['test'],
    noCache: true,
    noRecord: true,
    quiet: true,
  });
const shape = (r: Awaited<ReturnType<typeof check>>) =>
  r.results.map((x) => [x.name, x.ok, x.skipped]);
const RAN = [['test', false, false]];
const SKIPPED = [['test', true, true]];

test('check(test): 바뀐 파일이 모두 testInertPaths 안이면 test를 건너뛰고 이유를 남긴다', async () => {
  const { root, base } = repo();
  write(root, 'plans/p1.md', '# 계획\n\n- 진행\n');
  write(root, 'lab/out/result.json', '{}\n'); // 추적되지 않은 새 파일도 센다
  const r = await check(root, base);
  assert.equal(r.ok, true);
  assert.deepEqual(shape(r), SKIPPED);
  assert.match(r.results[0].output, /바뀐 파일 2개/);
  assert.match(r.results[0].output, /testInertPaths/);

  // 커밋한 뒤 CI 방식(커밋된 변경만)으로도 같다
  commitAll(root, 'plan');
  assert.deepEqual(shape(await check(root, base, { ci: true })), SKIPPED);
});

test('check(test): 목록 밖 파일이 하나라도 바뀌면 test를 돌린다', async () => {
  const { root, base } = repo();
  write(root, 'plans/p1.md', '# 계획 2\n');
  write(root, 'docs/guide.md', '# 안내\n');
  const r = await check(root, base);
  assert.equal(r.ok, false);
  assert.deepEqual(shape(r), RAN);
});

test('check(test): 바뀐 파일이 없거나, 설정이 없거나, base가 없으면 test를 돌린다', async () => {
  const none = repo();
  assert.deepEqual(shape(await check(none.root, none.base)), RAN);

  for (const over of [{ testInertPaths: [] }, { testInertPaths: undefined }]) {
    const off = repo(over);
    write(off.root, 'plans/p1.md', '# 계획 2\n');
    assert.deepEqual(shape(await check(off.root, off.base)), RAN);
  }

  const noBase = repo();
  write(noBase.root, 'plans/p1.md', '# 계획 2\n');
  assert.deepEqual(shape(await check(noBase.root, null)), RAN);
});

test('check(test): 기본 브랜치에서는 건너뛰지 않는다(브랜치 이름, GITHUB_REF)', async () => {
  const { root, base } = repo();
  write(root, 'plans/p1.md', '# 계획 2\n');
  commitAll(root, 'plan');
  // main push의 CI: GITHUB_REF가 기본 브랜치다
  assert.deepEqual(
    shape(await check(root, base, { ci: true, env: { GITHUB_REF: 'refs/heads/main' } })),
    RAN,
  );
  // PR의 CI: 병합 ref다
  assert.deepEqual(
    shape(await check(root, base, { ci: true, env: { GITHUB_REF: 'refs/pull/7/merge' } })),
    SKIPPED,
  );
  // 기본 브랜치를 체크아웃한 상태
  sh('git', ['checkout', '-q', 'main'], root);
  sh('git', ['merge', '-q', '--ff-only', 'feat/x'], root);
  assert.deepEqual(shape(await check(root, base, { ci: true })), RAN);
});

test('check(test): 보호 경로의 파일은 testInertPaths에 걸려도 건너뛰는 근거가 아니다', async () => {
  const { root, base } = repo();
  write(root, 'plans/TEMPLATE.md', '# 틀 2\n'); // plans/** 이면서 보호 경로
  assert.deepEqual(shape(await check(root, base)), RAN);

  // 설정을 넓게 잘못 적어도 보호 경로 변경에서는 test가 돈다
  const wide = repo({ testInertPaths: ['**'] });
  write(wide.root, 'scripts/a.ts', 'export const a = 2;\n');
  assert.deepEqual(shape(await check(wide.root, wide.base)), RAN);
  // 설정 파일 자신도 보호 경로다: 목록을 넓히는 변경은 그 변경에서 test가 돈다
  const self = repo();
  writeFileSync(path.join(self.root, 'harness.config.json'), config({ testInertPaths: ['**'] }));
  assert.deepEqual(shape(await check(self.root, self.base)), RAN);
});

test('check(test): 이름 바꾸기와 삭제는 옛 경로로도 센다', async () => {
  const mv = repo({ protectedPaths: ['harness.config.json'] });
  write(mv.root, 'src/b.ts', 'export const b = 1;\n');
  write(mv.root, 'lab/.keep', '');
  const base = commitAll(mv.root, 'src');
  sh('git', ['mv', 'src/b.ts', 'lab/b.ts'], mv.root);
  commitAll(mv.root, 'mv');
  // 새 경로(lab/b.ts)만 보면 목록 안이다. 옛 경로(src/b.ts)가 목록 밖이라 돌아야 한다
  assert.deepEqual(shape(await check(mv.root, base, { ci: true })), RAN);

  const rm = repo({ protectedPaths: ['harness.config.json'] });
  write(rm.root, 'src/b.ts', 'export const b = 1;\n');
  const base2 = commitAll(rm.root, 'src');
  sh('git', ['rm', '-q', 'src/b.ts'], rm.root);
  write(rm.root, 'plans/p1.md', '# 계획 2\n');
  assert.deepEqual(shape(await check(rm.root, base2)), RAN);
});

test('check(test): 바뀐 파일을 구하지 못하면(없는 base) 멈추지 않고 test를 돌린다', async () => {
  const { root } = repo();
  write(root, 'plans/p1.md', '# 계획 2\n');
  const missing = '0123456789abcdef0123456789abcdef01234567';
  assert.deepEqual(shape(await check(root, missing)), RAN);
  assert.deepEqual(shape(await check(root, missing, { ci: true })), RAN);
  const s = testSkip(repoInfo(root), loadConfig(root), {
    base: missing,
    committedOnly: false,
    env: {},
  });
  assert.equal(s.skippable, false);
  assert.match(s.reason, /바뀐 파일을 구하지 못했다/);
});

const cacheFiles = (root: string): number => {
  const dir = path.join(harnessStateDir(repoInfo(root), 'common'), 'check-cache');
  return existsSync(dir) ? readdirSync(dir).length : 0;
};

test('check 캐시: test를 건너뛴 실행은 캐시에 남기지 않는다(기본 브랜치가 재사용할 결과가 없다)', async () => {
  const { root, base } = repo();
  write(root, 'plans/p1.md', '# 계획 2\n');
  commitAll(root, 'plan');
  const cached = (env: NodeJS.ProcessEnv = {}) =>
    runCheck(repoInfo(root), loadConfig(root), {
      base,
      env,
      only: ['test'],
      noRecord: true,
      quiet: true,
    });
  // 작업 브랜치: 건너뛰고 통과하지만 캐시에는 쓰지 않는다. 다시 불러도 새로 판정한다
  const first = await cached();
  assert.deepEqual([first.ok, first.cached, first.results[0].skipped], [true, false, true]);
  assert.equal(cacheFiles(root), 0);
  const again = await cached();
  assert.deepEqual([again.ok, again.cached, again.results[0].skipped], [true, false, true]);
  // 같은 트리·같은 base의 기본 브랜치 판정은 test를 돌린다
  const onMainRef = await cached({ GITHUB_REF: 'refs/heads/main' });
  assert.deepEqual([onMainRef.ok, onMainRef.cached], [false, false]);
  sh('git', ['checkout', '-q', 'main'], root);
  sh('git', ['merge', '-q', '--ff-only', 'feat/x'], root);
  const onMain = await cached();
  assert.deepEqual([onMain.ok, onMain.cached], [false, false]);
  assert.deepEqual(shape(onMain), RAN);
});

// 실행 도중 작업 트리가 바뀌는 경우: fmt 검사 명령이 파일을 지우거나 고치는 리포로 만든다
const PASSING_TEST = { run: `"${process.execPath}" -e "process.exit(0)"`, timeoutSec: 60 };
const nodeE = (js: string) => `"${process.execPath}" -e "${js}"`;
const withFmt = (fmt: string) => ({
  commands: {
    setup: null,
    fmt: { run: fmt, check: fmt, timeoutSec: 60 },
    lint: null,
    test: null,
    build: null,
    dev: null,
    verify: null,
  },
});
const fmtThenTest = (root: string, base: string, testCmd: unknown, ci = false) => {
  const cfg = loadConfig(root);
  (cfg.commands as Record<string, unknown>).test = testCmd;
  return runCheck(repoInfo(root), cfg, {
    base,
    ci,
    env: {},
    only: ['fmt', 'test'],
    noRecord: true,
    quiet: true,
  });
};
const FMT_RAN_TEST_RAN = [
  ['fmt', true, false],
  ['test', false, false],
];

test('check: 시작할 때 목록 밖 변경이 있었으면, 앞선 검사가 그것을 지워도 test를 돌린다', async () => {
  const { root, base } = repo(withFmt(nodeE("require('fs').rmSync('docs/x.md', { force: true })")));
  write(root, 'plans/p1.md', '# 계획 2\n');
  write(root, 'docs/x.md', '# x\n');
  assert.deepEqual(shape(await fmtThenTest(root, base, FAILING_TEST)), FMT_RAN_TEST_RAN);
});

test('check: 시작할 때는 계획만 바뀌었어도, 앞선 검사가 보호 경로를 바꾸면 test를 돌린다', async () => {
  const { root, base } = repo(
    withFmt(nodeE("require('fs').writeFileSync('scripts/a.ts', 'export const a = 9;')")),
  );
  write(root, 'plans/p1.md', '# 계획 2\n');
  assert.deepEqual(shape(await fmtThenTest(root, base, FAILING_TEST)), FMT_RAN_TEST_RAN);

  // CI 방식(시작할 때는 커밋된 변경만 본다)에서도 test 직전에는 작업 트리를 본다
  const ci = repo(
    withFmt(nodeE("require('fs').writeFileSync('scripts/a.ts', 'export const a = 9;')")),
  );
  write(ci.root, 'plans/p1.md', '# 계획 2\n');
  commitAll(ci.root, 'plan');
  assert.deepEqual(
    shape(await fmtThenTest(ci.root, ci.base, FAILING_TEST, true)),
    FMT_RAN_TEST_RAN,
  );
  // 앞선 검사가 아무것도 바꾸지 않으면 CI 방식에서도 건너뛴다
  const calm = repo(withFmt(nodeE('process.exit(0)')));
  write(calm.root, 'plans/p1.md', '# 계획 2\n');
  commitAll(calm.root, 'plan');
  assert.deepEqual(shape(await fmtThenTest(calm.root, calm.base, FAILING_TEST, true)), [
    ['fmt', true, false],
    ['test', true, true],
  ]);
});

test('check 캐시: 도중에 판정이 바뀐 실행과 건너뛴 실행은 캐시에 남기지 않는다', async () => {
  // 목록 밖 파일이 생김: test는 돌고 통과하지만, 시작할 때의 트리로 만든 키에 결과를 쓰지 않는다
  const grew = repo(
    withFmt(nodeE("require('fs').writeFileSync('scripts/a.ts', 'export const a = 9;')")),
  );
  write(grew.root, 'plans/p1.md', '# 계획 2\n');
  const g = await fmtThenTest(grew.root, grew.base, PASSING_TEST);
  assert.deepEqual([g.ok, g.results[1].skipped], [true, false]);
  assert.equal(cacheFiles(grew.root), 0);

  // 목록 밖 파일이 사라짐: 같다
  const shrank = repo(withFmt(nodeE("require('fs').rmSync('docs/x.md', { force: true })")));
  write(shrank.root, 'plans/p1.md', '# 계획 2\n');
  write(shrank.root, 'docs/x.md', '# x\n');
  const s = await fmtThenTest(shrank.root, shrank.base, PASSING_TEST);
  assert.deepEqual([s.ok, s.results[1].skipped], [true, false]);
  assert.equal(cacheFiles(shrank.root), 0);

  // 처음부터 끝까지 계획만 바뀜: 건너뛰고, 캐시에 쓰지 않는다
  const calm = repo(withFmt(nodeE('process.exit(0)')));
  write(calm.root, 'plans/p1.md', '# 계획 2\n');
  const c = await fmtThenTest(calm.root, calm.base, FAILING_TEST);
  assert.deepEqual([c.ok, c.results[1].skipped], [true, true]);
  assert.equal(cacheFiles(calm.root), 0);

  // 처음부터 끝까지 목록 밖 변경이 있음: test가 돌고, 통과한 결과는 캐시에 남는다
  const code = repo(withFmt(nodeE('process.exit(0)')));
  write(code.root, 'docs/x.md', '# x\n');
  const k = await fmtThenTest(code.root, code.base, PASSING_TEST);
  assert.deepEqual([k.ok, k.results[1].skipped], [true, false]);
  assert.equal(cacheFiles(code.root), 1);
});

test('check 캐시: 실행 도중 작업 트리가 바뀌면 건너뛰기 판정이 같아도 캐시에 남기지 않는다 (TD-52)', async () => {
  // 처음부터 끝까지 목록 밖 변경(docs/x.md)이 있어 두 판정은 모두 "돌린다"다. fmt 검사가 그 파일의 내용을 바꾼다
  const moved = repo(withFmt(nodeE("require('fs').appendFileSync('docs/x.md', 'more')")));
  write(moved.root, 'docs/x.md', '# x\n');
  const m = await fmtThenTest(moved.root, moved.base, PASSING_TEST);
  assert.deepEqual([m.ok, m.cached, m.results[1].skipped], [true, false, false]);
  // test가 본 트리는 키를 만든 트리와 다르다: 결과를 쓰지 않는다
  assert.equal(cacheFiles(moved.root), 0);
  // 바뀐 뒤의 트리로 다시 돌리면(이번에도 fmt가 덧붙여 또 바뀐다) 캐시 적중이 아니다
  const again = await fmtThenTest(moved.root, moved.base, PASSING_TEST);
  assert.equal(again.cached, false);
});

test('check 캐시: 끝날 때 키를 다시 만들지 못해도 통과한 check는 통과다. 캐시에만 쓰지 않는다 (PR #134 F1)', async () => {
  // fmt 검사가 읽을 수 없는 파일을 남긴다: 끝날 때의 트리 해시 계산(git add)이 실패한다(POSIX. Windows에서는 읽혀서 "트리가 바뀜"으로 걸린다)
  const locked = repo(
    withFmt(
      nodeE(
        "const fs = require('fs'); fs.writeFileSync('docs/locked.md', 'x'); fs.chmodSync('docs/locked.md', 0)",
      ),
    ),
  );
  write(locked.root, 'docs/x.md', '# x\n');
  const r = await fmtThenTest(locked.root, locked.base, PASSING_TEST);
  assert.deepEqual([r.ok, r.cached, r.results[1].skipped], [true, false, false]);
  assert.equal(cacheFiles(locked.root), 0);
});

test('check 캐시: 캐시 폴더를 만들 수 없어도(같은 이름의 파일이 있다) 통과한 check는 통과다', async () => {
  const blocked = repo(withFmt(nodeE('process.exit(0)')));
  write(blocked.root, 'docs/x.md', '# x\n');
  const state = harnessStateDir(repoInfo(blocked.root), 'common');
  mkdirSync(state, { recursive: true });
  writeFileSync(path.join(state, 'check-cache'), '');
  const b = await fmtThenTest(blocked.root, blocked.base, PASSING_TEST);
  assert.deepEqual([b.ok, b.cached], [true, false]);
});

test('check 캐시: 내용이 통과 표시와 정확히 같지 않은 캐시 파일은 없는 것으로 보고 다시 돌린다 (PR #134 F3·F4)', async () => {
  const { root, base } = repo(withFmt(nodeE('process.exit(0)')));
  write(root, 'docs/x.md', '# x\n');
  const only: ('fmt' | 'test')[] = ['fmt', 'test'];
  const config = () => {
    const cfg = loadConfig(root);
    (cfg.commands as Record<string, unknown>).test = PASSING_TEST;
    return cfg;
  };
  const run = () =>
    runCheck(repoInfo(root), config(), { base, env: {}, only, noRecord: true, quiet: true });
  const dir = path.join(harnessStateDir(repoInfo(root), 'common'), 'check-cache');
  const file = path.join(dir, `${cacheKey(repoInfo(root), config(), base, only)}.json`);
  mkdirSync(dir, { recursive: true });
  // 온전한 캐시의 내용을 먼저 얻는다
  assert.equal((await run()).cached, false);
  const good = readFileSync(file, 'utf8');
  assert.equal((await run()).cached, true);
  // 쓰다가 끊긴 캐시, 한 글자 다른 캐시, 다른 키의 캐시, 옛 형식(결과 본문 JSON. 항목이 손상된 것 포함), 빈 파일
  const other = good.replace(/[0-9a-f]{32}/, 'f'.repeat(32));
  assert.notEqual(other, good);
  for (const broken of [
    good.slice(0, -1),
    good.slice(0, 10),
    good + 'x',
    other,
    '{"ok":true,"cached":false,"results":[null]}',
    '{"ok":true,"cached":false,"results":[{"name":"fmt","ok":true,"skipped":false,"durationMs":1,"output":""},{"name":"test","ok":true,"skipped":false,"durationMs":1,"output":""}]}',
    '{"ok":true,"cached":false,"resul',
    '[]',
    'null',
    '',
  ]) {
    writeFileSync(file, broken);
    const r = await run();
    // 캐시 적중이 아니라 실제로 돌았고, 통과했다
    assert.deepEqual([r.ok, r.cached, r.results.length], [true, false, 2], broken);
    // 온전한 결과로 다시 썼다: 다음 실행은 캐시 적중이다
    assert.equal((await run()).cached, true, broken);
  }
  // 최종 파일 하나만 남는다(임시 파일 없음)
  assert.deepEqual(readdirSync(dir), [path.basename(file)]);
});

test('testSkip: 판정과 이유를 돌려준다', () => {
  const { root, base } = repo();
  const info = repoInfo(root);
  const cfg = loadConfig(root);
  const o = { base, committedOnly: false, env: {} };
  assert.deepEqual(testSkip(info, cfg, o).skippable, false); // 바뀐 파일 없음
  write(root, 'lab/x.json', '{}\n');
  const yes = testSkip(info, cfg, o);
  assert.equal(yes.skippable, true);
  assert.match(yes.reason, /바뀐 파일 1개.*testInertPaths/);
  write(root, 'scripts/a.ts', 'export const a = 3;\n');
  const no = testSkip(info, cfg, o);
  assert.equal(no.skippable, false);
  assert.match(no.reason, /scripts\/a\.ts/);
});

test('check 캐시: test를 실제로 돌려 통과한 결과만 캐시에 남는다', async () => {
  const { root, base } = repo();
  const cfg = loadConfig(root);
  (cfg.commands as Record<string, unknown>).test = {
    run: `"${process.execPath}" -e "process.exit(0)"`,
    timeoutSec: 60,
  };
  write(root, 'docs/guide.md', '# 안내\n'); // 목록 밖 변경: test가 돈다
  const o = { base, env: {}, only: ['test' as const], noRecord: true, quiet: true };
  const first = await runCheck(repoInfo(root), cfg, o);
  assert.deepEqual([first.ok, first.cached, first.results[0].skipped], [true, false, false]);
  assert.equal(cacheFiles(root), 1);
  const again = await runCheck(repoInfo(root), cfg, o);
  assert.deepEqual([again.ok, again.cached], [true, true]);
});

test('loadConfig: testInertPaths는 없으면 []이고, 리포 안 상대 경로 glob 배열이 아니면 ConfigError다', () => {
  const dir = tmp('harness-skip-cfg-');
  const put = (v: unknown) =>
    writeFileSync(
      path.join(dir, 'harness.config.json'),
      JSON.stringify(fixtureConfig(v === undefined ? {} : { testInertPaths: v })),
    );
  put(undefined);
  assert.deepEqual(loadConfig(dir).testInertPaths, []);
  put(['lab/**']);
  assert.deepEqual(loadConfig(dir).testInertPaths, ['lab/**']);
  for (const bad of ['lab/**', [1], [''], ['/abs/**'], ['../out/**'], ['a/../b'], ['C:\\x']]) {
    put(bad);
    assert.throws(
      () => loadConfig(dir),
      (e: unknown) => e instanceof ConfigError && /testInertPaths/.test(e.message),
      JSON.stringify(bad),
    );
  }
});

test('이 리포의 설정: 테스트가 읽는 파일은 건너뛰기 대상이 아니고, 계획 폴더·lab·테스트가 읽지 않는 문서는 대상이다', () => {
  const cfg = loadConfig(HARNESS_ROOT);
  // 테스트 픽스처와 자체 테스트가 실제 리포에서 복사하거나 읽는 파일(helpers.ts, selftest.test.ts, selftest/run.ts)
  const read = [
    'scripts/harness.ts',
    'scripts/test/helpers.ts',
    'scripts/cross-review/verdict.schema.json',
    '.github/workflows/check.yml',
    '.github/workflows/gates.yml',
    '.github/CODEOWNERS',
    '.claude/settings.json',
    '.claude/runner-settings.json',
    '.gitattributes',
    'harness.config.json',
    'profiles/core/profile.json',
    'pnpm-lock.yaml',
    'package.json',
    'AGENTS.md',
    'CLAUDE.md',
    'docs/exec-plans/TEMPLATE.md',
    'docs/exec-plans/TEMPLATE-small.md',
    'docs/exec-plans/TEMPLATE-step.md',
    'docs/exec-plans/tech-debt-tracker.md',
    'docs/harness/workflow.md',
    'docs/harness/design.md',
    // 구조 테스트(q10-trial-workflow.test.ts)가 읽는 워크플로 패치: lab 아래지만 보호 경로라 건너뛰지 않는다(Issue #215)
    'lab/q10-db/q10-trial-workflow.patch',
    // profile-web-db.test.ts가 웹 프로파일 README의 DB 절과 맞대는 실측 결과: 보호 경로라 건너뛰지 않는다(Issue #225)
    'lab/q10-db/results/darwin-arm64.json',
    // local-first-pilot.test.ts가 불러 쓰는 시험 스크립트: 보호 경로라 건너뛰지 않는다(Issue #333)
    'lab/local-first/pilot.ts',
  ];
  for (const f of read) assert.equal(testInert(f, cfg), false, f);
  for (const f of [
    'docs/exec-plans/active/20261119-x.md',
    'docs/exec-plans/active/20261116-y/steps/step7.md',
    'docs/exec-plans/completed/20261118-z.md',
    'lab/ops-transition/results/target-repo.json',
    'lab/q10-db/README.md',
    'lab/q10-db/results/linux-x64.json',
    // 테스트가 읽지 않는 문서(Issue #322): 아래 훑기 테스트가 지킨다
    'README.md',
    'docs/references/README.md',
    'docs/generated/README.md',
  ])
    assert.equal(testInert(f, cfg), true, f);
});

/** root 아래 dir의 .ts 파일(하위 폴더 포함). 리포 기준 상대 경로 */
function tsFiles(root: string, dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((d) => {
    const rel = `${dir}/${d.name}`;
    if (d.isDirectory()) return tsFiles(root, rel);
    return d.isFile() && d.name.endsWith('.ts') ? [rel] : [];
  });
}

/**
 * root의 `scripts/test/` 아래 .ts 파일(skip은 뺀다)이 따옴표 안에 적은 `lab/`·`docs/` 경로 가운데 root에 있는 파일.
 * root에 없는 경로(glob 글 포함)는 테스트가 읽는 파일이 아니다. glob 글자가 든 이름이어도 있는 파일이면 찾는다.
 * 이름이 `.gitkeep`인 파일은 뺀다: 픽스처가 만드는 빈 자리 표시 파일이다(helpers.ts)
 */
function quotedRepoFiles(root: string, skip: string): Set<string> {
  const found = new Set<string>();
  for (const f of tsFiles(root, 'scripts/test')) {
    if (f === skip) continue;
    // 여는 따옴표와 같은 따옴표에서 닫는다. 경로 안의 공백과 다른 따옴표는 받고, 줄바꿈·역슬래시는 받지 않는다
    for (const m of readFileSync(path.join(root, f), 'utf8').matchAll(
      /(['"`])((?:lab|docs)\/(?:(?!\1)[^\n\\])+)\1/g,
    )) {
      const rel = m[2];
      if (path.posix.basename(rel) === '.gitkeep') continue;
      const abs = path.join(root, rel);
      if (existsSync(abs) && statSync(abs).isFile()) found.add(rel);
    }
  }
  return found;
}

test('lab/·docs/ 경로 훑기: 공백·다른 따옴표가 든 경로도 찾고, 한 줄의 두 경로를 따로 찾고, .gitkeep은 뺀다 (PR #226 F1)', () => {
  const root = tmp();
  const files = [
    'lab/q10-db/results/trial notes.json',
    "lab/q10-db/results/it's.json",
    'lab/a.json',
    'lab/b.json',
    'docs/guide.md',
    'docs/sub/c d.md',
    'docs/guide[1].md', // glob 글자가 든 이름이어도 있는 파일이면 찾는다
  ];
  for (const f of files) write(root, f, '{}\n');
  write(root, 'docs/exec-plans/active/.gitkeep', '');
  write(
    root,
    'scripts/test/x.test.ts',
    [
      "read('lab/q10-db/results/trial notes.json');",
      `read("lab/q10-db/results/it's.json");`,
      "for (const f of ['lab/a.json', 'lab/b.json']) read(f);",
      "read('lab/없는 파일.json');",
      "read('lab/*.json');",
      "read('docs/guide.md'); read(`docs/sub/c d.md`); read('docs/guide[1].md');",
      "write(root, 'docs/exec-plans/active/.gitkeep', '');",
      '',
    ].join('\n'),
  );
  assert.deepEqual([...quotedRepoFiles(root, '')].sort(), [...files].sort());
});

test('이 리포의 설정: scripts/test/의 테스트가 따옴표 안에 적은 lab/·docs/ 경로는 건너뛰기 대상이 아니다 (Issue #225, #322)', () => {
  const cfg = loadConfig(HARNESS_ROOT);
  // 이 파일은 뺀다: 픽스처와 건너뛰기 대상의 예로 lab/·docs/ 경로를 적는다
  const found = quotedRepoFiles(HARNESS_ROOT, 'scripts/test/check-skip.test.ts');
  // 훑기가 헛돌지 않는다: profile-web-db.test.ts가 읽는 결과 파일과 metrics-local.test.ts가 읽는 문서를 찾는다
  for (const f of ['lab/q10-db/results/darwin-arm64.json', 'docs/QUALITY_SCORE.md'])
    assert.ok(found.has(f), [...found].join(', '));
  for (const f of found)
    assert.equal(testInert(f, cfg), false, `테스트가 읽는 ${f}가 건너뛰기 대상이다`);
});

test('이 리포의 설정: lab/ 밖의 건너뛰기 대상은 adopt가 대상 리포로 옮기지 않는 파일이다 (Issue #322)', () => {
  const cfg = loadConfig(HARNESS_ROOT);
  // 복사·병합·생성하는 템플릿 파일은 adopt 테스트가 읽는다. lab/**는 위 훑기가 지킨다
  const inert = sh('git', ['-c', 'core.quotePath=false', 'ls-files', '-z'], HARNESS_ROOT)
    .split('\0')
    .filter((f) => f !== '' && !f.startsWith('lab/') && testInert(f, cfg));
  assert.ok(inert.length > 0, '건너뛰기 대상인 리포 파일이 없다');
  for (const f of inert)
    assert.equal(classify(f), 'skip', `건너뛰기 대상 ${f}의 adopt 분류가 skip이 아니다`);
});

test('이 리포의 설정: 테스트는 이 리포의 루트 README.md를 읽지 않는다 (Issue #322)', () => {
  // 따옴표 안의 README.md(앞에 폴더가 없다)와 HARNESS_ROOT를 함께 쓰는 테스트 파일.
  // 파일마다 직접 읽어 README.md가 이 리포의 파일이 아니라 픽스처·분류표의 이름일 뿐임을 확인했다
  const allowed = [
    'scripts/test/adopt-docs.test.ts', // 적용 대상 픽스처 리포의 README.md
    'scripts/test/adopt.test.ts', // 분류표 기대값의 경로와 작은 템플릿 픽스처의 파일
    'scripts/test/check-skip.test.ts', // 이 리포 설정에서 건너뛰기 대상인지 묻는 경로 문자열
    'scripts/test/guard.test.ts', // 훅을 시험하는 임시 리포에 쓰는 파일
    'scripts/test/pr-size.test.ts', // 줄 수를 세는 픽스처 리포의 파일
  ];
  const uses = tsFiles(HARNESS_ROOT, 'scripts/test').filter((f) => {
    const text = readFileSync(path.join(HARNESS_ROOT, f), 'utf8');
    return /(['"`])README\.md\1/.test(text) && text.includes('HARNESS_ROOT');
  });
  assert.deepEqual(uses.sort(), allowed.sort());
});
