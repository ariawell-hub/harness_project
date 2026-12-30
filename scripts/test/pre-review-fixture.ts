// pre-review 테스트의 공용 자료: 가짜 Codex·Claude, 판정할 worktree가 있는 리포
import assert from 'node:assert/strict';
import {
  chmodSync,
  copyFileSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { after } from 'node:test';
import { preReview, type PreReviewDeps } from '../commands/pre-review.ts';
import { newTask } from '../commands/task.ts';
import { repoInfo } from '../lib/git.ts';
import { FakeGitHub, initFakeState } from '../lib/github-fake.ts';
import { HARNESS_ROOT, commitAll, makeFixture, tmp, write } from './helpers.ts';

export const BOT = 'harness-recorder[bot]';
export const FAKE = path.join(HARNESS_ROOT, 'scripts/test/fixtures/fake-codex.ts');
export const FAKE_CLAUDE = path.join(HARNESS_ROOT, 'scripts/test/fixtures/fake-claude.ts');

export interface Call {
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
export interface ClaudeCall {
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

export const WIN = process.platform === 'win32';

let nodeCopy: string | null = null;
// 사본은 86MB라 테스트 파일이 끝나면 지운다
after(() => {
  if (nodeCopy) rmSync(path.dirname(nodeCopy), { recursive: true, force: true, maxRetries: 5 });
});
/**
 * 실행 파일 이름이 codex(또는 name)인 가짜를 bin 폴더에 둔다. Windows는 셸 스크립트를 실행 파일로 쓸 수 없어 node.exe를
 * codex.exe로 두고(사본 하나를 링크로 나눠 쓴다) 스크립트는 `codexArgs`·`claudeArgs`로 앞에 붙인다
 */
export function fakeBin(dir: string, script = FAKE, name = 'codex'): string {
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

export async function setup(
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

export const judgeDirOf = (lines: string[]) => {
  const m = /판정 폴더 (\S+), 작업 폴더 (\S+)/.exec(lines.join('\n'));
  assert.ok(m, '판정 폴더 경로를 출력한다');
  return { pr: m[1], work: m[2] };
};

export const stateDirOf = (wt: string) => path.join(repoInfo(wt).gitDir, 'harness');
