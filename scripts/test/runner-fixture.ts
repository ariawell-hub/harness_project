// runner 통합 테스트의 공용 자료: 가짜 에이전트 + 가짜 GitHub(즉시 squash merge) + 로컬 bare 원격
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { newTask } from '../commands/task.ts';
import { repoInfo } from '../lib/git.ts';
import { FakeGitHub, addFakeIssue, initFakeState, type FakeState } from '../lib/github-fake.ts';
import { runRunner } from '../runner/run.ts';
import { HARNESS_ROOT, advanceRemote, commitAll, makeFixture, sh, write } from './helpers.ts';

export function setup(configOver: Record<string, unknown> = {}) {
  const fx = makeFixture(configOver);
  const state = path.join(fx.dir, 'gh.json');
  const behavior = path.join(fx.dir, 'behavior.json');
  const logFile = path.join(fx.dir, 'prompts.jsonl');
  initFakeState(state, { remote: fx.remote, owner: 'maker' });
  writeFileSync(behavior, '{}');
  writeFileSync(logFile, '');
  process.env.HARNESS_FAKE_GH = state;
  process.env.HARNESS_FAKE_AGENT = path.join(HARNESS_ROOT, 'scripts/selftest/fake-agent.ts');
  process.env.FAKE_BEHAVIOR = behavior;
  process.env.FAKE_LOG = logFile;
  const gh = () => JSON.parse(readFileSync(state, 'utf8')) as FakeState;
  const prompts = () =>
    readFileSync(logFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { slug: string; step: string; prompt: string });
  return { fx, state, behavior, gh, prompts };
}

export const run = (root: string) =>
  runRunner({ cwd: root, worker: 'runner-1', tool: 'fake', maxIterations: 80, noWait: true });

export function baseLimits() {
  return {
    sessionTimeoutMin: 1,
    acTimeoutSec: 60,
    stepFailedCheckLimit: 10,
    stepSessionMinutesLimit: 120,
    runnerMaxHours: 1,
    workers: 1,
    wipPerWorker: 2,
    claimExpiryHours: 24,
    usageLimitMaxWaitMin: 60,
    pollSec: 0,
  };
}

/**
 * runner-1 계획의 step0을 끝내고 PR을 연 상태를 만든다. PR 브랜치는 shared.txt를 'pr'로 바꾼다.
 * `mainShared`가 있으면 원격 main의 shared.txt를 그 내용으로 바꿔 충돌시킨다. 가짜 PR의 mergeState를 정한다.
 */
export async function openPR(t: ReturnType<typeof setup>, mergeState: string, mainShared?: string) {
  addFakeIssue(t.state, 'Demo feature', '데모 기능을 만든다');
  const task = await newTask(t.fx.root, {
    issue: 1,
    slug: 'demo',
    size: 'medium',
    owner: 'runner-1',
    github: false,
    date: '20261112',
  });
  const plan = path.join(task.worktree, task.planFile);
  writeFileSync(plan, readFileSync(plan, 'utf8').replace(/^status: \w+/m, 'status: active'));
  write(
    task.worktree,
    path.join(path.dirname(task.planFile), 'index.json'),
    JSON.stringify({
      plan: '20261112-demo',
      steps: [{ step: 0, name: 'demo', status: 'completed' }],
    }),
  );
  write(task.worktree, 'shared.txt', 'pr\n');
  commitAll(task.worktree, 'pr: shared');
  sh('git', ['push', '-q', '-u', 'origin', task.branch], task.worktree);
  if (mainShared !== undefined) advanceRemote(t.fx, 'shared.txt', mainShared);
  const pr = new FakeGitHub(t.state).createPR({
    head: task.branch,
    base: 'main',
    title: 'demo',
    body: 'Refs #1',
  });
  const s = t.gh();
  s.prs.find((p) => p.number === pr.number)!.mergeState = mergeState;
  writeFileSync(t.state, JSON.stringify(s));
  return task;
}

export const runnerEvents = (root: string) =>
  readFileSync(path.join(repoInfo(root).commonDir, 'harness', 'runner.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

export const onceRunner = (root: string) =>
  runRunner({ cwd: root, worker: 'runner-1', tool: 'fake', once: true, noWait: true });
export const conflictPrompts = (t: ReturnType<typeof setup>) =>
  t.prompts().filter((p) => p.step === 'conflict');

export const QUESTION_ARGS = {
  owner: 'maker',
  stage: 'step' as const,
  step: 1,
  planId: '20261111-x',
  planFile: 'docs/exec-plans/active/20261111-x/plan.md',
  branch: 'feat/20261111-x-s1',
};
