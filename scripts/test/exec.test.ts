// Windows 네이티브 실행 분기 테스트(ADR-0005). 플랫폼·환경·파일 존재 여부를 주입해 macOS·Linux에서도 검증한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findGitBash, resolveExecutable, shellOption } from '../lib/exec.ts';
import { resolveAgentCommand } from '../runner/agents.ts';
import type { HarnessConfig } from '../lib/config.ts';

const existsIn =
  (...paths: string[]) =>
  (p: string) =>
    paths.some((x) => x.toLowerCase() === p.toLowerCase());
const noGit = () => null;

test('findGitBash: 환경 변수 → git --exec-path → 기본 설치 경로 순서', () => {
  const custom = 'D:\\tools\\Git\\bin\\bash.exe';
  assert.equal(
    findGitBash({ env: { HARNESS_BASH: custom }, exists: existsIn(custom), gitExecPath: noGit }),
    custom,
  );
  assert.equal(
    findGitBash({
      env: { CLAUDE_CODE_GIT_BASH_PATH: custom },
      exists: existsIn(custom),
      gitExecPath: noGit,
    }),
    custom,
  );
  const fromGit = 'C:\\Program Files\\Git\\bin\\bash.exe';
  assert.equal(
    findGitBash({
      env: {},
      exists: existsIn(fromGit),
      gitExecPath: () => 'C:/Program Files/Git/mingw64/libexec/git-core',
    }),
    fromGit,
  );
  const usrBin = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
  assert.equal(
    findGitBash({
      env: {},
      exists: existsIn(usrBin),
      gitExecPath: () => 'C:/Program Files/Git/mingw64/libexec/git-core',
    }),
    usrBin,
  );
  assert.equal(
    findGitBash({
      env: { ProgramFiles: 'C:\\Program Files' },
      exists: existsIn(fromGit),
      gitExecPath: noGit,
    }),
    fromGit,
  );
  const userInstall = 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe';
  assert.equal(
    findGitBash({
      env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' },
      exists: existsIn(userInstall),
      gitExecPath: noGit,
    }),
    userInstall,
  );
});

test('findGitBash: WSL bash는 지정해도 쓰지 않고, 아무것도 없으면 null', () => {
  const wsl = 'C:\\Windows\\System32\\bash.exe';
  const store = 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe';
  assert.equal(
    findGitBash({ env: { HARNESS_BASH: wsl }, exists: existsIn(wsl), gitExecPath: noGit }),
    null,
  );
  assert.equal(
    findGitBash({
      env: { CLAUDE_CODE_GIT_BASH_PATH: store },
      exists: existsIn(store),
      gitExecPath: noGit,
    }),
    null,
  );
  const real = 'C:\\Program Files\\Git\\bin\\bash.exe';
  assert.equal(
    findGitBash({
      env: { HARNESS_BASH: wsl, ProgramFiles: 'C:\\Program Files' },
      exists: existsIn(wsl, real),
      gitExecPath: noGit,
    }),
    real,
  );
  assert.equal(findGitBash({ env: {}, exists: () => false, gitExecPath: noGit }), null);
});

test('shellOption: macOS·Linux는 /bin/sh, Windows는 Git Bash, 없으면 null', () => {
  const bash = 'C:\\Program Files\\Git\\bin\\bash.exe';
  assert.equal(
    shellOption('darwin', () => bash),
    true,
  );
  assert.equal(
    shellOption('linux', () => null),
    true,
  );
  assert.equal(
    shellOption('win32', () => bash),
    bash,
  );
  assert.equal(
    shellOption('win32', () => null),
    null,
  );
});

test('resolveExecutable: Windows는 PATH·PATHEXT로 찾고 .cmd 래퍼는 거부한다', () => {
  assert.deepEqual(
    resolveExecutable('claude', { platform: 'darwin', env: {}, exists: () => false }),
    { path: 'claude' },
  );
  const env = { Path: 'C:\\a;C:\\b', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  assert.deepEqual(
    resolveExecutable('claude', {
      platform: 'win32',
      env,
      exists: existsIn('C:\\b\\claude.exe'),
    }),
    { path: 'C:\\b\\claude.exe' },
  );
  // PATH 순서를 따른다: 앞 디렉터리의 .cmd가 먼저 걸리면 거부한다
  const r = resolveExecutable('codex', {
    platform: 'win32',
    env,
    exists: existsIn('C:\\a\\codex.cmd', 'C:\\b\\codex.exe'),
  });
  assert.ok('error' in r && r.error.includes('codex.cmd'), JSON.stringify(r));
  // 경로·확장자를 직접 적은 경우
  assert.deepEqual(
    resolveExecutable('C:\\tools\\codex.exe', { platform: 'win32', env, exists: () => true }),
    { path: 'C:\\tools\\codex.exe' },
  );
  assert.ok(
    'error' in
      resolveExecutable('C:\\tools\\codex.cmd', { platform: 'win32', env, exists: () => true }),
  );
  // 환경 변수 이름의 대소문자는 가리지 않는다
  assert.deepEqual(
    resolveExecutable('gh', {
      platform: 'win32',
      env: { PATH: 'C:\\gh' },
      exists: existsIn('C:\\gh\\gh.exe'),
    }),
    { path: 'C:\\gh\\gh.exe' },
  );
  // 못 찾으면 그대로 돌려준다(실행 시 ENOENT로 알린다)
  assert.deepEqual(resolveExecutable('nothing', { platform: 'win32', env, exists: () => false }), {
    path: 'nothing',
  });
});

test('resolveAgentCommand: runner가 고른 도구의 실행 파일을 확인한다', () => {
  const cfg = {
    agents: { claude: { cmd: 'claude', args: [] }, codex: { cmd: 'codex', args: [] } },
  } as unknown as HarnessConfig;
  const win = {
    platform: 'win32' as const,
    env: { Path: 'C:\\npm' },
    exists: existsIn('C:\\npm\\codex.cmd', 'C:\\npm\\claude.exe'),
  };
  assert.deepEqual(resolveAgentCommand('claude', cfg, win), { path: 'C:\\npm\\claude.exe' });
  const r = resolveAgentCommand('codex', cfg, win);
  assert.ok('error' in r && r.error.includes('agents.codex.cmd'), JSON.stringify(r));
  assert.deepEqual(resolveAgentCommand('fake', cfg, win), { path: process.execPath });
  const none = resolveAgentCommand('codex', { agents: {} } as unknown as HarnessConfig, win);
  assert.ok('error' in none);
});

test('resolveAgentCommand(Issue #284): 머신별 환경 변수 HARNESS_<도구>_CMD가 설정값보다 먼저다', () => {
  const cfg = {
    agents: { claude: { cmd: 'claude', args: [] }, codex: { cmd: 'codex', args: [] } },
  } as unknown as HarnessConfig;
  const exe = 'C:\\tools\\codex.exe';
  // PATH에는 npm 래퍼만 있다(제작자 Windows PC와 같은 꼴)
  const win = (env: Record<string, string>) => ({
    platform: 'win32' as const,
    env: { Path: 'C:\\npm', ...env },
    exists: existsIn('C:\\npm\\codex.cmd', 'C:\\npm\\claude.exe', exe),
  });
  assert.deepEqual(resolveAgentCommand('codex', cfg, win({ HARNESS_CODEX_CMD: exe })), {
    path: exe,
  });
  // Windows는 환경 변수 이름의 대소문자를 가리지 않는다
  assert.deepEqual(resolveAgentCommand('codex', cfg, win({ harness_codex_cmd: exe })), {
    path: exe,
  });
  // 앞뒤 공백을 뗀 값을 쓴다
  assert.deepEqual(resolveAgentCommand('codex', cfg, win({ HARNESS_CODEX_CMD: `  ${exe}  ` })), {
    path: exe,
  });
  // 지정한 값도 셸 래퍼(.cmd·.bat)면 거부한다. 설정값은 정상 .exe로 두어, 환경 변수를 무시하고
  // 설정값으로 돌아가는 회귀는 오류 대신 설정값 경로가 나와 잡힌다
  const exeCfg = { agents: { codex: { cmd: exe, args: [] } } } as unknown as HarnessConfig;
  const wrapped = (value: string) => ({
    platform: 'win32' as const,
    env: { Path: 'C:\\npm;C:\\w', HARNESS_CODEX_CMD: value },
    exists: existsIn(exe, 'C:\\w\\wcmd.cmd', 'C:\\w\\wbat.bat'),
  });
  assert.deepEqual(resolveAgentCommand('codex', exeCfg, wrapped('')), { path: exe });
  const rejects = (value: string, found: string) => {
    const r = resolveAgentCommand('codex', exeCfg, wrapped(value));
    assert.ok(
      'error' in r &&
        r.error.startsWith(`${found}는 셸 래퍼`) &&
        r.error.includes('환경 변수 HARNESS_CODEX_CMD에 .exe 경로를 지정하라') &&
        !r.error.includes('agents.codex.cmd'),
      `${value}: ${JSON.stringify(r)}`,
    );
  };
  // 경로로 준 래퍼
  rejects('C:\\w\\codex.cmd', 'C:\\w\\codex.cmd');
  rejects('C:\\w\\codex.bat', 'C:\\w\\codex.bat');
  // 이름만 주어 PATH에서 래퍼가 먼저 걸리면 그 래퍼의 경로로 거부한다
  rejects('wcmd', 'C:\\w\\wcmd.cmd');
  rejects('wbat', 'C:\\w\\wbat.bat');
  // 공백뿐이면 없는 것으로 보고 설정값을 쓴다(설정값 오류의 고치는 법에 두 길이 모두 있다)
  const blank = resolveAgentCommand('codex', cfg, win({ HARNESS_CODEX_CMD: '   ' }));
  assert.ok(
    'error' in blank &&
      blank.error.includes('agents.codex.cmd') &&
      blank.error.includes('HARNESS_CODEX_CMD'),
    JSON.stringify(blank),
  );
  // 도구마다 자기 환경 변수만 본다
  assert.deepEqual(resolveAgentCommand('claude', cfg, win({ HARNESS_CODEX_CMD: exe })), {
    path: 'C:\\npm\\claude.exe',
  });
  assert.deepEqual(
    resolveAgentCommand('claude', cfg, win({ HARNESS_CLAUDE_CMD: 'D:\\ai\\claude.exe' })),
    { path: 'D:\\ai\\claude.exe' },
  );
  const codexOnClaudeVar = resolveAgentCommand('codex', cfg, win({ HARNESS_CLAUDE_CMD: exe }));
  assert.ok('error' in codexOnClaudeVar, JSON.stringify(codexOnClaudeVar));
  // fake는 환경 변수를 보지 않는다
  assert.deepEqual(resolveAgentCommand('fake', cfg, win({ HARNESS_FAKE_CMD: exe })), {
    path: process.execPath,
  });
  // 설정에 도구가 없으면 환경 변수가 있어도 오류다(인자는 설정에만 있다)
  const none = resolveAgentCommand(
    'codex',
    { agents: {} } as unknown as HarnessConfig,
    win({ HARNESS_CODEX_CMD: exe }),
  );
  assert.ok('error' in none, JSON.stringify(none));
});

test('resolveAgentCommand(Issue #284): macOS·Linux도 환경 변수를 쓰고, 이름은 그대로만 읽는다', () => {
  const cfg = {
    agents: { claude: { cmd: 'claude', args: [] }, codex: { cmd: 'codex', args: [] } },
  } as unknown as HarnessConfig;
  for (const platform of ['darwin', 'linux'] as const) {
    const probe = (env: Record<string, string>) => ({ platform, env, exists: () => true });
    assert.deepEqual(
      resolveAgentCommand('codex', cfg, probe({ HARNESS_CODEX_CMD: '/opt/x/codex' })),
      { path: '/opt/x/codex' },
      platform,
    );
    assert.deepEqual(resolveAgentCommand('codex', cfg, probe({})), { path: 'codex' }, platform);
  }
  // Windows 밖에서는 대소문자가 다른 이름을 쓰지 않는다
  assert.deepEqual(
    resolveAgentCommand('codex', cfg, {
      platform: 'darwin',
      env: { harness_codex_cmd: '/opt/x/codex' },
      exists: () => true,
    }),
    { path: 'codex' },
  );
});
