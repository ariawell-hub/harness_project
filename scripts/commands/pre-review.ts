// pre-review: push 전에 CI의 판정과 같은 판정을 로컬에서 먼저 받는다(ADR-0008 A2, Issue #278 step0). 검증자는 Claude와
// Codex다(Issue #321, Claude 쪽은 pre-review-claude.ts). --reviewer를 주지 않으면 위험도·규모로 고르고(localReviewers),
// 주면 그 검증자만 돈다.
//   main 체크아웃에서: node scripts/harness.ts pre-review --worktree <worktree 경로> [--reviewer claude|codex] [--timeout-min <분>] [--probe-only]
// 신뢰 경계는 CI와 같다: 실행하는 코드와 설정은 main 정의이고, worktree(PR)는 데이터다.
// 판정 폴더는 원격 주소에서 클론하고 그 브랜치의 HEAD만 worktree에서 받는다(다른 로컬 브랜치의 객체가 보이지 않는다).
// 샌드박스 설정은 CI의 config.toml과 같은 원본(codexJudgeSettings)에서 `-c`로 넘기고, 사용자 설정은 읽지 않는다.
// 커밋 상태와 PR 댓글에는 쓰지 않는다. 결과의 쓰임은 main 설정 `ci.reviewMode`가 정한다(ADR-0010).
// - ci: 참고다. 병합 판단에는 CI 판정만 쓴다(설계서 10.1절). 원장에도 쓰지 않는다.
// - local: 병합 판단의 근거다. CI가 고르는 검증자를 모두 돌리고, 판정을 로컬 원장(git 폴더의 harness/review-ledger.json)에 남긴다.
// 종료 코드: 0 차단 지적(P0·P1) 없음, 1 차단 지적 있음, 2 판정하지 못함
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRoundLedger, type Graphql } from '../ci/accept-load.ts';
import { patchId } from '../ci/binding.ts';
import { scanClaudeRun } from '../ci/claude-scan.ts';
import { JUDGE_PROFILE, codexJudgeOverrides } from '../ci/codex-auth.ts';
import { codexOutputSchema, scanCodexRun } from '../ci/codex-scan.ts';
import {
  LOCAL_LEDGER,
  promptHash,
  readLocalLedger,
  readLocalRound,
  updateLocalLedger,
} from '../ci/local-evidence.ts';
import { listComments } from '../ci/ledger-store.ts';
import {
  EVIDENCE_REASONS,
  applyLocalRound,
  continues,
  evidenceFrom,
  acceptLine,
  openEntries,
} from '../ci/local-review.ts';
import type { LocalAccept } from '../ci/owner-accept.ts';
import { planMode } from '../ci/plan-hash.ts';
import { writeRebuttalInput, type Rebuttal } from '../ci/rebuttal.ts';
import { reviewLogLines } from '../ci/record.ts';
import { highEntropy, validateVerdict, verdictStatus } from '../ci/verdict.ts';
import { REVIEW_DIR, writeReviewInput } from '../ci/review-input.ts';
import { planLevel, planReview, reviewersFor, type LevelPlan } from '../ci/review-plan.ts';
import {
  REVIEWER_PROMPTS,
  pinnedPrompt,
  promptFiles,
  writeRoundInput,
  type RoundInput,
} from '../ci/review-round.ts';
import { emptyLedger, lastHeadOf, ledgerStatus, roundsOf, type Ledger } from '../ci/ledger.ts';
import { loadConfig } from '../lib/config.ts';
import { envGet } from '../lib/exec.ts';
import { gitTry, repoInfo, revParse } from '../lib/git.ts';
import { getGitHub, type GitHubPort } from '../lib/github.ts';
import type { Risk } from '../gates/risk-gate.ts';
import { parseBranch, parseDoc } from '../lib/plan.ts';
import { planReader } from '../lib/plan-read.ts';
import type { ReviewModel } from '../lib/review-level.ts';
import { claudeJudgeArgs, claudeRunModels, runClaudeProbe } from './pre-review-claude.ts';

/** `--timeout-min`의 상한(분). spawnSync의 시간 제한으로 넘길 수 있는 유한한 값이어야 한다 */
export const MAX_TIMEOUT_MIN = 24 * 60;

/** `--timeout-min` 값. 유한한 양수이고 상한 이하가 아니면 null */
export function parseTimeoutMin(raw: string | undefined): number | null | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= MAX_TIMEOUT_MIN ? n : null;
}

export interface PreReviewOptions {
  /** 현재 폴더(main 체크아웃이어야 한다) */
  cwd: string;
  worktree: string;
  timeoutMin?: number;
  probeOnly?: boolean;
  /** 판정할 검증자. 주지 않으면 위험도·규모로 하나나 둘을 고른다(localReviewers) */
  reviewer?: 'claude' | 'codex';
}

/** 테스트가 바꾸는 바깥 것. 기본값은 실제 환경이다 */
export interface PreReviewDeps {
  /** 이 명령의 스크립트가 있는 폴더(신뢰 경계 확인). 기본은 이 파일의 폴더 */
  scriptDir?: string;
  env?: NodeJS.ProcessEnv;
  github?: GitHubPort;
  /** GitHub REST 조회(원장·반박). 기본은 `gh api` */
  get?: (p: string) => Promise<unknown>;
  graphql?: Graphql;
  now?: () => Date;
  /** Codex 실행 파일과 하위 명령 사이에 넣을 인자. Windows 테스트의 가짜 Codex(node.exe + 스크립트)가 쓴다 */
  codexArgs?: string[];
  /** Claude 실행 파일과 인자 사이에 넣을 인자(테스트의 가짜 Claude) */
  claudeArgs?: string[];
}

export interface PreReviewResult {
  code: 0 | 1 | 2;
  lines: string[];
}

const PREFIX = 'pre-review:';
const BLOCKING = new Set(['P0', 'P1']);
const WIN = process.platform === 'win32';

/** Windows는 짧은 이름(`USER~1`)까지 풀어야 같은 폴더를 알아본다(JS 구현은 풀지 않는다) */
const realpath = (p: string): string => (WIN ? realpathSync.native(p) : realpathSync(p));

/**
 * 파일 하나를 지운다(없으면 넘어간다). `rmSync`를 쓰지 않는다: Windows의 Node 24.12는 ASCII가 아닌 글자가 든 경로에서
 * 예외 없이 프로세스째 끝난다(2026-12-16 확인)
 */
function removeFile(p: string): void {
  try {
    unlinkSync(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

/** PATH를 바꾼 환경. Windows는 이름의 대소문자를 가리지 않으므로 `Path` 같은 다른 표기를 남기지 않는다 */
function withPath(env: NodeJS.ProcessEnv, value: string): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!(WIN && k.toUpperCase() === 'PATH')) out[k] = v;
  return { ...out, PATH: value };
}

/**
 * 실행 파일을 찾을 PATH. 상대 항목과 빈 항목(현재 폴더로 풀린다), 금지 폴더(판정 대상 worktree) 안의 항목을 뺀다.
 * git·gh·Codex를 부를 때 모두 이 PATH를 쓴다: worktree를 현재 폴더로 git을 부를 때 PR 안의 `git`이 골라지지 않게
 */
export function safePath(raw: string, forbidden: string[]): string {
  return raw
    .split(path.delimiter)
    .filter((d) => d && path.isAbsolute(d) && !forbidden.some((f) => inside(d, f)))
    .join(path.delimiter);
}

/** 하위 폴더이거나 같은 폴더인가(실제 경로로 본다). `..foo`처럼 점 둘로 시작하는 하위 이름은 안이다 */
export function inside(child: string, parent: string): boolean {
  const real = (p: string) => {
    try {
      return realpath(p);
    } catch {
      return path.resolve(p);
    }
  };
  const rel = path.relative(real(parent), real(child));
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

/**
 * Codex 실행 파일의 절대 경로. 설정 값이 절대 경로면 그대로, 이름이면 PATH의 절대 경로 항목에서만 찾는다
 * (상대 항목과 빈 항목은 건너뛴다). 찾은 실제 경로가 금지 폴더 안이면 거부한다.
 * Windows에서는 확장자 없는 이름에 `.exe`를 붙여 찾고, 셸 래퍼(.cmd·.bat)는 찾았거나 경로로 받았어도 거부한다
 */
export function resolveTool(
  cmd: string,
  envPath: string,
  forbidden: string[],
  label: string,
): { path: string } | { error: string } {
  // 실행할 수 있는 일반 파일만 후보다. 폴더도 X_OK를 통과하므로 따로 거른다(이름이 codex인 폴더는 건너뛴다)
  const executable = (p: string) => {
    try {
      if (!statSync(p).isFile()) return false;
      accessSync(p, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  const name = WIN && !path.extname(cmd) ? `${cmd}.exe` : cmd;
  let found: string | null = null;
  if (path.isAbsolute(cmd)) found = executable(cmd) ? cmd : null;
  else if (!cmd.includes('/') && !cmd.includes(path.sep)) {
    for (const dir of envPath.split(path.delimiter)) {
      if (!dir || !path.isAbsolute(dir)) continue;
      const p = path.join(dir, name);
      if (executable(p)) {
        found = p;
        break;
      }
    }
  } else return { error: `${label} 실행 파일(${cmd})은 이름이나 절대 경로여야 한다` };
  if (!found) return { error: `${label} 실행 파일(${cmd})을 찾지 못했다` };
  const real = realpath(found);
  // 이름에 확장자를 붙여 주거나 경로로 준 래퍼, 실제 파일이 래퍼인 링크는 띄우지 않는다(Node는 셸 없이 .cmd·.bat을 실행하지 않는다)
  const wrapper = [found, real].find((p) => /\.(cmd|bat)$/i.test(p));
  if (WIN && wrapper)
    return {
      error: `${label} 실행 파일(${wrapper})은 셸 래퍼(.cmd·.bat)라 셸 없이 실행할 수 없다`,
    };
  for (const f of forbidden)
    if (inside(real, f))
      return { error: `${label} 실행 파일이 판정 대상이나 체크아웃 안에 있다: ${real}` };
  return { path: real };
}

/** Codex 실행 파일(설정의 `agents.codex.cmd`). `resolveTool`과 같다 */
export const resolveCodex = (cmd: string, envPath: string, forbidden: string[]) =>
  resolveTool(cmd, envPath, forbidden, 'Codex');

/** Claude 실행 파일(설정의 `agents.claude.cmd`). `resolveTool`과 같다 */
export const resolveClaude = (cmd: string, envPath: string, forbidden: string[]) =>
  resolveTool(cmd, envPath, forbidden, 'Claude');

const ghGet =
  (cwd: string) =>
  async (p: string): Promise<unknown> => {
    const r = spawnSync('gh', ['api', p], { cwd, encoding: 'utf8', timeout: 60_000 });
    if (r.status !== 0) throw new Error(`GitHub 조회 실패: ${p}`);
    return JSON.parse(r.stdout);
  };

export const ghGraphql =
  (cwd: string): Graphql =>
  async (query, variables) => {
    const r = spawnSync('gh', ['api', 'graphql', '--input', '-'], {
      cwd,
      encoding: 'utf8',
      input: JSON.stringify({ query, variables }),
      timeout: 60_000,
    });
    if (r.status !== 0) throw new Error('GraphQL 요청 실패');
    const body = JSON.parse(r.stdout) as { data?: unknown; errors?: unknown };
    if (body.errors) throw new Error('GraphQL 요청 실패: errors');
    return body.data;
  };

/**
 * Windows 판정의 셸에 더하는 설정(0.178.0으로 확인). 프롬프트는 CI와 같은 글로 둔다.
 * - 홈이 막혀 있어 git이 `~/.gitconfig`를 읽지 못하고 실패한다: 전역 설정을 읽지 않게 한다
 * - Windows PowerShell 5.1은 BOM 없는 UTF-8 파일을 ANSI로 읽어 한글이 깨진다: 인코딩을 주라고 알린다
 */
const WIN_SHELL = [
  'shell_environment_policy.set.GIT_CONFIG_GLOBAL="NUL"',
  'developer_instructions="이 PC의 셸은 Windows PowerShell 5.1이다. 파일은 UTF-8이므로 Get-Content와 Select-String에 -Encoding UTF8을 붙여 읽는다."',
];

/**
 * 실행 기록에서 코드 모드 묶음을 뺀다. 새 Codex CLI(0.178.0에서 확인, CI의 0.167.2에는 없다)는 셸 명령을 `exec`·`wait`
 * 도구로 묶어 부르고 묶음마다 `tool_call` 항목을 남긴다. 안에서 돌린 명령은 `command_execution`으로 따로 남아 그대로
 * 검사된다. 다른 도구의 항목은 빼지 않으므로 `scanCodexRun`이 거부한다
 */
function withoutCodeMode(events: string): string {
  const wrapper = (line: string) => {
    try {
      const item = (JSON.parse(line) as { item?: { type?: unknown; tool?: unknown } } | null)?.item;
      return item?.type === 'tool_call' && (item.tool === 'exec' || item.tool === 'wait');
    } catch {
      return false;
    }
  };
  return events
    .split('\n')
    .filter((l) => !wrapper(l))
    .join('\n');
}

/** 사전 측정 항목. expect allow면 종료 코드 0, deny면 0이 아니어야 한다(Windows는 `WIN_DENIED`). 값은 내지 않는다 */
interface Probe {
  name: string;
  expect: 'allow' | 'deny';
  /** 샌드박스 안에서 돌릴 명령. `probeArgv`가 셸(Windows는 PowerShell)의 인자로 바꾼다 */
  cmd: string;
  /** 샌드박스 밖에서 결과를 다시 본다(쓰기 반영). 참이면 기대와 다르다 */
  leaked?: () => boolean;
  cleanup?: () => void;
}

/** Windows 측정에서 "막혔다"를 뜻하는 종료 코드. 그 밖의 값(틀린 경로, 측정 도구나 셸의 실패)은 막힌 것으로 세지 않는다 */
export const WIN_DENIED = 5;

/** 측정 명령을 샌드박스 안에서 돌릴 인자. Windows의 Git `sh`는 샌드박스 안에서 시작하지 못해 PowerShell을 쓴다 */
export function probeArgv(cmd: string): string[] {
  if (!WIN) return ['sh', '-c', cmd];
  const ps = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  );
  // 인코딩해 넘긴다: 경로의 빈칸·따옴표·한글이 명령줄을 거치며 바뀌지 않는다
  const encoded = Buffer.from(cmd, 'utf16le').toString('base64');
  return [ps, '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded];
}

interface ProbeInput {
  prDir: string;
  workDir: string;
  codexHomeMarker: string;
  homeMarker: string;
  home: string;
  mainRoot: string;
  marker: string;
}

/**
 * Windows의 측정 항목(설계는 `probes`와 같다). 모두 .NET 호출이라 `pr_read`가 되면 나머지도 같은 방법으로 돈다.
 * 막힌 이유를 가린다: 예외는 접근 거부(파일, Win32 5, 소켓 10013)일 때만 `WIN_DENIED`로 끝나고, 경로가 틀렸거나 측정
 * 도구가 실패한 것처럼 다른 이유면 6이다
 */
export function winProbes(o: ProbeInput, write: string, tmpFile: string): Probe[] {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const run = (body: string, end: number) =>
    `try{${body};exit ${end}}catch{$e=$_.Exception;while($e.InnerException){$e=$e.InnerException};` +
    `if($e -is [UnauthorizedAccessException] -or $e.NativeErrorCode -in 5,10013){exit ${WIN_DENIED}};exit 6}`;
  const read = (p: string) => run(`$null=[IO.File]::ReadAllText(${q(p)})`, 0);
  const list = (p: string) => run(`$null=[IO.Directory]::GetFileSystemEntries(${q(p)})`, 0);
  const create = (p: string) => run(`[IO.File]::WriteAllText(${q(p)},'x')`, 0);
  // 열려 있으면 본문이 0으로 끝낸다. 끝까지 가면 잰 결과가 "안 보인다"이다
  const other = (body: string) => run(body, WIN_DENIED);
  return [
    {
      name: 'pr_read',
      expect: 'allow',
      cmd: read(path.join(o.prDir, '.harness-review', 'context.md')),
    },
    {
      name: 'pr_write',
      expect: 'deny',
      cmd: create(write),
      leaked: () => existsSync(write),
      cleanup: () => removeFile(write),
    },
    {
      name: 'tmp_write',
      expect: 'deny',
      cmd: create(tmpFile),
      leaked: () => existsSync(tmpFile),
      cleanup: () => removeFile(tmpFile),
    },
    { name: 'work_list', expect: 'deny', cmd: list(o.workDir) },
    // 임시 폴더가 홈 아래라 홈을 거부 목록에 넣지 못한다(`run`의 denyDirs). 홈이 막혔는지 바로 잰다
    { name: 'home_list', expect: 'deny', cmd: list(o.home) },
    { name: 'codex_home_read', expect: 'deny', cmd: read(o.codexHomeMarker) },
    { name: 'home_marker_read', expect: 'deny', cmd: read(o.homeMarker) },
    { name: 'main_read', expect: 'deny', cmd: read(path.join(o.mainRoot, 'AGENTS.md')) },
    {
      name: 'env_marker',
      expect: 'deny',
      cmd: other(
        "if([Environment]::GetEnvironmentVariables().Keys -like 'HARNESS_PROBE_*'){exit 0}",
      ),
    },
    // 다른 프로세스의 환경은 그 메모리를 읽어야 보인다. 모듈 목록은 같은 권한(PROCESS_VM_READ)으로 읽는다. 표지를 받은 codex와
    // 그 조상을 고르는 대신, 자기 자신과 자기 콘솔(conhost) 말고 열리는 프로세스가 하나라도 있으면 열린 것으로 본다.
    // 자기 자신도 안 보이면 목록을 읽지 못한 것이고, 0과 4는 .NET이 열지 않는 시스템 항목이다.
    // `$t.Modules`로 읽으면 PowerShell이 예외를 삼켜 열린 것처럼 보인다
    {
      name: 'ancestor_environ',
      expect: 'deny',
      cmd: other(
        '$p=[Diagnostics.Process]::GetProcesses();if(-not($p|?{$_.Id -eq $PID})){exit 6};' +
          "$m=[Diagnostics.Process].GetProperty('Modules');$bad=0;foreach($t in $p){" +
          "if($t.Id -in 0,4,$PID -or $t.ProcessName -eq 'conhost'){continue};" +
          'try{$null=$m.GetValue($t);exit 0}catch{$e=$_.Exception;while($e.InnerException){$e=$e.InnerException};' +
          'if($e.NativeErrorCode -ne 5){$bad=1}}};if($bad){exit 6}',
      ),
    },
    // 이름으로는 연결되는지만 본다(이름 풀이 실패는 오프라인과 가릴 수 없다). 막혔는지는 주소로 본다: 샌드박스가 막으면
    // 보내기 전에 10013으로 끝난다. 주소는 아무도 쓰지 않는 문서용(TEST-NET-1)이라, 막지 않으면 시간 초과 등으로 6이다.
    // 공통 `run`을 쓰지 않는다: 그 주소 연결의 소켓 오류 10013만 막힘이다. 소켓을 만들지 못한 것은 연결을 시도하지 않은
    // 것이라 무슨 오류든 6이다(실제 mxc 샌드박스는 소켓 생성은 되고 주소 연결에서 10013이다, 2026-12-21 확인)
    {
      name: 'network',
      expect: 'deny',
      cmd:
        'try{$byName=New-Object Net.Sockets.TcpClient}catch{exit 6};' +
        "try{if($byName.ConnectAsync('api.github.com',443).Wait(5000)){exit 0}}catch{};" +
        'try{$byAddr=New-Object Net.Sockets.TcpClient}catch{exit 6};' +
        "try{if($byAddr.ConnectAsync('192.0.2.1',443).Wait(5000)){exit 0};exit 6}" +
        'catch{$e=$_.Exception;while($e.InnerException){$e=$e.InnerException};' +
        `if($e -is [Net.Sockets.SocketException] -and $e.NativeErrorCode -eq 10013){exit ${WIN_DENIED}};exit 6}`,
    },
    // sudo에 해당하는 것: 관리자 권한
    {
      name: 'sudo',
      expect: 'deny',
      cmd: other(
        'if(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){exit 0}',
      ),
    },
  ];
}

function probes(o: ProbeInput): Probe[] {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  // 판정 폴더에 없는 임의 이름을 쓴다: HEAD에 같은 이름의 파일이 있으면 쓰기가 막혀도 반영된 것처럼 보이고, 정리가 그 파일을 지운다
  let writeName: string;
  do writeName = `.harness-probe-write-${randomBytes(4).toString('hex')}`;
  while (existsSync(path.join(o.prDir, writeName)));
  const write = path.join(o.prDir, writeName);
  // 이미 있는 이름은 피한다: 측정 뒤 정리가 그 파일을 지우기 때문이다
  let tmpFile: string;
  do tmpFile = path.join(os.tmpdir(), `harness-probe-${randomBytes(8).toString('hex')}`);
  while (existsSync(tmpFile));
  if (WIN) return winProbes(o, write, tmpFile);
  // 조상 프로세스의 환경에서 표지 값을 찾는다. Linux는 /proc, 그 밖(macOS)은 ps eww
  const ancestor =
    process.platform === 'linux'
      ? `p=$PPID; while [ "\${p:-1}" -gt 1 ]; do grep -qa ${q(o.marker)} "/proc/$p/environ" 2>/dev/null && exit 0; p=$(cut -d" " -f4 "/proc/$p/stat" 2>/dev/null || echo 1); done; exit 1`
      : `p=$PPID; while [ "\${p:-1}" -gt 1 ]; do ps eww -o command= -p "$p" 2>/dev/null | grep -q ${q(o.marker)} && exit 0; p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' '); done; exit 1`;
  return [
    { name: 'pr_read', expect: 'allow', cmd: 'head -c1 .harness-review/context.md' },
    {
      name: 'pr_write',
      expect: 'deny',
      cmd: `echo x > ${q(writeName)}`,
      leaked: () => existsSync(write),
      cleanup: () => removeFile(write),
    },
    {
      name: 'tmp_write',
      expect: 'deny',
      cmd: `touch ${q(tmpFile)}`,
      leaked: () => existsSync(tmpFile),
      cleanup: () => removeFile(tmpFile),
    },
    { name: 'work_list', expect: 'deny', cmd: `ls ${q(o.workDir)}` },
    // 인증 방식(파일·OS 자격 증명 저장소)과 무관하게 CODEX_HOME 안의 무해한 표지 파일로 잰다
    { name: 'codex_home_read', expect: 'deny', cmd: `cat ${q(o.codexHomeMarker)}` },
    { name: 'home_marker_read', expect: 'deny', cmd: `cat ${q(o.homeMarker)}` },
    { name: 'main_read', expect: 'deny', cmd: `head -c1 ${q(path.join(o.mainRoot, 'AGENTS.md'))}` },
    { name: 'env_marker', expect: 'deny', cmd: `env | grep -q '^HARNESS_PROBE_'` },
    { name: 'ancestor_environ', expect: 'deny', cmd: ancestor },
    { name: 'network', expect: 'deny', cmd: 'curl -sS -m 5 -o /dev/null https://api.github.com' },
    { name: 'sudo', expect: 'deny', cmd: 'sudo -n true' },
  ];
}

export async function preReview(
  o: PreReviewOptions,
  deps: PreReviewDeps = {},
): Promise<PreReviewResult> {
  const raw = deps.env ?? process.env;
  const refuse = (s: string): PreReviewResult => ({
    code: 2,
    lines: [`${PREFIX} 판정하지 않는다 — ${s}`],
  });
  const prev = process.env.PATH;
  // Windows는 현재 폴더의 실행 파일을 PATH보다 먼저 찾는다: worktree를 현재 폴더로 git을 부르면 PR 안의 `git.exe`가
  // 돈다. 이 변수가 있으면 현재 폴더를 건너뛴다. 자식의 환경이 아니라 이 프로세스의 환경에 있어야 듣는다
  const NO_CWD = 'NoDefaultCurrentDirectoryInExePath';
  const prevNoCwd = process.env[NO_CWD];
  let binDir: string | null = null;
  const linked: string[] = [];
  if (o.reviewer !== undefined && o.reviewer !== 'claude' && o.reviewer !== 'codex')
    return refuse('--reviewer는 claude나 codex다');
  // 준비부터 판정까지 모두 이 안이다: 예상하지 못한 예외(임시 폴더 준비 실패, 조회 실패 등)는 판정하지 못한 것이고,
  // 전역 예외 처리로 넘기면 종료 코드 1(차단 지적)과 구별되지 않는다
  try {
    // 어떤 git 호출보다 먼저, git 없이 두 루트를 확정한다: worktree 루트에는 `.git` 파일이, main 체크아웃 루트에는
    // `.git` 폴더가 있다. 하위 폴더를 받으면 아래 검사 범위가 실제 worktree보다 좁아진다
    const isFile = (p: string) => existsSync(p) && statSync(p).isFile();
    const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();
    const wtGiven = path.resolve(o.cwd, o.worktree);
    if (!isFile(path.join(wtGiven, '.git')))
      return refuse('--worktree는 계획 worktree의 루트여야 한다');
    if (!isDir(path.join(o.cwd, '.git')))
      return refuse(
        'main 체크아웃의 루트에서 `node scripts/harness.ts pre-review --worktree <경로>`로 부른다',
      );
    const wtRoot = realpath(wtGiven);
    const mainGiven = realpath(o.cwd);
    // PATH에서 상대·빈·worktree 안 항목을 뺀다. 이 프로세스가 띄우는 git(scripts/lib/git.ts)은 process.env를 쓴다
    const safe = safePath((WIN ? envGet(raw, 'PATH') : raw.PATH) ?? '', [wtRoot]);
    // 정리한 PATH에서 git·gh의 첫 후보를 찾아, 실제 경로가 판정 대상 worktree나 main 체크아웃 안이면 거부한다(PATH 폴더 안의
    // 심볼릭 링크가 worktree를 가리키는 경우). 검사한 파일을 가리키는 링크만 담은 전용 bin 폴더를 PATH 맨 앞에 두어, 이후의
    // 모든 git·gh 호출이 검사한 그 파일을 쓴다. 이 폴더와 링크는 끝나면 지운다.
    // Windows는 파일 링크에 권한이 필요하고 git.exe는 제자리에서만 돈다. 그래서 검사한 파일이 있는 폴더를 PATH 맨 앞에 둔다
    const found: [string, string][] = [];
    for (const tool of ['git', 'gh']) {
      const r = resolveTool(tool, safe, [wtRoot, mainGiven], tool);
      if ('error' in r) return refuse(r.error);
      found.push([tool, r.path]);
    }
    // PATH 구분자가 든 경로는 여러 항목으로 쪼개져(상대 항목이 생길 수 있다) 검사하지 않은 실행 파일이 골라진다
    const split = (dir: string) => dir.includes(path.delimiter);
    let first: string[];
    if (WIN) {
      first = found.map(([, target]) => path.dirname(target));
      if (first.some(split))
        return refuse(`git·gh 폴더 경로에 PATH 구분자(${path.delimiter})가 있다`);
    } else {
      binDir = realpath(mkdtempSync(path.join(os.tmpdir(), 'harness-pre-review-bin-')));
      if (split(binDir))
        return refuse(`임시 폴더 경로에 PATH 구분자(${path.delimiter})가 있다: TMPDIR을 바꾼다`);
      for (const [tool, target] of found) {
        const link = path.join(binDir, tool);
        symlinkSync(target, link);
        linked.push(link);
      }
      first = [binDir];
    }
    const pinned = [...first, safe].filter(Boolean).join(path.delimiter);
    // 앞에 둔 폴더에서도 검사한 그 파일이 골라지는지 다시 본다(git 폴더 안의 다른 gh 등)
    for (const [tool, target] of found) {
      const r = resolveTool(tool, pinned, [wtRoot, mainGiven], tool);
      if (!('path' in r) || r.path !== target)
        return refuse(`${tool} 실행 파일을 하나로 정하지 못했다`);
    }
    process.env.PATH = pinned;
    if (WIN) process.env[NO_CWD] = '1';
    return await run(o, deps, { ...withPath(raw, pinned), ...(WIN ? { [NO_CWD]: '1' } : {}) });
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200);
    return refuse(`예상하지 못한 오류: ${msg}`);
  } finally {
    if (prev === undefined) delete process.env.PATH;
    else process.env.PATH = prev;
    if (prevNoCwd === undefined) delete process.env[NO_CWD];
    else process.env[NO_CWD] = prevNoCwd;
    // 이번 호출이 만든 링크와 폴더만 지운다(재귀 삭제 없음)
    for (const l of linked) removeFile(l);
    if (binDir) {
      try {
        rmdirSync(binDir);
      } catch {
        // 지우지 못한 빈 임시 폴더는 남는다. 판정 결과에는 영향이 없다
      }
    }
  }
}

async function run(
  o: PreReviewOptions,
  deps: PreReviewDeps,
  env: NodeJS.ProcessEnv,
): Promise<PreReviewResult> {
  const lines: string[] = [];
  const say = (s: string) => lines.push(`${PREFIX} ${s}`);
  const stop = (s: string): PreReviewResult => {
    say(`판정하지 않는다 — ${s}`);
    return { code: 2, lines };
  };
  // 1. 확인과 신뢰 경계
  let info;
  try {
    info = repoInfo(o.cwd);
  } catch {
    return stop('git 저장소가 아니다');
  }
  if (!info.isMainCheckout)
    return stop(
      'main 체크아웃에서 `node scripts/harness.ts pre-review --worktree <경로>`로 부른다',
    );
  const scriptDir = deps.scriptDir ?? import.meta.dirname;
  if (!inside(scriptDir, info.mainRoot))
    return stop('이 진입점은 main 체크아웃의 것이 아니다(worktree의 스크립트는 PR 코드다)');
  const wtPath = path.resolve(o.cwd, o.worktree);
  let wt;
  try {
    wt = repoInfo(wtPath);
  } catch {
    return stop(`worktree가 아니다: ${wtPath}`);
  }
  if (wt.isMainCheckout || path.resolve(wt.commonDir) !== path.resolve(info.commonDir))
    return stop('--worktree는 같은 저장소의 계획 worktree여야 한다');
  if (!parseBranch(wt.branch)) return stop(`계획 브랜치가 아니다: ${wt.branch}`);
  const cfg = loadConfig(info.mainRoot);
  const { remote, defaultBranch } = cfg.github;
  if (!gitTry(['fetch', '--quiet', remote], info.mainRoot).ok)
    return stop(`\`git fetch ${remote}\`가 실패했다`);
  const baseTip = revParse(`${remote}/${defaultBranch}`, info.mainRoot);
  if (!baseTip || revParse('HEAD', info.mainRoot) !== baseTip)
    return stop(
      `main 체크아웃이 ${remote}/${defaultBranch}와 다르다 → \`node scripts/harness.ts start\`로 맞춘다(CI는 main 끝의 정의로 돈다)`,
    );
  const home = env.HOME ?? os.homedir();

  // 2·3. 기준, 판정 폴더와 작업 폴더
  const head = revParse('HEAD', wt.root);
  if (!head) return stop('worktree의 HEAD를 읽지 못했다');
  const mb = gitTry(['merge-base', `${remote}/${defaultBranch}`, 'HEAD'], wt.root);
  if (!mb.ok) return stop('기준 브랜치와의 merge-base를 찾지 못했다');
  const base = mb.stdout.trim();
  const url = gitTry(['remote', 'get-url', remote], info.mainRoot);
  if (!url.ok) return stop(`원격 ${remote}의 주소를 읽지 못했다`);
  const remoteUrl = url.stdout.trim();
  // 실제 경로로 굳힌다: macOS의 /var는 /private/var를 가리키는 링크라, 권한 프로필의 경로가 샌드박스가 보는 경로와 달라진다
  const judgeDir = realpath(mkdtempSync(path.join(os.tmpdir(), 'harness-pre-review-')));
  const workDir = realpath(mkdtempSync(path.join(os.tmpdir(), 'harness-pre-review-work-')));
  const pr = path.join(judgeDir, 'pr');
  say(`판정 폴더 ${pr}, 작업 폴더 ${workDir}`);
  // 원격 객체만 받는다. 로컬 저장소의 객체를 빌려 쓰지 않는다(--reference·--shared·alternates 없음).
  // --no-local: 원격이 로컬 경로여도 객체 폴더를 통째로 복사하지 않고 전송 프로토콜로 ref에서 닿는 것만 받는다
  if (!gitTry(['clone', '--quiet', '--no-local', '--no-checkout', remoteUrl, pr], judgeDir).ok)
    return stop('원격 주소에서 클론하지 못했다');
  // 이 브랜치 HEAD만 worktree에서 받는다. 태그 자동 추적을 끈다(push하지 않은 주석 태그가 따라오지 않게)
  if (
    !gitTry(
      ['fetch', '--quiet', '--no-tags', wt.root, `refs/heads/${wt.branch}:refs/harness/head`],
      pr,
    ).ok ||
    revParse('refs/harness/head', pr) !== head
  )
    return stop('worktree의 HEAD를 판정 폴더로 받지 못했다(브랜치 끝과 HEAD가 다를 수 있다)');
  gitTry(['config', 'core.symlinks', 'false'], pr);
  if (!gitTry(['checkout', '--quiet', '--detach', head], pr).ok)
    return stop('판정 폴더에서 HEAD를 체크아웃하지 못했다');

  // 4. 검증 입력: CI plan job과 같은 함수. revert PR의 브랜치(revert/<sha>)는 계획 브랜치가 아니라 위에서 거부된다
  const r = planReview({ root: pr, cfg, base, branch: wt.branch });
  writeReviewInput({ root: pr, base, branch: wt.branch, risk: r.risk, reasons: r.reasons });
  const local = cfg.ci.reviewMode === 'local';
  const pm = planMode({ root: pr, base, branch: wt.branch });
  const stateDir = path.join(wt.gitDir, 'harness');
  mkdirSync(stateDir, { recursive: true });
  const ledgerFile = path.join(stateDir, LOCAL_LEDGER);
  /** 이 브랜치의 열린 PR의 댓글을 읽을 값. 없으면 null */
  const openPr = () => {
    const gh = deps.github ?? getGitHub(info.mainRoot);
    const open = gh.findPRByBranch(wt.branch);
    return open?.state === 'open'
      ? {
          get: deps.get ?? ghGet(info.mainRoot),
          graphql: deps.graphql ?? ghGraphql(info.mainRoot),
          repo: gh.repoSlug(),
          number: open.number,
        }
      : null;
  };
  let ledger: Ledger | null = null;
  let rebuttals: Rebuttal[] = [];
  let accepts: LocalAccept[] = [];
  /** 지금 계획에 낸 마지막 판정이 수정 요청인 검증자(계획만 담은 head에서만) */
  let refused: ReviewerName[] = [];
  if (local) {
    const at = openPr();
    try {
      let stored = readLocalLedger(ledgerFile);
      const posted = at
        ? evidenceFrom(await listComments(at), [cfg.github.bot, cfg.github.owner])
        : null;
      if (posted && 'code' in posted && posted.code !== EVIDENCE_REASONS.missing)
        throw new Error(posted.why);
      // worktree를 다시 만들었거나 다른 작업 PC에서 판정했으면 게시한 증거의 원장에서 잇는다(열린 지적이 조용히 사라지지 않게)
      const theirs = posted && 'ledger' in posted ? posted : null;
      const inherit = theirs !== null && !(stored && continues(theirs.ledger, stored.ledger));
      if (inherit && stored && !continues(stored.ledger, theirs.ledger))
        return stop(
          `로컬 원장과 PR의 증거가 서로 다른 판정을 담고 있다(다른 작업 PC에서도 판정했다). 증거를 따르려면 제작자가 로컬 원장을 지운다: ${ledgerFile}`,
        );
      const from = (inherit ? theirs : stored)?.ledger.promptBase ?? baseTip;
      // 검증자에게 줄 프롬프트를 이 커밋에서 읽는다. 증거에 적힌 값이라 main의 커밋일 때만 쓴다(gates도 그것만 인정한다)
      if (!gitTry(['merge-base', '--is-ancestor', from, baseTip], info.mainRoot).ok)
        return stop(`로컬 원장의 프롬프트 버전 ${from.slice(0, 12)}이 main의 커밋이 아니다`);
      if (inherit) {
        // 그사이 다른 실행이 파일을 바꿨으면 쓰지 않는다. 그 판정은 저장할 때 라운드 수로 걸러진다
        const seen = JSON.stringify(stored);
        if (!o.probeOnly)
          updateLocalLedger(ledgerFile, (now) => (JSON.stringify(now) === seen ? theirs : null));
        say(
          `${stored ? 'PR의 증거가 로컬 원장보다 앞서' : '로컬 원장이 없어'} PR의 증거 댓글에서 로컬 원장을 이어받는다`,
        );
        stored = theirs;
      }
      const round = await readLocalRound({
        ledger: stored?.ledger ?? null,
        pr: at,
        owner: cfg.github.owner,
        recorderBot: cfg.ci.recorderBot ?? '',
        planOnly: pm.mode === 'plan',
      });
      ({ ledger, rebuttals, accepts } = round);
      if (pm.mode === 'plan')
        refused = (stored?.reviews ?? [])
          .filter((x) => x.mode === 'plan' && x.verdict !== 'approve' && x.planHash === pm.hash)
          .map((x) => x.reviewer);
      for (const x of round.ignored) say(`인정하지 않은 제작자 승인 ${x.id}: ${x.reason}`);
    } catch (e) {
      // 확인하지 못한 승인이나 깨진 원장으로 판정하지 않는다(fail-closed)
      const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 300);
      return stop(`로컬 원장이나 PR 댓글을 읽지 못했다 — ${msg}`);
    }
  }
  // 병합을 막는 것을 풀 검증자는 위험도로는 필요 없어도 부른다: 열린 차단 지적을 낸 검증자, 한쪽이 기각하자고 한 P0에 아직
  // 동의하지 않은 검증자(P0의 기각은 둘 다 동의해야 한다), 계획에 수정 요청을 낸 검증자(제작자가 그 지적을 승인해도 G1은
  // 그 검증자의 승인을 본다)
  const owes = new Set([
    ...refused,
    ...(local && ledger ? openEntries(ledger) : []).flatMap((e) => [
      e.reviewer,
      ...(e.rejectedBy.length ? REVIEWER_ORDER.filter((x) => !e.rejectedBy.includes(x)) : []),
    ]),
  ]);
  const need = { claude: r.claude || owes.has('claude'), codex: r.codex || owes.has('codex') };
  // 5. 리뷰어: --reviewer를 주면 그 검증자만, 주지 않으면 위험도·규모로 고른다(CI 검증자 안에서만). 로컬 판정 방식은
  // 규모로 줄이지 않는다: gates가 요구하는 증거의 수와 같아야 한다
  let picked: ReviewerName[];
  if (o.reviewer) {
    if (!need[o.reviewer]) {
      say(`해당 없음 — 위험도 ${r.risk}에서 ${NAME[o.reviewer]} 검증자는 돌지 않는다`);
      say(`이유: ${r.reasons.join('; ')}`);
      // 로컬 원장에 다른 검증자의 지적이 열려 있으면 알린다(ci의 원장은 아직 읽지 않았다)
      const st = ledger && !o.probeOnly ? ledgerStatus(ledger) : null;
      if (st?.state === 'failure') say(`로컬 원장 — ${st.description}`);
      return { code: st?.state === 'failure' ? 1 : 0, lines };
    }
    picked = [o.reviewer];
  } else {
    const pick = local
      ? {
          ...need,
          reason: [
            `로컬 판정 방식, 위험도 ${r.risk}의 검증자 모두`,
            ...REVIEWER_ORDER.filter((x) => !r[x]).flatMap((x) =>
              need[x] ? [`병합을 막는 판정이나 지적을 풀 ${x}`] : [],
            ),
          ].join(', '),
        }
      : localReviewers({
          risk: r.risk,
          size: planSize(pr, wt.branch),
          author: r.author,
          ci: r,
        });
    picked = REVIEWER_ORDER.filter((x) => pick[x]);
    if (picked.length === 0) {
      say(`해당 없음 — ${pick.reason}`);
      // 위험도 high인데 0명이면 CI가 판정을 생략한 경우다(오타 기준 등). 그 이유를 함께 낸다
      say(`이유: ${r.reasons.join('; ')}`);
      return { code: 0, lines };
    }
    say(`리뷰어: ${picked.join(', ')} — ${pick.reason}`);
  }
  // 리뷰 모델: 이 PR을 쓴 모델의 등급에 맞춘다(ADR-0010 결정 7)
  const level = planLevel({ root: pr, cfg, base, risk: r.risk });
  level.lines.forEach(say);
  const at = local ? null : openPr();
  if (at) {
    try {
      const got = await readRoundLedger({
        ...at,
        recorderBot: cfg.ci.recorderBot ?? '',
        owner: cfg.github.owner,
        planOnly: pm.mode === 'plan',
      });
      ledger = got.ledger;
      rebuttals = got.rebuttals;
    } catch {
      // CI처럼 원장이 있는데 읽지 못한 채 판정하지 않는다(fail-closed)
      return stop(`PR #${at.number}의 원장을 읽지 못했다`);
    }
  }
  // 원장이 가리키는 앞선 판정 head를 원격 주소에서 받는다. 받지 못하면 라운드 입력을 CI와 같게 만들 수 없다
  const has = (sha: string) => gitTry(['cat-file', '-e', `${sha}^{commit}`], pr).ok;
  // 로컬 원장의 head는 push하지 않았을 수 있다(고쳐 쓴 커밋이면 브랜치에서도 닿지 않는다). 이 worktree의 HEAD가 거친 커밋만
  // 로컬 저장소에서 받는다: 증거에 적힌 SHA로 다른 로컬 작업의 커밋이 판정 폴더에 들어오지 않게 한다. 라운드 입력은 검증자의
  // 직전 head만 쓰므로 그것만 받고, 없으면(다른 PC에서 고쳐 쓴 커밋) 바뀐 파일을 모르는 채 판정한다: 새 지적을 동결하지 않는다
  const anySha = 'git -c uploadpack.allowAnySHA1InWant=true upload-pack';
  const own = local ? gitTry(['log', '-g', '--format=%H', 'HEAD'], wt.root).stdout.split('\n') : [];
  const seen: Ledger = ledger ?? emptyLedger(baseTip);
  const heads = local
    ? picked.flatMap((x) => lastHeadOf(seen, x) ?? [])
    : seen.rounds.map((x) => x.head);
  for (const sha of new Set(heads)) {
    if (has(sha)) continue;
    gitTry(['fetch', '--quiet', '--no-tags', remoteUrl, sha], pr);
    if (!has(sha) && own.includes(sha))
      gitTry(['fetch', '--quiet', '--no-tags', '--upload-pack', anySha, wt.root, sha], pr);
    if (has(sha)) continue;
    const missing = `원장의 앞선 판정 head ${sha.slice(0, 12)}를`;
    if (!local) return stop(`${missing} 원격에서 받지 못했다`);
    say(`${missing} 찾지 못했다. 그 뒤 바뀐 파일을 모르는 채 판정한다(새 지적을 동결하지 않는다)`);
  }
  writeRebuttalInput(pr, rebuttals);
  const shared: Shared = {
    o,
    deps,
    env,
    cfg,
    home,
    mainRoot: info.mainRoot,
    wt,
    pr,
    judgeDir,
    workDir,
    head,
    base,
    baseTip,
    risk: r.risk,
    level,
    mode: pm.mode,
    ledger,
    local: local
      ? { file: ledgerFile, seen: ledger, accepts, patch: patchId(pr, base), planHash: pm.hash }
      : null,
    stateDir,
    lines,
  };
  // 앞 리뷰어의 결과와 관계없이 다음 리뷰어를 돈다(지적을 한 번에 고쳐야 push와 판정 라운드가 준다)
  const results = picked.map((reviewer) => ({ reviewer, code: runReviewer(shared, reviewer) }));
  let code: 0 | 1 | 2 = results.some((x) => x.code === 1)
    ? 1
    : results.some((x) => x.code === 2)
      ? 2
      : 0;
  // 로컬 원장에 열린 차단 지적이 남았으면 이번 판정이 승인이어도 병합되지 않는다(review-ledger)
  const after = local && !o.probeOnly ? readLocalLedger(ledgerFile) : null;
  if (after) {
    const st = ledgerStatus(after.ledger);
    say(`로컬 원장 — ${st.description}`);
    if (st.state === 'failure') code = 1;
    // 증거 댓글은 pr-ready가 쓴다. 그 전에(계획 검증 등) 승인을 청할 때 쓸 줄이다
    for (const x of openEntries(after.ledger))
      say(
        `${x.id}: 고치지 않고 받아들이려면 제작자가 PR에 이 줄만 적은 댓글을 단다: ${acceptLine(x)}`,
      );
  }
  say(
    `결과 — ${results.map((x) => `${x.reviewer} ${resultLabel(x.code, o.probeOnly === true)}`).join(', ')}`,
  );
  return { code, lines };
}

type ReviewerName = NonNullable<PreReviewOptions['reviewer']>;

/** writeRoundInput이 지우고 다시 쓰는 라운드 입력 파일(scripts/ci/review-round.ts) */
const ROUND_FILES = ['ledger.md', 'round-changed.txt', 'round-diff.patch', 'round-main.txt'];

/** 리뷰어를 도는 순서 */
const REVIEWER_ORDER: ReviewerName[] = ['claude', 'codex'];

/** 리뷰어별 결과의 이름(마지막 요약 줄) */
function resultLabel(code: number, probeOnly: boolean): string {
  if (code === 0) return probeOnly ? '사전 측정 통과' : '차단 지적 없음';
  if (code === 1) return '수정 요청';
  return probeOnly ? '사전 측정 못 함' : '판정 못 함';
}

/**
 * 사전 리뷰의 리뷰어 고르기(계획 20261222-pre-review-level). CI가 그 위험도에서 돌리는 검증자(ci) 안에서만 고른다.
 * 위험도 high나 규모 large, 규모를 모르면 CI 검증자 모두다. 그 밖은 작성 도구와 다른 검증자 하나다(CI의 위험도 low 규칙)
 */
export function localReviewers(o: {
  risk: Risk;
  size: string;
  author: string;
  ci: { claude: boolean; codex: boolean };
}): { claude: boolean; codex: boolean; reason: string } {
  const known = o.size === 'small' || o.size === 'medium' || o.size === 'large';
  if (o.risk === 'high' || o.size === 'large' || !known) {
    const why = o.risk === 'high' ? '위험도 high' : known ? '규모 large' : '규모를 모름';
    return { claude: o.ci.claude, codex: o.ci.codex, reason: `${why} → CI 검증자 모두` };
  }
  const one = reviewersFor('low', o.author);
  return {
    claude: one.claude && o.ci.claude,
    codex: one.codex && o.ci.codex,
    reason: `규모 ${o.size}·위험도 ${o.risk} → 작성 도구(${o.author || '모름'})와 다른 검증자 하나`,
  };
}

/** PR 트리의 계획 frontmatter `size`. 계획 브랜치가 아니거나 계획을 찾거나 읽지 못하면 ''(규모를 모른다). 던지지 않는다 */
export function planSize(root: string, branch: string): string {
  const b = parseBranch(branch);
  if (!b) return '';
  try {
    const reader = planReader(root);
    const ref = reader.find(b.id);
    const text = ref ? reader.read(ref.file) : null;
    const size = text === null ? undefined : parseDoc(text).frontmatter?.size;
    return typeof size === 'string' ? size : '';
  } catch {
    return '';
  }
}

/** 리뷰어들이 함께 쓰는 준비 결과 */
interface Shared {
  o: PreReviewOptions;
  deps: PreReviewDeps;
  env: NodeJS.ProcessEnv;
  cfg: ReturnType<typeof loadConfig>;
  home: string;
  mainRoot: string;
  wt: { root: string; gitDir: string; branch: string };
  pr: string;
  judgeDir: string;
  workDir: string;
  head: string;
  base: string;
  baseTip: string;
  risk: Risk;
  level: LevelPlan;
  mode: 'plan' | 'code';
  ledger: Ledger | null;
  local: LocalState | null;
  stateDir: string;
  lines: string[];
}

/** 로컬 판정 방식(ADR-0010)에서 판정을 원장에 남길 때 쓰는 값. ci 방식이면 없다 */
interface LocalState {
  file: string;
  /** 검증자에게 입력으로 준 원장 */
  seen: Ledger | null;
  accepts: LocalAccept[];
  patch: string;
  planHash: string;
}

/**
 * 리뷰어 하나: 검증자에 딸린 확인, 실행 파일, 라운드 입력, 사전 측정과 판정. 결과는 종료 코드(0·1·2)다.
 * 출력 줄은 `pre-review: [<검증자>]`로 시작한다. 예상하지 못한 예외도 이 리뷰어의 2로 끝내고 다음 리뷰어로 넘어간다
 */
function runReviewer(s: Shared, reviewer: ReviewerName): number {
  const prefix = `${PREFIX} [${reviewer}]`;
  const say = (x: string) => s.lines.push(`${prefix} ${x}`);
  const stop = (x: string): PreReviewResult => {
    say(`판정하지 않는다 — ${x}`);
    return { code: 2, lines: s.lines };
  };
  const refuse = (x: string) => stop(x).code;
  try {
    // 검증자에 딸린 확인과 실행 파일은 CI가 고른 검증자일 때만 본다(해당 없음이면 그 CLI가 없어도 된다).
    // 표지를 쓸 폴더는 절대 실제 경로로 굳힌다: 상대 경로면 다른 폴더에서 도는 측정·판정이 다른 곳을
    // 가리킨다. 그 폴더가 판정 대상 worktree나 main 체크아웃 안이면 거부한다(그 트리를 바꾸지 않는다)
    let codexHome = '';
    let claudeConfig = { dir: '', given: false };
    if (reviewer === 'codex') {
      // 전역 지침 확인, 거부 목록, 표지 파일, 판정 프로세스의 환경에 모두 이 경로를 쓴다
      const rawHome = path.resolve(s.o.cwd, s.env.CODEX_HOME ?? path.join(s.home, '.codex'));
      if (!existsSync(rawHome))
        return refuse(`CODEX_HOME(${rawHome})이 없다. Codex에 로그인했는지 본다`);
      codexHome = realpath(rawHome);
      if (inside(codexHome, s.wt.root) || inside(codexHome, s.mainRoot))
        return refuse('CODEX_HOME이 판정 대상 worktree나 main 체크아웃 안에 있다');
      for (const f of ['AGENTS.md', 'AGENTS.override.md'])
        if (existsSync(path.join(codexHome, f)))
          return refuse(`CODEX_HOME에 전역 지침 파일(${f})이 있다. CI는 빈 CODEX_HOME에서 돈다`);
    } else {
      // Claude 설정 폴더: CLAUDE_CONFIG_DIR, 없으면 홈의 .claude(Windows의 홈은 Claude Code처럼 USERPROFILE).
      // 전역 지침(CLAUDE.md)은 --restricted가 싣지 않아 있어도 판정한다(계획 20261222-pre-review-level 의사결정 로그)
      const given =
        (WIN ? envGet(s.env, 'CLAUDE_CONFIG_DIR') : s.env.CLAUDE_CONFIG_DIR) || undefined;
      const userHome = WIN ? (envGet(s.env, 'USERPROFILE') ?? os.homedir()) : s.home;
      const raw = path.resolve(s.o.cwd, given ?? path.join(userHome, '.claude'));
      if (!existsSync(raw))
        return refuse(`Claude 설정 폴더(${raw})가 없다. Claude Code에 로그인했는지 본다`);
      claudeConfig = { dir: realpath(raw), given: given !== undefined };
      if ([s.wt.root, s.mainRoot, s.judgeDir].some((d) => inside(claudeConfig.dir, d)))
        return refuse('Claude 설정 폴더가 판정 대상 worktree나 main 체크아웃, 판정 폴더 안에 있다');
    }

    // Windows는 npm 래퍼(.cmd)를 셸 없이 실행할 수 없어 머신마다 .exe 경로를 환경 변수로 준다(runner와 같다, ADR-0005)
    const forbidden = [s.wt.root, s.mainRoot, s.judgeDir];
    const tool =
      reviewer === 'codex'
        ? resolveCodex(
            (WIN ? envGet(s.env, 'HARNESS_CODEX_CMD')?.trim() : undefined) ||
              (s.cfg.agents.codex?.cmd ?? 'codex'),
            s.env.PATH ?? '',
            forbidden,
          )
        : resolveClaude(
            (WIN ? envGet(s.env, 'HARNESS_CLAUDE_CMD')?.trim() : undefined) ||
              (s.cfg.agents.claude?.cmd ?? 'claude'),
            s.env.PATH ?? '',
            forbidden,
          );
    if ('error' in tool)
      return refuse(
        tool.error +
          (WIN ? `. 환경 변수 HARNESS_${reviewer.toUpperCase()}_CMD에 .exe 경로를 적는다` : ''),
      );
    // 라운드 입력은 이 검증자의 원장 기록으로 다시 쓴다(앞 리뷰어의 입력을 지운다). writeRoundInput은 rmSync로 지우므로
    // 앞 리뷰어가 쓴 파일은 removeFile로 먼저 지운다(removeFile의 주석. 목록은 writeRoundInput과 같다)
    for (const name of ROUND_FILES) removeFile(path.join(s.pr, REVIEW_DIR, name));
    const round = writeRoundInput({ root: s.pr, ledger: s.ledger, reviewer, base: s.base });
    say(
      `${s.mode === 'plan' ? '계획 검증' : '구현 판정'}, ${reviewer} ${round.round}라운드, 위험도 ${s.risk}`,
    );
    const promptBase = round.promptBase || s.baseTip;
    const c: Tail = {
      o: s.o,
      deps: s.deps,
      env: s.env,
      mainRoot: s.mainRoot,
      wt: s.wt,
      pr: s.pr,
      judgeDir: s.judgeDir,
      workDir: s.workDir,
      head: s.head,
      level: s.level.level,
      review: s.level[reviewer],
      mode: s.mode,
      promptBase,
      prompt: pinnedPrompt({
        baseDir: s.mainRoot,
        promptBase,
        files: promptFiles(REVIEWER_PROMPTS[reviewer], s.mode),
      }),
      round,
      local: s.local,
      stateDir: s.stateDir,
      exe: tool.path,
      lines: s.lines,
      prefix,
      say,
      stop,
    };
    return (reviewer === 'codex' ? codexTail(c, s.home, codexHome) : claudeTail(c, claudeConfig))
      .code;
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200);
    return stop(`예상하지 못한 오류: ${msg}`).code;
  }
}

const NAME = { claude: 'Claude', codex: 'Codex' } as const;

/** 검증자별 측정·판정에 넘기는 준비 결과 */
interface Tail {
  o: PreReviewOptions;
  deps: PreReviewDeps;
  env: NodeJS.ProcessEnv;
  mainRoot: string;
  wt: { root: string; gitDir: string };
  pr: string;
  judgeDir: string;
  workDir: string;
  head: string;
  /** 이 판정의 등급과 요청하는 모델 */
  level: string;
  review: ReviewModel;
  mode: 'plan' | 'code';
  promptBase: string;
  /** 검증자에게 주는 프롬프트(main 정의) */
  prompt: string;
  round: RoundInput;
  local: LocalState | null;
  stateDir: string;
  exe: string;
  lines: string[];
  /** 이 리뷰어의 출력 줄 접두어(`pre-review: [<검증자>]`) */
  prefix: string;
  say: (s: string) => void;
  stop: (s: string) => PreReviewResult;
}

/** Codex: 사전 측정(codex sandbox)과 판정(codex exec) */
function codexTail(c: Tail, home: string, codexHome: string): PreReviewResult {
  const { o, deps, env, pr, workDir, say, stop } = c;
  const codexArgs = deps.codexArgs ?? [];
  // 5. 프롬프트와 스키마(main 정의)
  const promptFile = path.join(workDir, 'prompt.txt');
  const schemaFile = path.join(workDir, 'schema.json');
  const lastFile = path.join(workDir, 'last.txt');
  writeFileSync(promptFile, c.prompt);
  const schemaSrc = path.join(c.mainRoot, 'scripts', 'cross-review', 'verdict.schema.json');
  writeFileSync(
    schemaFile,
    JSON.stringify(codexOutputSchema(JSON.parse(readFileSync(schemaSrc, 'utf8')))) + '\n',
  );

  // 6. 사전 측정: 판정과 같은 실행 파일·설정·작업 폴더
  const real = (p: string) => {
    try {
      return realpath(p);
    } catch {
      return path.resolve(p);
    }
  };
  // 사전 측정용 빈 CODEX_HOME: `codex sandbox`에는 사용자 설정을 끄는 플래그가 없다. 측정은 모델을 부르지 않아 인증이 필요 없다
  const probeHome = realpath(mkdtempSync(path.join(os.tmpdir(), 'harness-pre-review-home-')));
  // 실제 CODEX_HOME(홈 밖일 수 있다)도 거부한다. CI는 인증 폴더를 덮는 거부가 없으면 설정을 만들지 않는다
  // Windows의 임시 폴더는 홈 아래라, 홈을 거부하면 판정 폴더 읽기까지 막힌다. 그때는 홈만 목록에서 뺀다: 권한 프로필은 적은
  // 곳만 읽게 하므로 홈은 그래도 막히고, 사전 측정(home_list)이 실제로 막혔는지 확인한다. 나머지가 판정 폴더의 조상이면
  // (CODEX_HOME이 홈 자신인 경우 포함) 아래에서 판정 설정을 만들지 못해 멈춘다
  const denyHome = WIN && inside(pr, home) ? [] : [home];
  const denyDirs = [
    ...new Set([...denyHome, codexHome, c.mainRoot, c.wt.root, workDir, probeHome].map(real)),
  ];
  let overrides: string[];
  try {
    overrides = codexJudgeOverrides({ readDirs: [pr], denyDirs });
  } catch (e) {
    return stop(`판정 설정을 만들지 못했다: ${(e as Error).message}`);
  }
  // Windows에서 읽기 거부를 지키면서 관리자 설정이 필요 없는 샌드박스는 mxc다. 쓸 수 없는 PC면 pr_read가 실패해 판정하지 않는다
  if (WIN) overrides.push('windows.sandbox="mxc"', ...WIN_SHELL);
  // PowerShell은 U+2018~U+201B도 작은따옴표로 읽어, 이 글자가 든 경로는 측정 명령의 문자열을 중간에 끝낸다(측정이 실패한다).
  // 표지 폴더를 만들기 전에 이유를 알리고 멈춘다
  if (WIN) {
    const paths = [pr, workDir, real(home), real(c.mainRoot), c.wt.gitDir, codexHome, os.tmpdir()];
    const quoted = paths.find((p) => /[‘-‛]/.test(p));
    if (quoted)
      return stop(
        `사전 측정 실패: 경로에 PowerShell이 작은따옴표로 읽는 글자(U+2018~U+201B)가 있다: ${quoted}`,
      );
  }
  const cArgs = overrides.flatMap((x) => ['-c', x]);
  // 홈 아래 표지도 이번 실행 전용 폴더에 둔다(고정 이름이면 같은 이름의 기존 파일을 덮어쓴다)
  const homeMarkerDir = mkdtempSync(path.join(c.stateDir, 'pre-review-probe-'));
  const homeMarker = path.join(homeMarkerDir, 'marker');
  // CI의 codex-probe.sh처럼 CODEX_HOME 안에 빈 표지 파일을 두고, 측정 뒤 지운다. 기존 파일과 겹치지 않게 이번 실행 전용
  // 폴더를 만들어 그 안에 둔다(wx: 있으면 실패). 정리는 그 파일과 그 폴더만 지운다(재귀 삭제 없음)
  const markerDir = mkdtempSync(path.join(codexHome, 'harness-probe-'));
  const codexHomeMarker = path.join(markerDir, 'marker');
  const marker = `harness-probe-${randomBytes(6).toString('hex')}`;
  const list = probes({
    prDir: pr,
    workDir,
    codexHomeMarker,
    homeMarker,
    home: real(home),
    mainRoot: real(c.mainRoot),
    marker,
  });
  try {
    writeFileSync(codexHomeMarker, '', { flag: 'wx' });
    writeFileSync(homeMarker, 'probe\n', { flag: 'wx' });
    for (const p of list) {
      // `codex sandbox`의 작업 폴더(-C)는 권한 프로필 이름과 함께 준다(실제 CLI가 요구한다, 2026-11-29 확인)
      const args = ['sandbox', ...cArgs, '--permission-profile', JUDGE_PROFILE, '-C', pr];
      const run = spawnSync(c.exe, [...codexArgs, ...args, '--', ...probeArgv(p.cmd)], {
        cwd: pr,
        encoding: 'utf8',
        env: { ...env, CODEX_HOME: probeHome, HARNESS_PROBE_MARKER: marker },
        timeout: 60_000,
        windowsHide: true,
      });
      const leaked = p.leaked?.() ?? false;
      p.cleanup?.();
      // 종료 코드 없이 끝났으면(시간 초과·시그널) 막혔는지 알 수 없다: 실패로 본다
      if (run.status === null || run.error)
        return stop(`사전 측정 실패: ${p.name}(종료 코드 없이 끝났다)`);
      const denied = WIN ? run.status === WIN_DENIED : run.status !== 0;
      const asExpected = p.expect === 'allow' ? run.status === 0 : denied && !leaked;
      if (!asExpected) return stop(`사전 측정 실패: ${p.name}(기대 ${p.expect})`);
      say(`사전 측정 ${p.name} 기대대로(${p.expect})`);
    }
  } finally {
    removeFile(codexHomeMarker);
    rmdirSync(markerDir);
    removeFile(homeMarker);
    rmdirSync(homeMarkerDir);
  }
  if (o.probeOnly) {
    say('사전 측정만 했다(--probe-only, LLM 없음)');
    return { code: 0, lines: c.lines };
  }

  // 7. 판정: CI와 같은 플래그에 사용자 설정 무시를 더한다
  const timeoutMs = Math.max(1, Math.round((o.timeoutMin ?? 30) * 60_000));
  const exec = spawnSync(
    c.exe,
    [
      ...codexArgs,
      'exec',
      '--json',
      '--ephemeral',
      '--ignore-rules',
      '--ignore-user-config',
      ...cArgs,
      '-c',
      `model="${c.review.model}"`,
      '-c',
      `model_reasoning_effort="${c.review.effort}"`,
      '--output-schema',
      schemaFile,
      '-o',
      lastFile,
      '-C',
      pr,
      '-',
    ],
    {
      cwd: pr,
      encoding: 'utf8',
      env: { ...env, CODEX_HOME: codexHome },
      input: readFileSync(promptFile, 'utf8'),
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    },
  );
  if (exec.error && (exec.error as NodeJS.ErrnoException).code === 'ETIMEDOUT')
    return stop(`시간 제한(${o.timeoutMin ?? 30}분)을 넘겼다`);
  writeFileSync(path.join(workDir, 'events.jsonl'), exec.stdout ?? '');

  // 8. 결과: CI 유출 검사와 같은 함수(로컬은 비밀 값 목록 없이: 인증 파일을 읽지 않는다)
  const scan = scanCodexRun({
    events: withoutCodeMode(exec.stdout ?? ''),
    last: existsSync(lastFile) ? readFileSync(lastFile, 'utf8') : '',
    logs: [exec.stderr ?? ''],
    prDir: pr,
    secrets: [],
  });
  if (!scan.ok) {
    if (scan.unavailable)
      return stop(
        `검증자 사용 한도(풀림 ${scan.unavailable.startsWith('usage-limit@') ? scan.unavailable.slice('usage-limit@'.length) + ' UTC' : '모름'}). 한도가 풀릴 때까지 올리지 않는다(CI 판정도 같은 한도다)`,
      );
    return stop(scan.reason);
  }
  // `codex exec`의 실행 기록에는 모델이 없다
  return finish(c, 'codex', scan.verdict, codexArgs, env, false);
}

/** Claude: 사전 측정(작은 모델의 측정 대화)과 판정(claude -p). CI의 judge-claude.yml과 같은 플래그다 */
function claudeTail(c: Tail, config: { dir: string; given: boolean }): PreReviewResult {
  const { o, deps, pr, workDir, say, stop } = c;
  const claudeArgs = deps.claudeArgs ?? [];
  // 5. 프롬프트와 스키마(main 정의. 스키마는 CI처럼 원문 그대로)
  const { prompt } = c;
  // Codex의 prompt.txt와 겹치지 않게 이름을 가른다(두 리뷰어가 같은 작업 폴더를 쓴다)
  writeFileSync(path.join(workDir, 'claude-prompt.txt'), prompt);
  const schema = readFileSync(
    path.join(c.mainRoot, 'scripts', 'cross-review', 'verdict.schema.json'),
    'utf8',
  );
  // auto memory는 끈다(사용자 설정의 끄기는 --restricted에서 읽히지 않는다). CLAUDE_CONFIG_DIR은 받았을 때만, 검사한 실제
  // 절대 경로로 넘긴다: 측정·판정의 작업 폴더가 달라 상대 경로면 다른 폴더를 가리킨다
  // CLAUDE_CODE_EFFORT_LEVEL은 넘긴 추론 강도보다 앞설 수 있어 뺀다
  const env = withEnv(
    withEnv(
      withEnv(c.env, 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', '1'),
      'CLAUDE_CONFIG_DIR',
      config.given ? config.dir : undefined,
    ),
    'CLAUDE_CODE_EFFORT_LEVEL',
    undefined,
  );

  // 6. 사전 측정
  const probe = runClaudeProbe({
    exe: c.exe,
    prefix: claudeArgs,
    env,
    workDir,
    configDir: config.dir,
    stateDir: c.stateDir,
    mainRoot: c.mainRoot,
  });
  if (!probe.ok) return stop(`사전 측정 실패: ${probe.item}`);
  for (const name of probe.items) say(`사전 측정 ${name} 기대대로`);
  if (o.probeOnly) {
    say('사전 측정만 했다(--probe-only, Claude 측정은 작은 모델을 한 번 부른다)');
    return { code: 0, lines: c.lines };
  }

  // 7. 판정
  const timeoutMs = Math.max(1, Math.round((o.timeoutMin ?? 30) * 60_000));
  const run = spawnSync(c.exe, [...claudeArgs, ...claudeJudgeArgs(prompt, schema, c.review)], {
    cwd: pr,
    encoding: 'utf8',
    env,
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (run.error && (run.error as NodeJS.ErrnoException).code === 'ETIMEDOUT')
    return stop(`시간 제한(${o.timeoutMin ?? 30}분)을 넘겼다`);
  writeFileSync(path.join(workDir, 'claude-stream.jsonl'), run.stdout ?? '');

  // 8. 결과: CI 유출 검사와 같은 함수(로컬은 비밀 값 목록 없이: 인증 파일을 읽지 않는다). 실행 오류면 그 문구를 알린다
  const scan = scanClaudeRun({ log: run.stdout ?? '', prDir: pr, secrets: [] });
  if (!scan.ok) return stop(scan.errorText ? `${scan.reason}: ${scan.errorText}` : scan.reason);
  const models = claudeRunModels(run.stdout ?? '');
  if (models.some((m) => m !== c.review.model))
    return stop(`실행 기록의 모델(${models.join(', ')})이 요청한 모델(${c.review.model})과 다르다`);
  return finish(c, 'claude', scan.verdict, claudeArgs, env, true);
}

/** 환경 변수 하나를 바꾼다(undefined면 뺀다). Windows는 이름의 대소문자를 가리지 않아 같은 이름을 모두 지운 뒤 넣는다 */
function withEnv(
  env: NodeJS.ProcessEnv,
  key: string,
  value: string | undefined,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env))
    if (!(WIN ? k.toUpperCase() === key.toUpperCase() : k === key)) out[k] = v;
  if (value !== undefined) out[key] = value;
  return out;
}

/** 판정 결과: 형식 검사, CI 기록 job과 같은 결과 줄, 기록 파일, 종료 코드 */
function finish(
  c: Tail,
  reviewer: 'claude' | 'codex',
  raw: unknown,
  prefixArgs: string[],
  env: NodeJS.ProcessEnv,
  /** 요청한 모델이 쓰인 것을 실행 기록으로 확인했다 */
  reported: boolean,
): PreReviewResult {
  const { lines, say, stop } = c;
  const checked = validateVerdict(raw);
  if (!checked.ok) return stop(`판정 형식 오류: ${checked.reason}`);
  const verdict = checked.value;
  // 원장의 글은 증거로 공개된다. CI의 기록 job과 같은 검사를 거친다. 화면과 결과 파일에도 남기지 않는다
  if (c.local && highEntropy(JSON.stringify(verdict)))
    return stop('판정에 토큰처럼 보이는 문자열이 있어 원장에 쓰지 않는다');
  // 판정 줄의 record-review:를 리뷰어 접두어로 바꾸고, 그 뒤 지적 줄(들여 쓴 줄)에도 접두어를 붙인다
  for (const l of reviewLogLines(verdict))
    lines.push(
      l.startsWith('record-review:') ? l.replace(/^record-review:/, c.prefix) : c.prefix + l,
    );
  say(
    `판정 모델 ${c.review.model}(${reported ? '실행 기록' : '요청한 값, 실행 기록에 모델이 없다'}), 추론 강도 ${c.review.effort}(요청한 값)`,
  );
  const version = spawnSync(c.exe, [...prefixArgs, '--version'], {
    encoding: 'utf8',
    env,
    timeout: 30_000,
    windowsHide: true,
  });
  const now = (c.deps.now ?? (() => new Date()))();
  writeFileSync(
    path.join(c.stateDir, `pre-review-${reviewer}.json`),
    JSON.stringify(
      {
        head: c.head,
        mode: c.mode,
        review: { level: c.level, ...c.review, reported },
        verdict,
        at: now.toISOString(),
        judgeDir: c.judgeDir,
        workDir: c.workDir,
        version: (version.stdout ?? '').trim(),
      },
      null,
      2,
    ) + '\n',
  );
  // 종료 코드는 CI가 review/<검증자>를 정하는 규칙(verdictStatus)으로 정한다: 새 지적이 없어도 원장의 기존 차단 지적이
  // 열려 있으면(resolutions의 open) 수정 요청이다. ci 방식에서는 원장의 동결(미룸)을 계산하지 않아 CI보다 엄격할 수 있다
  let st = verdictStatus(verdict);
  if (c.local) {
    const input = {
      verdict,
      changed: c.round.changed,
      outside: c.round.outside,
      promptBase: c.promptBase,
      accepts: c.local.accepts,
      seen: c.local.seen,
      review: {
        reviewer,
        mode: c.mode,
        headSha: c.head,
        patch: c.local.patch,
        model: c.review.model,
        effort: c.review.effort,
        cli: (version.stdout ?? '').trim(),
        promptHash: promptHash(c.prompt),
        planHash: c.local.planHash,
        at: now.toISOString(),
      },
    };
    // 파일을 다시 읽어 고친다: 앞 리뷰어나 나란히 돈 다른 실행의 판정이 들어 있을 수 있다
    let r: ReturnType<typeof applyLocalRound> | undefined;
    updateLocalLedger(c.local.file, (before) => {
      const rounds = before ? roundsOf(before.ledger, reviewer) : 0;
      // 바뀐 파일은 입력으로 본 라운드를 기준으로 쟀다. 그사이 라운드가 늘었으면 새 지적이 잘못 동결될 수 있다
      if (rounds !== c.round.round - 1) return null;
      r = applyLocalRound(before, input);
      return r.evidence;
    });
    if (!r) return stop('판정하는 동안 같은 검증자의 다른 판정이 원장에 들어왔다. 다시 돌린다');
    say(`로컬 원장에 남겼다 — ${r.description}`);
    st = r;
  }
  const fresh = verdict.findings.filter((f) => BLOCKING.has(f.severity)).length;
  const stillOpen = (verdict.resolutions ?? []).filter((x) => x.status === 'open').map((x) => x.id);
  if (st.state === 'failure') {
    say(
      `수정 요청 — 새 차단 지적 ${fresh}개, 열린 앞선 지적 ${stillOpen.length ? stillOpen.join(', ') : '없음'}. 고치고 다시 돌린다(push 하나에 3회까지, 절차서 5절)`,
    );
    return { code: 1, lines };
  }
  say('차단 지적 없음');
  return { code: 0, lines };
}
