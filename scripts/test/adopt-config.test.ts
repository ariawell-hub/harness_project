// adopt 설정: 분석 결과로 대상 리포의 harness.config.json 내용을 만든다(Issue #295, 계획 20261201-harness-adopt step1).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { adoptConfig, nodeCommands, type WebProfile } from '../adopt/config.ts';
import type { NodeFacts, ProjectFacts } from '../adopt/detect.ts';
import { assessRisk } from '../gates/risk-gate.ts';
import { STANDARD_COMMANDS, loadConfig, type CommandDef } from '../lib/config.ts';
import { matchesAny } from '../lib/util.ts';
import { HARNESS_ROOT, commitAll, gitInit, sh, tmp, write } from './helpers.ts';

type Json = Record<string, unknown>;

const readJson = (rel: string) => JSON.parse(readFileSync(path.join(HARNESS_ROOT, rel), 'utf8'));
const template: Json = readJson('harness.config.json');
const web: WebProfile = readJson('profiles/web/profile.json');
const webCmds = (web.config.commands ?? {}) as Record<string, CommandDef>;
const t = (name: string) => webCmds[name].timeoutSec;

const nodeOf = (over: Partial<NodeFacts> = {}): NodeFacts => ({
  pm: 'pnpm',
  lockfile: 'pnpm-lock.yaml',
  yarnBerry: false,
  moduleType: 'module',
  scripts: {},
  deps: [],
  ...over,
});

const factsOf = (over: Partial<ProjectFacts> = {}): ProjectFacts => ({
  name: 'shop',
  stacks: ['node'],
  node: nodeOf(),
  sourceDirs: ['src'],
  testGlobs: [],
  highRiskGlobs: [],
  thirdPartyDirs: [],
  toolConfigs: [],
  git: { remote: null, defaultBranch: null },
  ...over,
});

const NPM_DEFAULT_TEST = 'echo "Error: no test specified" && exit 1';

/** 결과를 임시 폴더에 harness.config.json으로 쓰고 loadConfig로 읽는다 */
function loads(cfg: Json): string {
  const root = tmp('adopt-config-');
  writeFileSync(path.join(root, 'harness.config.json'), JSON.stringify(cfg, null, 2) + '\n');
  loadConfig(root);
  return root;
}

test('pnpm + prettier + eslint + vitest + scripts: 일곱 명령이 규칙대로 채워지고 시간 제한은 웹 프로파일 값', () => {
  const node = nodeOf({
    scripts: { lint: 'eslint .', test: 'vitest run', build: 'vite build', dev: 'vite' },
    deps: ['eslint', 'prettier', 'vitest'],
  });
  const want = {
    setup: { run: 'pnpm install --frozen-lockfile', timeoutSec: t('setup') },
    fmt: {
      run: 'pnpm exec prettier --write .',
      check: 'pnpm exec prettier --check .',
      timeoutSec: t('fmt'),
    },
    lint: { run: 'pnpm run lint', timeoutSec: t('lint') },
    test: { run: 'pnpm run test', timeoutSec: t('test') },
    build: { run: 'pnpm run build', timeoutSec: t('build') },
    dev: { run: 'pnpm run dev', timeoutSec: t('dev') },
    verify: null,
  };
  assert.deepEqual(nodeCommands(node, web), want);
  assert.deepEqual(adoptConfig({ template, web, facts: factsOf({ node }) }).commands, want);
});

test('패키지 관리자별 setup과 실행 꼴, npm 기본 test, eslint만 있는 lint', () => {
  const cmd = (over: Partial<NodeFacts>) => nodeCommands(nodeOf(over), web);
  const run = (over: Partial<NodeFacts>, name: string) => cmd(over)[name as 'setup']?.run ?? null;

  // npm: lockfile이 있으면 npm ci, 없으면 npm install. 패키지 실행은 npm exec --
  const npm: Partial<NodeFacts> = {
    pm: 'npm',
    lockfile: 'package-lock.json',
    scripts: { test: NPM_DEFAULT_TEST, build: 'tsc' },
    deps: ['eslint', 'prettier'],
  };
  assert.equal(run(npm, 'setup'), 'npm ci');
  assert.equal(run({ ...npm, lockfile: null }, 'setup'), 'npm install');
  assert.deepEqual(cmd(npm).fmt, {
    run: 'npm exec -- prettier --write .',
    check: 'npm exec -- prettier --check .',
    timeoutSec: t('fmt'),
  });
  assert.equal(run(npm, 'lint'), 'npm exec -- eslint .', 'scripts에 lint가 없고 eslint만 있다');
  assert.equal(cmd(npm).test, null, 'npm이 만든 기본 test 스크립트는 명령으로 쓰지 않는다');
  assert.equal(run(npm, 'build'), 'npm run build');

  // yarn classic·berry: 고정 옵션이 다르다. 패키지 실행은 yarn <도구>
  const yarn: Partial<NodeFacts> = {
    pm: 'yarn',
    lockfile: 'yarn.lock',
    scripts: { test: 'jest' },
    deps: ['prettier'],
  };
  assert.equal(run(yarn, 'setup'), 'yarn install --frozen-lockfile');
  assert.equal(run({ ...yarn, yarnBerry: true }, 'setup'), 'yarn install --immutable');
  assert.equal(run({ ...yarn, lockfile: null }, 'setup'), 'yarn install');
  assert.equal(run(yarn, 'fmt'), 'yarn prettier --write .');
  assert.equal(run(yarn, 'test'), 'yarn run test');
  assert.equal(cmd(yarn).lint, null, 'lint 스크립트도 eslint도 없다');

  // pnpm도 lockfile이 없으면 고정 옵션을 붙이지 않는다
  assert.equal(run({ lockfile: null }, 'setup'), 'pnpm install');

  // 감지한 것이 없으면 setup 밖은 모두 null. --max-warnings=0을 붙이지 않는다
  const none = cmd({});
  for (const name of ['fmt', 'lint', 'test', 'build', 'dev', 'verify'] as const)
    assert.equal(none[name], null, name);
  assert.doesNotMatch(run({ deps: ['eslint'] }, 'lint')!, /max-warnings/);
});

test('Node가 아닌 프로젝트: 일곱 명령이 모두 null, testEffect null, deps.lockfiles 빈 목록', () => {
  const cfg = adoptConfig({
    template,
    web,
    facts: factsOf({ stacks: ['python'], node: null, testGlobs: ['tests/**/*.test.ts'] }),
  });
  assert.deepEqual(cfg.commands, Object.fromEntries(STANDARD_COMMANDS.map((n) => [n, null])));
  assert.equal(cfg.testEffect, null);
  assert.deepEqual((cfg.deps as Json).lockfiles, []);
});

test('stage, profile, github(계정 인자와 기본값, collaborators, dismissStaleSince 없음, 기본 브랜치), ci', () => {
  const tg = template.github as Json;
  const tci = template.ci as Json;
  const dflt = adoptConfig({ template, web, facts: factsOf() });
  assert.equal(dflt.stage, 'build');
  assert.equal(dflt.profile, web.name);
  assert.equal(dflt.profileVersion, `${web.name}@${web.version}`);
  const g = dflt.github as Json;
  assert.equal(g.owner, tg.owner, '인자가 없으면 템플릿의 제작자 계정');
  assert.equal(g.bot, tg.bot, '인자가 없으면 템플릿의 봇 계정');
  assert.equal(g.defaultBranch, tg.defaultBranch, '감지하지 못하면 템플릿 값');
  assert.deepEqual(g.collaborators, []);
  assert.equal('dismissStaleSince' in g, false);
  const { dismissStaleSince, ...rest } = tg;
  assert.ok(dismissStaleSince, '전제: 템플릿에는 dismissStaleSince가 있다');
  assert.deepEqual(g, { ...rest, collaborators: [] }, 'github의 나머지 키는 템플릿 값');

  const given = adoptConfig({
    template,
    web,
    facts: factsOf({ git: { remote: { owner: 'acme', repo: 'shop' }, defaultBranch: 'trunk' } }),
    owner: 'acme-owner',
    bot: 'acme-bot',
  }).github as Json;
  assert.equal(given.owner, 'acme-owner');
  assert.equal(given.bot, 'acme-bot');
  assert.equal(given.defaultBranch, 'trunk');

  const ci = dflt.ci as Json;
  assert.equal(ci.repro, null);
  assert.ok(tci.repro, '전제: 템플릿에는 ci.repro가 있다');
  const { reviewMode: _mode, ...restCi } = tci;
  assert.deepEqual(ci, { ...restCi, repro: null }, 'ci의 나머지 값은 템플릿과 같다');
});

test('ci: 템플릿 리포가 로컬 판정 방식(local)을 써도 대상은 기본값(ci)으로 시작한다(ADR-0010)', () => {
  const tci = template.ci as Json;
  const local = { ...template, ci: { ...tci, reviewMode: 'local' } };
  const cfg = adoptConfig({ template: local, web, facts: factsOf() });
  assert.equal(loadConfig(loads(cfg)).ci.reviewMode, 'ci');
});

test('그 밖의 키는 템플릿 위에 웹 프로파일을 덮은 값 그대로다(보호·검사 항목을 빼지 않는다)', () => {
  const cfg = adoptConfig({ template, web, facts: factsOf() });
  const base: Json = { ...template, ...web.config };
  const changed = new Set([
    'stage',
    'profile',
    'profileVersion',
    'github',
    'commands',
    'riskPaths',
    'protectedPaths',
    'testEffect',
    'ci',
    'deps',
  ]);
  assert.deepEqual(Object.keys(cfg), Object.keys(base), '키와 키의 차례');
  for (const k of Object.keys(base)) if (!changed.has(k)) assert.deepEqual(cfg[k], base[k], k);
  assert.deepEqual(cfg.guard, web.config.guard);
  assert.deepEqual(cfg.bypass, web.config.bypass);
  assert.deepEqual(cfg.docLint, template.docLint);
});

test('docLint.exclude: 템플릿 목록 뒤에 서드파티로 보이는 폴더를 더한다. riskPaths는 달라지지 않는다(Issue #305)', () => {
  const thirdPartyDirs = ['wp-admin', 'wp-content/plugins'];
  const highRiskGlobs = ['wp-content/plugins/seo-kit/auth/**'];
  const before = structuredClone(template);
  const on = adoptConfig({ template, web, facts: factsOf({ thirdPartyDirs, highRiskGlobs }) });
  const off = adoptConfig({ template, web, facts: factsOf({ highRiskGlobs }) });
  const tpl = template.docLint as { exclude: string[] };
  assert.deepEqual(on.docLint, {
    ...tpl,
    exclude: [...tpl.exclude, 'wp-admin/**', 'wp-content/plugins/**'],
  });
  assert.deepEqual(off.docLint, tpl);
  assert.deepEqual(on.riskPaths, off.riskPaths);
  assert.ok(
    (on.riskPaths as { glob: string; risk: string }[]).some(
      (r) => r.glob === highRiskGlobs[0] && r.risk === 'high',
    ),
  );
  // 이미 있는 항목은 한 번만 적고, 입력을 바꾸지 않는다
  const dup = adoptConfig({
    template: { ...template, docLint: { ...tpl, exclude: ['vendor/**'] } },
    web,
    facts: factsOf({ thirdPartyDirs: ['vendor'] }),
  });
  assert.deepEqual((dup.docLint as { exclude: string[] }).exclude, ['vendor/**']);
  // 템플릿에 exclude가 없어도 된다(doc-lint가 빈 목록으로 본다). 더할 것이 없으면 그대로 둔다(PR #310 원장 F7)
  const bare = { ...template, docLint: { agentsMdMaxLines: 100 } };
  assert.deepEqual(adoptConfig({ template: bare, web, facts: factsOf() }).docLint, bare.docLint);
  assert.deepEqual(
    adoptConfig({ template: bare, web, facts: factsOf({ thirdPartyDirs: ['vendor'] }) }).docLint,
    { agentsMdMaxLines: 100, exclude: ['vendor/**'] },
  );
  assert.deepEqual(template, before);
  assert.deepEqual(loadConfig(loads(on)).docLint, on.docLint);
});

test('riskPaths: src/**는 소스 폴더로, lockfile 항목은 감지한 것으로, 높은 위험 glob은 high로 더하고 같은 glob은 하나로 합친다', () => {
  const cfg = adoptConfig({
    template,
    web,
    facts: factsOf({
      node: nodeOf({ pm: 'npm', lockfile: 'package-lock.json' }),
      sourceDirs: ['app', 'lib', 'security'],
      highRiskGlobs: ['app/auth/**', 'prisma/**', 'security/**'],
    }),
  });
  assert.deepEqual(cfg.riskPaths, [
    { glob: 'docs/**', risk: 'low' },
    { glob: 'app/**', risk: 'normal' },
    { glob: 'lib/**', risk: 'normal' },
    { glob: 'security/**', risk: 'high' },
    { glob: 'package-lock.json', risk: 'normal' },
    { glob: '**/auth/**', risk: 'high' },
    { glob: '**/migrations/**', risk: 'high' },
    { glob: 'prisma/**', risk: 'high' },
    { glob: 'drizzle/**', risk: 'high' },
    { glob: 'scripts/data/**', risk: 'high' },
    { glob: 'app/auth/**', risk: 'high' },
  ]);

  // 소스 폴더도 lockfile도 없으면 두 항목이 빠진다
  const bare = adoptConfig({ template, web, facts: factsOf({ node: null, sourceDirs: [] }) });
  const globs = (bare.riskPaths as { glob: string }[]).map((r) => r.glob);
  assert.deepEqual(globs, [
    'docs/**',
    '**/auth/**',
    '**/migrations/**',
    'prisma/**',
    'drizzle/**',
    'scripts/data/**',
  ]);
});

test('riskPaths: 소스 폴더이면서 높은 위험 폴더인 최상위 security/의 변경을 risk-gate가 high로 판정한다', () => {
  const cfg = adoptConfig({
    template,
    web,
    facts: factsOf({ sourceDirs: ['security', 'src'], highRiskGlobs: ['security/**'] }),
  });
  const root = tmp('adopt-config-risk-');
  gitInit(root);
  write(root, 'harness.config.json', JSON.stringify(cfg, null, 2) + '\n');
  write(root, 'security/x.ts', 'export const a = 1;\n');
  const base = commitAll(root, 'base');
  sh('git', ['checkout', '-q', '-b', 'topic'], root);
  write(root, 'security/x.ts', 'export const a = 2;\n');
  commitAll(root, 'change');
  const r = assessRisk({ root, base, branch: 'topic', cfg: loadConfig(root), signals: [] });
  assert.equal(r.risk, 'high');
  assert.deepEqual(r.reasons, ['경로 security/**: security/x.ts']);
});

test('protectedPaths: 템플릿 목록이 그대로 앞에 있고 도구 설정 파일이 겹치지 않게 뒤에 붙는다', () => {
  const tpl = template.protectedPaths as string[];
  assert.ok(tpl.includes('tsconfig.json') && tpl.includes('.prettierrc'), '전제');
  const cfg = adoptConfig({
    template,
    web,
    facts: factsOf({
      toolConfigs: ['.prettierrc', 'eslint.config.js', 'tsconfig.json', 'vitest.config.ts'],
    }),
  });
  assert.deepEqual(cfg.protectedPaths, [...tpl, 'eslint.config.js', 'vitest.config.ts']);
  assert.deepEqual(adoptConfig({ template, web, facts: factsOf() }).protectedPaths, tpl);
});

test('testEffect: vitest와 테스트 glob이 있으면 files만 바뀌고, 하나라도 없으면 null', () => {
  const testGlobs = ['app/**/*.test.ts', 'app/**/*.test.tsx'];
  const vitest = nodeOf({ deps: ['vitest'] });
  const on = adoptConfig({ template, web, facts: factsOf({ node: vitest, testGlobs }) });
  assert.deepEqual(on.testEffect, { ...(web.config.testEffect as Json), files: testGlobs });
  const noVitest = adoptConfig({
    template,
    web,
    facts: factsOf({ node: nodeOf({ deps: ['jest'] }), testGlobs }),
  });
  assert.equal(noVitest.testEffect, null);
  const noGlobs = adoptConfig({ template, web, facts: factsOf({ node: vitest, testGlobs: [] }) });
  assert.equal(noGlobs.testEffect, null);
});

test('testEffect: 맨 앞 "영문자:"는 ?:로 바꿔 원래 파일에만 맞고 loadConfig를 통과한다(PR #297 원장 F1)', () => {
  // POSIX 리포에서는 git이 추적할 수 있는 폴더 이름이다. 루트의 *.test.ts는 폴더 부분이 없다
  const testGlobs = ['a:ui/**/*.test.ts', 'src/**/*.test.ts', '*.test.ts'];
  const cfg = adoptConfig({
    template,
    web,
    facts: factsOf({ node: nodeOf({ deps: ['vitest'] }), sourceDirs: ['a:ui', 'src'], testGlobs }),
  });
  const files = (cfg.testEffect as { files: string[] }).files;
  assert.deepEqual(files, ['?:ui/**/*.test.ts', 'src/**/*.test.ts', '*.test.ts']);
  for (const f of ['a:ui/cart.test.ts', 'a:ui/deep/b.test.ts', 'src/a.test.ts', 'root.test.ts'])
    assert.ok(matchesAny(f, files), `원래 파일에 맞아야 한다: ${f}`);
  // detect가 뺀 e2e/와 그 밖의 폴더에 맞지 않는다
  for (const f of ['e2e/smoke.test.ts', 'e2e/unit/login.spec.ts', 'lib/b.test.ts'])
    assert.equal(matchesAny(f, files), false, `맞으면 안 된다: ${f}`);
  const loaded = loadConfig(loads(cfg));
  assert.deepEqual(loaded.testEffect?.files, files);
});

test('testEffect: 폴더 부분에 역슬래시·*·?가 든 테스트 glob이면 vitest 여부와 무관하게 예외를 던진다(PR #297 원장 F3, PR #300 원장 F1)', () => {
  // adopt는 그런 경로를 추적하는 대상을 적용 전에 거절한다(step2). 여기까지 오면 프로그램 오류다
  for (const bad of [
    'x\\y/**/*.test.ts',
    '\\unit/**/*.spec.ts',
    '*/**/*.test.ts',
    'q?/**/*.test.ts',
  ]) {
    for (const node of [nodeOf({ deps: ['vitest'] }), nodeOf(), null]) {
      // e2e/ 파일과 함께 감지된 대상이어도(detect는 e2e/의 glob을 내지 않는다) 넓게 맞는 glob을 만들지 않는다
      const facts = factsOf({
        node,
        sourceDirs: ['e2e', 'src'],
        testGlobs: ['src/**/*.test.ts', bad],
      });
      assert.throws(
        () => adoptConfig({ template, web, facts }),
        /역슬래시·\*·\?/,
        `${bad} (node: ${node ? node.deps.join(',') || '의존성 없음' : 'null'})`,
      );
    }
  }
});

test('deps.lockfiles: pnpm lockfile이 있을 때만 pnpm-lock.yaml이고 나머지 deps 값은 템플릿과 같다', () => {
  const lockfiles = (node: NodeFacts | null) =>
    adoptConfig({ template, web, facts: factsOf({ node }) }).deps as Json;
  assert.deepEqual(lockfiles(nodeOf()), {
    ...(template.deps as Json),
    lockfiles: ['pnpm-lock.yaml'],
  });
  assert.deepEqual(lockfiles(nodeOf({ lockfile: null })).lockfiles, []);
  assert.deepEqual(lockfiles(nodeOf({ pm: 'npm', lockfile: 'package-lock.json' })).lockfiles, []);
  assert.deepEqual(lockfiles(nodeOf({ pm: 'yarn', lockfile: 'yarn.lock' })).lockfiles, []);
});

test('여러 경우의 결과가 대상에서 loadConfig를 통과한다', () => {
  const cases: [string, ProjectFacts][] = [
    [
      'pnpm 전부',
      factsOf({
        node: nodeOf({
          scripts: { lint: 'eslint .', test: 'vitest run', build: 'vite build', dev: 'vite' },
          deps: ['eslint', 'prettier', 'vitest'],
        }),
        testGlobs: ['src/**/*.test.ts'],
        highRiskGlobs: ['src/auth/**'],
        toolConfigs: ['eslint.config.js', 'tsconfig.json'],
        git: { remote: { owner: 'acme', repo: 'shop' }, defaultBranch: 'main' },
      }),
    ],
    ['npm lockfile 없음', factsOf({ node: nodeOf({ pm: 'npm', lockfile: null }) })],
    [
      'yarn berry',
      factsOf({ node: nodeOf({ pm: 'yarn', lockfile: 'yarn.lock', yarnBerry: true }) }),
    ],
    ['Node 아님', factsOf({ stacks: ['go'], node: null, sourceDirs: ['cmd', 'internal'] })],
    ['소스 폴더 없음', factsOf({ node: null, stacks: [], sourceDirs: [] })],
  ];
  for (const [label, facts] of cases)
    assert.doesNotThrow(
      () => loads(adoptConfig({ template, web, facts, owner: 'o', bot: 'b' })),
      label,
    );
});

test('같은 입력이면 같은 결과(값과 키의 차례)이고 입력을 바꾸지 않는다', () => {
  const tplBefore = structuredClone(template);
  const webBefore = structuredClone(web);
  const facts = factsOf({
    node: nodeOf({ deps: ['prettier', 'vitest'], scripts: { test: 'vitest run' } }),
    sourceDirs: ['app', 'security'],
    testGlobs: ['app/**/*.test.ts'],
    highRiskGlobs: ['security/**'],
    toolConfigs: ['vitest.config.ts'],
  });
  const factsBefore = structuredClone(facts);
  const a = JSON.stringify(adoptConfig({ template, web, facts, owner: 'o' }));
  const b = JSON.stringify(adoptConfig({ template, web, facts, owner: 'o' }));
  assert.equal(a, b);
  assert.deepEqual(template, tplBefore);
  assert.deepEqual(web, webBefore);
  assert.deepEqual(facts, factsBefore);
});
