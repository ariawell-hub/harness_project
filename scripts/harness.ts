// 하네스 CLI 진입점. 정규 호출: node scripts/harness.ts <명령> [옵션]
// 모든 명령은 비대화식이고, 종료 코드로 성공·실패를 알린다(6절).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  STANDARD_COMMANDS,
  loadConfig,
  type HarnessConfig,
  type StandardName,
} from './lib/config.ts';
import { defaultBase, git, repoInfo } from './lib/git.ts';
import { formatProblem, log } from './lib/util.ts';
import { adopt } from './adopt/apply.ts';
import { gatesOutput, readDismissRule, runGates, selfTestNeeded } from './ci/gates.ts';
import { planCarry } from './ci/binding.ts';
import { scanClaudeRun } from './ci/claude-scan.ts';
import {
  diffAuth,
  restoreAuth,
  sealAuth,
  snapshotAuth,
  writeCodexConfig,
  type AuthSnapshot,
} from './ci/codex-auth.ts';
import {
  authTokenValues,
  codexOutputSchema,
  isUnavailableValue,
  scanCodexRun,
} from './ci/codex-scan.ts';
import { githubGet, githubGraphql, resolvePr } from './ci/pr.ts';
import { RevertError, actRevert, parseRevertAction, planRevert } from './ci/revert.ts';
import { compareRequiredChecks, toRequiredChecks } from './ci/protection.ts';
import { parseReviews } from './gates/risk-gate.ts';
import { listAcceptComments, readRoundLedger } from './ci/accept-load.ts';
import {
  REVIEWERS,
  ledgerData,
  newEntryStatus,
  parseLedgerData,
  type Ledger,
  type Reviewer,
} from './ci/ledger.ts';
import {
  githubLedgerApi,
  listComments,
  loadLedger,
  recordCiFailure,
  recordLedger,
} from './ci/ledger-store.ts';
import { planHashes, planMode } from './ci/plan-hash.ts';
import { PLAN_HASH_RE, recordedContexts } from './ci/results.ts';
import {
  parseRebuttalData,
  rebuttalData,
  writeRebuttalInput,
  type Rebuttal,
} from './ci/rebuttal.ts';
import {
  githubStatusPoster,
  oneLine,
  recordReview,
  recordStatuses,
  reviewLogLines,
} from './ci/record.ts';
import { parseReproResults, reproOutputValue, reproResultsData, runRepro } from './ci/repro.ts';
import { targetCheckOf } from './ci/revert-evidence.ts';
import { sameTree } from './ci/same-tree.ts';
import { decodeSelfTest } from './ci/selftest-result.ts';
import {
  encodeRoundChanged,
  parseRoundChanged,
  pinnedPrompt,
  promptFiles,
  writeRoundInput,
} from './ci/review-round.ts';
import { validateVerdict, type Verdict } from './ci/verdict.ts';
import { writeReviewInput } from './ci/review-input.ts';
import { planLevel, planReview } from './ci/review-plan.ts';
import { runChangesCollect } from './commands/changes.ts';
import { CHECK_STEPS, runCheck, type CheckStep } from './commands/check.ts';
import { init } from './commands/init.ts';
import { runActionsCost } from './commands/actions-cost.ts';
import { runMetrics } from './commands/metrics.ts';
import { formatOps, opsCheck } from './commands/ops-check.ts';
import { describeFailure, runStandard } from './commands/standard.ts';
import { describeExcluded, describeTask, start } from './commands/start.ts';
import { MAX_TIMEOUT_MIN, parseTimeoutMin, preReview } from './commands/pre-review.ts';
import { prReady } from './commands/pr-ready.ts';
import { prState } from './commands/pr-state.ts';
import { updateTurn } from './commands/update-turn.ts';
import { TaskError, claimHeartbeat, completeStep, newTask } from './commands/task.ts';
import { bypassScan } from './gates/bypass-scan.ts';
import { conflictMarkers } from './gates/conflict-markers.ts';
import { CODEOWNERS_FILE, codeownersProblems, codeownersText } from './gates/codeowners.ts';
import { revertCheck, revertTarget, type RevertCheck } from './gates/revert-check.ts';
import { docLintGate, printDocLint } from './gates/doc-lint.ts';
import { planGate, type PlanG1 } from './gates/plan-gate.ts';
import { secretScan } from './gates/secret-scan.ts';
import { testEffect } from './gates/test-effect.ts';
import { getGitHub, runIdOf } from './lib/github.ts';
import { pickNext } from './runner/next.ts';
import { NO_LOCAL_RUN, runRunner } from './runner/run.ts';
import { runWorkers, workerNames } from './runner/workers.ts';
import { formatLive, LiveLaunchError, runLive } from './selftest/live.ts';
import { formatSelfTest, runSelfTest, type SelfTestStats } from './selftest/run.ts';

const HELP = `하네스 명령 (node scripts/harness.ts <명령>)

표준 명령(6절): setup | fmt [--check] | lint | test | build | dev | verify | check
  check [--ci] [--no-cache] [--base <sha>] [--only fmt,lint,...]

작업:
  start [--worker <이름>]                 세션 시작 절차(needs-human → 정리 → 다음 할 일)
  next [--worker <이름>] [--json]          다음 할 일만 출력
  new-task --issue <N> --slug <이름> [--type feat] [--size small|medium|large] [--risk low|normal|high]
           [--owner <이름>] [--title <제목>] [--no-claim] [--no-setup] [--no-github]
  new-task --plan <계획 id> --step <N>     다음 step의 브랜치·worktree
  complete-step                            계획 전용 커밋(현재 worktree의 step 완료 처리)
  pr-ready [--undo]                        승인 요청 전 조건 확인 뒤 PR 초안 해제(--undo: 초안으로 되돌림)
                                           ci.reviewMode가 local이면 check와 로컬 판정의 증거도 확인하고 증거를 PR 댓글로 게시한다
  pre-review --worktree <경로> [--reviewer claude|codex] [--timeout-min <분>] [--probe-only]
                                           main 체크아웃에서: push 전에 그 worktree HEAD를 CI와 같은 판정으로 로컬에서 먼저
                                           본다(0 차단 지적 없음, 1 있음, 2 판정 못 함, 절차서 5절). 설정 ci.reviewMode가 ci면
                                           참고이고, local이면 로컬 원장에 남아 병합 판단에 쓰인다
  pr-state [--pr <번호>]                   PR의 필수 체크를 출처와 함께 보이고 분류한다(읽기만. 번호가 없으면 현재 브랜치의 PR)
  update-turn [--release | --status]       뒤처진 PR의 갱신 차례를 잡는다(worktree 안, 절차서 5절. --release: 푼다,
                                           --status: 지금 차례만 본다)
  claim-heartbeat --issue <N>              선점 생존 확인
  changes-collect                          변경 조각(docs/harness/changes/)을 CHANGELOG "다음 버전 (미배포)"와 설계서
                                           변경 이력으로 옮기고 조각을 지운다(모으기 PR, 절차서 5절). git은 읽기만 쓴다
  run [--worker <이름> | --prefix runner] [--tool claude|codex] [--once] [--max-iterations N] [--no-wait]
                                           runner. --worker(또는 HARNESS_WORKER)가 없으면 limits.workers만큼
                                           작업자 프로세스(<접두어>-1, <접두어>-2 …)를 띄운다

게이트:
  plan-gate [--repo <dir>] [--config-root <dir>] [--base <sha>] [--head-ref <브랜치>] [--mode pr|plan]
  doc-lint | bypass-scan [--ci] [--base <sha>] | secret-scan [--ci] [--base <sha>]
  test-effect [--ci] [--base <sha>]         R5: 추가·수정한 테스트 파일이 변경 전 코드에서 실패하는가(설정 testEffect)
  self-test [--harness <폴더>] [--only <id,id>] [--out <파일>] [--head-sha <sha>] [--jobs <N>]
                                           하네스 자체 테스트(12.4절): 대상 하네스(기본: 이 리포)를 임시 샘플 리포에 적용해
                                           시나리오(scripts/selftest/scenarios/)를 돌린다. 하나라도 어긋나면 종료 코드 1.
                                           --jobs: 동시에 돌리는 시나리오 수(기본: 코어 수). 나란히 돌 때 실패한
                                           시나리오는 혼자 한 번 더 돌린다
  self-test --live [--harness <폴더>] [--runs <N>] [--only <id,id>] [--out <파일>]
                                           실제 세션 시나리오(scripts/selftest/live/): 대상 하네스 설정의 agents.claude로
                                           시나리오마다 N번(기본 3) 세션을 띄워 통과 수를 낸다. 구독 인증이 필요하다.
                                           통과율로는 실패시키지 않는다. 세션을 한 번도 띄우지 못했을 때만 종료 코드 1

CI(gates 워크플로, 10.4절):
  ci-pr --event <이벤트 JSON> --body-out <파일>
                                           판정할 PR을 정해 $GITHUB_OUTPUT에 쓴다(이벤트 이름·리포·토큰은 환경 변수)
  gates --repo <pr> --config-root <base> --base <sha> --head-ref <브랜치> --out <파일> [--summary <파일>]
        [--reviews <리뷰 API JSON>] [--pr-body <본문 파일>] [--pr-number <N>]
                                           기계 판정 결과 파일(판정 job, 비밀 없음)
                                           PR 번호를 주면 plan-gate가 원장의 계획 승인을 읽는다(G1, 읽기 토큰은 GH_TOKEN)
                                           브랜치가 revert/<SHA>면 그 커밋의 main check 결론을 읽어 revert-check를 판정한다
                                           (10.3절. GITHUB_REPOSITORY, GH_TOKEN의 checks: read)
                                           GITHUB_OUTPUT이 있으면 selftest=<true|false>를 쓴다(설명 문서가 아닌 보호 경로를 바꿨는가)
  record-status --results <파일> --head-sha <sha> --repo-slug <owner/name> --target-url <url> [--config-root <dir>]
        [--selftest-needed <true|false>]
                                           결과 검사 뒤 커밋 상태 기록(기록 job, 토큰은 GH_TOKEN)
                                           --selftest-needed가 false가 아니면 자체 테스트 보고서(환경 변수
                                           SELFTEST_B64, base64)를 harness-guard에 합친다. 없거나 깨졌으면 error

  record-review --context <review/claude|review/codex> --needed <true|false> --verdict <파일>
                --head-sha <sha> --repo-slug <owner/name> --target-url <url> [--patch <id>] [--carried-from <sha>]
                [--pr-number <N> --config-root <base> --prompt-base <sha> --round-changed <base64 JSON>]
                [--repro-results <base64 JSON>] [--mode <plan|code> --plan-hash <해시>] [--unavailable <값>]
                                           검증자 판정 검사 뒤 review/* 기록(스캔할 비밀은 SCAN_SECRETS에 줄 단위)
                                           판정이 없고 --unavailable이 한도 값이면 설명에 사용 한도와 풀리는 시각을 적는다(error 그대로)
                                           PR 번호를 주면 지적 원장 댓글을 고치고 review-ledger도 기록한다(토큰은 LEDGER_TOKEN)
                                           mode가 plan이면 review/*가 success일 때 원장에 계획 승인을 남긴다(G1)
  review-plan --repo <pr> --config-root <base> --base <sha> --head-ref <브랜치> [--pr-number <N>] [--base-sha <sha>]
              [--reviewer <claude|codex>] [--ledger <base64 JSON>] [--rebuttals <base64 JSON>]
                                           위험도와 필요한 검증자를 $GITHUB_OUTPUT에 쓰고 검증 입력(pr/.harness-review/)을 만든다
                                           revert-check가 확인한 revert/<SHA> PR은 검증자를 돌리지 않는다(10.3절)
                                           mode(plan: PR이 계획 폴더만 바꿨다 | code)와 plan_hash(계획 핵심 섹션 해시)도 낸다(G1)
                                           PR 번호와 base SHA를 주면 승인 이어받기(patch, carry_claude, carry_codex)도 판정한다(10.3절)
                                           검증자와 PR 번호(원장을 API로 읽고 ledger 출력) 또는 --ledger(받은 원장)를 주면
                                           원장·라운드 입력을 쓰고 round, prompt_base, round_changed를 낸다(10.2절)
  repro --verdict <verdict.json> --repo <pr> --config-root <base>
                                           판정의 재현 테스트를 PR 체크아웃에 붙여 실행하고 results를 $GITHUB_OUTPUT에 쓴다(재현 job)
  review-prompt --base-dir <base> --files <a.md,b.md> --out <파일> [--prompt-base <sha>] [--mode <plan|code>]
                                           검증 프롬프트를 이어 붙인다. 프롬프트 버전이 있으면 그 커밋의 파일을 쓴다(10.2절 (2))
                                           mode가 plan이면 계획 검증 프롬프트(prompt-plan.md)를 첫 파일 뒤에 붙인다
  same-tree                                main push에서 전체 check를 생략해도 되는지(같은 트리를 PR의 check가 test까지 통과했는가)
                                           $GITHUB_OUTPUT에 skip=<true|false>를 쓴다. 확인하지 못하면 false다(읽기만)
  revert-plan --event <이벤트 JSON>        main check 실패(workflow_run) 뒤 할 일을 정해 $GITHUB_OUTPUT에 action·data를 쓴다(읽기만, 10.3절)
  revert-act --data <base64 JSON> --run-url <url>
                                           정한 일을 한다: 실패한 job 재실행 | revert/<SHA> PR·자동 병합·Issue 재오픈 | 에스컬레이션
                                           (revert environment의 봇 토큰은 GH_TOKEN. main에 직접 push하지 않는다)
  ledger-ci-failure --config-root <base> --pr-number <N> --head-sha <sha> --repo-slug <owner/name> --run-url <url> --prompt-base <sha>
                                           check 실패를 지적 원장에 남긴다(토큰은 LEDGER_TOKEN)
  claude-scan --log <stream-json> --pr <pr 폴더> --model <요청한 모델> --out <verdict.json>
                                           Claude 실행 기록 유출 검사. 문제가 없을 때만 판정을 쓴다(비밀은 SCAN_SECRETS)
  codex-auth restore --home <CODEX_HOME>   시크릿(CODEX_AUTH_JSON) → auth.json(0600). 값은 출력하지 않는다
  codex-auth snapshot --auth <auth.json> --out <파일> | diff --snap <파일> --auth <auth.json>
  codex-auth config --home <CODEX_HOME> --pr <pr 폴더> --deny <폴더:폴더:…>   판정용 config.toml(권한 프로필)
  codex-auth seal --auth <auth.json> --sodium-dir <폴더>   공개키(PUBKEY)로 봉인해 $GITHUB_OUTPUT에 sealed=
  codex-schema --out <파일>                 codex exec --output-schema용 스키마
  codex-scan --events <jsonl> --last <파일> --stderr <파일> --pr <pr 폴더> --auth <auth.json> --out <verdict.json>
             [--unavailable-out <파일>]
                                           Codex 실행 기록 유출 검사(실행 전 시크릿은 SCAN_AUTH_JSON)
                                           마지막 turn.failed가 사용 한도면 --unavailable-out 파일에 값 한 줄
                                           (usage-limit 또는 usage-limit@YYYY-MM-DDTHH:MMZ)을 쓴다. 종료 코드는 그대로 1
  codex-unavailable --file <파일>          그 파일의 한도 값을 형식 검사해 $GITHUB_OUTPUT에 unavailable=를 쓴다.
                                           형식이 아니거나 파일이 없으면 쓰지 않는다. 종료 코드는 언제나 0(Issue #223)
  required-checks                          main 필수 체크의 등록·출처를 설정(ci.requiredChecks)과 비교(읽기만)
  codeowners [--write]                     .github/CODEOWNERS를 protectedPaths에서 만든 내용과 비교(다르면 종료 코드 1).
                                           --write는 파일을 다시 만든다(손으로 고치지 않는다, 10.4절)
  ops-check                                운영 전환 체크리스트 1~3(10.4절)을 읽기만으로 확인한다: 필수 체크 등록·출처,
                                           CODEOWNERS, 이 머신 봇 토큰의 workflow 권한. 모두 맞을 때만 종료 코드 0
  metrics [--since <날짜>] [--until <날짜>]
                                           지표(17.2절)를 집계해 출력한다. 기간은 UTC 날짜(YYYY-MM-DD, 양끝 포함, 기본 최근 7일).
                                           파일을 쓰지 않는다. 출력을 docs/QUALITY_SCORE.md의 집계 결과 구간에 붙여 넣는다
                                           --self-test-report <파일>: self-test --out이 쓴 보고서로 자체 테스트 통과율을 낸다
  actions-cost [--since <날짜>] [--until <날짜>] [--save <파일>] | --from <파일>
                                           Actions 실행 기록에서 비공개 리포였다면 청구됐을 분과 금액을 계산해 출력한다(읽기만).
                                           기간은 UTC 날짜(YYYY-MM-DD, 양끝 포함, 기본 최근 7일). --save: 읽은 기록을 보존 기록(.jsonl)으로
                                           남긴다(있는 파일은 덮어쓰지 않는다). --from: GitHub 대신 보존 기록으로 계산한다

설정:
  init --profile core|web [--repo <폴더>] [--dry-run] [--owner <제작자 계정>] [--bot <봇 계정>] [--review-mode ci|local]
                                           프로파일을 설정에 적용하고 템플릿을 복사한 뒤 남은 수동 작업을 안내한다.
                                           --repo: 적용할 리포(기본: 명령을 실행한 리포). 프로파일은 그 리포의 profiles/에서 읽는다.
                                           --dry-run: 파일을 쓰지 않고 바뀔 설정 항목·복사될 템플릿·안내만 출력한다.
                                           설정의 내용이 그대로면 설정 파일을 다시 쓰지 않는다
  adopt --repo <대상 폴더> [--owner <제작자 계정>] [--bot <봇 계정>] [--dry-run]
                                           기존 프로젝트에 하네스를 들인다. 이 리포 HEAD의 하네스 파일을 복사·병합하고 설정을 만든다.
                                           대상의 작업 트리가 깨끗해야 하고, 이미 있는 파일은 덮어쓰지 않는다(대상의 git 상태는 바꾸지 않는다).
                                           남은 사람 할 일은 출력하고 대상의 docs/harness-setup.md에 적는다. Claude Code에서는 /harness 스킬로 부른다.
                                           --dry-run: 파일을 쓰지 않고 분석 결과·파일별 할 일·사람 할 일만 출력한다
`;

type OptionKind = 'string' | 'boolean';

/**
 * 유출 검사를 통과한 판정에 재현 테스트가 있는지를 job 출력(repro=true|false)으로 낸다(10.2절 (3), Issue #143).
 * 재현 job은 이 값이 false가 아니면 돈다. GITHUB_OUTPUT이 없으면(로컬) 쓰지 않는다
 */
function writeReproOutput(verdict: unknown): void {
  const output = process.env.GITHUB_OUTPUT;
  if (output) appendFileSync(output, `repro=${reproOutputValue(verdict)}\n`);
}

/**
 * main의 설정이 정한 판정 방식(ci.reviewMode, ADR-0010). 설정 위치를 주지 않으면 이 스크립트가 있는 체크아웃의 설정을
 * 본다(기록 job의 스크립트는 main의 것이다). 설정을 읽지 못하면 null이다
 */
function reviewModeOf(
  configRoot = path.join(import.meta.dirname, '..'),
): HarnessConfig['ci']['reviewMode'] | null {
  try {
    return loadConfig(path.resolve(configRoot)).ci.reviewMode;
  } catch {
    return null;
  }
}

/**
 * 판정 워크플로의 기록 명령이 쓰지 않고 끝낼 종료 코드. 쓰는 방식(ci)이면 null이다. 방식을 모르면 실패한다: local에서
 * gates가 막은 상태를 덮어쓸 수 있다
 */
function skipRecord(command: string, configRoot: string | undefined): 0 | 1 | null {
  const mode = reviewModeOf(configRoot);
  if (mode === 'ci') return null;
  log(
    mode === 'local'
      ? `${command}: 로컬 판정 방식이다. review/*와 review-ledger는 gates가 증거로 쓴다(ADR-0010)`
      : `${command}: 설정을 읽지 못해 판정 방식을 알 수 없어 쓰지 않는다`,
  );
  return mode === 'local' ? 0 : 1;
}

/**
 * `--` 앞 인자를 훑어 도움말 요청과 모르는 옵션을 찾는다(TD-17).
 * parseArgs가 strict: false라 모르는 플래그를 조용히 무시해서, `run --help`가 runner를 실제로 시작했다.
 * 문자열 옵션의 값 자리(`--title -h`)는 건너뛴다.
 */
function scanArgs(
  args: string[],
  options: Record<string, { type: OptionKind }>,
): { help: boolean; unknown: string[] } {
  const unknown: string[] = [];
  let help = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      help = true;
      continue;
    }
    if (!a.startsWith('--') || a === '--') continue;
    const name = a.slice(2).split('=')[0];
    const def = options[name];
    if (!def) unknown.push(`--${name}`);
    else if (def.type === 'string' && !a.includes('=')) i++;
  }
  return { help, unknown };
}

const OPTIONS: Record<string, { type: OptionKind }> = {
  check: { type: 'boolean' },
  ci: { type: 'boolean' },
  'no-cache': { type: 'boolean' },
  undo: { type: 'boolean' },
  'probe-only': { type: 'boolean' },
  worktree: { type: 'string' },
  'timeout-min': { type: 'string' },
  write: { type: 'boolean' },
  live: { type: 'boolean' },
  runs: { type: 'string' },
  jobs: { type: 'string' },
  base: { type: 'string' },
  only: { type: 'string' },
  harness: { type: 'string' },
  repo: { type: 'string' },
  'dry-run': { type: 'boolean' },
  'config-root': { type: 'string' },
  'head-ref': { type: 'string' },
  'head-sha': { type: 'string' },
  out: { type: 'string' },
  summary: { type: 'string' },
  results: { type: 'string' },
  context: { type: 'string' },
  needed: { type: 'string' },
  'selftest-needed': { type: 'string' },
  verdict: { type: 'string' },
  reviews: { type: 'string' },
  'pr-body': { type: 'string' },
  event: { type: 'string' },
  'body-out': { type: 'string' },
  log: { type: 'string' },
  'pr-number': { type: 'string' },
  'base-sha': { type: 'string' },
  patch: { type: 'string' },
  'carried-from': { type: 'string' },
  reviewer: { type: 'string' },
  'prompt-base': { type: 'string' },
  'round-changed': { type: 'string' },
  'base-dir': { type: 'string' },
  files: { type: 'string' },
  'run-url': { type: 'string' },
  data: { type: 'string' },
  ledger: { type: 'string' },
  rebuttals: { type: 'string' },
  'repro-results': { type: 'string' },
  'plan-hash': { type: 'string' },
  home: { type: 'string' },
  auth: { type: 'string' },
  snap: { type: 'string' },
  deny: { type: 'string' },
  'sodium-dir': { type: 'string' },
  events: { type: 'string' },
  'unavailable-out': { type: 'string' },
  unavailable: { type: 'string' },
  file: { type: 'string' },
  last: { type: 'string' },
  stderr: { type: 'string' },
  pr: { type: 'string' },
  'repo-slug': { type: 'string' },
  'target-url': { type: 'string' },
  mode: { type: 'string' },
  model: { type: 'string' },
  issue: { type: 'string' },
  slug: { type: 'string' },
  type: { type: 'string' },
  size: { type: 'string' },
  risk: { type: 'string' },
  owner: { type: 'string' },
  author: { type: 'string' },
  title: { type: 'string' },
  date: { type: 'string' },
  plan: { type: 'string' },
  step: { type: 'string' },
  'no-claim': { type: 'boolean' },
  'no-setup': { type: 'boolean' },
  'no-github': { type: 'boolean' },
  release: { type: 'boolean' },
  status: { type: 'boolean' },
  worker: { type: 'string' },
  prefix: { type: 'string' },
  tool: { type: 'string' },
  once: { type: 'boolean' },
  'max-iterations': { type: 'string' },
  'no-wait': { type: 'boolean' },
  json: { type: 'boolean' },
  since: { type: 'string' },
  until: { type: 'string' },
  'self-test-report': { type: 'string' },
  save: { type: 'string' },
  from: { type: 'string' },
  profile: { type: 'string' },
  'review-mode': { type: 'string' },
  bot: { type: 'string' },
};

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    log(HELP);
    return 0;
  }
  const dd = rest.indexOf('--');
  const extra = dd >= 0 ? rest.slice(dd + 1) : [];
  const args = dd >= 0 ? rest.slice(0, dd) : rest;
  const scan = scanArgs(args, OPTIONS);
  if (scan.help) {
    log(HELP);
    return 0;
  }
  if (scan.unknown.length) {
    process.stderr.write(`알 수 없는 옵션: ${scan.unknown.join(', ')}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals, tokens } = parseArgs({
    args,
    allowPositionals: true,
    strict: false,
    options: OPTIONS,
    tokens: true,
  });
  const str = (k: string) => (typeof values[k] === 'string' ? (values[k] as string) : undefined);
  const flag = (k: string) => values[k] === true;
  const cwd = process.cwd();
  const worker = str('worker') ?? process.env.HARNESS_WORKER ?? 'session';
  // 옵션 표는 모든 명령이 함께 쓴다. --dry-run을 읽지 않는 명령이 조용히 받아 실제로 실행하지 않게 막는다.
  // 값을 붙인 꼴(--dry-run=false)도 받지 않는다: 불리언으로 읽히지 않아 실제로 쓰게 된다.
  // 파서가 옵션으로 읽은 토큰을 모두 본다: 같은 옵션을 거듭 주면 마지막 값만 남아, 남은 값만 봐서는 앞의 것을 놓친다
  const dryTokens = tokens.filter((t) => t.kind === 'option' && t.name === 'dry-run');
  if (dryTokens.length && cmd !== 'init' && cmd !== 'adopt') {
    process.stderr.write(`--dry-run은 init·adopt에서만 쓴다(${cmd}은 받지 않는다)\n`);
    return 2;
  }
  if (dryTokens.some((t) => t.kind === 'option' && t.value !== undefined)) {
    process.stderr.write('--dry-run은 값을 받지 않는다\n');
    return 2;
  }
  const reviewMode = values['review-mode'];
  if (reviewMode !== undefined) {
    if (cmd !== 'init') {
      process.stderr.write(`--review-mode는 init에서만 쓴다(${cmd}은 받지 않는다)\n`);
      return 2;
    }
    if (reviewMode !== 'ci' && reviewMode !== 'local') {
      process.stderr.write('--review-mode는 ci나 local이다\n');
      return 2;
    }
  }

  if ((STANDARD_COMMANDS as string[]).includes(cmd)) {
    const info = repoInfo(cwd);
    const cfg = loadConfig(info.root);
    const name = cmd as StandardName;
    const r = await runStandard(name, info.root, cfg, {
      checkMode: name === 'fmt' && flag('check'),
      stream: true,
      extraArgs: extra,
    });
    if (r.notApplicable) {
      log(`${name}: 프로파일 ${cfg.profile}에는 해당 없음`);
      return 0;
    }
    if (!r.ok) process.stderr.write(describeFailure(r, cfg.commands[name]?.timeoutSec) + '\n');
    return r.ok ? 0 : r.result?.code || 1;
  }

  switch (cmd) {
    case 'check': {
      const info = repoInfo(cwd);
      const cfg = loadConfig(info.root);
      const only = str('only')
        ?.split(',')
        .filter((s): s is CheckStep => (CHECK_STEPS as readonly string[]).includes(s));
      const r = await runCheck(info, cfg, {
        ci: flag('ci'),
        noCache: flag('no-cache'),
        base: str('base'),
        only,
      });
      return r.ok ? 0 : 1;
    }
    case 'doc-lint': {
      const info = repoInfo(cwd);
      const r = docLintGate(info.root, loadConfig(info.root));
      printDocLint(r);
      log(
        r.errors.length
          ? `doc-lint: 오류 ${r.errors.length}건`
          : `doc-lint: 통과(경고 ${r.warnings.length}건)`,
      );
      return r.errors.length ? 1 : 0;
    }
    case 'bypass-scan':
    case 'secret-scan': {
      const info = repoInfo(cwd);
      const cfg = loadConfig(info.root);
      const base =
        str('base') ?? defaultBase(info.root, cfg.github.remote, cfg.github.defaultBranch);
      const list =
        cmd === 'bypass-scan'
          ? [
              ...bypassScan(info.root, cfg, { base, committedOnly: flag('ci') }),
              ...conflictMarkers(info.root),
            ]
          : secretScan(info.root, { base, committedOnly: flag('ci') });
      for (const p of list) process.stderr.write(formatProblem(p) + '\n');
      log(list.length ? `${cmd}: ${list.length}건` : `${cmd}: 통과`);
      return list.length ? 1 : 0;
    }
    case 'test-effect': {
      const info = repoInfo(cwd);
      const cfg = loadConfig(info.root);
      const base =
        str('base') ?? defaultBase(info.root, cfg.github.remote, cfg.github.defaultBranch);
      const r = await testEffect(info.root, cfg, { base, committedOnly: flag('ci') });
      if (r.skipped) {
        log(
          `test-effect: 해당 없음(${cfg.testEffect ? '비교 대상(base) 없음' : '설정 testEffect 없음'})`,
        );
        return 0;
      }
      for (const i of r.items) log(`${i.file}: ${i.outcome}(${i.detail})`);
      for (const p of r.problems) process.stderr.write(formatProblem(p) + '\n');
      for (const n of r.notes) log(`참고: ${n}`);
      const count = r.problems.length;
      log(count ? `test-effect: ${count}건` : 'test-effect: 통과');
      return count ? 1 : 0;
    }
    case 'plan-gate': {
      const root = path.resolve(str('repo') ?? repoInfo(cwd).root);
      const cfg = loadConfig(path.resolve(str('config-root') ?? root));
      const branch = str('head-ref') ?? repoInfo(root).branch;
      const base = str('base') ?? defaultBase(root, cfg.github.remote, cfg.github.defaultBranch);
      const mode = str('mode') === 'plan' ? 'plan' : 'pr';
      // G1: 로컬에서는 원장을 보지 않는다. 해시만 넘겨 "CI에서 계획 승인이 필요한가"를 알린다
      let g1: PlanG1 | undefined;
      try {
        const h = base ? planHashes(root, base, branch) : null;
        if (h) g1 = { ...h, reviewers: REVIEWERS };
      } catch {
        // 계획이 깨졌으면 plan-gate의 다른 검사가 알린다
      }
      const r = planGate({ root, base, branch, mode, cfg, g1 });
      for (const n of r.notes) log(`참고: ${n}`);
      for (const p of r.problems) process.stderr.write(formatProblem(p) + '\n');
      log(
        r.problems.length
          ? `plan-gate: 실패 ${r.problems.length}건 (${branch})`
          : `plan-gate: 통과 (${branch}, ${r.plan?.file})`,
      );
      return r.problems.length ? 1 : 0;
    }
    case 'pr-state': {
      const n = str('pr');
      if (n !== undefined && !/^[1-9]\d*$/.test(n)) {
        process.stderr.write('pr-state: --pr에는 PR 번호를 준다\n');
        return 2;
      }
      return prState(cwd, n === undefined ? null : Number(n));
    }
    case 'required-checks': {
      const info = repoInfo(cwd);
      // 다른 명령처럼 현재 작업 트리의 설정을 쓴다(읽기 전용 확인 도구)
      const cfg = loadConfig(info.root);
      const actual = toRequiredChecks(getGitHub(info.root).branchInfo(cfg.github.defaultBranch));
      const r = compareRequiredChecks(actual, cfg.ci);
      for (const l of r.lines) log(l);
      log(
        r.ok
          ? 'required-checks: 통과'
          : 'required-checks: 실패 — 등록은 제작자가 리포 설정에서 한다(0.2절). 봇은 바꾸지 않는다(R20)',
      );
      return r.ok ? 0 : 1;
    }
    case 'record-review': {
      const skip = skipRecord('record-review', str('config-root'));
      if (skip !== null) return skip;
      const token = process.env.GH_TOKEN ?? '';
      if (!token) {
        process.stderr.write('record-review: 환경 변수 GH_TOKEN(검증 App 토큰)이 없다\n');
        return 2;
      }
      const needed = str('needed');
      if (needed !== 'true' && needed !== 'false') {
        process.stderr.write('record-review: --needed true|false가 필요하다\n');
        return 2;
      }
      const file = str('verdict');
      const headSha = str('head-sha') ?? '';
      const repo = str('repo-slug') ?? '';
      const targetUrl = str('target-url') ?? '';
      let seen: Verdict | null = null;
      // 라운드 전달 값(Issue #262·#267): 판정 워크플로만 PR 번호와 함께 준다. 범위 밖 파일은 review/*와 원장 모두에 쓴다.
      // 계획 전용 판정(G1, --mode plan)은 범위 밖으로 미루지 않는다: 미루면 수정 요청이 계획 승인이 된다(계획 검증 F5)
      const round =
        str('pr-number') !== undefined
          ? parseRoundChanged(str('round-changed') ?? '')
          : { changed: null, outside: [], round: null };
      const planOnlyRecord = str('mode') === 'plan';
      const outsideFiles = planOnlyRecord ? [] : round.outside;
      // 계획 전용 판정은 지금 규칙 그대로다: 동결 검사에는 나누기 전 목록을 쓴다(빼면 그 파일의 P1이 동결된다, 계획 검증 F6)
      const changedFiles =
        planOnlyRecord && round.changed ? [...round.changed, ...round.outside] : round.changed;
      const p = await recordReview({
        context: str('context') ?? '',
        needed: needed === 'true',
        raw: file && existsSync(file) ? readFileSync(file, 'utf8') : null,
        secrets: (process.env.SCAN_SECRETS ?? '').split('\n').filter(Boolean),
        headSha,
        repo,
        post: githubStatusPoster({
          token,
          repo,
          sha: headSha,
          targetUrl,
          apiUrl: process.env.GITHUB_API_URL,
        }),
        patch: str('patch') || undefined,
        carriedFrom: str('carried-from') || undefined,
        // 판정 job의 사용 한도 값(Issue #223). 판정이 없을 때만 보고 형식 검사는 recordReview가 한다
        unavailable: str('unavailable'),
        // 형식 검사와 시크릿 스캔을 통과한 판정만 온다. 원장에는 위치와 제목만 남으므로 근거·제안은 이 로그에서 본다(10.1절)
        onVerdict: (v) => {
          seen = v;
          for (const line of reviewLogLines(v)) log(line);
        },
        // 검증자 상태(Issue #267): 구현 판정은 원장이 미루는 새 P1(범위 밖, 동결, 근거 없음)만 있으면 통과다. 원장과 같은
        // 등록 규칙(newEntryStatus)을 쓴다. 계획 전용 판정은 미루지 않는다. 라운드 수나 바뀐 파일 목록을 모르면 1라운드로
        // 본다(동결로 통과시키지 않는다: 목록을 모르면 원장은 새 P1을 모두 동결하지만, 바뀐 파일의 P1까지 섞인다. 판정 F1)
        deferred: planOnlyRecord
          ? undefined
          : (f, i, v) => {
              const repro = parseReproResults(str('repro-results') ?? '', v.findings.length);
              const result = repro?.find((x) => x.index === i)?.result ?? '';
              return (
                newEntryStatus(f, {
                  round: round.round !== null && changedFiles !== null ? round.round : 1,
                  changed: new Set(changedFiles ?? []),
                  outside: new Set(outsideFiles),
                  repro: result,
                }).status === 'deferred'
              );
            },
      });
      log(`record-review: ${p.context} = ${p.state} — ${p.description}`);
      // 지적 원장(10.2절 (4)). 판정 워크플로만 PR 번호를 준다. 원장 실패는 review-ledger = error로 남고 이 job은 실패시키지 않는다
      if (str('pr-number') !== undefined) {
        // 기록 job은 scripts와 설정 파일만 체크아웃한다. 설정 위치는 --config-root로 받는다
        const cfg = loadConfig(path.resolve(str('config-root') ?? '.'));
        const ledgerToken = process.env.LEDGER_TOKEN ?? '';
        const changed = changedFiles;
        // 재현 job 결과(10.2절 (3)). PR 코드가 만든 값이라 순번과 값만 받는다. 형식이 다르면 없는 것으로 본다
        const v = seen as Verdict | null;
        const outcomes = v ? parseReproResults(str('repro-results') ?? '', v.findings.length) : [];
        if (outcomes === null) log('record-review: 재현 결과 형식이 달라 쓰지 않는다');
        const reproMap = new Map((outcomes ?? []).map((x) => [x.index, x.result] as const));
        for (const x of outcomes ?? [])
          log(`record-review: 재현 findings[${x.index}] = ${x.result}`);
        // 계획 승인(G1): plan job이 "PR이 계획 폴더만 바꿨다"고 판정한 head에서만 남긴다. 코드가 섞인 판정은 남기지 않는다
        const planHashArg = str('plan-hash') ?? '';
        const isPlan = str('mode') === 'plan';
        if (isPlan && !PLAN_HASH_RE.test(planHashArg))
          log('record-review: 계획 해시 형식이 달라 계획 승인을 기록하지 않는다');
        const plan =
          isPlan && PLAN_HASH_RE.test(planHashArg)
            ? {
                hash: planHashArg,
                approved: p.state === 'success' ? true : p.state === 'failure' ? false : null,
              }
            : undefined;
        if (plan)
          log(
            `record-review: 계획 검증(G1) 해시 ${plan.hash.slice(0, 12)} — ${p.context} ${plan.approved === null ? '판정 없음' : plan.approved ? '승인' : '승인 아님'}`,
          );
        const l = await recordLedger({
          reviewer: (p.context.split('/')[1] ?? '') as Reviewer,
          verdict: seen,
          headSha,
          repo,
          number: Number(str('pr-number')),
          recorderBot: cfg.ci.recorderBot ?? '',
          // 제작자 승인(10.2절 (4) accepted): 지적 ID, 댓글 id, 고정된 이유만 로그에 낸다(댓글 본문은 내지 않는다)
          owner: cfg.github.owner,
          onAccepts: (a) => {
            for (const x of a.applied)
              log(`record-review: 제작자 승인 ${x.id}(댓글 ${x.commentId})`);
            for (const x of a.ignored)
              log(`record-review: 제작자 승인 무시 ${x.id}(댓글 ${x.commentId}): ${x.reason}`);
            for (const id of a.reopened) log(`record-review: 제작자 승인 철회 ${id}`);
          },
          promptBase: str('prompt-base') ?? '',
          changedSinceLastRound: changed,
          outsideSinceLastRound: outsideFiles,
          repro: reproMap,
          plan,
          // 구현 대기(Issue #212): --mode가 plan일 때만 계획만 담은 head다. 없거나 다른 값이면 코드가 섞인 것으로 본다
          planOnly: isPlan,
          api: ledgerToken ? githubLedgerApi(ledgerToken, process.env.GITHUB_API_URL) : null,
          post: githubStatusPoster({
            token,
            repo,
            sha: headSha,
            targetUrl,
            apiUrl: process.env.GITHUB_API_URL,
          }),
        });
        log(`record-review: ${l.context} = ${l.state} — ${l.description}`);
      }
      return p.state === 'error' ? 1 : 0;
    }
    case 'review-plan': {
      const root = path.resolve(str('repo') ?? repoInfo(cwd).root);
      const cfg = loadConfig(path.resolve(str('config-root') ?? root));
      const base = str('base');
      const branch = str('head-ref');
      const output = process.env.GITHUB_OUTPUT;
      if (!base || !branch || !output) {
        process.stderr.write(
          'review-plan: --base, --head-ref와 환경 변수 GITHUB_OUTPUT이 필요하다\n',
        );
        return 2;
      }
      if (cfg.ci.reviewMode === 'local') {
        // 판정 job을 돌리지 않는다. 리뷰는 작업 PC에서 끝났고 gates가 그 증거를 본다
        appendFileSync(output, 'claude=false\ncodex=false\n');
        log('review-plan: 로컬 판정 방식이다. 검증자를 돌리지 않는다(ADR-0010)');
        return 0;
      }
      // 확인된 revert PR(10.3절)은 검증자를 돌리지 않는다. 대상의 check를 조회하지 못하면 평소대로 검증한다
      const target = revertTarget(branch);
      let revert: RevertCheck | undefined;
      if (target) {
        const targetCheck = await targetCheckOf(
          githubGet(process.env.GH_TOKEN ?? '', process.env.GITHUB_API_URL),
          process.env.GITHUB_REPOSITORY ?? '',
          target,
        );
        try {
          revert = revertCheck({ root, base, branch, targetCheck });
          log(`review-plan: revert-check ${revert.state} — ${revert.description}`);
        } catch (e) {
          log(`review-plan: revert-check를 판정하지 못했다 — ${(e as Error).message}`);
        }
      }
      const r = planReview({ root, cfg, base, branch, revert });
      writeReviewInput({ root, base, branch, risk: r.risk, reasons: r.reasons });
      appendFileSync(output, `risk=${r.risk}\nclaude=${r.claude}\ncodex=${r.codex}\n`);
      // 리뷰 모델(ADR-0010 결정 7). 판정 워크플로가 이 값을 CLI에 넘긴다
      const lv = planLevel({ root, cfg, base, risk: r.risk });
      appendFileSync(
        output,
        `level=${lv.level}\nclaude_model=${lv.claude.model}\nclaude_effort=${lv.claude.effort}\ncodex_model=${lv.codex.model}\ncodex_effort=${lv.codex.effort}\n`,
      );
      for (const l of lv.lines) log(`review-plan: ${l}`);
      // 계획 검증(G1): PR이 바꾼 파일이 계획 폴더 안뿐이면 판정 job이 계획 검증 프롬프트를 덧붙이고 기록 job이 승인을 남긴다
      const pm = planMode({ root, base, branch });
      appendFileSync(output, `mode=${pm.mode}\nplan_hash=${pm.hash}\n`);
      log(`review-plan: mode=${pm.mode}, 계획 해시 ${pm.hash.slice(0, 12) || '없음'}`);
      // 승인 이어받기(10.3절). plan job만 PR 번호를 준다. 판정하지 못하면 이어받지 않는다(다시 검증)
      const number = Number(str('pr-number'));
      const baseSha = str('base-sha');
      if (Number.isInteger(number) && number > 0 && baseSha) {
        const c = await planCarry({
          root,
          base,
          baseSha,
          number,
          repo: process.env.GITHUB_REPOSITORY ?? '',
          risk: r.risk,
          need: { claude: r.claude, codex: r.codex },
          recorderBot: cfg.ci.recorderBot ?? '',
          api: githubGet(process.env.GH_TOKEN ?? '', process.env.GITHUB_API_URL),
        });
        for (const n of c.notes) log(`review-plan: ${n}`);
        appendFileSync(
          output,
          `patch=${c.patch}\ncarry_claude=${c.claude}\ncarry_codex=${c.codex}\n`,
        );
      }
      // 라운드 입력(10.2절 (5))
      const reviewer = str('reviewer');
      const passed = str('ledger');
      const fromApi = Number.isInteger(number) && number > 0;
      if (reviewer && (fromApi || passed !== undefined)) {
        if (!(REVIEWERS as readonly string[]).includes(reviewer)) {
          process.stderr.write('review-plan: --reviewer는 claude | codex다\n');
          return 2;
        }
        let ledger: Ledger | null = null;
        let rebuttals: Rebuttal[] = [];
        if (fromApi) {
          // plan job: 검증 App 봇의 원장 댓글을 읽어 판정 job에 넘긴다(판정 job에는 GitHub 토큰을 주지 않는다)
          const repoSlug = process.env.GITHUB_REPOSITORY ?? '';
          const recorderBot = cfg.ci.recorderBot ?? '';
          try {
            // 원장에 제작자 승인(10.2절 (4) accepted)을 반영해 넘긴다. 기록 job과 같은 함수로 판별한다
            const token = process.env.GH_TOKEN ?? '';
            const r = await readRoundLedger({
              get: githubGet(token, process.env.GITHUB_API_URL),
              graphql: githubGraphql(token, process.env.GITHUB_API_URL),
              repo: repoSlug,
              number,
              recorderBot,
              owner: cfg.github.owner,
              planOnly: pm.mode === 'plan',
            });
            ledger = r.ledger;
            rebuttals = r.rebuttals;
            if (r.outcome?.applied.length)
              log(
                `review-plan: 제작자 승인 ${r.outcome.applied.length}건(${r.outcome.applied.map((a) => a.id).join(', ')})`,
              );
            // 편집 이력을 읽지 못했다: 검증자는 저장된 원장을 본다. 관문은 기록 job이 다시 계산해 정한다
            if (r.acceptError)
              log(
                `review-plan: 제작자 승인을 확인하지 못했다(저장된 원장을 그대로 쓴다) — ${r.acceptError}`,
              );
          } catch (e) {
            // 원장이 있는데 읽지 못한 채 판정하면 프롬프트 버전 고정과 라운드 규칙이 조용히 풀린다. 판정 없이 실패한다(fail-closed)
            process.stderr.write(
              `review-plan: 원장을 읽지 못했다 — ${oneLine(e instanceof Error ? e.message : '오류')}\n`,
            );
            return 1;
          }
          appendFileSync(
            output,
            `ledger=${ledger ? ledgerData(ledger) : ''}\nrebuttals=${rebuttalData(rebuttals)}\n`,
          );
        } else if (passed) {
          ledger = parseLedgerData(passed);
          if (!ledger) {
            process.stderr.write('review-plan: --ledger 값이 원장 형식이 아니다\n');
            return 1;
          }
        }
        if (!fromApi) {
          // 판정 job: plan job이 넘긴 반박을 같은 규칙으로 다시 검사한다
          const parsed = parseRebuttalData(
            str('rebuttals') ?? '',
            ledger,
            process.env.GITHUB_REPOSITORY ?? '',
          );
          if (!parsed) {
            process.stderr.write('review-plan: --rebuttals 값이 반박 형식이 아니다\n');
            return 1;
          }
          rebuttals = parsed;
        }
        const round = writeRoundInput({ root, ledger, reviewer: reviewer as Reviewer, base });
        writeRebuttalInput(root, rebuttals);
        if (rebuttals.length)
          log(`review-plan: 반박 ${rebuttals.length}건(${rebuttals.map((r) => r.id).join(', ')})`);
        // { changed, outside }의 base64 JSON(Issue #262). 상한을 넘으면 빈 값이라 모르는 것으로 본다(새 P1은 동결된다)
        const changed = encodeRoundChanged(round);
        appendFileSync(
          output,
          `round=${round.round}\nprompt_base=${round.promptBase}\nround_changed=${changed}\n`,
        );
        log(
          `review-plan: ${reviewer} ${round.round}라운드, 프롬프트 버전 ${round.promptBase.slice(0, 12) || '지금'}, 직전 판정 이후 바뀐 파일 ${round.changed ? round.changed.length : '알 수 없음'}, main 병합으로만 바뀐 파일 ${round.outside.length}`,
        );
      }
      log(
        `review-plan: 위험도 ${r.risk}, 작성 도구 ${r.author || '알 수 없음'} → claude=${r.claude} codex=${r.codex}`,
      );
      for (const why of r.reasons) log(`  - ${why}`);
      return 0;
    }
    case 'repro': {
      const file = str('verdict');
      const root = str('repo');
      const output = process.env.GITHUB_OUTPUT;
      if (!file || !root || !output) {
        process.stderr.write('repro: --verdict, --repo와 환경 변수 GITHUB_OUTPUT이 필요하다\n');
        return 2;
      }
      // 설정은 base의 것만 쓴다. PR 트리의 설정으로 명령을 바꿀 수 없다
      const cfg = loadConfig(path.resolve(str('config-root') ?? '.'));
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        // 판정이 없으면 실행할 것이 없다
      }
      const v = validateVerdict(parsed);
      if (!v.ok) {
        log('repro: 판정을 읽지 못해 실행하지 않는다');
        appendFileSync(output, 'results=\n');
        return 0;
      }
      const results = runRepro({ root: path.resolve(root), verdict: v.value, cfg: cfg.ci.repro });
      for (const r of results) log(`repro: findings[${r.index}] = ${r.result}`);
      if (!results.length) log('repro: 실행한 재현 테스트가 없다');
      appendFileSync(output, `results=${reproResultsData(results)}\n`);
      return 0;
    }
    case 'review-prompt': {
      const baseDir = str('base-dir');
      const files = (str('files') ?? '').split(',').filter(Boolean);
      const out = str('out');
      if (!baseDir || !files.length || !out) {
        process.stderr.write('review-prompt: --base-dir, --files, --out이 필요하다\n');
        return 2;
      }
      try {
        const promptBase = str('prompt-base') ?? '';
        writeFileSync(
          out,
          pinnedPrompt({ baseDir, promptBase, files: promptFiles(files, str('mode')) }),
        );
        log(
          `review-prompt: 프롬프트 버전 ${promptBase.slice(0, 12) || '지금(base 체크아웃)'}, 파일 ${promptFiles(files, str('mode')).join(', ')}`,
        );
      } catch (e) {
        process.stderr.write(`review-prompt: 실패 — ${e instanceof Error ? e.message : '오류'}\n`);
        return 1;
      }
      return 0;
    }
    case 'ledger-ci-failure': {
      const skip = skipRecord('ledger-ci-failure', str('config-root'));
      if (skip !== null) return skip;
      const token = process.env.LEDGER_TOKEN ?? '';
      if (!token) {
        process.stderr.write('ledger-ci-failure: 환경 변수 LEDGER_TOKEN(검증 App 토큰)이 없다\n');
        return 1;
      }
      try {
        // 기록 job은 scripts와 설정 파일만 체크아웃한다. 설정 위치는 --config-root로 받는다
        const cfg = loadConfig(path.resolve(str('config-root') ?? '.'));
        await recordCiFailure({
          api: githubLedgerApi(token, process.env.GITHUB_API_URL),
          repo: str('repo-slug') ?? '',
          number: Number(str('pr-number')),
          recorderBot: cfg.ci.recorderBot ?? '',
          headSha: str('head-sha') ?? '',
          run: str('run-url') ?? '',
          promptBase: str('prompt-base') ?? '',
        });
        log('ledger-ci-failure: 원장에 check 실패를 남겼다');
      } catch (e) {
        process.stderr.write(
          `ledger-ci-failure: 실패 — ${oneLine(e instanceof Error ? e.message : '오류')}\n`,
        );
        return 1;
      }
      return 0;
    }
    case 'claude-scan': {
      const logFile = str('log');
      const prDir = str('pr');
      const model = str('model');
      const out = str('out');
      if (!logFile || !prDir || !model || !out) {
        process.stderr.write('claude-scan: --log, --pr, --model, --out이 필요하다\n');
        return 2;
      }
      const r = scanClaudeRun({
        log: existsSync(logFile) ? readFileSync(logFile, 'utf8') : '',
        prDir,
        secrets: (process.env.SCAN_SECRETS ?? '').split('\n').filter(Boolean),
        model,
      });
      for (const l of r.report) log(`claude-scan: ${l}`);
      if (!r.ok) {
        log(`claude-scan: 실패 — ${r.reason}`);
        if (r.errorText !== undefined) log(`claude-scan: 오류 문구: ${r.errorText}`);
        return 1;
      }
      writeFileSync(out, JSON.stringify(r.verdict) + '\n');
      writeReproOutput(r.verdict);
      log('claude-scan: 통과, 판정을 냈다');
      return 0;
    }
    case 'codex-auth': {
      const sub = positionals[0];
      const need = (...keys: string[]) => {
        const missing = keys.filter((k) => !str(k));
        if (missing.length)
          throw new Error(`codex-auth ${sub}: --${missing.join(', --')}가 필요하다`);
        return keys.map((k) => str(k) as string);
      };
      try {
        if (sub === 'restore') {
          const [home] = need('home');
          const r = restoreAuth(process.env.CODEX_AUTH_JSON ?? '', home);
          log(
            `codex-auth: restore sha8=${r.sha8} fields=${r.fields.join(',')} api_key=${r.apiKey}`,
          );
        } else if (sub === 'snapshot') {
          const [auth, out] = need('auth', 'out');
          writeFileSync(out, JSON.stringify(snapshotAuth(auth)));
        } else if (sub === 'diff') {
          const [snap, auth] = need('snap', 'auth');
          const before = JSON.parse(readFileSync(snap, 'utf8')) as AuthSnapshot;
          const d = diffAuth(before, auth);
          log(
            `codex-auth: after sha8=${d.sha8} changed=${d.changed} fields_changed=${d.fieldsChanged.join(',') || '-'}`,
          );
        } else if (sub === 'config') {
          const [home, prDir, deny] = need('home', 'pr', 'deny');
          const denyDirs = deny.split(':').filter(Boolean);
          writeCodexConfig({ home, prDir, denyDirs });
          log(`codex-auth: config pr=${prDir} deny=${denyDirs.join(',')}`);
        } else if (sub === 'seal') {
          const [auth, dir] = need('auth', 'sodium-dir');
          const output = process.env.GITHUB_OUTPUT;
          if (!output) throw new Error('codex-auth seal: 환경 변수 GITHUB_OUTPUT이 없다');
          const sealed = await sealAuth(auth, process.env.PUBKEY ?? '', dir);
          appendFileSync(output, `sealed=${sealed}\n`);
          log('codex-auth: seal ok');
        } else {
          process.stderr.write('codex-auth: restore | snapshot | diff | config | seal\n');
          return 2;
        }
      } catch (e) {
        // 인증 도구의 오류 문구는 값을 담지 않는다(codex-auth.ts). 스택은 내지 않는다
        process.stderr.write(`codex-auth: 실패 — ${e instanceof Error ? e.message : '오류'}\n`);
        return 1;
      }
      return 0;
    }
    case 'codex-schema': {
      const out = str('out');
      if (!out) {
        process.stderr.write('codex-schema: --out이 필요하다\n');
        return 2;
      }
      const src = path.join(import.meta.dirname, 'cross-review', 'verdict.schema.json');
      writeFileSync(
        out,
        JSON.stringify(codexOutputSchema(JSON.parse(readFileSync(src, 'utf8')))) + '\n',
      );
      return 0;
    }
    case 'codex-scan': {
      const eventsFile = str('events');
      const prDir = str('pr');
      const out = str('out');
      if (!eventsFile || !prDir || !out) {
        process.stderr.write('codex-scan: --events, --pr, --out이 필요하다\n');
        return 2;
      }
      const readOr = (f?: string) => (f && existsSync(f) ? readFileSync(f, 'utf8') : '');
      const r = scanCodexRun({
        events: readOr(eventsFile),
        last: readOr(str('last')),
        logs: [readOr(str('stderr'))],
        prDir,
        // 실행 전 시크릿과 실행 뒤 파일(갱신됐을 수 있다)의 토큰을 모두 찾는다
        secrets: [
          ...new Set([
            ...authTokenValues(process.env.SCAN_AUTH_JSON ?? ''),
            ...authTokenValues(readOr(str('auth'))),
          ]),
        ],
      });
      for (const l of r.report) log(`codex-scan: ${l}`);
      if (!r.ok) {
        log(`codex-scan: 실패 — ${r.reason}`);
        if (r.errorText !== undefined) log(`codex-scan: 오류 문구: ${r.errorText}`);
        // 사용 한도(Issue #223): 값은 파일에만 쓴다. 실패로 끝나는 경로에서는 GITHUB_OUTPUT을 쓰지 않는다(#143).
        // 뒤의 codex-unavailable 단계가 이 파일을 검사해 job 출력으로 넘긴다
        const unavailableOut = str('unavailable-out');
        if (r.unavailable !== undefined && unavailableOut) {
          writeFileSync(unavailableOut, `${r.unavailable}\n`);
          log(`codex-scan: 사용 한도: ${r.unavailable}`);
        }
        return 1;
      }
      writeFileSync(out, JSON.stringify(r.verdict) + '\n');
      writeReproOutput(r.verdict);
      log('codex-scan: 통과, 판정을 냈다');
      return 0;
    }
    case 'codex-unavailable': {
      // codex-scan이 실패한 뒤의 단계(Issue #223). 설명을 덧붙이는 일뿐이라 언제나 0으로 끝난다:
      // 출력이 비면 기록 job은 지금 설명을 쓴다(fail-closed 그대로)
      try {
        const file = str('file');
        const raw = file && existsSync(file) ? readFileSync(file, 'utf8') : '';
        const value = raw.trim();
        if (!/[\r\n]/.test(value) && isUnavailableValue(value)) {
          const output = process.env.GITHUB_OUTPUT;
          if (output) appendFileSync(output, `unavailable=${value}\n`);
          log(`codex-unavailable: ${value}`);
        } else log('codex-unavailable: 넘길 값이 없다');
      } catch {
        log('codex-unavailable: 넘길 값이 없다');
      }
      return 0;
    }
    case 'ci-pr': {
      const eventFile = str('event');
      const bodyOut = str('body-out');
      const output = process.env.GITHUB_OUTPUT;
      const repo = process.env.GITHUB_REPOSITORY ?? '';
      if (!eventFile || !bodyOut || !output || !repo) {
        process.stderr.write(
          'ci-pr: --event, --body-out과 환경 변수 GITHUB_OUTPUT, GITHUB_REPOSITORY가 필요하다\n',
        );
        return 2;
      }
      const r = await resolvePr({
        eventName: process.env.GITHUB_EVENT_NAME ?? '',
        event: JSON.parse(readFileSync(eventFile, 'utf8')),
        repo,
        api: githubGet(process.env.GH_TOKEN ?? '', process.env.GITHUB_API_URL),
      });
      if ('skip' in r) {
        appendFileSync(output, 'skip=true\n');
        log(`ci-pr: 판정하지 않는다 — ${r.skip}`);
        return 0;
      }
      // head ref는 git ref라 줄바꿈이 없지만, 출력 파일 형식을 깨는 값은 거절한다
      if (/[\r\n]/.test(r.headRef)) throw new Error('head ref에 줄바꿈이 있다');
      writeFileSync(bodyOut, r.body);
      appendFileSync(
        output,
        `skip=false\nnumber=${r.number}\nhead_sha=${r.headSha}\nhead_ref=${r.headRef}\nbase_sha=${r.baseSha}\n`,
      );
      log(`ci-pr: PR #${r.number} head ${r.headSha.slice(0, 12)}`);
      return 0;
    }
    case 'same-tree': {
      const output = process.env.GITHUB_OUTPUT;
      if (!output) {
        process.stderr.write('same-tree: 환경 변수 GITHUB_OUTPUT이 필요하다\n');
        return 2;
      }
      const { root } = repoInfo(cwd);
      const r = await sameTree({
        root,
        cfg: loadConfig(root),
        repo: process.env.GITHUB_REPOSITORY ?? '',
        api: githubGet(process.env.GH_TOKEN ?? '', process.env.GITHUB_API_URL),
      });
      appendFileSync(output, `skip=${r.same}\n`);
      log(`same-tree: 전체 check를 ${r.same ? '생략한다' : '돌린다'} — ${r.reason}`);
      return 0;
    }
    case 'revert-plan': {
      const eventFile = str('event');
      const output = process.env.GITHUB_OUTPUT;
      const repo = process.env.GITHUB_REPOSITORY ?? '';
      if (!eventFile || !output || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
        process.stderr.write(
          'revert-plan: --event와 환경 변수 GITHUB_OUTPUT, GITHUB_REPOSITORY가 필요하다\n',
        );
        return 2;
      }
      const info = repoInfo(cwd);
      const a = await planRevert({
        root: info.root,
        cfg: loadConfig(info.root),
        repo,
        api: githubGet(process.env.GH_TOKEN ?? '', process.env.GITHUB_API_URL),
        event: JSON.parse(readFileSync(eventFile, 'utf8')),
      });
      const data = Buffer.from(JSON.stringify(a)).toString('base64');
      appendFileSync(output, `action=${a.action}\ndata=${data}\n`);
      log(`revert-plan: ${a.action}${'reason' in a ? ` — ${a.reason}` : ''}`);
      return 0;
    }
    case 'revert-act': {
      const data = str('data');
      const runUrl = str('run-url');
      if (!data || !runUrl) {
        process.stderr.write('revert-act: --data, --run-url이 필요하다\n');
        return 2;
      }
      const info = repoInfo(cwd);
      const gh = getGitHub(info.root);
      try {
        // plan job의 출력도 다시 검사한다: 형식, 실행 URL이 이 리포의 것인가, 다시 실행할 실행이 그 실패한 실행인가
        // (대상이 main 이력에 있는지는 actRevert가 본다)
        const a = parseRevertAction(JSON.parse(Buffer.from(data, 'base64').toString('utf8')));
        const failedRun = runIdOf(runUrl, gh.repoSlug());
        if (!failedRun) throw new RevertError('--run-url이 이 리포의 Actions 실행 URL이 아니다');
        if (a.action === 'rerun' && String(a.runId) !== failedRun)
          throw new RevertError('다시 실행할 실행 번호가 --run-url의 실행과 다르다');
        const r = actRevert({ root: info.root, gh, cfg: loadConfig(info.root), runUrl }, a);
        log(`revert-act: ${r.done}`);
        return 0;
      } catch (e) {
        process.stderr.write(`revert-act: 실패 — ${(e as Error).message}\n`);
        return 1;
      }
    }
    case 'gates': {
      const root = path.resolve(str('repo') ?? repoInfo(cwd).root);
      const cfg = loadConfig(path.resolve(str('config-root') ?? root));
      const out = str('out');
      const base = str('base');
      const branch = str('head-ref');
      if (!out || !base || !branch) {
        process.stderr.write('gates: --out, --base, --head-ref가 필요하다\n');
        return 2;
      }
      const headSha = git(['rev-parse', 'HEAD'], root);
      // selftest job을 돌릴지(12.4절). 판정보다 먼저 써서 판정이 죽어도 값이 남게 한다
      if (process.env.GITHUB_OUTPUT)
        appendFileSync(
          process.env.GITHUB_OUTPUT,
          `selftest=${selfTestNeeded({ root, base, cfg })}\n`,
        );
      const rf = str('reviews');
      const reviews = rf && existsSync(rf) ? parseReviews(readFileSync(rf, 'utf8')) : null;
      const bf = str('pr-body');
      const prBody = bf && existsSync(bf) ? readFileSync(bf, 'utf8') : null;
      // G1: 원장(검증 App 봇 댓글)의 계획 승인. 판정 job의 읽기 토큰으로 읽는다. PR 번호가 없으면 읽지 않는다
      const number = Number(str('pr-number'));
      const planReview =
        Number.isInteger(number) && number > 0
          ? async () => {
              const stored = await loadLedger({
                get: githubGet(process.env.GH_TOKEN ?? '', process.env.GITHUB_API_URL),
                repo: process.env.GITHUB_REPOSITORY ?? '',
                number,
                recorderBot: cfg.ci.recorderBot ?? '',
              });
              return stored.ledger?.planReview ?? null;
            }
          : undefined;
      // revert-check(10.3절): 대상 커밋의 main check 결론. 브랜치가 revert/<SHA>일 때만 runGates가 부른다
      const target = revertTarget(branch);
      const targetCheck = target
        ? () =>
            targetCheckOf(
              githubGet(process.env.GH_TOKEN ?? '', process.env.GITHUB_API_URL),
              process.env.GITHUB_REPOSITORY ?? '',
              target,
            )
        : undefined;
      // 오래된 승인 철회 규칙(Issue #250): PR의 실제 base 브랜치 규칙을 판정 job의 읽기 토큰으로 읽는다.
      // PR 번호가 없으면 만들지 않는다(risk-gate는 위험도 높음 승인을 error로 낸다)
      const dismissRule =
        Number.isInteger(number) && number > 0
          ? () =>
              readDismissRule({
                api: githubGet(process.env.GH_TOKEN ?? '', process.env.GITHUB_API_URL),
                repo: process.env.GITHUB_REPOSITORY ?? '',
                pr: number,
              })
          : undefined;
      // 로컬 판정의 증거(ADR-0010). main 설정이 local일 때만 runGates가 읽는다
      const where = { repo: process.env.GITHUB_REPOSITORY ?? '', number };
      const token = process.env.GH_TOKEN ?? '';
      const api = process.env.GITHUB_API_URL;
      const comments =
        Number.isInteger(number) && number > 0
          ? {
              list: () => listComments({ get: githubGet(token, api), ...where }),
              accepts: () => listAcceptComments({ graphql: githubGraphql(token, api), ...where }),
            }
          : undefined;
      const r = await runGates({
        root,
        cfg,
        base,
        branch,
        headSha,
        reviews,
        prBody,
        comments,
        // actions/checkout이 만드는 원격은 설정(작업 PC의 원격 이름)과 관계없이 origin이다
        main: `refs/remotes/origin/${cfg.github.defaultBranch}`,
        planReview,
        targetCheck,
        dismissRule,
      });
      // 결과 파일에는 크기를 맞춘 결과를, 요약에는 원래 결과를 쓴다(ci/gates.ts의 gatesOutput)
      const output = gatesOutput(r);
      writeFileSync(out, output.file);
      const md = output.summary;
      const summary = str('summary');
      if (summary) appendFileSync(summary, md);
      log(md);
      return 0;
    }
    case 'record-status': {
      const file = str('results');
      const headSha = str('head-sha') ?? '';
      const repo = str('repo-slug') ?? '';
      const targetUrl = str('target-url') ?? '';
      const token = process.env.GH_TOKEN ?? '';
      if (!token) {
        process.stderr.write('record-status: 환경 변수 GH_TOKEN(검증 App 토큰)이 없다\n');
        return 2;
      }
      const raw = file && existsSync(file) ? readFileSync(file, 'utf8') : null;
      // 자체 테스트(12.4절): 값이 정확히 false일 때만 필요 없다고 본다(판정 job이 값을 남기지 못했으면 필요한 것으로 본다)
      const needed = str('selftest-needed');
      const r = await recordStatuses({
        raw,
        headSha,
        repo,
        targetUrl,
        // 설정을 읽지 못하면 세 상태를 모르는 context로 본다: local의 결과 파일이면 전부 error가 된다
        contexts: recordedContexts(reviewModeOf(str('config-root')) ?? 'ci'),
        selfTest:
          needed === undefined
            ? undefined
            : { needed: needed !== 'false', report: decodeSelfTest(process.env.SELFTEST_B64) },
        post: githubStatusPoster({
          token,
          repo,
          sha: headSha,
          targetUrl,
          apiUrl: process.env.GITHUB_API_URL,
        }),
      });
      log(
        r.ok
          ? 'record-status: 기록함'
          : `record-status: 모든 기계 판정을 error로 기록함 — ${r.reason}`,
      );
      return r.ok ? 0 : 1;
    }
    case 'new-task': {
      const r = await newTask(cwd, {
        issue: str('issue') ? Number(str('issue')) : undefined,
        slug: str('slug'),
        type: str('type'),
        size: str('size') as 'small' | 'medium' | 'large' | undefined,
        risk: str('risk') as 'low' | 'normal' | 'high' | undefined,
        owner: str('owner') ?? worker,
        author: str('author'),
        title: str('title'),
        date: str('date'),
        plan: str('plan'),
        step: str('step') ? Number(str('step')) : undefined,
        claim: !flag('no-claim'),
        setup: !flag('no-setup'),
        github: !flag('no-github'),
      });
      log(JSON.stringify(r, null, 2));
      log(`\n다음: cd ${r.worktree} 에서 ${r.planFile}을 채워라(docs/harness/workflow.md).`);
      return 0;
    }
    case 'complete-step': {
      const r = completeStep(cwd);
      log(
        `계획 전용 커밋 ${r.commit.slice(0, 10)}: ${r.id} ${r.step === null ? '' : `step${r.step} `}완료${r.last ? ' (마지막 step: completed/로 이동)' : ''}`,
      );
      return 0;
    }
    case 'changes-collect':
      return runChangesCollect(repoInfo(cwd).root);
    case 'pre-review': {
      const wt = str('worktree');
      const t = parseTimeoutMin(str('timeout-min'));
      // 파서가 strict: false라 값이 빠진 --reviewer는 문자열로 남지 않는다. 옵션 토큰으로 주었는지 본다
      const reviewerGiven = tokens.some((x) => x.kind === 'option' && x.name === 'reviewer');
      const reviewer = str('reviewer');
      if (!wt || t === null || (reviewerGiven && reviewer !== 'claude' && reviewer !== 'codex')) {
        process.stderr.write(
          `pre-review: --worktree <경로>가 필요하다(--reviewer는 claude나 codex, --timeout-min은 ${MAX_TIMEOUT_MIN} 이하의 양수인 분)\n`,
        );
        return 2;
      }
      const r = await preReview({
        cwd,
        worktree: wt,
        timeoutMin: t,
        probeOnly: flag('probe-only'),
        reviewer: reviewer === 'claude' || reviewer === 'codex' ? reviewer : undefined,
      });
      for (const l of r.lines) log(l);
      return r.code;
    }
    case 'pr-ready': {
      const r = await prReady(cwd, { undo: flag('undo') });
      log(
        r.undone
          ? `pr-ready: PR #${r.pr}을 초안으로 되돌리고 승인 요청 표시를 지웠다`
          : `pr-ready: PR #${r.pr}의 초안을 해제했다(승인 요청, head ${r.sha?.slice(0, 10)}). 이 뒤로는 커밋을 더 올리지 않는다`,
      );
      return 0;
    }
    case 'update-turn':
      return updateTurn(cwd, { release: flag('release'), status: flag('status'), worker });
    case 'claim-heartbeat': {
      const info = repoInfo(cwd);
      claimHeartbeat(
        info.mainRoot,
        loadConfig(info.mainRoot),
        Number(str('issue')),
        str('owner') ?? worker,
      );
      log(`claim/${str('issue')} 생존 확인 push 완료`);
      return 0;
    }
    case 'start':
      return start(cwd, worker);
    case 'next': {
      const info = repoInfo(cwd);
      const cfg = loadConfig(info.mainRoot);
      const pick = pickNext({ main: info.mainRoot, cfg, gh: getGitHub(info.mainRoot), worker });
      if (flag('json'))
        log(
          JSON.stringify({
            kind: pick.task.kind,
            reason: pick.reason,
            waiting: pick.waiting,
            summary: describeTask(pick.task),
            excluded: pick.excluded,
          }),
        );
      else
        log(
          [
            describeTask(pick.task),
            `이유: ${pick.reason}`,
            ...pick.excluded.map(describeExcluded),
          ].join('\n'),
        );
      return 0;
    }
    case 'run': {
      if (loadConfig(repoInfo(cwd).mainRoot).ci.reviewMode === 'local') {
        process.stderr.write(`run: ${NO_LOCAL_RUN}\n`);
        return 1;
      }
      const tool = (str('tool') ?? 'claude') as 'claude' | 'codex' | 'fake';
      const single = str('worker') ?? process.env.HARNESS_WORKER;
      if (!single) {
        // 작업자 여러 개(4.5절 운영): 작업자마다 프로세스 하나. 이름은 <접두어>-<번호>라 서로 겹치지 않는다
        const names = workerNames(
          str('prefix') ?? 'runner',
          loadConfig(repoInfo(cwd).mainRoot).limits.workers,
        );
        const pass = ['--tool', tool];
        if (flag('once')) pass.push('--once');
        if (str('max-iterations')) pass.push('--max-iterations', str('max-iterations')!);
        if (flag('no-wait')) pass.push('--no-wait');
        log(`runner 작업자 ${names.length}개: ${names.join(', ')}`);
        return runWorkers({ cwd, script: fileURLToPath(import.meta.url), names, args: pass });
      }
      const stop = await runRunner({
        cwd,
        worker: single,
        tool,
        once: flag('once'),
        maxIterations: str('max-iterations') ? Number(str('max-iterations')) : undefined,
        noWait: flag('no-wait'),
      });
      log(`runner 종료: ${stop}`);
      return ['error', 'locked', 'agent-missing', 'local-review'].includes(stop) ? 1 : 0;
    }
    case 'self-test': {
      if (flag('live')) {
        // 실제 세션 시나리오(12.4절). 기본 모드와 달리 통과율만 내고 판정에 쓰지 않는다
        const runs = Number(str('runs') ?? 3);
        let results;
        try {
          results = await runLive({
            harness: path.resolve(str('harness') ?? repoInfo(cwd).root),
            runs,
            only: str('only')?.split(',').filter(Boolean),
            log: (line) => process.stderr.write(`${line}\n`),
          });
        } catch (e) {
          process.stderr.write(`self-test --live: ${(e as Error).message}\n`);
          return e instanceof LiveLaunchError ? 1 : 2;
        }
        for (const line of formatLive(results)) log(line);
        const out = str('out');
        if (out)
          writeFileSync(
            out,
            JSON.stringify({ version: 1, live: true, runs, results }, null, 2) + '\n',
          );
        return 0;
      }
      // 파서가 strict: false라 값이 빠진 --jobs는 문자열로 남지 않는다. 옵션 토큰으로 주었는지 본다
      const jobsGiven = tokens.some((t) => t.kind === 'option' && t.name === 'jobs');
      const jobsArg = str('jobs');
      if (jobsGiven && (jobsArg === undefined || !/^[1-9][0-9]*$/.test(jobsArg))) {
        process.stderr.write(
          `self-test: --jobs는 1 이상의 정수여야 한다(받은 값: ${jobsArg ?? '없음'})\n`,
        );
        return 2;
      }
      let report;
      let stats: SelfTestStats | undefined;
      try {
        report = await runSelfTest({
          harness: path.resolve(str('harness') ?? repoInfo(cwd).root),
          only: str('only')?.split(',').filter(Boolean),
          headSha: str('head-sha'),
          jobs: jobsArg === undefined ? undefined : Number(jobsArg),
          onStats: (s) => (stats = s),
        });
      } catch (e) {
        process.stderr.write(`self-test: ${(e as Error).message}\n`);
        return 2;
      }
      for (const line of formatSelfTest(report)) log(line);
      const out = str('out');
      if (out) writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
      const bad = report.results.filter((r) => r.state !== 'pass').length;
      const run = stats
        ? `, 나란히 ${stats.jobs}개, 다시 돌린 것 ${stats.reruns}개, ${(stats.ms / 1000).toFixed(1)}초`
        : '';
      log(
        `self-test: ${bad ? `실패 ${bad}건` : '통과'} (시나리오 ${report.results.length}개${run})`,
      );
      return bad ? 1 : 0;
    }
    case 'codeowners': {
      const info = repoInfo(cwd);
      const cfg = loadConfig(info.root);
      if (flag('write')) {
        const file = path.join(info.root, CODEOWNERS_FILE);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, codeownersText(cfg));
      }
      const problems = codeownersProblems(info.root, cfg);
      for (const p of problems) log(formatProblem(p));
      log(
        problems.length
          ? `codeowners: 문제 ${problems.length}건`
          : `codeowners: 통과 (${CODEOWNERS_FILE}, 보호 경로 ${cfg.protectedPaths.length}개)`,
      );
      return problems.length ? 1 : 0;
    }
    case 'ops-check': {
      const info = repoInfo(cwd);
      const cfg = loadConfig(info.root);
      const items = opsCheck({ root: info.root, cfg, gh: getGitHub(info.root) });
      for (const line of formatOps(items)) log(line);
      const ok = items.every((i) => i.state === 'ok');
      log(
        ok
          ? 'ops-check: 통과 (체크리스트 1~3. 4~7은 설계서 10.4절)'
          : 'ops-check: 실패 — 세 항목이 모두 ✓여야 통과다. 설정은 제작자가 바꾼다(docs/SECURITY.md). 봇은 읽기만 한다(R20)',
      );
      return ok ? 0 : 1;
    }
    case 'metrics':
      // --write는 다른 명령의 옵션이라 파서가 받아들인다. 조용히 무시하지 않는다
      if (flag('write')) {
        process.stderr.write(
          'metrics: --write 옵션은 없다. 명령은 파일을 쓰지 않는다. 출력을 docs/QUALITY_SCORE.md의 표식 구간에 붙여 넣어라\n',
        );
        return 1;
      }
      return runMetrics(cwd, {
        since: str('since'),
        until: str('until'),
        selfTestReport: str('self-test-report'),
      });
    case 'actions-cost':
      return runActionsCost(cwd, {
        since: str('since'),
        until: str('until'),
        save: str('save'),
        from: str('from'),
      });
    case 'init':
      return init(path.resolve(str('repo') ?? repoInfo(cwd).root), str('profile') ?? '', {
        owner: str('owner'),
        bot: str('bot'),
        reviewMode,
        dryRun: flag('dry-run'),
      });
    case 'adopt': {
      const repo = str('repo');
      if (!repo) {
        process.stderr.write('adopt에는 --repo <대상 폴더>가 필요하다\n');
        return 2;
      }
      // 템플릿은 이 파일이 든 리포다(명령을 실행한 폴더가 아니다)
      const template = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
      return adopt(template, path.resolve(repo), {
        owner: str('owner'),
        bot: str('bot'),
        dryRun: flag('dry-run'),
      });
    }
    default:
      process.stderr.write(`알 수 없는 명령: ${cmd}\n\n${HELP}`);
      return 2;
  }
}

/** 명령이 핸들을 남겨 자연 종료하지 못할 때 강제로 끝내기까지 기다리는 시간 */
const EXIT_GRACE_MS = 10_000;

/**
 * 종료 코드만 정하고 이벤트 루프가 비어 끝나게 한다. fetch를 쓴 뒤 바로 강제 종료하면
 * Windows의 Node 24가 libuv 단언(src\win\async.c)으로 죽는다(Issue #99).
 * 타이머는 unref라 프로세스를 붙잡지 않고, 남은 핸들이 있을 때만 강제로 끝낸다.
 */
function finish(code: number): void {
  process.exitCode = code;
  setTimeout(() => process.exit(code), EXIT_GRACE_MS).unref();
}

main(process.argv.slice(2)).then(finish, (e: unknown) => {
  if (e instanceof TaskError) process.stderr.write(`${e.message}\n`);
  else process.stderr.write(`오류: ${(e as Error).stack ?? String(e)}\n`);
  finish(e instanceof TaskError ? 3 : 1);
});
