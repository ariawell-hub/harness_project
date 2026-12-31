// check (6절, R7): fmt --check + lint + test + test-effect + build + doc-lint + bypass-scan + secret-scan.
// 결과는 캐시한다. 키 = 작업 트리 해시 + 프로파일 버전 + 런타임·도구 버전 + 플랫폼 + 명령 정의 해시 (+ base).
// CI(--ci)는 항상 새로 실행한다. 하위 검사별 결과를 실패 기록(attempts)에 남긴다.
// test 건너뛰기(6절): 바뀐 파일이 모두 설정 testInertPaths(테스트가 읽지 않는 경로) 안이면 test를 돌리지 않는다.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { recordAttempt } from '../lib/attempts.ts';
import type { HarnessConfig } from '../lib/config.ts';
import { runSync, tail } from '../lib/exec.ts';
import {
  defaultBase,
  git,
  gitTry,
  harnessStateDir,
  worktreeTreeHash,
  type RepoInfo,
} from '../lib/git.ts';
import { parseBranch } from '../lib/plan.ts';
import { formatProblem, matchesAny, type Problem } from '../lib/util.ts';
import { bypassScan } from '../gates/bypass-scan.ts';
import { conflictMarkers } from '../gates/conflict-markers.ts';
import { codeownersProblems } from '../gates/codeowners.ts';
import { docLintGate } from '../gates/doc-lint.ts';
import { secretScan } from '../gates/secret-scan.ts';
import { testEffect } from '../gates/test-effect.ts';
import { describeFailure, runStandard } from './standard.ts';

export const CHECK_STEPS = [
  'fmt',
  'lint',
  'test',
  'test-effect',
  'build',
  'doc-lint',
  'bypass-scan',
  'secret-scan',
] as const;
export type CheckStep = (typeof CHECK_STEPS)[number];

export interface SubResult {
  name: CheckStep;
  ok: boolean;
  skipped: boolean;
  durationMs: number;
  output: string;
}

export interface CheckResult {
  ok: boolean;
  cached: boolean;
  /** 캐시 적중이면 비어 있다(캐시는 통과했다는 표시만 저장한다) */
  results: SubResult[];
}

export interface CheckOptions {
  ci?: boolean;
  noCache?: boolean;
  base?: string | null;
  only?: CheckStep[];
  quiet?: boolean;
  /** 실패 기록을 남기지 않는다(테스트용) */
  noRecord?: boolean;
  /** test 건너뛰기 판정과 CI 표시가 읽는 환경 변수(GITHUB_REF, GITHUB_ACTIONS). 기본은 process.env(테스트용) */
  env?: NodeJS.ProcessEnv;
}

function toolVersions(): string {
  const pnpm = runSync('pnpm', ['--version'], { timeoutMs: 20_000 });
  const gl = runSync('gitleaks', ['version'], { timeoutMs: 20_000 });
  return `node ${process.version}; pnpm ${pnpm.stdout.trim()}; gitleaks ${gl.stdout.trim()}`;
}

export function cacheKey(
  info: RepoInfo,
  cfg: HarnessConfig,
  base: string | null,
  only?: CheckStep[],
): string {
  const parts = {
    tree: worktreeTreeHash(info),
    profile: cfg.profileVersion,
    tools: toolVersions(),
    platform: `${process.platform}-${process.arch}`,
    commands: createHash('sha256').update(JSON.stringify(cfg.commands)).digest('hex'),
    testEffect: cfg.testEffect,
    base,
    only: only ?? null,
  };
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
}

/**
 * 캐시 파일의 내용: 이 키의 check가 통과했다는 표시 한 줄이다. 결과 본문은 두지 않는다.
 * 본문을 두면 읽을 때 모양을 검증해야 하고, 쓰다 끊긴 파일·손상된 항목을 하나씩 가려내야 한다(PR #134의 F3·F4).
 * 표시는 내용이 정확히 같은지만 보면 된다
 */
const cacheMark = (key: string): string => `harness-check-pass ${key}\n`;

/** 이 키의 통과 표시가 온전히 있는가. 없거나, 읽지 못하거나, 내용이 한 글자라도 다르면(쓰다 끊김, 다른 키, 옛 형식, 손상) 캐시 미스다 */
function cacheHit(file: string, key: string): boolean {
  try {
    return readFileSync(file, 'utf8') === cacheMark(key);
  } catch {
    return false;
  }
}

/** 이 파일의 변경이 test 결과를 바꿀 수 없는가: testInertPaths 안이고 보호 경로가 아니다 */
export function testInert(file: string, cfg: HarnessConfig): boolean {
  return matchesAny(file, cfg.testInertPaths) && !matchesAny(file, cfg.protectedPaths);
}

export interface TestSkip {
  /** test를 돌리지 않아도 되는가 */
  skippable: boolean;
  reason: string;
}

/**
 * test를 건너뛸 수 있는가(6절). 바뀐 파일이 1개 이상이고 모두 testInert일 때만이다.
 * 그때 PR의 트리는 "기본 브랜치의 끝 + 테스트가 읽지 않는 변경"이라 test 결과가 기본 브랜치와 같다.
 * 기본 브랜치의 check는 건너뛰지 않는다(분류가 틀렸을 때 거기서 잡는다).
 */
export function testSkip(
  info: RepoInfo,
  cfg: HarnessConfig,
  o: { base: string | null; committedOnly: boolean; env?: NodeJS.ProcessEnv },
): TestSkip {
  const no = (reason: string): TestSkip => ({ skippable: false, reason });
  if (cfg.testInertPaths.length === 0) return no('testInertPaths가 비어 있다');
  if (!o.base) return no('비교 기준(base)이 없다');
  const def = cfg.github.defaultBranch;
  const env = o.env ?? process.env;
  if (info.branch === def || env.GITHUB_REF === `refs/heads/${def}`)
    return no(`기본 브랜치(${def})의 check는 건너뛰지 않는다`);
  // 이름 바꾸기는 옛 경로와 새 경로가 모두 나오게 한다(--no-renames). 삭제도 센다
  const diff = ['diff', '--no-renames', '--name-only', '-z', o.base];
  // 목록을 구하지 못하면(없는 base 등) 멈추지 않고 test를 돌린다. 모를 때는 건너뛰지 않는다
  const runs = o.committedOnly
    ? [gitTry([...diff, 'HEAD'], info.root)]
    : [
        gitTry(diff, info.root),
        gitTry(['ls-files', '--others', '--exclude-standard', '-z'], info.root),
      ];
  if (runs.some((r) => !r.ok)) return no('바뀐 파일을 구하지 못했다(base를 확인하라)');
  const files = [...new Set(runs.flatMap((r) => r.stdout.split('\0').filter(Boolean)))];
  if (files.length === 0) return no('바뀐 파일이 없다');
  const outside = files.filter((f) => !testInert(f, cfg));
  if (outside.length)
    return no(
      `testInertPaths 밖의 변경 ${outside.length}개: ${outside.slice(0, 3).join(', ')}${outside.length > 3 ? ' …' : ''}`,
    );
  return {
    skippable: true,
    reason: `바뀐 파일 ${files.length}개가 모두 설정 testInertPaths(테스트가 읽지 않는 경로) 안이다. 기본 브랜치의 check가 test를 전부 돌린다`,
  };
}

function problemsText(list: Problem[]): string {
  return list.map(formatProblem).join('\n');
}

/** CI의 check가 남기는 알림(check run annotation)의 제목과 내용: 이 트리에서 test까지 돌려 통과했다. same-tree가 읽는다 */
export const TESTED_TITLE = 'harness-check';
export const testedMark = (tree: string, base: string | null): string =>
  `tree=${tree} base=${base} test=ran`;

export async function runCheck(
  info: RepoInfo,
  cfg: HarnessConfig,
  opts: CheckOptions = {},
): Promise<CheckResult> {
  const root = info.root;
  const base =
    opts.base !== undefined
      ? opts.base
      : defaultBase(root, cfg.github.remote, cfg.github.defaultBranch);
  let useCache = !opts.ci && !opts.noCache;
  const cacheDir = path.join(harnessStateDir(info, 'common'), 'check-cache');
  let key = '';
  if (useCache) {
    try {
      key = cacheKey(info, cfg, base, opts.only);
    } catch {
      // 키를 만들지 못하면(작업 트리 해시 계산 실패: 손상된 색인 등) 캐시 없이 실행한다.
      // 검사 단계가 모두 실제로 돌고, 원인은 그 단계가 고치는 법과 함께 보고한다(doc-lint의 읽기 실패 등)
      useCache = false;
    }
  }
  if (useCache) {
    if (cacheHit(path.join(cacheDir, `${key}.json`), key)) {
      if (!opts.quiet)
        process.stdout.write(
          `check: 캐시 적중(${key.slice(0, 12)}) — 같은 작업 트리·도구로 이미 통과했다\n`,
        );
      // 캐시에는 통과한 실행만 남는다. 단계별 결과(소요 시간, 출력)는 저장하지 않으므로 비어 있다
      return { ok: true, cached: true, results: [] };
    }
  }

  const steps = opts.only ?? [...CHECK_STEPS];
  // test 건너뛰기는 두 번 판정한다: 시작할 때(캐시 키를 만든 때)와 test 직전. 둘 다 "건너뛰어도 된다"일 때만 건너뛴다.
  // 시작할 때는 검사 대상 변경을 본다(CI는 커밋된 변경만). test 직전에는 test가 실제로 보게 될 작업 트리 전체를 본다.
  // 앞선 검사가 도중에 파일을 바꿔 판정이 달라지면 test를 돌리고, 그 실행은 캐시에 남기지 않는다
  const judge = (committedOnly: boolean) =>
    testSkip(info, cfg, { base, committedOnly, env: opts.env });
  const atStart = steps.includes('test') && cfg.commands.test ? judge(!!opts.ci) : null;
  let testSkipped = false;
  let judgeChanged = false;
  const results: SubResult[] = [];
  for (const name of steps) {
    const started = Date.now();
    let ok = true;
    let skipped = false;
    let output = '';
    let note = '';
    const atStep = name === 'test' && atStart ? judge(false) : null;
    if (atStart && atStep) {
      judgeChanged = atStart.skippable !== atStep.skippable;
      testSkipped = atStart.skippable && atStep.skippable;
    }
    if (atStep && testSkipped) {
      skipped = true;
      note = ' (건너뜀)';
      output = atStep.reason;
    } else if (name === 'fmt' || name === 'lint' || name === 'test' || name === 'build') {
      const r = await runStandard(name, root, cfg, { checkMode: name === 'fmt' });
      skipped = r.notApplicable;
      ok = r.ok;
      if (!ok) output = describeFailure(r, cfg.commands[name]?.timeoutSec);
    } else if (name === 'test-effect') {
      // R5: 추가·수정한 테스트 파일이 변경 전 코드에서 실패하는가(5.1절). 판정 줄은 통과해도 남긴다
      const r = await testEffect(root, cfg, { base, committedOnly: !!opts.ci });
      skipped = r.skipped;
      ok = r.problems.length === 0;
      output = [
        ...r.items.map((i) => `${i.file}: ${i.outcome}(${i.detail})`),
        ...r.notes.map((n) => `참고: ${n}`),
        problemsText(r.problems),
      ]
        .filter(Boolean)
        .join('\n');
    } else if (name === 'doc-lint') {
      const r = docLintGate(root, cfg);
      // CODEOWNERS는 protectedPaths에서 만든 내용과 같아야 한다(10.4절). 운영 단계에 추가하는 파일이라(0.2절)
      // 구축 단계에서는 없어도 된다. 단계 이름을 늘리지 않으려고 이 단계 안에서 본다(실패 키·캐시가 이름에 묶여 있다)
      const owners = codeownersProblems(root, cfg, { missingOk: cfg.stage !== 'operation' });
      ok = r.errors.length === 0 && owners.length === 0;
      output = problemsText([
        ...r.errors,
        ...owners,
        ...r.warnings.map((w) => ({ ...w, rule: '경고 ' + w.rule })),
      ]);
    } else if (name === 'bypass-scan') {
      // 남은 병합 충돌 표식도 이 단계에서 본다(R7). 단계 이름을 늘리지 않는다(실패 키·캐시가 이름에 묶여 있다)
      const p = [
        ...bypassScan(root, cfg, { base, committedOnly: !!opts.ci }),
        ...conflictMarkers(root),
      ];
      ok = p.length === 0;
      output = problemsText(p);
    } else if (name === 'secret-scan') {
      const p = secretScan(root, { base, committedOnly: !!opts.ci });
      ok = p.length === 0;
      output = problemsText(p);
    }
    const sub: SubResult = { name, ok, skipped, durationMs: Date.now() - started, output };
    results.push(sub);
    if (!opts.quiet) {
      const mark = skipped ? '–' : ok ? '✓' : '✗';
      const label = note || (skipped ? ' (해당 없음)' : '');
      process.stdout.write(`${mark} ${name}${label} (${(sub.durationMs / 1000).toFixed(1)}s)\n`);
      if (
        output &&
        (!ok || name === 'doc-lint' || name === 'test-effect' || (name === 'test' && testSkipped))
      )
        process.stdout.write(tail(output, 80).replace(/^/gm, '    ') + '\n');
    }
  }
  const ok = results.every((r) => r.ok);

  if (!opts.noRecord) {
    const b = parseBranch(info.branch);
    for (const r of results) {
      if (r.skipped) continue;
      recordAttempt(info, {
        plan: b?.id ?? 'none',
        step: b?.step ?? null,
        key: `check:${r.name}`,
        ok: r.ok,
        kind: 'check',
        durationMs: r.durationMs,
        detail: r.ok ? undefined : tail(r.output, 40),
      });
    }
  }
  const result: CheckResult = { ok, cached: false, results };
  // test를 건너뛴 실행은 캐시에 남기지 않는다. 캐시에 있는 결과는 모두 test를 실제로 돌린 것이라,
  // 같은 트리의 기본 브랜치 check가 건너뛴 결과를 재사용할 길이 없다.
  // 판정이 도중에 바뀐 실행(작업 트리가 바뀌었다)도 남기지 않는다: 키는 시작할 때의 트리로 만들었다.
  // 판정이 같아도 작업 트리가 도중에 바뀌었으면 남기지 않는다(TD-52): 끝날 때 키를 다시 만들어 시작할 때와 같아야 쓴다.
  // 캐시 쓰기는 통과 판정 뒤의 부가 작업이다. 키를 다시 만들지 못하거나(검사가 남긴 파일 때문에 트리 해시 계산이 실패하는 경우 등)
  // 파일을 쓰지 못하면 쓰지 않을 뿐이고, 검사 결과는 그대로다
  if (useCache && ok && !testSkipped && !judgeChanged) {
    try {
      if (cacheKey(info, cfg, base, opts.only) === key) {
        mkdirSync(cacheDir, { recursive: true });
        // 쓰다가 끊겨 일부만 남아도 표시와 달라 캐시 미스가 되고, 다음에 통과한 실행이 덮어쓴다
        writeFileSync(path.join(cacheDir, `${key}.json`), cacheMark(key));
      }
    } catch {
      // 캐시에 남기지 않는다
    }
  }
  if (!opts.quiet)
    process.stdout.write(ok ? 'check: 통과\n' : 'check: 실패 — 위 항목의 고치는 법을 따르라\n');
  const tested = ok && results.some((r) => r.name === 'test' && !r.skipped);
  if (tested && opts.ci && (opts.env ?? process.env).GITHUB_ACTIONS === 'true')
    process.stdout.write(
      `::notice title=${TESTED_TITLE}::${testedMark(git(['rev-parse', 'HEAD^{tree}'], root), base)}\n`,
    );
  return result;
}
