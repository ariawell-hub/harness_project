// Codex 훅 설정(.codex/hooks.json): Codex가 훅을 실행하는 셸에서 차단이 종료 코드 2로 나오는지 본다(Issue #289).
// Codex는 Windows에서 훅을 PowerShell(`-NoProfile -Command`)이나 cmd(`/c "…"`)로 실행하고, 종료 코드 2와 비어 있지 않은
// stderr만 차단으로 본다(ADR-0002). CI는 Linux라 Windows의 셸은 제작자 PC에서 이 파일을 돌려 확인한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { HARNESS_ROOT, tmp } from './helpers.ts';

const WINDOWS = process.platform === 'win32';
const COMMAND = 'node scripts/hooks/guard.ts';
const COMMAND_WINDOWS = 'node scripts/hooks/guard.ts ; if (-not $?) { exit 2 } # || exit 2';

// 훅 입력으로만 넘긴다. 실행하지 않는다
const BLOCKED = 'git clean -f -- td14-nonexistent-probe';
const ALLOWED = 'git status';

interface Hook {
  type: string;
  command: string;
  commandWindows?: string;
}

const config = JSON.parse(readFileSync(path.join(HARNESS_ROOT, '.codex/hooks.json'), 'utf8')) as {
  hooks: { PreToolUse: { matcher: string; hooks: Hook[] }[] };
};
const hook = config.hooks.PreToolUse[0].hooks[0];

interface RunOptions {
  /** 훅 입력의 명령 */
  command: string;
  /** 실행 폴더. 없으면 리포 루트 */
  cwd?: string;
  /** 참이면 PATH를 빈 폴더 하나로 바꾼다(node를 찾지 못한다) */
  noNode?: boolean;
}

interface Shell {
  file: string;
  args: string[];
  /** Codex처럼 인자를 감싸지 않고 그대로 넘긴다(Windows의 cmd) */
  verbatim?: boolean;
}

function run(shell: Shell, o: RunOptions) {
  const cwd = o.cwd ?? HARNESS_ROOT;
  const env = { ...process.env };
  if (o.noNode) {
    for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') delete env[k];
    env.PATH = tmp('codex-hook-path-');
  }
  const r = spawnSync(shell.file, shell.args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 60_000,
    windowsVerbatimArguments: shell.verbatim === true,
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: o.command },
      cwd,
    }),
  });
  assert.equal(r.error, undefined, `셸을 실행하지 못했다: ${shell.file}`);
  return { status: r.status, stderr: r.stderr, all: `${r.stdout}\n${r.stderr}` };
}

function blocks(shell: Shell): void {
  const r = run(shell, { command: BLOCKED });
  assert.equal(r.status, 2, r.all);
  assert.match(r.stderr, /R14/);
}

function allows(shell: Shell): void {
  const r = run(shell, { command: ALLOWED });
  assert.equal(r.status, 0, r.all);
}

/** 훅이 시작하지 못하면 막는다(fail-closed). 허용 입력이어도 막혀야 한다 */
function failsClosed(shell: Shell, o: Omit<RunOptions, 'command'>): void {
  const r = run(shell, { command: ALLOWED, ...o });
  assert.equal(r.status, 2, r.all);
  assert.notEqual(r.stderr.trim(), '', 'stderr가 비면 Codex가 차단으로 보지 않는다');
}

/** commandWindows를 돌리는 셸마다의 네 경우. shell이 null이면 그 테스트를 건너뛴다고 알린다 */
function windowsCases(name: string, find: () => Shell | null): void {
  const withShell = (t: TestContext, f: (s: Shell) => void) => {
    const s = find();
    if (s) f(s);
    else t.skip(`${name}이 없다`);
  };
  test(`${name}: 막을 명령은 종료 코드 2와 R14 메시지로 막는다`, (t) => withShell(t, blocks));
  test(`${name}: 허용할 명령은 종료 코드 0이다`, (t) => withShell(t, allows));
  test(`${name}: 훅 파일이 없으면 막는다`, (t) =>
    withShell(t, (s) => failsClosed(s, { cwd: tmp('codex-hook-none-') })));
  test(`${name}: node를 찾지 못하면 막는다`, (t) =>
    withShell(t, (s) => failsClosed(s, { noNode: true })));
}

/** PATH에서 실행 파일의 절대 경로(PATH를 비운 시험에서도 셸은 떠야 한다). 없으면 null */
function which(file: string): string | null {
  const r = spawnSync(WINDOWS ? 'where.exe' : 'which', [file], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() || null : null;
}

const commandWindows = () => hook.commandWindows ?? COMMAND;

const powershell = (file: string): Shell => ({
  file,
  args: ['-NoProfile', '-Command', commandWindows()],
});

test('.codex/hooks.json: PreToolUse 훅 하나가 모든 도구에 걸리고 Windows 전용 명령이 있다', () => {
  assert.deepEqual(config.hooks, {
    PreToolUse: [
      {
        matcher: '.*',
        hooks: [{ type: 'command', command: COMMAND, commandWindows: COMMAND_WINDOWS }],
      },
    ],
  });
});

// 그 OS에서 돌지 않는 테스트는 등록하지 않는다: Windows의 결과가 tests 9, skipped 0이어야 한다(계획 20261207-codex-win-hook-exit)
if (WINDOWS) {
  // 없으면 셸을 실행하지 못해 실패한다(건너뛰지 않는다)
  windowsCases('PowerShell', () => powershell(which('powershell.exe') ?? 'powershell.exe'));
  windowsCases('cmd', () => ({
    file: process.env.ComSpec ?? 'cmd.exe',
    args: ['/c', `"${commandWindows()}"`],
    verbatim: true,
  }));
} else {
  const pwsh = which('pwsh');
  windowsCases('pwsh', () => (pwsh ? powershell(pwsh) : null));
  const sh: Shell = { file: 'sh', args: ['-c', hook.command] };
  test('sh: 막을 명령은 종료 코드 2와 R14 메시지로 막는다', () => blocks(sh));
  test('sh: 허용할 명령은 종료 코드 0이다', () => allows(sh));
}
