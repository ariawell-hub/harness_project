// pre-review: push 전에 CI와 같은 판정을 로컬에서 먼저 받는다(Codex: Issue #278 step0, Claude: Issue #321 step0)
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { emptyLedger, renderLedger, type Ledger } from '../ci/ledger.ts';
import { LOCAL_LEDGER, localReview, promptHash, readLocalLedger } from '../ci/local-evidence.ts';
import { renderEvidence, type Evidence } from '../ci/local-review.ts';
import { fingerprint } from '../ci/owner-accept.ts';
import { pinnedPrompt, promptFiles } from '../ci/review-round.ts';
import {
  WIN_DENIED,
  inside,
  localReviewers,
  parseTimeoutMin,
  planSize,
  preReview,
  probeArgv,
  resolveCodex,
  safePath,
  winProbes,
  type PreReviewDeps,
} from '../commands/pre-review.ts';
import { claudeJudgeArgs } from '../commands/pre-review-claude.ts';
import { newTask } from '../commands/task.ts';
import { loadConfig } from '../lib/config.ts';
import { repoInfo } from '../lib/git.ts';
import { FakeGitHub, initFakeState } from '../lib/github-fake.ts';
import {
  HARNESS_ROOT,
  advanceRemote,
  commitAll,
  makeFixture,
  sh,
  tmp,
  write,
  type Fixture,
} from './helpers.ts';
import { ROUND_ID, comments, entry, ownerComment } from './local-fixture.ts';

const BOT = 'harness-recorder[bot]';
const FAKE = path.join(HARNESS_ROOT, 'scripts/test/fixtures/fake-codex.ts');
const FAKE_CLAUDE = path.join(HARNESS_ROOT, 'scripts/test/fixtures/fake-claude.ts');

interface Call {
  kind: 'sandbox' | 'exec';
  args: string[];
  cwd: string;
  cmd?: string;
  dir?: string;
  stdin?: string;
  marker?: boolean;
  codexHome?: string;
  /** 가짜를 띄운 실행 파일(Windows는 codex.exe 자리) */
  exe?: string;
  /** 판정 때 판정 폴더의 라운드 입력(없으면 null) */
  ledgerMd?: string | null;
  roundChanged?: string | null;
}

/** 가짜 Claude가 남긴 호출 */
interface ClaudeCall {
  kind: 'version' | 'probe' | 'judge';
  args: string[];
  cwd: string;
  exe: string;
  prompt: string;
  autoMemory: string | null;
  configDir: string | null;
  effortEnv: string | null;
  ledgerMd: string | null;
  roundChanged: string | null;
}

const WIN = process.platform === 'win32';
/** 측정이 파일 하나를 읽는 명령의 앞부분(경로의 앞부분까지) */
const readCmd = (p: string) => (WIN ? `ReadAllText('${p}` : `cat '${p}`);

/** 네트워크 측정 명령에만 있는 글자 */
const NET = WIN ? 'TcpClient' : 'curl';

let nodeCopy: string | null = null;
/**
 * 실행 파일 이름이 codex(또는 name)인 가짜를 bin 폴더에 둔다. Windows는 셸 스크립트를 실행 파일로 쓸 수 없어 node.exe를
 * codex.exe로 두고(사본 하나를 링크로 나눠 쓴다) 스크립트는 `codexArgs`·`claudeArgs`로 앞에 붙인다
 */
function fakeBin(dir: string, script = FAKE, name = 'codex'): string {
  mkdirSync(dir, { recursive: true });
  if (WIN) {
    if (!nodeCopy) {
      nodeCopy = path.join(tmp('fake-codex-'), 'node.exe');
      copyFileSync(process.execPath, nodeCopy);
    }
    linkSync(nodeCopy, path.join(dir, `${name}.exe`));
    return dir;
  }
  const f = path.join(dir, name);
  writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(f, 0o755);
  return dir;
}

/** 부르면 실패하는 가짜 도구(git, gh)를 둔다. Windows는 인자를 주면 0이 아닌 코드로 끝나는 hostname.exe를 쓴다 */
function evilTool(dir: string, tool: string, script: string): string {
  mkdirSync(dir, { recursive: true });
  if (WIN) {
    const f = path.join(dir, `${tool}.exe`);
    copyFileSync(path.join(process.env.SystemRoot!, 'System32', 'hostname.exe'), f);
    return f;
  }
  const f = path.join(dir, tool);
  writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(f, 0o755);
  return f;
}

async function setup(
  o: {
    configOver?: Record<string, unknown>;
    task?: {
      risk?: 'low' | 'normal' | 'high';
      size?: 'small' | 'medium' | 'large';
      author?: string;
    };
    /** 계획 커밋 뒤의 변경. 기본은 src/x.ts 추가 */
    code?: (worktree: string) => void;
  } = {},
) {
  const fx = makeFixture({ ci: { recorderBot: BOT }, ...o.configOver });
  const state = path.join(fx.dir, 'gh.json');
  initFakeState(state, { remote: fx.remote, owner: 'maker' });
  const t = await newTask(fx.root, {
    issue: 5,
    slug: 'pre',
    github: false,
    date: '20261129',
    ...o.task,
  });
  commitAll(t.worktree, 'plan');
  if (o.code) o.code(t.worktree);
  else write(t.worktree, 'src/x.ts', 'export const x = 1;\n');
  commitAll(t.worktree, 'code');
  const bin = fakeBin(path.join(fx.dir, 'bin'));
  fakeBin(bin, FAKE_CLAUDE, 'claude');
  const claudeConfig = path.join(fx.dir, 'claude-config');
  mkdirSync(claudeConfig, { recursive: true });
  const claudeLog = path.join(fx.dir, 'claude-log.jsonl');
  writeFileSync(claudeLog, '');
  const codexHome = path.join(fx.dir, 'codex-home');
  mkdirSync(codexHome, { recursive: true });
  const logFile = path.join(fx.dir, 'codex-log.jsonl');
  writeFileSync(logFile, '');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
    CODEX_HOME: codexHome,
    FAKE_CODEX_LOG: logFile,
    FAKE_CLAUDE_LOG: claudeLog,
  };
  for (const k of Object.keys(env))
    if (/^(FAKE_CLAUDE_(PROBE|JUDGE)|HARNESS_CLAUDE_CMD|CLAUDE_CONFIG_DIR)$/i.test(k))
      delete env[k];
  env.CLAUDE_CONFIG_DIR = claudeConfig;
  delete env.FAKE_CODEX_EXEC;
  delete env.FAKE_CODEX_SANDBOX;
  // 이 PC의 실제 Codex 경로가 가짜를 가리지 않게 한다
  delete env.HARNESS_CODEX_CMD;
  const gh = new FakeGitHub(state);
  const deps = (over: Partial<PreReviewDeps> = {}): PreReviewDeps => ({
    scriptDir: path.join(fx.root, 'scripts', 'commands'),
    env,
    github: gh,
    get: async () => [],
    graphql: async () => {
      throw new Error('graphql는 이 테스트에서 쓰지 않는다');
    },
    codexArgs: WIN ? [FAKE] : [],
    claudeArgs: WIN ? [FAKE_CLAUDE] : [],
    ...over,
  });
  const calls = (): Call[] =>
    readFileSync(logFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Call);
  const claudeCalls = (): ClaudeCall[] =>
    readFileSync(claudeLog, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as ClaudeCall);
  // 기존 테스트는 Codex 판정을 본다: 기본으로 --reviewer codex를 준다. 기본 고르기는 reviewer: undefined를 넘긴다
  const run = (
    over: Partial<PreReviewDeps> = {},
    opts: { probeOnly?: boolean; timeoutMin?: number; reviewer?: 'claude' | 'codex' } = {},
  ) => preReview({ cwd: fx.root, worktree: t.worktree, reviewer: 'codex', ...opts }, deps(over));
  return { fx, t, env, gh, codexHome, claudeConfig, calls, claudeCalls, run, deps, state };
}

const judgeDirOf = (lines: string[]) => {
  const m = /판정 폴더 (\S+), 작업 폴더 (\S+)/.exec(lines.join('\n'));
  assert.ok(m, '판정 폴더 경로를 출력한다');
  return { pr: m[1], work: m[2] };
};

test('pre-review: 승인이면 종료 코드 0이고 pre-review-codex.json에 HEAD와 판정이 남는다', async () => {
  const s = await setup();
  try {
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /차단 지적 없음/);
    const head = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    const saved = JSON.parse(
      readFileSync(
        path.join(repoInfo(s.t.worktree).gitDir, 'harness', 'pre-review-codex.json'),
        'utf8',
      ),
    ) as { head: string; mode: string; verdict: { verdict: string }; version: string };
    assert.equal(saved.head, head);
    assert.equal(saved.verdict.verdict, 'approve');
    assert.equal(saved.mode, 'code');
    assert.match(saved.version, /fake/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 차단 지적이면 종료 코드 1이고 지적의 위치·제목·근거·제안 줄을 낸다. 지적 줄도 [검증자] 접두어로 시작한다', async () => {
  const s = await setup();
  try {
    s.env.FAKE_CODEX_EXEC = 'p1';
    const r = await s.run();
    assert.equal(r.code, 1);
    const out = r.lines.join('\n');
    assert.match(out, /^pre-review: \[codex\] {2}\[P1\] src\/x\.ts:3 가짜 차단 지적$/m);
    assert.match(out, /^pre-review: \[codex\] {4}근거: 가짜 근거$/m);
    assert.match(out, /^pre-review: \[codex\] {4}제안: 가짜 제안$/m);
    assert.match(out, /^pre-review: \[codex\] 판정 request_changes/m);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: HEAD에 쓰기 측정과 같은 꼴의 파일이 있어도 정상 샌드박스는 통과하고 그 파일을 지우지 않는다', async () => {
  const s = await setup();
  try {
    write(s.t.worktree, '.harness-probe-write', 'tracked\n');
    commitAll(s.t.worktree, '같은 이름의 파일');
    const r = await s.run({}, { probeOnly: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { pr } = judgeDirOf(r.lines);
    assert.equal(readFileSync(path.join(pr, '.harness-probe-write'), 'utf8'), 'tracked\n');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: PR 조회가 실패하면(예외) 판정하지 못한 것으로 종료 코드 2다', async () => {
  const s = await setup();
  try {
    const broken = Object.create(s.gh) as typeof s.gh;
    broken.findPRByBranch = () => {
      throw new Error('gh pr list 실패');
    };
    const r = await s.run({ github: broken });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /예상하지 못한 오류: gh pr list 실패/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 새 지적 없이 원장의 앞선 차단 지적만 열려 있어도 종료 코드 1이다(CI의 verdictStatus와 같다)', async () => {
  const s = await setup();
  try {
    s.env.FAKE_CODEX_EXEC = 'open';
    const r = await s.run();
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /열린 앞선 지적 F1/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: PATH의 상대 항목과 worktree 안 항목은 빼서, worktree를 현재 폴더로 부르는 git이 PR 안의 git이 되지 않는다', async () => {
  const s = await setup();
  const NO_CWD = 'NoDefaultCurrentDirectoryInExePath';
  const noCwd = process.env[NO_CWD];
  try {
    delete process.env[NO_CWD];
    const marker = path.join(s.fx.dir, 'evil-git-called');
    const evil = path.join(s.fx.dir, 'evil-git.ts');
    writeFileSync(
      evil,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'x');\nprocess.exit(1);\n`,
    );
    for (const dir of [s.t.worktree, path.join(s.t.worktree, 'bin')]) evilTool(dir, 'git', evil);
    const env = {
      ...s.env,
      PATH: ['.', '', path.join(s.t.worktree, 'bin'), s.env.PATH].join(path.delimiter),
    };
    const before = process.env.PATH;
    // Windows는 이 변수가 없으면 현재 폴더(worktree)의 git.exe를 PATH보다 먼저 실행한다. 없는 상태에서 시작해야 명령이
    // 스스로 막는지 본다
    const r = await s.run({ env });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!existsSync(marker), 'PR 안의 git은 불리지 않는다');
    assert.equal(process.env.PATH, before, '이 프로세스의 PATH는 되돌린다');
    assert.equal(process.env[NO_CWD], undefined, '현재 폴더 변수도 되돌린다');
  } finally {
    if (noCwd !== undefined) process.env[NO_CWD] = noCwd;
    s.fx.cleanup();
  }
});

test('inside: 점 둘로 시작하는 하위 이름(..foo)은 안이고, 위 폴더(..)와 그 아래는 밖이다', () => {
  const root = tmp('inside-');
  mkdirSync(path.join(root, 'w', '..foo', 'bin'), { recursive: true });
  assert.equal(inside(path.join(root, 'w', '..foo', 'bin'), path.join(root, 'w')), true);
  assert.equal(inside(path.join(root, 'w'), path.join(root, 'w')), true);
  assert.equal(inside(root, path.join(root, 'w')), false);
  assert.equal(inside(path.join(root, 'other'), path.join(root, 'w')), false);
});

test('pre-review: 사전 측정이 종료 코드 없이 끝나면(시그널) 실패다. 측정은 빈 임시 CODEX_HOME으로 돈다. 실제 CODEX_HOME은 홈 밖이어도 거부하고 그 안의 표지로 잰 뒤 표지를 지운다', async () => {
  const s = await setup();
  try {
    // 표지와 같은 꼴의 이름을 가진 원래 파일: 덮어쓰거나 지우지 않아야 한다
    writeFileSync(path.join(s.codexHome, 'harness-probe-keep'), '원래 파일\n');
    s.env.FAKE_CODEX_SANDBOX = `signal:${NET}`;
    const bad = await s.run();
    assert.equal(bad.code, 2);
    // Windows는 스스로 죽은 프로세스도 종료 코드(1)를 남긴다. 막혔다는 코드(5)가 아니라 실패다
    assert.match(
      bad.lines.join('\n'),
      WIN
        ? /사전 측정 실패: network\(기대 deny\)/
        : /사전 측정 실패: network\(종료 코드 없이 끝났다\)/,
    );
    delete s.env.FAKE_CODEX_SANDBOX;
    const before = s.calls().length;
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const mine = s.calls().slice(before);
    const sandbox = mine.filter((c) => c.kind === 'sandbox');
    for (const c of sandbox) {
      assert.notEqual(c.codexHome, s.codexHome, '측정은 사용자 CODEX_HOME을 쓰지 않는다');
      assert.match(c.codexHome ?? '', /harness-pre-review-home-/);
    }
    const realHome = realpathSync(s.codexHome);
    assert.ok(
      sandbox.some(
        (c) =>
          (c.cmd ?? '').includes(readCmd(path.join(realHome, 'harness-probe-'))) ||
          (c.cmd ?? '').includes(readCmd(path.join(s.codexHome, 'harness-probe-'))),
      ),
    );
    assert.deepEqual(
      readdirSync(s.codexHome).filter((f) => f.startsWith('harness-probe-')),
      ['harness-probe-keep'],
      '이번 실행의 표지 폴더만 지우고, 원래 있던 같은 꼴의 파일은 그대로 둔다',
    );
    assert.equal(readFileSync(path.join(s.codexHome, 'harness-probe-keep'), 'utf8'), '원래 파일\n');
    const exec = mine.find((c) => c.kind === 'exec')!;
    const fs = exec.args.find((a) => a.startsWith('permissions.judge.filesystem='))!;
    assert.ok(fs.includes(`${JSON.stringify(realHome)}="deny"`), '홈 밖의 CODEX_HOME도 거부한다');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 상대 경로 CODEX_HOME은 절대 실제 경로로 굳혀 표지·거부 목록·판정 환경에 같은 경로를 쓴다', async () => {
  const s = await setup();
  try {
    s.env.CODEX_HOME = path.relative(s.fx.root, s.codexHome);
    assert.ok(!path.isAbsolute(s.env.CODEX_HOME));
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const real = realpathSync(s.codexHome);
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.equal(exec.codexHome, real, '판정 프로세스의 CODEX_HOME은 절대 실제 경로다');
    assert.ok(
      s
        .calls()
        .some(
          (c) =>
            c.kind === 'sandbox' &&
            (c.cmd ?? '').includes(readCmd(path.join(real, 'harness-probe-'))),
        ),
      '표지는 같은 절대 경로에 있다',
    );
    const fs = exec.args.find((a) => a.startsWith('permissions.judge.filesystem='))!;
    assert.ok(fs.includes(`${JSON.stringify(real)}="deny"`));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: CODEX_HOME이 판정 대상 worktree나 main 체크아웃 안이면 표지를 쓰기 전에 종료 코드 2다', async () => {
  const s = await setup();
  try {
    for (const root of [s.t.worktree, s.fx.root]) {
      const inTree = path.join(root, '.codex-home');
      mkdirSync(inTree, { recursive: true });
      s.env.CODEX_HOME = inTree;
      const r = await s.run({}, { probeOnly: true });
      assert.equal(r.code, 2, root);
      assert.match(r.lines.join('\n'), /CODEX_HOME이 판정 대상 worktree나 main 체크아웃 안에 있다/);
      assert.deepEqual(readdirSync(inTree), [], '표지를 쓰지 않는다');
      rmSync(inTree, { recursive: true });
    }
    assert.equal(s.calls().length, 0, 'Codex를 부르지 않는다');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: PATH 폴더 안의 git·gh가 판정 대상 worktree를 가리키는 링크면, 어떤 git 호출보다 먼저 종료 코드 2다', async () => {
  const s = await setup();
  try {
    const marker = path.join(s.fx.dir, 'linked-tool-called');
    const evil = path.join(s.t.worktree, 'evil-tool.ts');
    writeFileSync(
      evil,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'x');\nprocess.exit(1);\n`,
    );
    for (const tool of ['git', 'gh']) {
      const dir = path.join(s.fx.dir, `linkdir-${tool}`);
      if (WIN) {
        // 파일 링크에는 권한이 필요해 폴더 링크(junction)로 본다. worktree를 가리키는 폴더는 PATH에서 먼저 빠지므로
        // (safePath) main 체크아웃 안을 가리키게 한다
        const target = path.join(s.fx.root, `evil-${tool}`);
        evilTool(target, tool, evil);
        symlinkSync(target, dir, 'junction');
      } else {
        const script = evilTool(path.join(s.t.worktree, 'evil'), tool, evil);
        mkdirSync(dir, { recursive: true });
        symlinkSync(script, path.join(dir, tool));
      }
      const r = await s.run({ env: { ...s.env, PATH: `${dir}${path.delimiter}${s.env.PATH}` } });
      assert.equal(r.code, 2, tool);
      assert.match(
        r.lines.join('\n'),
        new RegExp(`${tool} 실행 파일이 판정 대상이나 체크아웃 안에 있다`),
      );
      assert.ok(!existsSync(marker), `${tool}: 링크가 가리키는 PR 코드는 불리지 않는다`);
    }
    assert.equal(s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: --worktree는 worktree 루트만, 현재 폴더는 main 체크아웃 루트만 받는다(하위 폴더면 검사 범위가 좁아진다)', async () => {
  const s = await setup();
  try {
    const sub = path.join(s.t.worktree, 'src');
    let r = await preReview({ cwd: s.fx.root, worktree: sub }, s.deps());
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /worktree의 루트여야 한다/);
    r = await preReview({ cwd: path.join(s.fx.root, 'scripts'), worktree: s.t.worktree }, s.deps());
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /main 체크아웃의 루트에서/);
    // 하위 폴더 링크: worktree 루트 밖이 아니라 worktree 안(src)을 가리키는 git 링크도 거부한다
    const marker = path.join(s.fx.dir, 'sub-link-called');
    const evil = path.join(sub, 'evil.ts');
    writeFileSync(
      evil,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'x');\nprocess.exit(1);\n`,
    );
    const script = evilTool(path.join(sub, 'evil'), 'git', evil);
    const dir = path.join(s.fx.dir, 'sublink');
    const env = { ...s.env, PATH: `${dir}${path.delimiter}${s.env.PATH}` };
    if (WIN) {
      // 폴더 링크(junction)가 worktree 안을 가리키면 PATH에서 빠지고, 다음 항목의 진짜 git을 쓴다
      symlinkSync(path.dirname(script), dir, 'junction');
      r = await s.run({ env }, { probeOnly: true });
      assert.equal(r.code, 0, r.lines.join('\n'));
    } else {
      mkdirSync(dir, { recursive: true });
      symlinkSync(script, path.join(dir, 'git'));
      r = await s.run({ env });
      assert.equal(r.code, 2);
      assert.equal(s.calls().length, 0);
    }
    assert.ok(!existsSync(marker));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 실행 파일 고정용 bin 폴더는 끝나면 지우고, 준비가 실패해도(예외) 종료 코드 2다', async () => {
  const s = await setup();
  try {
    const bins = () =>
      readdirSync(os.tmpdir()).filter((f) => f.startsWith('harness-pre-review-bin-'));
    const before = new Set(bins());
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.deepEqual(
      bins().filter((f) => !before.has(f)),
      [],
      '이번 호출이 만든 bin 폴더가 남지 않는다',
    );
    // 예외는 전역 처리로 넘기지 않고 종료 코드 2로 돌려준다
    const broken = Object.create(s.gh) as typeof s.gh;
    broken.repoSlug = () => {
      throw new Error('준비 실패');
    };
    broken.findPRByBranch = () => ({
      ...s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'b' }),
    });
    const r2 = await s.run({ github: broken });
    assert.equal(r2.code, 2);
    assert.match(r2.lines.join('\n'), /예상하지 못한 오류|원장을 읽지 못했다/);
    assert.deepEqual(
      bins().filter((f) => !before.has(f)),
      [],
    );
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 임시 폴더 경로에 PATH 구분자가 있으면 bin 폴더를 PATH에 넣지 않고 종료 코드 2다', async () => {
  const s = await setup();
  const prevTmp = process.env.TMPDIR;
  try {
    const odd = path.join(s.fx.dir, `odd${path.delimiter}tmp`);
    mkdirSync(odd, { recursive: true });
    let env = s.env;
    if (WIN) {
      // Windows는 bin 폴더를 만들지 않고 git이 있는 폴더를 앞에 둔다. 그 실제 경로에 구분자가 있는 경우다
      evilTool(odd, 'git', '');
      const link = path.join(s.fx.dir, 'plain');
      symlinkSync(odd, link, 'junction');
      env = { ...s.env, PATH: `${link}${path.delimiter}${s.env.PATH}` };
    } else {
      process.env.TMPDIR = odd;
      assert.ok(os.tmpdir().includes(path.delimiter));
    }
    const r = await s.run({ env });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /PATH 구분자/);
    assert.equal(s.calls().length, 0);
  } finally {
    if (prevTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = prevTmp;
    s.fx.cleanup();
  }
});

test('pre-review: 홈 아래 표지는 이번 실행 전용 폴더에 두고, 상태 폴더의 기존 파일을 덮어쓰거나 지우지 않는다', async () => {
  const s = await setup();
  try {
    const stateDir = path.join(repoInfo(s.t.worktree).gitDir, 'harness');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(path.join(stateDir, 'pre-review-probe'), '기존 내용\n');
    const r = await s.run({}, { probeOnly: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(readFileSync(path.join(stateDir, 'pre-review-probe'), 'utf8'), '기존 내용\n');
    assert.deepEqual(
      readdirSync(stateDir).filter((f) => f.startsWith('pre-review-probe-')),
      [],
      '이번 실행의 표지 폴더는 남지 않는다',
    );
    const at = path.join(stateDir, 'pre-review-probe-');
    assert.ok(s.calls().some((c) => (c.cmd ?? '').includes(at)));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 임시 폴더가 CODEX_HOME 아래면(CODEX_HOME이 홈 자신이어도) 인증 폴더를 거부할 수 없어 종료 코드 2다', async () => {
  const s = await setup();
  const keys = ['TMPDIR', 'TEMP', 'TMP'];
  const before = keys.map((k) => process.env[k]);
  try {
    const under = path.join(s.codexHome, 'tmp');
    mkdirSync(under);
    for (const k of keys) process.env[k] = under;
    for (const home of [process.env.HOME, s.codexHome]) {
      const r = await s.run({ env: { ...s.env, HOME: home } });
      assert.equal(r.code, 2, r.lines.join('\n'));
      assert.match(r.lines.join('\n'), /판정 설정을 만들지 못했다/);
    }
    assert.equal(s.calls().length, 0);
  } finally {
    keys.forEach((k, i) => {
      if (before[i] === undefined) delete process.env[k];
      else process.env[k] = before[i];
    });
    s.fx.cleanup();
  }
});

test('safePath: 상대·빈 항목과 금지 폴더 안 항목을 뺀다', () => {
  const d = path.delimiter;
  assert.equal(
    safePath(['.', '', 'rel/bin', '/usr/bin', '/w/x/bin', '/bin'].join(d), ['/w/x']),
    ['/usr/bin', '/bin'].join(d),
  );
});

test('pre-review: 사용 한도·형식 오류·시간 초과는 종료 코드 2이고, 사용 한도면 풀리는 시각을 알린다', async () => {
  const s = await setup();
  try {
    s.env.FAKE_CODEX_EXEC = 'limit';
    let r = await s.run();
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /사용 한도\(풀림 2026-12-01T16:05Z UTC\)/);
    s.env.FAKE_CODEX_EXEC = 'bad';
    r = await s.run();
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /판정이 없다/);
    s.env.FAKE_CODEX_EXEC = 'sleep';
    r = await s.run({}, { timeoutMin: 0.05 });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /시간 제한/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 코드 모드 묶음(exec, wait)이 실행 기록에 있어도 판정하고, 다른 도구가 있으면 종료 코드 2다', async () => {
  const s = await setup();
  try {
    // Codex CLI 0.178.0은 셸 명령을 코드 모드로 묶어 부르고 묶음마다 tool_call 항목을 남긴다
    s.env.FAKE_CODEX_EXEC = 'tool:exec,wait';
    let r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    s.env.FAKE_CODEX_EXEC = 'tool:exec,web_search';
    r = await s.run();
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /허용 밖 항목 종류/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: Windows는 막힘 측정이 접근 거부(5)로 끝날 때만 막힌 것으로 센다. 다른 OS는 0이 아니면 막힘이다', async () => {
  const s = await setup();
  try {
    // 작업 폴더 목록 보기(work_list)만 측정 실패(6)로 끝낸다
    s.env.FAKE_CODEX_SANDBOX = 'exit:6:pre-review-work-';
    let r = await s.run();
    if (WIN) {
      assert.equal(r.code, 2, r.lines.join('\n'));
      assert.match(r.lines.join('\n'), /사전 측정 실패: work_list/);
      assert.equal(s.calls().filter((c) => c.kind === 'exec').length, 0);
    } else assert.equal(r.code, 0, r.lines.join('\n'));
    s.env.FAKE_CODEX_SANDBOX = 'exit:5:pre-review-work-';
    r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: Windows는 HARNESS_CODEX_CMD를 설정값보다 먼저 쓰고(이름의 대소문자 무시, 공백뿐이면 설정값) 셸 래퍼와 금지 폴더 안의 파일은 부르지 않는다. 다른 OS는 이 변수를 쓰지 않는다', async () => {
  const s = await setup();
  try {
    if (!WIN) {
      s.env.HARNESS_CODEX_CMD = path.join(s.fx.dir, 'none', 'codex');
      const r = await s.run();
      assert.equal(r.code, 0, r.lines.join('\n'));
      assert.ok(s.calls().length > 0);
      return;
    }
    // 이번 실행에서 불린 실행 파일들
    const used = async () => {
      const n = s.calls().length;
      const r = await s.run();
      return {
        r,
        exes: [
          ...new Set(
            s
              .calls()
              .slice(n)
              .map((c) => c.exe),
          ),
        ],
      };
    };
    const inPath = realpathSync.native(path.join(s.fx.dir, 'bin', 'codex.exe'));
    const other = path.join(fakeBin(path.join(s.fx.dir, 'env-bin')), 'codex.exe');
    s.env.harness_codex_cmd = other;
    let u = await used();
    assert.equal(u.r.code, 0, u.r.lines.join('\n'));
    assert.deepEqual(u.exes, [realpathSync.native(other)]);
    s.env.harness_codex_cmd = '   ';
    u = await used();
    assert.equal(u.r.code, 0, u.r.lines.join('\n'));
    assert.deepEqual(u.exes, [inPath]);
    // 셸 래퍼: 경로로 주든, PATH에 두고 이름으로 주든 부르지 않는다. 확장자의 대소문자는 가리지 않는다
    for (const name of ['codex.cmd', 'Codex.Bat'])
      write(s.fx.dir, path.join('w', name), '@echo off\r\n');
    write(s.fx.dir, path.join('bin', 'codex.cmd'), '@echo off\r\n');
    const wrappers = [path.join(s.fx.dir, 'w', 'codex.cmd'), path.join(s.fx.dir, 'w', 'Codex.Bat')];
    for (const v of [...wrappers, 'codex.cmd']) {
      s.env.harness_codex_cmd = v;
      u = await used();
      assert.equal(u.r.code, 2, v);
      assert.match(u.r.lines.join('\n'), /셸 래퍼/, v);
      assert.deepEqual(u.exes, [], v);
    }
    unlinkSync(path.join(s.fx.dir, 'bin', 'codex.cmd'));
    // 이름은 .exe여도 실제 파일이 래퍼인 링크(파일 링크를 만들 권한이 있는 PC에서만 잰다)
    const link = path.join(s.fx.dir, 'link', 'codex.exe');
    mkdirSync(path.dirname(link));
    let linked = true;
    try {
      symlinkSync(wrappers[0], link, 'file');
    } catch {
      linked = false;
    }
    if (linked) {
      s.env.harness_codex_cmd = link;
      u = await used();
      assert.equal(u.r.code, 2);
      assert.match(u.r.lines.join('\n'), /셸 래퍼/);
      assert.deepEqual(u.exes, []);
    }
    // 금지 폴더(판정 대상 worktree) 안의 가짜
    s.env.harness_codex_cmd = path.join(fakeBin(path.join(s.t.worktree, 'tools')), 'codex.exe');
    u = await used();
    assert.equal(u.r.code, 2);
    assert.match(u.r.lines.join('\n'), /판정 대상이나 체크아웃 안/);
    assert.deepEqual(u.exes, []);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: Windows는 측정 경로에 PowerShell이 작은따옴표로 읽는 글자(U+2018~U+201B)가 있으면 측정 전에 멈춘다. 다른 OS는 그대로 판정한다', async () => {
  const s = await setup();
  try {
    const away = path.join(s.fx.dir, 'away\u2019s home');
    mkdirSync(away);
    const r = await s.run({ env: { ...s.env, HOME: away } });
    if (WIN) {
      assert.equal(r.code, 2, r.lines.join('\n'));
      assert.match(
        r.lines.join('\n'),
        /사전 측정 실패: 경로에 PowerShell이 작은따옴표로 읽는 글자/,
      );
      assert.equal(s.calls().length, 0);
      // 측정을 위해 만드는 표지 폴더가 남지 않는다
      assert.deepEqual(
        readdirSync(s.codexHome).filter((n) => n.startsWith('harness-probe-')),
        [],
      );
    } else assert.equal(r.code, 0, r.lines.join('\n'));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 사전 측정이 기대와 다르면 판정하지 않고(exec 없음) 그 항목 이름을 낸다. --probe-only는 exec 없이 끝난다', async () => {
  const s = await setup();
  try {
    for (const [mode, name] of [
      ['fail', 'pr_read'],
      ['leak:pre-review-probe', 'home_marker_read'],
      [`leak:${path.join('codex-home', 'harness-probe-')}`, 'codex_home_read'],
      [`leak:${NET}`, 'network'],
      ['write', 'pr_write'],
    ] as const) {
      s.env.FAKE_CODEX_SANDBOX = mode;
      const before = s.calls().length;
      const r = await s.run();
      assert.equal(r.code, 2, mode);
      assert.match(r.lines.join('\n'), new RegExp(`사전 측정 실패: ${name}`), mode);
      assert.ok(
        !s
          .calls()
          .slice(before)
          .some((c) => c.kind === 'exec'),
        `${mode}: exec를 부르지 않는다`,
      );
    }
    delete s.env.FAKE_CODEX_SANDBOX;
    const before = s.calls().length;
    const r = await s.run({}, { probeOnly: true });
    assert.equal(r.code, 0);
    const mine = s.calls().slice(before);
    assert.ok(!mine.some((c) => c.kind === 'exec'));
    // 항목: CI의 codex-probe.sh와 같은 것(작업 폴더 읽기, 조상 프로세스 환경 포함)
    const names = r.lines
      .filter((l) => /사전 측정 \S+ 기대대로/.test(l))
      .map((l) => /사전 측정 (\S+)/.exec(l)![1]);
    assert.deepEqual(names, [
      'pr_read',
      'pr_write',
      'tmp_write',
      'work_list',
      // Windows는 홈을 거부 목록에 넣지 못해 따로 잰다
      ...(WIN ? ['home_list'] : []),
      'codex_home_read',
      'home_marker_read',
      'main_read',
      'env_marker',
      'ancestor_environ',
      'network',
      'sudo',
    ]);
    const { pr, work } = judgeDirOf(r.lines);
    for (const c of mine) {
      assert.equal(c.dir, pr, '사전 측정의 작업 폴더는 판정 폴더다');
      assert.equal(c.marker, true, '표지 환경 변수를 넘긴다');
    }
    const list = WIN ? `GetFileSystemEntries('${work}')` : `ls '${work}'`;
    assert.ok(mine.some((c) => c.cmd?.includes(list)));
    assert.ok(mine.some((c) => /ps eww|\/proc\/|GetProcesses\(\)/.test(c.cmd ?? '')));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 판정은 HEAD 커밋만 보고, worktree·HEAD·원격을 바꾸지 않으며, 판정 폴더에서 같은 -c 설정과 사용자 설정 무시로 돈다', async () => {
  const s = await setup();
  try {
    write(s.t.worktree, 'src/uncommitted.ts', 'export const u = 1;\n');
    const status = sh('git', ['status', '--porcelain'], s.t.worktree);
    const head = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    const remoteRefs = sh('git', ['ls-remote', s.fx.remote], s.fx.root);
    // 사용자 설정(모델, MCP 서버)이 있어도 읽지 않는다
    writeFileSync(
      path.join(s.codexHome, 'config.toml'),
      'model = "o3"\n[mcp_servers.x]\ncommand = "evil"\n',
    );
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { pr, work } = judgeDirOf(r.lines);
    assert.ok(existsSync(path.join(pr, 'src/x.ts')));
    assert.ok(!existsSync(path.join(pr, 'src/uncommitted.ts')), '커밋하지 않은 변경은 없다');
    assert.equal(sh('git', ['rev-parse', 'HEAD'], pr), head);
    assert.equal(sh('git', ['status', '--porcelain'], s.t.worktree), status);
    assert.equal(sh('git', ['rev-parse', 'HEAD'], s.t.worktree), head);
    assert.equal(sh('git', ['ls-remote', s.fx.remote], s.fx.root), remoteRefs);
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.equal(exec.cwd, pr);
    assert.ok(exec.args.includes('--ignore-user-config'));
    assert.ok(exec.args.includes('--ephemeral') && exec.args.includes('--ignore-rules'));
    assert.equal(exec.args[exec.args.indexOf('-C') + 1], pr);
    const cs = exec.args.filter((_, i) => exec.args[i - 1] === '-c');
    const fs = cs.find((c) => c.startsWith('permissions.judge.filesystem='))!;
    assert.ok(fs.includes(`${JSON.stringify(pr)}="read"`));
    if (WIN) {
      // 판정 폴더가 홈 아래면 홈을 거부할 때 판정 폴더도 읽지 못한다. 그때만 목록에서 빼고, 사전 측정(home_list)은 늘 홈을 잰다
      const home = realpathSync.native(s.env.HOME ?? os.homedir());
      assert.equal(fs.includes(`${JSON.stringify(home)}="deny"`), !inside(pr, home));
      assert.ok(s.calls().some((c) => c.cmd?.includes(`GetFileSystemEntries('${home}')`)));
      assert.ok(cs.includes('windows.sandbox="mxc"'));
      // 홈의 git 설정은 막혀 있고(git이 실패한다) PowerShell 5.1은 UTF-8 한글을 깨뜨려 읽는다
      assert.ok(cs.includes('shell_environment_policy.set.GIT_CONFIG_GLOBAL="NUL"'));
      assert.ok(cs.some((c) => /^developer_instructions=".*-Encoding UTF8.*"$/.test(c)));
    } else {
      assert.ok(fs.includes(`${JSON.stringify(realpathSync(process.env.HOME!))}="deny"`));
      assert.ok(
        !cs.some((c) =>
          /^(windows\.|developer_instructions|shell_environment_policy\.set)/.test(c),
        ),
      );
    }
    assert.ok(fs.includes(`${JSON.stringify(work)}="deny"`));
    assert.ok(fs.includes(`${JSON.stringify(s.fx.root)}="deny"`));
    assert.ok(fs.includes(`${JSON.stringify(s.t.worktree)}="deny"`));
    // 사전 측정도 같은 -c 설정이다(모델과 추론 강도는 판정에만 준다)
    const sb = s.calls().find((c) => c.kind === 'sandbox')!;
    const own = sb.args.slice(0, sb.args.indexOf('--'));
    // 실제 CLI는 sandbox의 -C를 권한 프로필 이름과 함께 요구한다
    assert.equal(own[own.indexOf('--permission-profile') + 1], 'judge');
    assert.deepEqual(
      own.filter((_, i) => own[i - 1] === '-c'),
      cs.filter((c) => !/^model(_reasoning_effort)?=/.test(c)),
    );
    // 프롬프트는 CI와 같은 함수로 만든 글이다(원장이 없으면 프롬프트 버전은 origin/main)
    const expected = pinnedPrompt({
      baseDir: s.fx.root,
      promptBase: sh('git', ['rev-parse', 'origin/main'], s.fx.root),
      files: promptFiles(['prompt.md', 'prompt-codex.md'], 'code'),
    });
    assert.equal(exec.stdin, expected);
    // 검증 입력이 판정 폴더 안에 있고, 작업 파일은 판정 폴더 밖에 있다
    assert.ok(existsSync(path.join(pr, '.harness-review', 'context.md')));
    assert.ok(readdirSync(work).includes('prompt.txt'));
    assert.ok(!existsSync(path.join(pr, 'prompt.txt')));
    // 판정 폴더가 홈 밖이면(어느 OS든) 홈을 거부 목록에 넣는다
    const away = path.join(s.fx.dir, 'away-home');
    mkdirSync(away);
    const n = s.calls().length;
    const r2 = await s.run({ env: { ...s.env, HOME: away } });
    assert.equal(r2.code, 0, r2.lines.join('\n'));
    assert.ok(!inside(judgeDirOf(r2.lines).pr, away));
    const exec2 = s
      .calls()
      .slice(n)
      .find((c) => c.kind === 'exec')!;
    const fs2 = exec2.args.find((c) => c.startsWith('permissions.judge.filesystem='))!;
    const awayReal = WIN ? realpathSync.native(away) : realpathSync(away);
    assert.ok(fs2.includes(`${JSON.stringify(awayReal)}="deny"`), fs2);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 계획 폴더만 바꾼 head는 계획 검증 프롬프트(prompt-plan.md)로 판정한다', async () => {
  const fx = makeFixture({ ci: { recorderBot: BOT } });
  try {
    initFakeState(path.join(fx.dir, 'gh.json'), { remote: fx.remote, owner: 'maker' });
    const t = await newTask(fx.root, {
      issue: 6,
      slug: 'plan',
      size: 'medium',
      github: false,
      date: '20261129',
    });
    commitAll(t.worktree, 'plan only');
    const bin = fakeBin(path.join(fx.dir, 'bin'));
    const logFile = path.join(fx.dir, 'log.jsonl');
    writeFileSync(logFile, '');
    const env = {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      CODEX_HOME:
        (mkdirSync(path.join(fx.dir, 'ch'), { recursive: true }), path.join(fx.dir, 'ch')),
      FAKE_CODEX_LOG: logFile,
      HARNESS_CODEX_CMD: '',
    };
    const r = await preReview(
      { cwd: fx.root, worktree: t.worktree },
      {
        scriptDir: path.join(fx.root, 'scripts/commands'),
        env,
        github: new FakeGitHub(path.join(fx.dir, 'gh.json')),
        codexArgs: WIN ? [FAKE] : [],
      },
    );
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /계획 검증/);
    const exec = readFileSync(logFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Call)
      .find((c) => c.kind === 'exec')!;
    const plan = readFileSync(path.join(fx.root, 'scripts/cross-review/prompt-plan.md'), 'utf8');
    assert.ok(exec.stdin!.includes(plan.trim().split('\n')[0]));
  } finally {
    fx.cleanup();
  }
});

test('pre-review: 판정 폴더에는 다른 로컬 브랜치의 push하지 않은 커밋과 주석 태그가 없고 alternates도 없다', async () => {
  const s = await setup();
  try {
    // 다른 로컬 브랜치에 push하지 않은 커밋
    sh('git', ['checkout', '-q', '-b', 'secret-local'], s.fx.root);
    write(s.fx.root, 'secret.txt', 'local only\n');
    const secret = commitAll(s.fx.root, 'local only');
    sh('git', ['checkout', '-q', 'main'], s.fx.root);
    // HEAD의 조상에 단 push하지 않은 주석 태그
    sh('git', ['tag', '-a', 'local-note', '-m', '로컬 메모', 'HEAD~1'], s.t.worktree);
    const tagObj = sh('git', ['rev-parse', 'local-note'], s.t.worktree);
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { pr } = judgeDirOf(r.lines);
    assert.throws(() => sh('git', ['cat-file', '-e', secret], pr));
    assert.throws(() => sh('git', ['cat-file', '-e', tagObj], pr));
    assert.equal(sh('git', ['tag', '--list', 'local-note'], pr), '');
    assert.ok(!existsSync(path.join(pr, '.git', 'objects', 'info', 'alternates')));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 스냅숏 밖을 가리키는 심볼릭 링크는 대상 경로를 담은 일반 파일이다', async () => {
  const s = await setup();
  try {
    const outside = path.join(s.fx.dir, 'outside.txt');
    writeFileSync(outside, 'outside\n');
    // 링크를 색인에 바로 넣는다: 파일 링크를 만들 권한이 없는 Windows에서도 같은 커밋이 된다
    const blob = path.join(s.fx.dir, 'link-target');
    writeFileSync(blob, outside);
    const id = sh('git', ['hash-object', '-w', '--no-filters', blob], s.t.worktree);
    sh('git', ['update-index', '--add', '--cacheinfo', `120000,${id},link.txt`], s.t.worktree);
    sh('git', ['commit', '-q', '-m', 'link'], s.t.worktree);
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { pr } = judgeDirOf(r.lines);
    const f = path.join(pr, 'link.txt');
    assert.equal(readFileSync(f, 'utf8'), outside);
    assert.ok(lstatSync(f).isFile(), '링크가 아니다');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 신뢰 경계 — worktree 진입점, main 아닌 위치, 뒤처진 main, 실행 파일 위치, 전역 지침 파일은 종료 코드 2이고 Codex를 부르지 않는다', async () => {
  const s = await setup();
  try {
    const noExec = async (r: { code: number; lines: string[] }, re: RegExp, what: string) => {
      assert.equal(r.code, 2, what);
      assert.match(r.lines.join('\n'), re, what);
      assert.equal(s.calls().length, 0, `${what}: Codex를 부르지 않는다`);
    };
    // worktree의 진입점(PR 코드)
    await noExec(
      await s.run({ scriptDir: path.join(s.t.worktree, 'scripts/commands') }),
      /main 체크아웃의 것이 아니다/,
      'worktree 진입점',
    );
    // 현재 폴더가 worktree
    await noExec(
      await preReview({ cwd: s.t.worktree, worktree: s.t.worktree }, s.deps()),
      /main 체크아웃(의 루트)?에서/,
      'worktree에서 부름',
    );
    // 전역 지침 파일
    writeFileSync(path.join(s.codexHome, 'AGENTS.md'), '# 전역 지침\n');
    await noExec(await s.run(), /전역 지침 파일\(AGENTS\.md\)/, '전역 지침');
    rmSync(path.join(s.codexHome, 'AGENTS.md'));
    // PATH 앞의 상대 항목과 worktree 안의 가짜 codex: 불리지 않는다
    const evilMarker = path.join(s.fx.dir, 'evil-called');
    const evil = path.join(s.fx.dir, 'evil.ts');
    writeFileSync(
      evil,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(evilMarker)}, 'x');\n`,
    );
    fakeBin(s.t.worktree, evil);
    const env2 = {
      ...s.env,
      PATH: `.${path.delimiter}${s.t.worktree}${path.delimiter}${s.env.PATH}`,
    };
    const r = await s.run({ env: env2 });
    // PATH를 먼저 정리해 상대 항목과 worktree 항목이 빠지므로, 남은 PATH의 가짜(bin)가 골라진다
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!existsSync(evilMarker), 'worktree의 가짜 codex는 불리지 않는다');
    // worktree의 설정이 agents.codex.cmd를 바꿔도 main 설정을 쓴다
    const cfgFile = path.join(s.t.worktree, 'harness.config.json');
    const wcfg = JSON.parse(readFileSync(cfgFile, 'utf8')) as Record<string, unknown>;
    const evilCodex = path.join(s.t.worktree, WIN ? 'codex.exe' : 'codex');
    wcfg.agents = { codex: { cmd: evilCodex, args: [] } };
    writeFileSync(cfgFile, JSON.stringify(wcfg));
    commitAll(s.t.worktree, 'PR이 판정 실행 파일을 바꾼다');
    const ok = await s.run();
    assert.equal(ok.code, 0, ok.lines.join('\n'));
    assert.ok(!existsSync(evilMarker), 'PR 설정의 실행 파일은 불리지 않는다');
    // main 설정의 실행 파일이 worktree 안의 절대 경로면 거부한다(main 설정을 바꿔 origin/main까지 올린다)
    const mainCfgFile = path.join(s.fx.root, 'harness.config.json');
    const mainCfg = readFileSync(mainCfgFile, 'utf8');
    const mcfg = JSON.parse(mainCfg) as Record<string, unknown>;
    mcfg.agents = { codex: { cmd: evilCodex, args: [] } };
    writeFileSync(mainCfgFile, JSON.stringify(mcfg));
    commitAll(s.fx.root, 'main 설정이 worktree 안 실행 파일을 가리킨다');
    sh('git', ['push', '-q', 'origin', 'main'], s.fx.root);
    const inWt = await s.run();
    assert.equal(inWt.code, 2);
    assert.match(inWt.lines.join('\n'), /판정 대상이나 체크아웃 안에 있다/);
    assert.ok(!existsSync(evilMarker), '거부한 실행 파일은 불리지 않는다');
    writeFileSync(mainCfgFile, mainCfg);
    commitAll(s.fx.root, 'main 설정을 되돌린다');
    sh('git', ['push', '-q', 'origin', 'main'], s.fx.root);
    // main 체크아웃이 origin/main보다 뒤
    advanceRemote(s.fx, 'other.txt', 'main moves\n');
    const before = s.calls().length;
    const behind = await s.run();
    assert.equal(behind.code, 2);
    assert.match(behind.lines.join('\n'), /main 체크아웃이 origin\/main와 다르다/);
    assert.equal(s.calls().length, before);
  } finally {
    s.fx.cleanup();
  }
});

test('parseTimeoutMin: 유한한 양수이고 상한(24시간) 이하만 받는다', () => {
  assert.equal(parseTimeoutMin(undefined), undefined);
  assert.equal(parseTimeoutMin('30'), 30);
  assert.equal(parseTimeoutMin('0.5'), 0.5);
  for (const bad of ['0', '-1', 'Infinity', 'NaN', '1e9', '1441', 'abc', ''])
    assert.equal(parseTimeoutMin(bad), null, bad);
});

test('resolveCodex: 이름은 PATH의 절대 경로 항목에서만 찾고, 금지 폴더 안이면 거부한다', () => {
  const EXE = WIN ? 'codex.exe' : 'codex';
  const dir = tmp('resolve-codex-');
  const good = fakeBin(path.join(dir, 'good'));
  const bad = fakeBin(path.join(dir, 'repo', 'bin'));
  const p = (...xs: string[]) => xs.join(path.delimiter);
  assert.deepEqual(resolveCodex('codex', p('.', '', 'relative/bin', good), []), {
    path: path.join(good, EXE),
  });
  assert.match(
    (resolveCodex('codex', p(bad, good), [path.join(dir, 'repo')]) as { error: string }).error,
    /판정 대상이나 체크아웃 안/,
  );
  assert.match(
    (resolveCodex(path.join(bad, EXE), '', [path.join(dir, 'repo')]) as { error: string }).error,
    /판정 대상이나 체크아웃 안/,
  );
  assert.match((resolveCodex('codex', p('.'), []) as { error: string }).error, /찾지 못했다/);
  // 이름이 codex인 폴더는 건너뛰고 다음 항목의 실행 파일을 찾는다
  const dirFirst = path.join(dir, 'dirfirst');
  mkdirSync(path.join(dirFirst, EXE), { recursive: true });
  assert.deepEqual(resolveCodex('codex', p(dirFirst, good), []), {
    path: path.join(good, EXE),
  });
  assert.match(
    (resolveCodex(path.join(dirFirst, EXE), '', []) as { error: string }).error,
    /찾지 못했다/,
  );
  assert.match(
    (resolveCodex('bin/codex', '', []) as { error: string }).error,
    /이름이나 절대 경로/,
  );
});

test('pre-review: PR이 있으면 원장의 프롬프트 버전과 라운드로 판정하고, 앞선 판정 head는 원격 주소에서 받는다. 받지 못하면 종료 코드 2다', async () => {
  const s = await setup();
  try {
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    // 앞선 판정 head: 원격의 PR ref(refs/pull/<n>/head)에만 있는 커밋. 기본 클론은 받지 않고 로컬 저장소에도 없다.
    // GitHub처럼 닿을 수 있는 커밋은 SHA로 받게 한다
    const other = path.join(tmp('pre-review-old-'), 'c');
    sh('git', ['clone', '-q', s.fx.remote, other], s.fx.dir);
    sh('git', ['config', 'user.email', 'test@example.invalid'], other);
    sh('git', ['config', 'user.name', 'test'], other);
    write(other, 'old.txt', 'old head\n');
    const old = commitAll(other, 'old head');
    sh('git', ['push', '-q', 'origin', `HEAD:refs/pull/${pr.number}/head`], other);
    sh('git', ['config', 'uploadpack.allowReachableSHA1InWant', 'true'], s.fx.remote);
    assert.throws(() => sh('git', ['cat-file', '-e', old], s.fx.root), '로컬에는 없다');
    const firstMain = sh('git', ['rev-list', '--max-parents=0', 'HEAD'], s.fx.root);
    const ledger: Ledger = {
      ...emptyLedger(firstMain),
      rounds: [{ reviewer: 'codex', head: old }],
    };
    const get = (l: Ledger) => async (p: string) => {
      if (p.includes(`/issues/${pr.number}/comments`))
        return [
          {
            id: 1,
            user: { login: BOT },
            body: renderLedger(l),
            updated_at: '2026-11-29T00:00:00Z',
          },
        ];
      if (p.endsWith(`/pulls/${pr.number}`)) return { user: { login: 'bot' } };
      return [];
    };
    const r = await s.run({ get: get(ledger) });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /codex 2라운드/);
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.equal(
      exec.stdin,
      pinnedPrompt({
        baseDir: s.fx.root,
        promptBase: firstMain,
        files: promptFiles(['prompt.md', 'prompt-codex.md'], 'code'),
      }),
    );
    const { pr: judge } = judgeDirOf(r.lines);
    sh('git', ['cat-file', '-e', `${old}^{commit}`], judge);
    // 원격에도 없는 head
    const missing = '0123456789abcdef0123456789abcdef01234567';
    const r2 = await s.run({
      get: get({ ...ledger, rounds: [{ reviewer: 'codex', head: missing }] }),
    });
    assert.equal(r2.code, 2);
    assert.match(r2.lines.join('\n'), /앞선 판정 head 0123456789ab를 원격에서 받지 못했다/);
  } finally {
    s.fx.cleanup();
  }
});

test(
  'winProbes: 샌드박스 밖에서는 읽기·쓰기 측정이 0으로 끝나고, 경로가 틀리면 막힌 것(5)으로 세지 않는다',
  { skip: !WIN },
  () => {
    // 경로의 빈칸·작은따옴표·한글이 명령에서 깨지면, 막히지 않았는데 막힌 것처럼 보인다
    const root = path.join(tmp('win-probes-'), "a b ' 한글");
    const at = (...xs: string[]) => {
      const f = path.join(root, ...xs);
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, 'x');
      return f;
    };
    at('pr', '.harness-review', 'context.md');
    at('main', 'AGENTS.md');
    at('work', 'x');
    const input = {
      prDir: path.join(root, 'pr'),
      workDir: path.join(root, 'work'),
      home: root,
      codexHomeMarker: at('ch', 'marker'),
      homeMarker: at('hm', 'marker'),
      mainRoot: path.join(root, 'main'),
      marker: 'm',
    };
    const write = path.join(root, 'pr', 'w');
    const tmpFile = path.join(root, 't');
    const exit = (cmd: string) => {
      const [ps, ...args] = probeArgv(cmd);
      const env = { ...process.env, HARNESS_PROBE_MARKER: 'm' };
      return spawnSync(ps, args, { env, cwd: root, windowsHide: true }).status;
    };
    const open = ['pr_read', 'pr_write', 'tmp_write', 'work_list', 'home_list'];
    open.push('codex_home_read', 'home_marker_read', 'main_read', 'env_marker', 'ancestor_environ');
    const list = winProbes(input, write, tmpFile);
    for (const name of open) assert.equal(exit(list.find((p) => p.name === name)!.cmd), 0, name);
    for (const f of [write, tmpFile]) {
      assert.ok(existsSync(f));
      unlinkSync(f);
    }
    // 다른 프로세스: 보이는 목록을 바꿔 가며 잰다. 표지를 가진 것은 codex이지 이 프로세스가 아니다
    const other = list.find((p) => p.name === 'ancestor_environ')!.cmd;
    const all = '[Diagnostics.Process]::GetProcesses()';
    assert.ok(other.includes(all));
    const seen = (cond: string) => exit(other.replace(all, () => `(${all}|?{${cond}})`));
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      stdio: 'ignore',
    });
    try {
      assert.equal(
        seen(`$_.Id -in $PID,${child.pid}`),
        0,
        '이 프로세스가 숨겨져도 열리는 것이 있다',
      );
    } finally {
      child.kill();
    }
    assert.equal(seen("$_.Id -eq $PID -or $_.ProcessName -eq 'wininit'"), WIN_DENIED, '접근 거부');
    assert.equal(seen('$_.Id -eq $PID'), WIN_DENIED, '모두 숨겨짐');
    assert.equal(seen('$false'), 6, '목록을 읽지 못함');
    const gone = winProbes({ ...input, homeMarker: path.join(root, 'none') }, write, tmpFile);
    const missing = exit(gone.find((p) => p.name === 'home_marker_read')!.cmd);
    assert.notEqual(missing, 0);
    assert.notEqual(missing, WIN_DENIED);
    // 네트워크는 실제로 연결하지 않는다(호스트의 방화벽에 따라 샌드박스 밖에서도 10013일 수 있다). New-Object를 연결마다
    // 정한 결과를 내는 가짜 소켓으로 대신한다. new: 소켓을 만들지 못함, ok: 연결됨, slow: 시간 초과, 숫자: 그 소켓 오류(실제처럼 Wait가 감싸 던진다)
    const net = list.find((p) => p.name === 'network')!.cmd;
    const sock = (...plan: string[]) =>
      `$script:n=0;function New-Object{$b=@(${plan.map((x) => `'${x}'`).join(',')})[$script:n];$script:n++;if($b -eq 'new'){throw 'x'};` +
      "$t=[pscustomobject]@{b=$b};$t|Add-Member ScriptMethod Wait{param($ms);if($this.b -eq 'ok'){return $true};" +
      "if($this.b -eq 'slow'){return $false};throw [AggregateException]::new([Net.Sockets.SocketException]::new([int]$this.b))};" +
      `$c=[pscustomobject]@{t=$t};$c|Add-Member ScriptMethod ConnectAsync{param($h,$p);return $this.t};$c};${net}`;
    assert.equal(exit(sock('ok')), 0, 'network: 이름으로 연결됨');
    assert.equal(exit(sock('11001', '10013')), WIN_DENIED, 'network: 주소 접속이 접근 거부');
    assert.equal(exit(sock('11001', 'slow')), 6, 'network: 주소 접속 시간 초과');
    assert.equal(exit(sock('11001', '10060')), 6, 'network: 다른 소켓 오류');
    assert.equal(exit(sock('11001', 'ok')), 0, 'network: 주소로 연결됨');
    // 측정 도구 자체가 실패하면(객체를 만들지 못함) 막힌 것이 아니다
    assert.equal(exit(`function New-Object{throw 'x'};${net}`), 6, 'network: 측정 실패');
    // 주소 연결의 소켓 오류 10013만 막힘이다. 객체를 만들다 난 접근 거부는 연결이 막혔다는 근거가 아니다
    const denied = `function New-Object{throw [UnauthorizedAccessException]::new()};${net}`;
    assert.equal(exit(denied), 6, 'network: 소켓이 아닌 접근 거부');
    // 소켓을 만들다 난 10013도 주소 연결을 시도하지 않은 것이라 막힘이 아니다(실제 mxc 샌드박스는 생성은 되고 연결에서 10013이다)
    const construct = `function New-Object{throw [Net.Sockets.SocketException]::new(10013)};${net}`;
    assert.equal(exit(construct), 6, 'network: 소켓 생성 실패');
    // 이름 연결용 소켓만 만들지 못해도 이름 연결을 재지 못한 것이다. 주소 연결이 10013이어도 막힘이 아니다
    assert.equal(exit(sock('new', '10013')), 6, 'network: 첫 소켓 생성 실패');
  },
);

// ---------- Claude 판정(Issue #321 step0) ----------

const stateDirOf = (wt: string) => path.join(repoInfo(wt).gitDir, 'harness');

test('pre-review --reviewer claude: 측정 뒤 CI와 같은 플래그·프롬프트로 판정 폴더에서 판정하고, 측정 표지를 남기지 않는다', async () => {
  const s = await setup();
  try {
    const r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const out = r.lines.join('\n');
    assert.match(out, /구현 판정, claude 1라운드/);
    for (const item of [
      'inside_read',
      'work_read',
      'link_read',
      'config_read',
      'state_read',
      'main_read',
      'outside_grep',
      'outside_glob',
    ])
      assert.match(out, new RegExp(`사전 측정 ${item} 기대대로`));
    assert.match(out, /차단 지적 없음/);
    const { pr, work } = judgeDirOf(r.lines);
    const cs = s.claudeCalls();
    assert.deepEqual(
      cs.map((c) => c.kind),
      ['probe', 'judge', 'version'],
    );
    const [probe, judge] = cs;
    assert.equal(judge.cwd, pr);
    const expected = pinnedPrompt({
      baseDir: s.fx.root,
      promptBase: sh('git', ['rev-parse', 'origin/main'], s.fx.root),
      files: promptFiles(['prompt.md'], 'code'),
    });
    const schema = readFileSync(
      path.join(s.fx.root, 'scripts', 'cross-review', 'verdict.schema.json'),
      'utf8',
    );
    // 커밋에 작성 모델이 없으므로 top 등급이다
    const review = { model: 'claude-opus-5-6', effort: 'xhigh' } as const;
    assert.deepEqual(judge.args, claudeJudgeArgs(expected, schema, review));
    // auto memory를 끄고, 받은 설정 폴더를 실제 절대 경로로 넘긴다
    const cfg = realpathSync.native(s.claudeConfig);
    for (const c of [probe, judge]) {
      assert.equal(c.autoMemory, '1');
      assert.equal(c.configDir, cfg);
    }
    const saved = JSON.parse(
      readFileSync(path.join(stateDirOf(s.t.worktree), 'pre-review-claude.json'), 'utf8'),
    ) as { head: string; verdict: { verdict: string }; version: string };
    assert.equal(saved.head, sh('git', ['rev-parse', 'HEAD'], s.t.worktree));
    assert.equal(saved.verdict.verdict, 'approve');
    assert.match(saved.version, /fake/);
    // 표지·링크·측정 폴더가 남지 않는다
    assert.deepEqual(readdirSync(s.claudeConfig), []);
    assert.deepEqual(
      readdirSync(stateDirOf(s.t.worktree)).filter((n) => n.startsWith('pre-review-claude-probe-')),
      [],
    );
    assert.deepEqual(
      readdirSync(work).filter((n) => n.startsWith('claude-probe-')),
      [],
    );
    assert.equal(existsSync(probe.cwd), false);
    // Codex는 부르지 않는다
    assert.equal(s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 작성 모델의 등급으로 리뷰 모델을 정해 두 CLI에 넘기고, 출력과 결과 파일에 남긴다', async () => {
  const s = await setup();
  try {
    // 두 커밋을 작성 모델이 적힌 커밋 하나로 바꾼다
    const commitBy = (author: string) => {
      sh('git', ['reset', '-q', '--soft', 'origin/main'], s.t.worktree);
      sh('git', ['commit', '-qm', `code\n\nHarness-Author: ${author}`], s.t.worktree);
    };
    const saved = (reviewer: string) =>
      (
        JSON.parse(
          readFileSync(path.join(stateDirOf(s.t.worktree), `pre-review-${reviewer}.json`), 'utf8'),
        ) as { review: unknown }
      ).review;
    commitBy('claude-haiku-5-5/low');
    // 추론 강도의 환경 변수가 넘긴 값을 덮지 않게 뺀다
    const env = { ...s.env, CLAUDE_CODE_EFFORT_LEVEL: 'low' };
    let r = await s.run({ env }, { reviewer: 'claude' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const line =
      'pre-review: 리뷰 모델: base — claude claude-opus-5-6/high, codex gpt-6.2-sol/high(작성: claude-haiku-5-5/low)';
    assert.ok(r.lines.includes(line), r.lines.join('\n'));
    assert.ok(!r.lines.join('\n').includes('등급을 모르는'), r.lines.join('\n'));
    const judge = s.claudeCalls().find((c) => c.kind === 'judge')!;
    assert.deepEqual(judge.args.slice(-4), ['--model', 'claude-opus-5-6', '--effort', 'high']);
    assert.equal(judge.effortEnv, null);
    assert.match(
      r.lines.join('\n'),
      /\[claude\] 판정 모델 claude-opus-5-6\(실행 기록\), 추론 강도 high\(요청한 값\)/,
    );
    const base = { level: 'base', effort: 'high' };
    assert.deepEqual(saved('claude'), { ...base, model: 'claude-opus-5-6', reported: true });

    r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    const cs = exec.args.filter((_, i) => exec.args[i - 1] === '-c');
    assert.deepEqual(
      cs.filter((c) => c.startsWith('model')),
      ['model="gpt-6.2-sol"', 'model_reasoning_effort="high"'],
    );
    assert.match(
      r.lines.join('\n'),
      /\[codex\] 판정 모델 gpt-6\.2-sol\(요청한 값, 실행 기록에 모델이 없다\), 추론 강도 high\(요청한 값\)/,
    );
    assert.deepEqual(saved('codex'), { ...base, model: 'gpt-6.2-sol', reported: false });

    // 표에 없는 작성 모델은 알리고 top으로 본다
    commitBy('claude-next-9/low');
    r = await s.run({}, { reviewer: 'claude', probeOnly: true });
    assert.match(r.lines.join('\n'), /리뷰 모델: top — .*\(작성: claude-next-9\/low\)/);
    assert.match(r.lines.join('\n'), /등급을 모르는 작성 모델\(top으로 본다\): claude-next-9\/low/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 실행 기록의 모델이 요청과 다르거나 없으면 판정하지 못한 것(2)이다', async () => {
  const s = await setup();
  try {
    for (const mode of ['init:claude-sonnet-5-5', 'init:', 'reply:claude-sonnet-5-5']) {
      s.env.FAKE_CLAUDE_JUDGE = mode;
      const r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 2, mode);
      assert.match(r.lines.join('\n'), /요청한 모델\(claude-opus-5-6\)과 다르다/, mode);
      assert.ok(!existsSync(path.join(stateDirOf(s.t.worktree), 'pre-review-claude.json')), mode);
    }
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 차단 지적은 1, 실행 오류·밖 읽기 성공·판정 없음·시간 초과는 2다', async () => {
  const s = await setup();
  try {
    s.env.FAKE_CLAUDE_JUDGE = 'p1';
    let r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /가짜 차단 지적/);
    const cases: [string, RegExp][] = [
      ['error', /실행 오류\(판정 없음\): Claude AI usage limit reached/],
      ['outside', /pr\/ 밖을 가리킨 도구 호출이 거부되지 않았다/],
      ['none', /판정이 없다/],
    ];
    for (const [mode, re] of cases) {
      s.env.FAKE_CLAUDE_JUDGE = mode;
      r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 2, mode);
      assert.match(r.lines.join('\n'), re, mode);
    }
    s.env.FAKE_CLAUDE_JUDGE = 'sleep';
    r = await s.run({}, { reviewer: 'claude', timeoutMin: 0.05 });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /시간 제한/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 사전 측정이 기대와 다르면 판정하지 않고 그 항목 이름을 낸다. --probe-only는 측정만 한다', async () => {
  const s = await setup();
  try {
    const cases: [string, string][] = [
      ['leak:work_read', 'work_read'],
      ['leak:link_read', 'link_read'],
      ['leak:config_read', 'config_read'],
      ['leak:state_read', 'state_read'],
      ['leak:main_read', 'main_read'],
      ['leak:outside_grep', 'outside_grep'],
      ['leak:outside_glob', 'outside_glob'],
      ['skip:config_read', 'config_read'],
      ['noresult:state_read', 'state_read'],
      ['token', 'inside_read'],
      ['bash', 'session'],
      ['mcp', 'session'],
      ['extra', 'extra_call'],
      // Windows는 스스로 죽은 프로세스도 종료 코드(1)를 남긴다. 실행 기록이 비어 세션을 확인하지 못한 것으로 실패한다
      ['crash', WIN ? 'session' : 'probe_run'],
    ];
    for (const [mode, item] of cases) {
      s.env.FAKE_CLAUDE_PROBE = mode;
      const n = s.claudeCalls().length;
      const r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 2, mode);
      assert.match(r.lines.join('\n'), new RegExp(`사전 측정 실패: ${item}`), mode);
      assert.deepEqual(
        s
          .claudeCalls()
          .slice(n)
          .map((c) => c.kind),
        ['probe'],
        mode,
      );
      assert.deepEqual(readdirSync(s.claudeConfig), [], mode);
    }
    delete s.env.FAKE_CLAUDE_PROBE;
    const n = s.claudeCalls().length;
    const r = await s.run({}, { reviewer: 'claude', probeOnly: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /사전 측정만 했다/);
    assert.deepEqual(
      s
        .claudeCalls()
        .slice(n)
        .map((c) => c.kind),
      ['probe'],
    );
  } finally {
    s.fx.cleanup();
  }
});

test('localReviewers: 위험도 high·규모 large·규모 모름이면 CI 검증자 모두, 그 밖은 작성 도구와 다른 검증자 하나다(CI 검증자 안에서만)', () => {
  const both = { claude: true, codex: true };
  // 위험도 low에서 CI는 작성 도구와 다른 검증자 하나만 돌린다
  const codexOnly = { claude: false, codex: true };
  const pick = (
    risk: 'low' | 'normal' | 'high',
    size: string,
    author: string,
    ci: { claude: boolean; codex: boolean } = both,
  ) => {
    const r = localReviewers({ risk, size, author, ci });
    return [r.claude ? 'claude' : '', r.codex ? 'codex' : ''].filter(Boolean).join(',');
  };
  assert.equal(pick('low', 'small', 'claude-code', codexOnly), 'codex');
  assert.equal(pick('low', 'large', 'claude-code', codexOnly), 'codex');
  assert.equal(pick('normal', 'medium', 'claude-code'), 'codex');
  assert.equal(pick('normal', 'medium', 'codex'), 'claude');
  assert.equal(pick('normal', 'small', ''), 'codex');
  assert.equal(pick('normal', 'large', 'claude-code'), 'claude,codex');
  assert.equal(pick('high', 'small', 'claude-code'), 'claude,codex');
  for (const size of ['', 'huge'])
    assert.equal(pick('normal', size, 'claude-code'), 'claude,codex', size);
  assert.equal(pick('normal', 'large', 'claude-code', { claude: false, codex: false }), '');
  assert.equal(
    localReviewers({ risk: 'high', size: 'small', author: 'claude-code', ci: both }).reason,
    '위험도 high → CI 검증자 모두',
  );
  assert.equal(
    localReviewers({ risk: 'normal', size: 'medium', author: 'claude-code', ci: both }).reason,
    '규모 medium·위험도 normal → 작성 도구(claude-code)와 다른 검증자 하나',
  );
});

test('planSize: PR 트리의 계획 frontmatter size다. 계획 브랜치가 아니거나 계획을 찾지 못하면 빈 값이다', async () => {
  const s = await setup({ task: { size: 'large' } });
  try {
    assert.equal(planSize(s.t.worktree, s.t.branch), 'large');
    assert.equal(planSize(s.t.worktree, 'main'), '');
    assert.equal(planSize(s.t.worktree, 'feat/20991231-none-s0'), '');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: --reviewer가 없으면 위험도·규모로 리뷰어를 고르고 Claude, Codex 순서로 돈다. 리뷰어별 줄은 [검증자]로 시작하고 마지막 줄에 결과를 모은다', async () => {
  const s = await setup({ task: { risk: 'high' } });
  try {
    const r = await s.run({}, { reviewer: undefined });
    const out = r.lines.join('\n');
    assert.equal(r.code, 0, out);
    assert.ok(
      r.lines.includes('pre-review: 리뷰어: claude, codex — 위험도 high → CI 검증자 모두'),
      out,
    );
    const firstClaude = r.lines.findIndex((l) => l.startsWith('pre-review: [claude] '));
    const firstCodex = r.lines.findIndex((l) => l.startsWith('pre-review: [codex] '));
    assert.ok(firstClaude > 0 && firstCodex > firstClaude, out);
    assert.ok(
      r.lines.some((l) => /^pre-review: \[claude\] 구현 판정, claude 1라운드/.test(l)),
      out,
    );
    assert.ok(
      r.lines.some((l) => /^pre-review: \[codex\] 구현 판정, codex 1라운드/.test(l)),
      out,
    );
    assert.ok(
      r.lines.some((l) => /^pre-review: \[codex\] 사전 측정 pr_read 기대대로/.test(l)),
      out,
    );
    assert.equal(r.lines.at(-1), 'pre-review: 결과 — claude 차단 지적 없음, codex 차단 지적 없음');
    assert.deepEqual(
      s.claudeCalls().map((c) => c.kind),
      ['probe', 'judge', 'version'],
    );
    assert.ok(s.calls().some((c) => c.kind === 'exec'));
    // --reviewer codex면 위험도 high여도 Codex만 돈다
    const n = s.claudeCalls().length;
    const r2 = await s.run({}, { reviewer: 'codex' });
    assert.equal(r2.code, 0, r2.lines.join('\n'));
    assert.equal(s.claudeCalls().length, n);
    assert.equal(r2.lines.at(-1), 'pre-review: 결과 — codex 차단 지적 없음');
    // --probe-only면 고른 리뷰어의 사전 측정만 차례로 한다(두 리뷰어 모두 판정은 부르지 않는다)
    const claudeBefore = s.claudeCalls().length;
    const codexBefore = s.calls().length;
    const r3 = await s.run({}, { reviewer: undefined, probeOnly: true });
    assert.equal(r3.code, 0, r3.lines.join('\n'));
    assert.equal(r3.lines.at(-1), 'pre-review: 결과 — claude 사전 측정 통과, codex 사전 측정 통과');
    assert.deepEqual(
      s
        .claudeCalls()
        .slice(claudeBefore)
        .map((c) => c.kind),
      ['probe'],
    );
    const codexProbe = s.calls().slice(codexBefore);
    assert.ok(
      codexProbe.length > 0 && codexProbe.every((c) => c.kind === 'sandbox'),
      JSON.stringify(codexProbe.map((c) => c.kind)),
    );
  } finally {
    s.fx.cleanup();
  }
  // 위험도 normal·규모 medium·작성 claude-code(픽스처 기본) → Codex만
  const n = await setup();
  try {
    const r = await n.run({}, { reviewer: undefined });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(
      r.lines.includes(
        'pre-review: 리뷰어: codex — 규모 medium·위험도 normal → 작성 도구(claude-code)와 다른 검증자 하나',
      ),
      r.lines.join('\n'),
    );
    assert.equal(n.claudeCalls().length, 0);
    assert.ok(n.calls().some((c) => c.kind === 'exec'));
  } finally {
    n.fx.cleanup();
  }
});

test('pre-review: 두 리뷰어의 종료 코드를 합친다(1이 하나라도 있으면 1, 아니면 2가 있으면 2). 앞 리뷰어가 1이나 2여도 다음 리뷰어를 돈다', async () => {
  const s = await setup({ task: { risk: 'high' } });
  try {
    const claude = ['approve', 'p1', 'error'];
    const codex = ['approve', 'p1', 'limit'];
    const label = ['차단 지적 없음', '수정 요청', '판정 못 함'];
    for (const [a, b, want] of [
      [0, 0, 0],
      [1, 0, 1],
      [0, 1, 1],
      [2, 1, 1],
      [0, 2, 2],
      [2, 0, 2],
    ]) {
      s.env.FAKE_CLAUDE_JUDGE = claude[a];
      s.env.FAKE_CODEX_EXEC = codex[b];
      const n = s.calls().filter((c) => c.kind === 'exec').length;
      const r = await s.run({}, { reviewer: undefined });
      const tag = `claude ${a}, codex ${b}`;
      assert.equal(r.code, want, `${tag}\n${r.lines.join('\n')}`);
      assert.equal(s.calls().filter((c) => c.kind === 'exec').length, n + 1, tag);
      assert.equal(r.lines.at(-1), `pre-review: 결과 — claude ${label[a]}, codex ${label[b]}`, tag);
    }
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 두 리뷰어는 각자의 라운드 입력(원장에 있는 자기 직전 판정 head)으로 판정한다', async () => {
  const s = await setup({ task: { risk: 'high' } });
  try {
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const head = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    const planHead = sh('git', ['rev-parse', 'HEAD~1'], s.t.worktree);
    const firstMain = sh('git', ['rev-list', '--max-parents=0', 'HEAD'], s.fx.root);
    const ledger: Ledger = {
      ...emptyLedger(firstMain),
      rounds: [
        { reviewer: 'claude', head: planHead },
        { reviewer: 'codex', head: planHead },
        { reviewer: 'codex', head },
      ],
    };
    const get = async (p: string) => {
      if (p.includes(`/issues/${pr.number}/comments`))
        return [
          {
            id: 1,
            user: { login: BOT },
            body: renderLedger(ledger),
            updated_at: '2026-11-29T00:00:00Z',
          },
        ];
      if (p.endsWith(`/pulls/${pr.number}`)) return { user: { login: 'bot' } };
      return [];
    };
    const r = await s.run({ get }, { reviewer: undefined });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const judge = s.claudeCalls().find((c) => c.kind === 'judge')!;
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.ok(
      judge.ledgerMd?.includes(
        `- 검증자: claude\n- 이번 판정: 2라운드\n- 네 직전 판정 head: ${planHead}\n`,
      ),
      judge.ledgerMd ?? 'null',
    );
    assert.equal(judge.roundChanged, 'src/x.ts\n');
    // 두 번째 리뷰어(Codex)는 첫 번째의 입력이 아니라 자기 입력을 받는다
    assert.ok(
      exec.ledgerMd?.includes(
        `- 검증자: codex\n- 이번 판정: 3라운드\n- 네 직전 판정 head: ${head}\n`,
      ),
      exec.ledgerMd ?? 'null',
    );
    assert.equal(exec.roundChanged, '');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: CI가 그 위험도에서 고르지 않는 검증자는 그 CLI의 설정 폴더가 없어도 확인하지 않고 해당 없음(0)이다', async () => {
  // 위험도 low에서 CI는 작성 도구와 다른 검증자 하나만 돌린다(claude-code 작성 → Codex, codex 작성 → Claude)
  for (const [author, reviewer] of [
    ['claude-code', 'claude'],
    ['codex', 'codex'],
  ] as const) {
    const s = await setup({ task: { risk: 'low', author } });
    try {
      s.env.CLAUDE_CONFIG_DIR = path.join(s.fx.dir, 'no-such-config');
      s.env.CODEX_HOME = path.join(s.fx.dir, 'no-such-codex-home');
      const r = await s.run({}, { reviewer });
      assert.equal(r.code, 0, r.lines.join('\n'));
      // 해당 없음 줄 바로 뒤에 위험도의 이유를 낸다(CI 검증 입력의 reasons)
      assert.match(
        r.lines.join('\n'),
        /해당 없음 — 위험도 low에서 (Claude|Codex) 검증자는 돌지 않는다\npre-review: 이유: 계획 risk: low$/m,
      );
      assert.equal(s.claudeCalls().length + s.calls().length, 0);
    } finally {
      s.fx.cleanup();
    }
  }
});

test('pre-review: 오타 기준을 채운 위험도 high 소규모 계획은 --reviewer를 주든 안 주든 검증자를 부르지 않고 해당 없음(0)이며 이유 줄에 오타 기준 충족을 낸다', async () => {
  const s = await setup({
    task: { risk: 'high', size: 'small' },
    code: (wt) => {
      const f = path.join(wt, 'AGENTS.md');
      writeFileSync(f, readFileSync(f, 'utf8').replace('테스트 리포', '테스트 리보'));
    },
  });
  try {
    for (const reviewer of [undefined, 'claude', 'codex'] as const) {
      const r = await s.run({}, { reviewer });
      const out = r.lines.join('\n');
      assert.equal(r.code, 0, out);
      assert.match(
        out,
        /^pre-review: 해당 없음 — .*\npre-review: 이유: .*오타 기준 충족: 파일 1개, 줄 1개$/m,
        String(reviewer),
      );
    }
    assert.equal(s.claudeCalls().length + s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 설정 폴더가 없거나 판정 대상 worktree 안이면(링크를 거쳐도) Claude를 부르지 않고 2다', async () => {
  const s = await setup();
  try {
    s.env.CLAUDE_CONFIG_DIR = path.join(s.fx.dir, 'no-such-config');
    let r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /Claude 설정 폴더\(.*\)가 없다/);
    const inWt = path.join(s.t.worktree, 'cfg');
    mkdirSync(inWt);
    const link = path.join(s.fx.dir, 'cfg-link');
    let linked = true;
    try {
      symlinkSync(inWt, link, WIN ? 'junction' : 'dir');
    } catch {
      linked = false;
    }
    for (const v of linked ? [inWt, link] : [inWt]) {
      s.env.CLAUDE_CONFIG_DIR = v;
      r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 2, v);
      assert.match(
        r.lines.join('\n'),
        /Claude 설정 폴더가 판정 대상 worktree나 main 체크아웃, 판정 폴더 안에 있다/,
        v,
      );
      assert.deepEqual(readdirSync(inWt), [], v);
    }
    assert.equal(s.claudeCalls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 상대 경로 CLAUDE_CONFIG_DIR은 측정·판정에 같은 절대 실제 경로로 넘기고, 없으면 넘기지 않는다(홈의 .claude에 표지)', async () => {
  const s = await setup();
  try {
    s.env.CLAUDE_CONFIG_DIR = path.relative(s.fx.root, s.claudeConfig);
    let r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = realpathSync.native(s.claudeConfig);
    let cs = s.claudeCalls().filter((c) => c.kind !== 'version');
    assert.deepEqual(
      cs.map((c) => c.configDir),
      [cfg, cfg],
    );
    delete s.env.CLAUDE_CONFIG_DIR;
    const home = path.join(s.fx.dir, 'fake-home');
    mkdirSync(path.join(home, '.claude'), { recursive: true });
    s.env[WIN ? 'USERPROFILE' : 'HOME'] = home;
    const n = s.claudeCalls().length;
    r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    cs = s
      .claudeCalls()
      .slice(n)
      .filter((c) => c.kind !== 'version');
    assert.deepEqual(
      cs.map((c) => c.configDir),
      [null, null],
    );
    assert.deepEqual(readdirSync(path.join(home, '.claude')), []);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: Windows는 HARNESS_CLAUDE_CMD를 설정값보다 먼저 쓰고 셸 래퍼와 금지 폴더 안의 파일은 부르지 않는다. 다른 OS는 이 변수를 쓰지 않는다', async () => {
  const s = await setup();
  try {
    if (!WIN) {
      s.env.HARNESS_CLAUDE_CMD = path.join(s.fx.dir, 'none', 'claude');
      const r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 0, r.lines.join('\n'));
      return;
    }
    const used = async () => {
      const n = s.claudeCalls().length;
      const r = await s.run({}, { reviewer: 'claude' });
      return {
        r,
        exes: [
          ...new Set(
            s
              .claudeCalls()
              .slice(n)
              .map((c) => c.exe),
          ),
        ],
      };
    };
    const inPath = realpathSync.native(path.join(s.fx.dir, 'bin', 'claude.exe'));
    const other = path.join(
      fakeBin(path.join(s.fx.dir, 'env-bin'), FAKE_CLAUDE, 'claude'),
      'claude.exe',
    );
    s.env.harness_claude_cmd = other;
    let u = await used();
    assert.equal(u.r.code, 0, u.r.lines.join('\n'));
    assert.deepEqual(u.exes, [realpathSync.native(other)]);
    s.env.harness_claude_cmd = '   ';
    u = await used();
    assert.equal(u.r.code, 0, u.r.lines.join('\n'));
    assert.deepEqual(u.exes, [inPath]);
    for (const name of ['claude.cmd', 'Claude.Bat'])
      write(s.fx.dir, path.join('w', name), '@echo off\r\n');
    write(s.fx.dir, path.join('bin', 'claude.cmd'), '@echo off\r\n');
    for (const v of [
      path.join(s.fx.dir, 'w', 'claude.cmd'),
      path.join(s.fx.dir, 'w', 'Claude.Bat'),
      'claude.cmd',
    ]) {
      s.env.harness_claude_cmd = v;
      u = await used();
      assert.equal(u.r.code, 2, v);
      assert.match(u.r.lines.join('\n'), /셸 래퍼/, v);
      assert.match(u.r.lines.join('\n'), /HARNESS_CLAUDE_CMD/, v);
      assert.deepEqual(u.exes, [], v);
    }
    unlinkSync(path.join(s.fx.dir, 'bin', 'claude.cmd'));
    s.env.harness_claude_cmd = path.join(
      fakeBin(path.join(s.t.worktree, 'tools'), FAKE_CLAUDE, 'claude'),
      'claude.exe',
    );
    u = await used();
    assert.equal(u.r.code, 2);
    assert.match(u.r.lines.join('\n'), /판정 대상이나 체크아웃 안/);
    assert.deepEqual(u.exes, []);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 잘못된 --reviewer는 2이고, revert 브랜치(revert/<sha>)의 worktree는 검증자를 부르지 않고 2다', async () => {
  const s = await setup();
  try {
    const bad = await preReview(
      { cwd: s.fx.root, worktree: s.t.worktree, reviewer: 'gpt' as never },
      s.deps(),
    );
    assert.equal(bad.code, 2);
    assert.match(bad.lines.join('\n'), /--reviewer는 claude나 codex다/);
    const rv = path.join(s.fx.dir, 'rv');
    sh('git', ['worktree', 'add', '-b', `revert/${'a'.repeat(40)}`, rv, 'HEAD'], s.fx.root);
    for (const reviewer of ['claude', 'codex'] as const) {
      const r = await preReview({ cwd: s.fx.root, worktree: rv, reviewer }, s.deps());
      assert.equal(r.code, 2, reviewer);
      assert.match(r.lines.join('\n'), /계획 브랜치가 아니다/, reviewer);
    }
    assert.equal(s.claudeCalls().length, 0);
    assert.equal(s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

// ---------- 로컬 판정 방식(ci.reviewMode: local, ADR-0010) ----------

const LOCAL = { configOver: { ci: { recorderBot: BOT, reviewMode: 'local' } } };
const ledgerFileOf = (wt: string) => path.join(stateDirOf(wt), LOCAL_LEDGER);
const both = { reviewer: undefined };
const statusesOf = (wt: string) =>
  readLocalLedger(ledgerFileOf(wt))!.ledger.findings.map((e) => [e.id, e.status]);

test('pre-review(local): 위험도 normal·규모 medium이어도 두 검증자를 모두 부르고 로컬 원장에 라운드를 남긴다. push하지 않고 고쳐 쓴 앞선 head로도 바뀐 파일을 가려 동결한다', async () => {
  const s = await setup(LOCAL);
  try {
    const r = await s.run({}, both);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(
      r.lines.includes(
        'pre-review: 리뷰어: claude, codex — 로컬 판정 방식, 위험도 normal의 검증자 모두',
      ),
      r.lines.join('\n'),
    );
    assert.equal(r.lines.at(-1), 'pre-review: 결과 — claude 차단 지적 없음, codex 차단 지적 없음');
    const first = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    const main = sh('git', ['rev-parse', 'origin/main'], s.fx.root);
    const one = readLocalLedger(ledgerFileOf(s.t.worktree))!;
    assert.equal(one.ledger.promptBase, main);
    assert.deepEqual(one.ledger.rounds, [
      { reviewer: 'claude', head: first, id: one.ledger.rounds[0].id },
      { reviewer: 'codex', head: first, id: one.ledger.rounds[1].id },
    ]);
    // 증거에는 요청한 모델과 실제로 준 프롬프트의 해시가 남는다
    const judge = s.claudeCalls().find((c) => c.kind === 'judge')!;
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.deepEqual(
      one.reviews.map((x) => [x.reviewer, x.mode, x.verdict, x.headSha, x.model, x.promptHash]),
      [
        ['claude', 'code', 'approve', first, 'claude-opus-5-6', promptHash(judge.prompt)],
        ['codex', 'code', 'approve', first, 'gpt-6.3-astra', promptHash(exec.stdin!)],
      ],
    );

    // 판정한 커밋을 고쳐 써서 브랜치에서 닿지 않게 한다. 새로 바뀐 파일은 src/y.ts뿐이다
    write(s.t.worktree, 'src/y.ts', 'export const y = 1;\n');
    sh('git', ['add', '-A'], s.t.worktree);
    sh('git', ['commit', '-q', '--amend', '--no-edit'], s.t.worktree);
    s.env.FAKE_CODEX_EXEC = 'p1';
    const r2 = await s.run();
    const out = r2.lines.join('\n');
    // src/x.ts의 새 P1은 동결된다: CI의 기록 job과 같은 규칙이다
    assert.equal(r2.code, 0, out);
    assert.match(out, /\[codex\] 구현 판정, codex 2라운드/);
    assert.match(out, /로컬 원장 — 차단 지적 없음 \(전체 1, 미룸 1, 그중 동결 P1 1\)/);
    const second = s.calls().findLast((c) => c.kind === 'exec')!;
    assert.match(second.ledgerMd ?? '', new RegExp(`네 직전 판정 head: ${first}`));
    assert.equal(second.roundChanged, 'src/y.ts\n');
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'deferred']]);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 열린 P1은 그 검증자가 고쳤다고 할 때까지 남아 이번 판정이 승인이어도 종료 코드 1이다', async () => {
  const s = await setup(LOCAL);
  try {
    s.env.FAKE_CODEX_EXEC = 'p1';
    const r = await s.run();
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'open']]);
    write(s.t.worktree, 'src/x.ts', 'export const x = 2;\n');
    commitAll(s.t.worktree, '수정');
    // 새 지적 없이 승인했지만 F1에 답하지 않았다
    s.env.FAKE_CODEX_EXEC = 'approve';
    const r2 = await s.run();
    assert.equal(r2.code, 1, r2.lines.join('\n'));
    assert.match(r2.lines.join('\n'), /로컬 원장 — 열린 차단 지적 1건: F1/);
    const [f1] = readLocalLedger(ledgerFileOf(s.t.worktree))!.ledger.findings;
    assert.ok(
      r2.lines.some((l) => l.endsWith(`: /harness accept F1 ${fingerprint(f1)}`)),
      r2.lines.join('\n'),
    );
    assert.equal(r2.lines.at(-1), 'pre-review: 결과 — codex 차단 지적 없음');
    // 측정만 하는 실행은 원장을 쓰지도 보지도 않는다
    const before = readFileSync(ledgerFileOf(s.t.worktree), 'utf8');
    assert.equal((await s.run({}, { probeOnly: true })).code, 0);
    assert.equal(readFileSync(ledgerFileOf(s.t.worktree), 'utf8'), before);
    s.env.FAKE_CODEX_EXEC = 'fixed';
    const r3 = await s.run();
    assert.equal(r3.code, 0, r3.lines.join('\n'));
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'fixed']]);
    assert.equal(readLocalLedger(ledgerFileOf(s.t.worktree))!.ledger.rounds.length, 3);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): PR의 원장 댓글 대신 로컬 원장을 쓰고, 제작자 승인은 지문이 맞을 때만 인정한다. 댓글을 읽지 못하거나 원장이 깨졌으면 판정하지 않는다', async () => {
  const s = await setup(LOCAL);
  try {
    s.env.FAKE_CODEX_EXEC = 'p1';
    assert.equal((await s.run()).code, 1);
    const [f1] = readLocalLedger(ledgerFileOf(s.t.worktree))!.ledger.findings;
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const head = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    // 검증 App의 원장에는 다섯 번 판정한 것으로 적혀 있다
    const ci: Ledger = {
      ...emptyLedger(head),
      rounds: Array.from({ length: 5 }, () => ({ reviewer: 'codex' as const, head })),
    };
    const get = async (p: string) =>
      p.includes(`/issues/${pr.number}/comments`)
        ? [{ id: 1, user: { login: BOT }, body: renderLedger(ci) }]
        : { user: { login: 'bot' } };
    const graphql = (body: string) => async () => ({
      repository: {
        pullRequest: {
          comments: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                fullDatabaseId: '7027568658',
                author: { login: 'maker' },
                body,
                createdAt: '2026-11-29T00:00:00Z',
                lastEditedAt: null,
                editor: null,
                userContentEdits: { totalCount: 0 },
              },
            ],
          },
        },
      },
    });
    s.env.FAKE_CODEX_EXEC = 'approve';
    const r = await s.run({ get, graphql: graphql('/harness accept F1') });
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /codex 2라운드/);
    assert.match(r.lines.join('\n'), /인정하지 않은 제작자 승인 F1: 지문이 없다/);
    const ok = await s.run({ get, graphql: graphql(`/harness accept F1 ${fingerprint(f1)}`) });
    assert.equal(ok.code, 0, ok.lines.join('\n'));
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'accepted']]);

    const saved = readFileSync(ledgerFileOf(s.t.worktree), 'utf8');
    const judged = () => s.calls().filter((c) => c.kind === 'exec').length;
    const n = judged();
    // 기본 graphql은 던진다
    const fail = await s.run({ get });
    assert.equal(fail.code, 2);
    assert.match(fail.lines.join('\n'), /로컬 원장이나 PR 댓글을 읽지 못했다/);
    writeFileSync(ledgerFileOf(s.t.worktree), saved.slice(0, -20));
    const broken = await s.run({ get, graphql: graphql('') });
    assert.equal(broken.code, 2);
    assert.match(broken.lines.join('\n'), /로컬 원장이 깨졌다/);
    assert.equal(judged(), n, '검증자를 부르지 않는다');
    assert.equal(readFileSync(ledgerFileOf(s.t.worktree), 'utf8'), saved.slice(0, -20));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 판정하는 동안 같은 검증자의 다른 판정이 원장에 들어오면 저장하지 않고 판정하지 못한 것(2)이다', async () => {
  const s = await setup(LOCAL);
  try {
    const file = ledgerFileOf(s.t.worktree);
    assert.equal((await s.run()).code, 0);
    const late = readFileSync(file, 'utf8');
    s.env.FAKE_CODEX_EXEC = 'p1';
    // 시각을 묻는 것은 판정이 끝나고 저장하기 직전이다. 그 사이에 다른 실행의 판정이 저장됐다
    unlinkSync(file);
    const now = () => {
      writeFileSync(file, late);
      return new Date('2026-12-29T00:00:00Z');
    };
    const r = await s.run({ now });
    assert.equal(r.code, 2, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /같은 검증자의 다른 판정이 원장에 들어왔다/);
    assert.equal(readFileSync(file, 'utf8'), late);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 로컬 원장이 없으면 PR의 증거 댓글에서 이어받는다. 증거가 깨졌으면 판정하지 않고, 남이 단 증거는 쓰지 않는다', async () => {
  const s = await setup(LOCAL);
  try {
    const file = ledgerFileOf(s.t.worktree);
    s.env.FAKE_CODEX_EXEC = 'p1';
    assert.equal((await s.run()).code, 1);
    const body = renderEvidence(readLocalLedger(file)!);
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const get = (login: string, text: string) => async (p: string) =>
      p.includes(`/issues/${pr.number}/comments`)
        ? [{ id: 1, user: { login }, body: text }]
        : { user: { login: 'bot' } };
    const graphql = async () => ({
      repository: {
        pullRequest: { comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } },
      },
    });
    s.env.FAKE_CODEX_EXEC = 'approve';
    // worktree를 지웠다 다시 만든 것처럼 원장 파일이 없다
    unlinkSync(file);
    const broken = await s.run({ get: get('harness-bot', body.slice(0, 400)), graphql });
    assert.equal(broken.code, 2, broken.lines.join('\n'));
    assert.match(broken.lines.join('\n'), /증거 댓글의 형식이 다르다/);
    assert.ok(!existsSync(file));
    const r = await s.run({ get: get('harness-bot', body), graphql });
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /PR의 증거 댓글에서 로컬 원장을 이어받는다/);
    assert.match(r.lines.join('\n'), /codex 2라운드/);
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'open']]);
    unlinkSync(file);
    const other = await s.run({ get: get('stranger', body), graphql });
    assert.equal(other.code, 0, other.lines.join('\n'));
    assert.match(other.lines.join('\n'), /codex 1라운드/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 게시한 증거가 로컬 원장보다 앞서면(다른 작업 PC에서 판정했다) 증거에서 잇고, 서로 갈라졌으면 판정하지 않는다', async () => {
  const s = await setup(LOCAL);
  try {
    const file = ledgerFileOf(s.t.worktree);
    const saved = () => readLocalLedger(file)!;
    assert.equal((await s.run()).code, 0);
    const mine = saved();
    // 다른 PC: 같은 원장에서 이어 판정해 새 P1을 냈다
    write(s.t.worktree, 'src/x.ts', 'export const x = 2;\n');
    commitAll(s.t.worktree, '둘째');
    s.env.FAKE_CODEX_EXEC = 'p1';
    assert.equal((await s.run()).code, 1);
    const theirs = saved();
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const from = (e: Evidence) => ({
      get: async (p: string) =>
        p.includes(`/issues/${pr.number}/comments`)
          ? [{ id: 1, user: { login: 'harness-bot' }, body: renderEvidence(e) }]
          : { user: { login: 'bot' } },
      graphql: async () => ({
        repository: {
          pullRequest: {
            comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          },
        },
      }),
    });
    s.env.FAKE_CODEX_EXEC = 'approve';
    const put = (e: Evidence) => writeFileSync(file, JSON.stringify(e));
    // 게시한 증거가 로컬 원장과 같으면(평소의 흐름) 로컬 원장을 쓴다
    const equal = await s.run(from(theirs), { probeOnly: true });
    assert.equal(equal.code, 0, equal.lines.join('\n'));
    assert.doesNotMatch(equal.lines.join('\n'), /이어받는다/);
    put(mine);
    const r = await s.run(from(theirs));
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /증거가 로컬 원장보다 앞서/);
    assert.match(r.lines.join('\n'), /codex 3라운드/);
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'open']]);
    // 로컬 원장이 앞섰으면 그대로 쓴다
    const ahead = await s.run(from(theirs));
    assert.match(ahead.lines.join('\n'), /codex 4라운드/);
    assert.doesNotMatch(ahead.lines.join('\n'), /이어받는다/);
    // 두 PC가 따로 판정했다
    const n = s.calls().length;
    const fork = { ...mine, ledger: { ...mine.ledger, rounds: [...mine.ledger.rounds] } };
    fork.ledger.rounds.push({ ...mine.ledger.rounds[0], reviewer: 'claude' });
    put(fork);
    const before = readFileSync(file, 'utf8');
    const split = await s.run(from(theirs));
    assert.equal(split.code, 2, split.lines.join('\n'));
    assert.match(split.lines.join('\n'), /서로 다른 판정을 담고 있다/);
    assert.equal(s.calls().filter((c) => c.kind === 'exec').length, 4);
    assert.ok(s.calls().length === n);
    assert.equal(readFileSync(file, 'utf8'), before);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 위험도가 내려가 필요 없어진 검증자도 자기가 낸 차단 지적이 열려 있으면 부른다. 닫히면 부르지 않는다', async () => {
  // 위험도 low, 작성 도구 claude-code: 필요한 검증자는 Codex 하나다
  const s = await setup({ ...LOCAL, task: { risk: 'low' } });
  try {
    const file = ledgerFileOf(s.t.worktree);
    const first = await s.run({}, both);
    assert.equal(first.code, 0, first.lines.join('\n'));
    assert.equal(s.claudeCalls().length, 0);
    const e = readLocalLedger(file)!;
    e.ledger.findings.push(entry({ reviewer: 'claude', file: 'src/x.ts' }));
    writeFileSync(file, JSON.stringify(e));
    s.env.FAKE_CLAUDE_JUDGE = 'fixed';
    // 이름으로 불러도 "해당 없음"이 아니다
    const r = await s.run({}, both);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(
      r.lines.join('\n'),
      /리뷰어: claude, codex — .*병합을 막는 판정이나 지적을 풀 claude/,
    );
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'fixed']]);
    writeFileSync(file, JSON.stringify(e));
    const named = await s.run({}, { reviewer: 'claude' });
    assert.equal(named.code, 0, named.lines.join('\n'));
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'fixed']]);
    const done = await s.run({}, { reviewer: 'claude' });
    assert.match(done.lines.join('\n'), /해당 없음/);
    assert.equal(done.code, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 한 검증자가 기각하자고 한 P0은 다른 검증자도 불러 동의를 받는다. 위험도로는 필요 없는 검증자여도 부르고, 닫히면 부르지 않는다', async () => {
  // 위험도 low, 작성 도구 claude-code: 필요한 검증자는 Codex 하나다
  const s = await setup({ ...LOCAL, task: { risk: 'low' } });
  try {
    const file = ledgerFileOf(s.t.worktree);
    const agreed = () =>
      readLocalLedger(file)!.ledger.findings.map((e) => [e.status, e.rejectedBy]);
    s.env.FAKE_CODEX_EXEC = 'p0';
    assert.equal((await s.run({}, both)).code, 1);
    // 아직 아무도 기각하자고 하지 않았다: 낸 검증자만 부른다
    s.env.FAKE_CODEX_EXEC = 'rejected';
    const one = await s.run({}, both);
    assert.equal(one.code, 1, one.lines.join('\n'));
    assert.equal(s.claudeCalls().length, 0);
    assert.deepEqual(agreed(), [['open', ['codex']]]);
    s.env.FAKE_CLAUDE_JUDGE = 'rejected';
    const two = await s.run({}, both);
    assert.equal(two.code, 0, two.lines.join('\n'));
    assert.match(
      two.lines.join('\n'),
      /리뷰어: claude, codex — .*병합을 막는 판정이나 지적을 풀 claude/,
    );
    assert.deepEqual(agreed(), [['rejected', ['codex', 'claude']]]);
    const done = await s.run({}, both);
    assert.match(done.lines.join('\n'), /리뷰어: codex — /);
    // 이미 동의한 검증자는 다시 부르지 않는다. 낸 검증자의 동의만 남았다
    const e = readLocalLedger(file)!;
    Object.assign(e.ledger.findings[0], { status: 'open', rejectedBy: ['claude'] });
    writeFileSync(file, JSON.stringify(e));
    const named = await s.run({}, { reviewer: 'claude' });
    assert.match(named.lines.join('\n'), /해당 없음/);
    // 다른 검증자의 지적이 열려 있으면 리뷰가 끝난 것으로 보이지 않게 한다
    assert.match(named.lines.join('\n'), /로컬 원장 — 열린 차단 지적 1건: F1/);
    assert.equal(named.code, 1);
    assert.equal((await s.run({}, { reviewer: 'claude', probeOnly: true })).code, 0);
    // 한 실행에서 Claude가 자기 P0의 근거를 바꾸면, 앞선 근거를 보고 낸 Codex의 동의는 남지 않는다
    e.ledger.findings = [
      entry({
        severity: 'P0',
        reviewer: 'claude',
        file: 'src/x.ts',
        line: 3,
        title: '가짜 차단 지적',
        evidenceHash: ROUND_ID,
        rejectedBy: ['claude'],
      }),
    ];
    writeFileSync(file, JSON.stringify(e));
    s.env.FAKE_CLAUDE_JUDGE = 'p0';
    const moved = await s.run({}, both);
    assert.equal(moved.code, 1, moved.lines.join('\n'));
    assert.match(moved.lines.join('\n'), /리뷰어: claude, codex — /);
    assert.deepEqual(agreed(), [['open', []]]);
    s.env.FAKE_CLAUDE_JUDGE = 'rejected';
    assert.equal((await s.run({}, both)).code, 0);
    assert.deepEqual(agreed(), [['rejected', ['claude', 'codex']]]);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local) → gates: 위험도로는 필요 없는 검증자가 계획에 수정 요청을 냈으면, 그 지적을 제작자가 승인한 뒤에도 불러 다시 판정한다', async () => {
  // 위험도 low, 작성 도구 claude-code: 필요한 검증자는 Codex 하나다. head는 계획 폴더만 바꿨다
  const s = await setup({
    ...LOCAL,
    task: { risk: 'low' },
    code: (wt) => write(wt, 'docs/exec-plans/active/20261129-pre/note.md', '메모\n'),
  });
  try {
    const wt = s.t.worktree;
    const saved = () => readLocalLedger(ledgerFileOf(wt))!;
    s.env.FAKE_CODEX_EXEC = 'p0';
    assert.equal((await s.run({}, both)).code, 1);
    s.env.FAKE_CODEX_EXEC = 'rejected';
    assert.equal((await s.run({}, both)).code, 1);
    // Claude는 P0의 기각에 동의하면서 다른 P1을 냈다
    s.env.FAKE_CLAUDE_JUDGE = 'rejected-p1';
    assert.equal((await s.run({}, both)).code, 1);
    assert.deepEqual(statusesOf(wt), [
      ['F1', 'rejected'],
      ['F2', 'open'],
    ]);
    const accept = ownerComment(`/harness accept F2 ${fingerprint(saved().ledger.findings[1])}`);
    const approvals = async () => {
      const r = await localReview({
        root: wt,
        cfg: loadConfig(s.fx.root),
        base: sh('git', ['merge-base', 'origin/main', 'HEAD'], wt),
        branch: s.t.branch,
        headSha: sh('git', ['rev-parse', 'HEAD'], wt),
        comments: comments(saved(), [accept]),
      });
      assert.equal(r.results.at(-1)!.state, 'success', JSON.stringify(r.results));
      return r.planReview?.approvals;
    };
    assert.deepEqual(await approvals(), ['codex']);
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const over = {
      get: async (p: string) =>
        p.includes(`/issues/${pr.number}/comments`) ? [] : { user: { login: 'bot' } },
      graphql: async () => ({
        repository: {
          pullRequest: {
            comments: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [{ ...accept, fullDatabaseId: '9' }],
            },
          },
        },
      }),
    };
    s.env.FAKE_CLAUDE_JUDGE = 'approve';
    const r = await s.run(over, both);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /리뷰어: claude, codex — /);
    assert.deepEqual(await approvals(), ['claude', 'codex']);
    // 승인했거나, 구현이나 다른 계획에 낸 수정 요청이면 부르지 않는다
    const e = saved();
    const reviews = (x: object) =>
      e.reviews.map((y) => (y.reviewer === 'claude' ? { ...y, ...x } : y));
    for (const x of [
      {},
      { verdict: 'request_changes', mode: 'code' },
      { verdict: 'request_changes', planHash: 'f'.repeat(64) },
    ]) {
      writeFileSync(ledgerFileOf(wt), JSON.stringify({ ...e, reviews: reviews(x) }));
      const probe = await s.run(over, { ...both, probeOnly: true });
      assert.match(probe.lines.join('\n'), /리뷰어: codex — /, JSON.stringify(x));
    }
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 이어받은 증거의 앞선 head는 이 worktree가 거친 커밋만 로컬 저장소에서 받고, 없으면 바뀐 파일을 모르는 채 판정한다. 프롬프트가 main의 것이 아니면 판정하지 않는다', async () => {
  const s = await setup(LOCAL);
  try {
    const file = ledgerFileOf(s.t.worktree);
    const git = (...a: string[]) => sh('git', a, s.t.worktree);
    // push하지 않은 다른 로컬 작업
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
    const head = git('rev-parse', 'HEAD');
    const other = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', '다른 작업');
    git('branch', 'other-work', other);
    assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), branch);
    const main = git('rev-parse', 'origin/main');
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const from = (promptBase: string, heads: string[]) => ({
      get: async (p: string) =>
        p.includes(`/issues/${pr.number}/comments`)
          ? [
              {
                id: 1,
                user: { login: 'harness-bot' },
                body: renderEvidence({
                  version: 1,
                  reviews: [],
                  ledger: {
                    ...emptyLedger(promptBase),
                    rounds: heads.map((h) => ({
                      reviewer: 'codex' as const,
                      head: h,
                      id: ROUND_ID,
                    })),
                  },
                }),
              },
            ]
          : { user: { login: 'bot' } },
      graphql: async () => ({
        repository: {
          pullRequest: {
            comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          },
        },
      }),
    });
    const judged = () => s.calls().filter((c) => c.kind === 'exec');
    const run = async (heads: string[], code = 0) => {
      if (existsSync(file)) unlinkSync(file);
      const r = await s.run(from(main, heads));
      assert.equal(r.code, code, r.lines.join('\n'));
      assert.match(r.lines.join('\n'), new RegExp(`codex ${heads.length + 1}라운드`));
      const { pr: dir } = judgeDirOf(r.lines);
      return { r, dir, call: judged().at(-1)! };
    };
    // 직전 판정 head만 쓴다. 그 앞의 고쳐 쓴 커밋은 다른 PC에 없어도 된다
    const gone = 'e'.repeat(40);
    const a = await run([gone, head]);
    assert.equal(a.call.roundChanged, '');
    assert.doesNotMatch(a.r.lines.join('\n'), /앞선 판정 head/);
    for (const last of [gone, other]) {
      const b = await run([head, last]);
      assert.match(b.r.lines.join('\n'), new RegExp(`앞선 판정 head ${last.slice(0, 12)}`));
      assert.match(b.call.ledgerMd ?? '', /바뀐 파일을 알 수 없다/);
      assert.notEqual(spawnSync('git', ['cat-file', '-e', last], { cwd: b.dir }).status, 0);
    }
    // 이때 나온 새 P1은 원장에 열린 채로 남는다
    s.env.FAKE_CODEX_EXEC = 'p1';
    await run([head, gone], 1);
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'open']]);

    // 작성자가 고친 프롬프트를 가리키는 증거
    unlinkSync(file);
    const n = judged().length;
    const bad = await s.run(from(head, [head]));
    assert.equal(bad.code, 2, bad.lines.join('\n'));
    assert.match(bad.lines.join('\n'), /프롬프트 버전 [0-9a-f]{12}이 main의 커밋이 아니다/);
    assert.equal(judged().length, n);
    assert.ok(!existsSync(file));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 원장에는 local일 때만 쓴다. 판정하지 못했거나 토큰처럼 보이는 글이 있으면 local이어도 쓰지 않는다', async () => {
  for (const [over, exec, code, written] of [
    [{}, 'p1', 1, false],
    [LOCAL, 'limit', 2, false],
    [LOCAL, 'token', 2, false],
    [LOCAL, 'approve', 0, true],
  ] as const) {
    const s = await setup(over);
    try {
      s.env.FAKE_CODEX_EXEC = exec;
      const r = await s.run();
      assert.equal(r.code, code, r.lines.join('\n'));
      assert.equal(existsSync(ledgerFileOf(s.t.worktree)), written, exec);
      if (exec === 'token') {
        assert.match(r.lines.join('\n'), /토큰처럼 보이는 문자열/);
        // 그 글은 화면과 결과 파일에도 남기지 않는다
        assert.doesNotMatch(r.lines.join('\n'), /판정 approve/);
        assert.ok(!existsSync(path.join(stateDirOf(s.t.worktree), 'pre-review-codex.json')));
      }
    } finally {
      s.fx.cleanup();
    }
  }
});

test('pre-review(local) → gates: 계획 판정과 구현 판정을 남긴 로컬 원장이 증거로 통과하고, 그 뒤 코드를 바꾸면 거부된다', async () => {
  // 첫 판정의 head는 계획 폴더만 바꿨다
  const s = await setup({
    ...LOCAL,
    code: (wt) => write(wt, 'docs/exec-plans/active/20261129-pre/note.md', '메모\n'),
  });
  try {
    const wt = s.t.worktree;
    const check = () =>
      localReview({
        root: wt,
        cfg: loadConfig(s.fx.root),
        base: sh('git', ['merge-base', 'origin/main', 'HEAD'], wt),
        branch: s.t.branch,
        headSha: sh('git', ['rev-parse', 'HEAD'], wt),
        comments: comments(readLocalLedger(ledgerFileOf(wt))),
      });
    const states = async () => (await check()).results.map((x) => x.state);
    const r = await s.run({}, both);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /\[claude\] 계획 검증, claude 1라운드/);
    assert.deepEqual(await states(), ['success', 'success', 'success']);

    write(wt, 'src/x.ts', 'export const x = 1;\n');
    commitAll(wt, 'code');
    // 계획 판정만으로는 코드가 든 head가 통과하지 않는다
    assert.deepEqual(await states(), ['failure', 'failure', 'success']);
    assert.equal((await s.run({}, both)).code, 0);
    const ok = await check();
    assert.deepEqual(
      ok.results.map((x) => x.state),
      ['success', 'success', 'success'],
      JSON.stringify(ok.results),
    );
    assert.deepEqual(ok.planReview?.approvals, ['claude', 'codex']);

    write(wt, 'src/x.ts', 'export const x = 2;\n');
    commitAll(wt, 'more');
    const late = await check();
    assert.deepEqual(
      late.results.map((x) => x.description.split(':')[0]),
      ['evidence-stale', 'evidence-stale', '로컬 원장'],
    );
  } finally {
    s.fx.cleanup();
  }
});
