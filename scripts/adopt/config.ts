// adopt 설정(Issue #295): 분석 결과로 대상 리포의 harness.config.json 내용을 만든다.
// 파일을 읽거나 쓰지 않는다. 입력은 모두 인자로 받는다(dry-run과 테스트가 같은 결과를 본다).
import {
  STANDARD_COMMANDS,
  type CommandDef,
  type HarnessConfig,
  type StandardName,
} from '../lib/config.ts';
import { showPath } from '../lib/util.ts';
import type { NodeFacts, ProjectFacts } from './detect.ts';

type Json = Record<string, unknown>;
type RiskPath = HarnessConfig['riskPaths'][number];

export interface WebProfile {
  name: string;
  version: string;
  config: Json;
}

export interface AdoptConfigInput {
  /** 템플릿 HEAD의 harness.config.json */
  template: Json;
  /** 템플릿 HEAD의 profiles/web/profile.json */
  web: WebProfile;
  facts: ProjectFacts;
  owner?: string;
  bot?: string;
}

const RISK_ORDER: Record<RiskPath['risk'], number> = { low: 0, normal: 1, high: 2 };

/**
 * Node 프로젝트의 표준 명령. 감지한 것만 채우고 나머지는 null이다(사람 할 일로 넘긴다).
 * 엄격 옵션(`--max-warnings=0` 등)을 붙이지 않는다: 기존 프로젝트의 경고가 도입과 동시에 실패가 된다
 */
export function nodeCommands(
  node: NodeFacts,
  web: WebProfile,
): Record<StandardName, CommandDef | null> {
  const webCmds = (web.config.commands ?? {}) as Record<string, CommandDef>;
  const def = (name: StandardName, run: string, check?: string): CommandDef => ({
    run,
    ...(check === undefined ? {} : { check }),
    timeoutSec: webCmds[name].timeoutSec,
  });
  const { pm, lockfile, scripts } = node;
  const has = (s: string) => Object.hasOwn(scripts, s);
  const R = (s: string) => `${pm} run ${s}`;
  const X = (b: string) =>
    pm === 'pnpm' ? `pnpm exec ${b}` : pm === 'npm' ? `npm exec -- ${b}` : `yarn ${b}`;
  const install =
    lockfile === null
      ? `${pm} install`
      : pm === 'pnpm'
        ? 'pnpm install --frozen-lockfile'
        : pm === 'npm'
          ? 'npm ci'
          : node.yarnBerry
            ? 'yarn install --immutable'
            : 'yarn install --frozen-lockfile';
  const prettier = node.deps.includes('prettier');
  const lint = has('lint') ? R('lint') : node.deps.includes('eslint') ? `${X('eslint')} .` : null;
  // npm init이 만든 기본 test 스크립트는 늘 실패하는 자리 표시다
  const test = has('test') && !scripts.test.includes('no test specified');
  return {
    setup: def('setup', install),
    fmt: prettier ? def('fmt', `${X('prettier')} --write .`, `${X('prettier')} --check .`) : null,
    lint: lint === null ? null : def('lint', lint),
    test: test ? def('test', R('test')) : null,
    build: has('build') ? def('build', R('build')) : null,
    dev: has('dev') ? def('dev', R('dev')) : null,
    // 웹 verify는 대상의 준비(Playwright, e2e/)가 필요하다(계획 비범위)
    verify: null,
  };
}

/**
 * 웹 프로파일의 riskPaths를 대상에 맞춘다. 같은 glob은 하나로 합치고 등급은 가장 높은 것, 자리는 처음 나온 곳이다
 * (소스 폴더이면서 높은 위험 폴더인 곳이 normal로만 남으면 risk-gate가 그 경로의 변경을 normal로 본다. 원장 F7)
 */
function riskPaths(webPaths: RiskPath[], facts: ProjectFacts): RiskPath[] {
  const lockfile = facts.node?.lockfile ?? null;
  const all: RiskPath[] = [
    ...webPaths.flatMap((r): RiskPath[] =>
      r.glob === 'src/**'
        ? facts.sourceDirs.map((d) => ({ glob: `${d}/**`, risk: 'normal' }))
        : r.glob === 'pnpm-lock.yaml'
          ? lockfile === null
            ? []
            : [{ glob: lockfile, risk: 'normal' }]
          : [r],
    ),
    ...facts.highRiskGlobs.map((glob): RiskPath => ({ glob, risk: 'high' })),
  ];
  const merged = new Map<string, RiskPath['risk']>();
  for (const { glob, risk } of all) {
    const cur = merged.get(glob);
    if (cur === undefined || RISK_ORDER[risk] > RISK_ORDER[cur]) merged.set(glob, risk);
  }
  return [...merged].map(([glob, risk]) => ({ glob, risk }));
}

/**
 * 대상 testEffect.files. 감지한 테스트 glob에서 맨 앞의 "영문자:"를 `?:`로 바꾼다(중복 없이, 차례 유지).
 * POSIX 리포는 `a:ui/` 같은 폴더를 추적할 수 있는데 설정의 경로 검사(loadConfig)가 드라이브 경로 꼴을 거부한다(PR #297 원장 F1).
 * `?`는 `/`가 아닌 한 글자라 원래 파일에 맞고 `e2e/`에는 맞지 않는다.
 *
 * 폴더 부분(첫 `/` 앞, detect가 최상위 폴더 이름을 그대로 넣는다)에 역슬래시·`*`·`?`가 있으면 예외를 던진다.
 * matchesAny는 파일 경로의 역슬래시를 `/`로 바꿔 견주고 `*`·`?`를 와일드카드로 읽어 그 폴더만 고르는 glob이 없다
 * (이름이 `*`인 폴더의 테스트 glob은 `e2e/`의 테스트에도 맞는다). adopt는 그런 경로를 추적하는 대상을 적용 전에 거절한다
 * (step2, PR #297 원장 F3, PR #300 원장 F1)
 */
function testEffectFiles(globs: string[]): string[] {
  for (const g of globs) {
    const slash = g.indexOf('/');
    if (slash >= 0 && /[\\*?]/.test(g.slice(0, slash)))
      throw new Error(
        `테스트 glob의 폴더 이름에 역슬래시·*·?가 있다: ${showPath(g)}. 그런 경로를 추적하는 대상은 적용 전에 거절해야 한다`,
      );
  }
  return [...new Set(globs.map((g) => g.replace(/^[A-Za-z]:/, '?:')))];
}

/** 대상의 doc-lint에서 뺄 glob: 서드파티로 보이는 폴더의 문서(남의 문서 때문에 대상의 check가 실패한다, Issue #305) */
export const thirdPartyDocGlobs = (facts: ProjectFacts): string[] =>
  facts.thirdPartyDirs.map((d) => `${d}/**`);

/** 대상 리포의 harness.config.json 내용. 같은 입력이면 같은 값·같은 키 차례다. 입력을 바꾸지 않는다 */
export function adoptConfig(i: AdoptConfigInput): Json {
  const { template, web, facts } = i;
  // init과 같은 차례: 템플릿 설정 위에 프로파일 설정을 덮고 프로파일 이름과 판을 적는다
  const base: Json = {
    ...template,
    ...web.config,
    profile: web.name,
    profileVersion: `${web.name}@${web.version}`,
  };
  const github: Json = { ...(template.github as Json) };
  // 템플릿 리포의 규칙 세트를 켠 시각이다. 대상에서는 사람이 규칙 세트를 켠 뒤 적는다
  delete github.dismissStaleSince;
  if (i.owner) github.owner = i.owner;
  if (i.bot) github.bot = i.bot;
  if (facts.git.defaultBranch) github.defaultBranch = facts.git.defaultBranch;
  github.collaborators = [];
  // 템플릿 리포가 고른 판정 방식이다. 대상은 기본값(ci)으로 시작하고, local은 제작자가 고른다(ADR-0010)
  const ci: Json = { ...(template.ci as Json) };
  delete ci.reviewMode;
  const protectedPaths = template.protectedPaths as string[];
  // exclude는 없을 수 있다(doc-lint가 빈 목록으로 본다). 더할 것이 없으면 템플릿의 값 그대로 둔다(PR #310 원장 F7)
  const docLint = base.docLint as { exclude?: string[] };
  const docGlobs = thirdPartyDocGlobs(facts);
  const webTestEffect = web.config.testEffect as Json;
  const testFiles = testEffectFiles(facts.testGlobs);
  // 테스트 실효성 래퍼(profiles/web/test-effect)는 Vitest 전용이다
  const vitest = facts.node?.deps.includes('vitest') === true && testFiles.length > 0;
  const pnpmLock = facts.node?.pm === 'pnpm' && facts.node.lockfile !== null;
  return {
    ...base,
    stage: 'build',
    github,
    commands: facts.node
      ? nodeCommands(facts.node, web)
      : Object.fromEntries(STANDARD_COMMANDS.map((n) => [n, null])),
    riskPaths: riskPaths(web.config.riskPaths as RiskPath[], facts),
    // 검사 결과를 정하는 설정 파일은 보호 경로다(설정을 바꿔 검사를 약화하는 길, R4). 더하기만 한다
    protectedPaths: [
      ...protectedPaths,
      ...facts.toolConfigs.filter((f) => !protectedPaths.includes(f)),
    ],
    docLint: docGlobs.length
      ? { ...docLint, exclude: [...new Set([...(docLint.exclude ?? []), ...docGlobs])] }
      : docLint,
    testEffect: vitest ? { ...webTestEffect, files: testFiles } : null,
    // 템플릿의 재현 설정은 이 리포의 scripts/test와 node --test용이다
    ci: { ...ci, repro: null },
    // deps-guard는 pnpm lockfile만 읽는다. 다른 lockfile을 넣으면 의존성 통제가 도는 것처럼 보인다
    deps: { ...(template.deps as Json), lockfiles: pnpmLock ? ['pnpm-lock.yaml'] : [] },
  };
}
