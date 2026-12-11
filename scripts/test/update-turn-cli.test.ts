// `node scripts/harness.ts update-turn`(ADR-0008 F3, 절차서 5절). 계획 20261129-update-turn step1.
// 실제 진입점을 가짜 GitHub과 로컬 bare 원격으로 돌려 종료 코드, 출력, 원격의 차례 브랜치를 본다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { newTask } from '../commands/task.ts';
import { updateTurn } from '../commands/update-turn.ts';
import { loadConfig } from '../lib/config.ts';
import { runSync } from '../lib/exec.ts';
import type { GitHubPort } from '../lib/github.ts';
import { FakeGitHub, initFakeState, type FakeState } from '../lib/github-fake.ts';
import { acquireTurn } from '../lib/update-turn.ts';
import { HARNESS_ROOT, advanceRemote, commitAll, makeFixture, sh, write } from './helpers.ts';

const BOT = 'harness-recorder[bot]';
const REQUIRED = [
  { context: 'check', source: 'actions' as const },
  { context: 'risk-gate', source: 'recorder' as const },
];

/**
 * step이 끝난 소규모 계획의 worktree와 열린 PR. main이 앞서가 뒤처졌고 필수 체크는 모두 통과했다.
 * 앞선 main은 fetch하지 않는다: 명령이 스스로 원격의 최신 상태를 보는지 확인한다
 */
async function setup(requiredChecks: typeof REQUIRED | [] = REQUIRED) {
  const fx = makeFixture({ ci: { requiredChecks, recorderBot: BOT } });
  const state = path.join(fx.dir, 'gh.json');
  initFakeState(state, { remote: fx.remote, owner: 'maker' });
  const t = await newTask(fx.root, {
    issue: 3,
    slug: 'demo',
    size: 'small',
    owner: 'runner-1',
    github: false,
    date: '20261209',
  });
  const plan = path.join(t.worktree, t.planFile);
  writeFileSync(plan, readFileSync(plan, 'utf8').replace(/^status: \w+/m, 'status: completed'));
  write(t.worktree, 'note.txt', 'x\n');
  const head = commitAll(t.worktree, 'work');
  sh('git', ['push', '-q', 'origin', t.branch], t.worktree);
  const gh = new FakeGitHub(state);
  const pr = gh.createPR({ head: t.branch, base: 'main', title: 'demo', body: 'Refs #3' }).number;
  gh.setCheck(head, { context: 'check', kind: 'check-run', appId: 15368 });
  gh.setCheck(head, { context: 'risk-gate', creator: BOT });
  advanceRemote(fx, 'other.txt', 'main moves\n', { fetch: false });
  const run = (args: string[] = [], cwd = t.worktree) => {
    const r = runSync(
      process.execPath,
      [path.join(HARNESS_ROOT, 'scripts/harness.ts'), 'update-turn', ...args],
      { cwd, env: { ...process.env, HARNESS_FAKE_GH: state, HARNESS_WORKER: 'cli-test' } },
    );
    return { code: r.code, out: r.stdout + r.stderr };
  };
  const tip = () => sh('git', ['ls-remote', fx.remote, 'refs/heads/update-turn'], fx.root);
  const subject = () =>
    sh('git', ['log', '-1', '--format=%s', 'refs/heads/update-turn'], fx.remote);
  const patchPr = (n: number, over: Partial<FakeState['prs'][number]>) => {
    const s = JSON.parse(readFileSync(state, 'utf8')) as FakeState;
    Object.assign(
      s.prs.find((p) => p.number === n)!,
      over,
    );
    writeFileSync(state, JSON.stringify(s));
  };
  /** 다른 열린 PR이 지금 차례를 쥔 것으로 만든다 */
  const otherTakes = () => {
    const n = gh.createPR({ head: 'feat/other', base: 'main', title: 'o', body: '' }).number;
    const o = { pr: n, owner: 'other-worker', now: Date.now(), prOpen: () => true };
    assert.equal(acquireTurn(fx.root, loadConfig(fx.root), o).ok, true);
    return n;
  };
  return { fx, t, gh, pr, head, run, tip, subject, patchPr, otherTakes };
}

test('update-turn: 뒤처진 PR은 차례를 잡고 다음 할 일을 알린다. 다시 불러도 0이다', async () => {
  const x = await setup();
  try {
    const r = x.run();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /차례를 잡았다.*git merge origin\/main.*check·push\(절차서 5절\)/);
    assert.match(x.subject(), new RegExp(`^turn #${x.pr} by cli-test at `));
    const tip = x.tip();
    const again = x.run();
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /차례를 잡았다/);
    assert.equal(x.tip(), tip);
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn: 다른 열린 PR이 쥐었으면 그 PR·작업자·시각·낡는 시각을 내고 1이다. 그 PR이 닫히면 넘겨받는다', async () => {
  const x = await setup();
  try {
    const other = x.otherTakes();
    const at = x.subject().split(' at ')[1];
    const tip = x.tip();
    const r = x.run();
    assert.equal(r.code, 1, r.out);
    assert.ok(r.out.includes(`PR #${other}`), r.out);
    assert.ok(r.out.includes('other-worker'), r.out);
    assert.ok(r.out.includes(at), r.out);
    assert.ok(r.out.includes(new Date(Date.parse(at) + 90 * 60_000).toISOString()), r.out);
    assert.equal(x.tip(), tip);
    x.patchPr(other, { state: 'closed' });
    const taken = x.run();
    assert.equal(taken.code, 0, taken.out);
    assert.match(taken.out, new RegExp(`낡은 차례를 넘겨받았다.*PR #${other}`));
    assert.match(x.subject(), new RegExp(`^turn #${x.pr} by cli-test at `));
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn: 승인 대기 PR은 원격을 바꾸지 않고 1이다. 승인 뒤에는 잡는다', async () => {
  const x = await setup();
  try {
    x.gh.setCheck(x.head, { context: 'risk-gate', creator: BOT, state: 'failure' });
    const r = x.run();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /승인 뒤에 갱신한다/);
    assert.equal(x.tip(), '');
    x.gh.setCheck(x.head, { context: 'risk-gate', creator: BOT });
    const ok = x.run();
    assert.equal(ok.code, 0, ok.out);
    assert.match(x.subject(), new RegExp(`^turn #${x.pr} `));
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn: 갱신할 때가 아닌 다른 분류도 그 분류를 알리고 원격을 바꾸지 않은 채 1이다', async () => {
  const x = await setup();
  try {
    const expect = (what: RegExp) => {
      const r = x.run();
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, what);
      assert.equal(x.tip(), '');
    };
    x.patchPr(x.pr, { mergeState: 'DIRTY' });
    expect(/차례 없이[\s\S]*분류: conflict/);
    x.patchPr(x.pr, { mergeState: 'CLEAN' });
    x.gh.setCheck(x.head, { context: 'risk-gate', creator: BOT, state: 'pending' });
    expect(/분류: wait-ci/);
    x.gh.setCheck(x.head, { context: 'risk-gate', creator: BOT });
    // 이미 main을 담았다
    sh('git', ['fetch', '-q', 'origin'], x.t.worktree);
    sh('git', ['merge', '-q', '--no-edit', 'origin/main'], x.t.worktree);
    sh('git', ['push', '-q', 'origin', x.t.branch], x.t.worktree);
    const head = sh('git', ['rev-parse', 'HEAD'], x.t.worktree);
    x.gh.setCheck(head, { context: 'check', kind: 'check-run', appId: 15368 });
    x.gh.setCheck(head, { context: 'risk-gate', creator: BOT });
    expect(/분류: ready/);
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn: PR 조회가 옛 head를 주면(새 head가 push됐다) 옛 head의 체크로 잡지 않고 1이다', async () => {
  const x = await setup();
  try {
    const stale = x.gh.findPRByBranch(x.t.branch)!;
    write(x.t.worktree, 'note.txt', 'y\n');
    commitAll(x.t.worktree, 'more');
    sh('git', ['push', '-q', 'origin', x.t.branch], x.t.worktree);
    const at = (github: GitHubPort) =>
      updateTurn(x.t.worktree, { release: false, status: false, worker: 'w', github });
    const late: GitHubPort = Object.create(x.gh, { findPRByBranch: { value: () => stale } });
    assert.equal(at(late), 1, '옛 head는 필수 체크를 통과했지만 원격 브랜치는 새 head다');
    assert.equal(x.tip(), '');
    // main만 받도록 설정한 클론에는 작업 브랜치의 추적 ref가 없다. 그래도 원격 브랜치와 견준다
    sh(
      'git',
      ['config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main'],
      x.fx.root,
    );
    sh('git', ['update-ref', '-d', `refs/remotes/origin/${x.t.branch}`], x.fx.root);
    assert.equal(at(late), 1, '추적 ref가 없어도 옛 head의 체크로 잡지 않는다');
    assert.equal(x.tip(), '');
    // PR에 새 head가 반영돼도 그 head의 필수 체크를 기다린다
    assert.equal(at(x.gh), 1, '새 head는 필수 체크가 아직 없다');
    assert.equal(x.tip(), '');
    const head = sh('git', ['rev-parse', 'HEAD'], x.t.worktree);
    x.gh.setCheck(head, { context: 'check', kind: 'check-run', appId: 15368 });
    x.gh.setCheck(head, { context: 'risk-gate', creator: BOT });
    assert.equal(at(x.gh), 0);
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn: PR을 조회한 뒤 그 PR이 닫히거나 head가 바뀌면 원격을 바꾸지 않고 1이다', async () => {
  const x = await setup();
  try {
    // 명령이 PR을 조회한 바로 뒤에 `change`가 일어난다
    const race = (change: (pr: number) => void) => {
      const github: GitHubPort = Object.create(x.gh, {
        findPRByBranch: {
          value: (b: string) => {
            const pr = x.gh.findPRByBranch(b)!;
            change(pr.number);
            return pr;
          },
        },
      });
      return updateTurn(x.t.worktree, { release: false, status: false, worker: 'w', github });
    };
    const before = x.head;
    const push = () => {
      write(x.t.worktree, 'note.txt', 'y\n');
      commitAll(x.t.worktree, 'more');
      sh('git', ['push', '-q', 'origin', x.t.branch], x.t.worktree);
    };
    assert.equal(race(push), 1, '새 head가 push됐다');
    assert.notEqual(x.gh.findPRByBranch(x.t.branch)!.headSha, before);
    assert.equal(x.tip(), '');
    const head = sh('git', ['rev-parse', 'HEAD'], x.t.worktree);
    x.gh.setCheck(head, { context: 'check', kind: 'check-run', appId: 15368 });
    x.gh.setCheck(head, { context: 'risk-gate', creator: BOT });
    const reopen = (n: number) => {
      x.patchPr(n, { state: 'closed' });
      x.gh.createPR({ head: x.t.branch, base: 'main', title: 'again', body: '' });
    };
    assert.equal(race(reopen), 1, '그 PR이 닫히고 같은 브랜치로 새 PR이 열렸다');
    assert.equal(x.tip(), '');
    // 바뀌지 않으면 새 PR의 번호로 잡는다
    assert.equal(
      race(() => {}),
      0,
    );
    const n = x.gh.findPRByBranch(x.t.branch)!.number;
    assert.notEqual(n, x.pr);
    assert.match(x.subject(), new RegExp(`^turn #${n} by w at `));
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn: 필수 체크 설정이 없는 리포는 체크 요약이 실패면 1이고, 아니면 잡는다', async () => {
  const x = await setup([]);
  try {
    x.patchPr(x.pr, { checks: 'failure', failingChecks: ['unit'] });
    const r = x.run();
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /unit/);
    assert.equal(x.tip(), '');
    x.patchPr(x.pr, { checks: 'success', failingChecks: [] });
    const ok = x.run();
    assert.equal(ok.code, 0, ok.out);
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn --status: 지금 차례만 내고 원격을 바꾸지 않는다', async () => {
  const x = await setup();
  try {
    const free = x.run(['--status']);
    assert.equal(free.code, 0, free.out);
    assert.match(free.out, /^갱신 차례: 비었음$/m);
    assert.equal(x.tip(), '');
    const other = x.otherTakes();
    const tip = x.tip();
    const held = x.run(['--status']);
    assert.equal(held.code, 0, held.out);
    assert.match(held.out, new RegExp(`^갱신 차례: PR #${other} \\(other-worker, \\S+\\)$`, 'm'));
    assert.equal(x.tip(), tip);
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn --release: 자기 차례만 푼다. 쥐지 않았으면 알리고 원격을 바꾸지 않은 채 0이다', async () => {
  const x = await setup();
  try {
    const none = x.run(['--release']);
    assert.equal(none.code, 0, none.out);
    assert.match(none.out, /쥐고 있지 않다/);
    assert.equal(x.tip(), '');
    assert.equal(x.run().code, 0);
    const freed = x.run(['--release']);
    assert.equal(freed.code, 0, freed.out);
    assert.match(freed.out, /풀었다/);
    assert.match(x.subject(), /^free by cli-test at /);
    x.otherTakes();
    const tip = x.tip();
    const others = x.run(['--release']);
    assert.equal(others.code, 0, others.out);
    assert.match(others.out, /쥐고 있지 않다/);
    assert.equal(x.tip(), tip, '남의 차례는 그대로다');
    // 둘을 함께 주면 쓰는 법을 알리고 아무것도 하지 않는다
    assert.equal(x.run(['--release', '--status']).code, 2);
    assert.equal(x.tip(), tip);
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn: main 체크아웃과 열린 PR이 없는 브랜치에서는 거부한다(1)', async () => {
  const x = await setup();
  try {
    for (const args of [[], ['--release'], ['--status']]) {
      const main = x.run(args, x.fx.root);
      assert.equal(main.code, 1, main.out);
      assert.match(main.out, /worktree/);
    }
    x.patchPr(x.pr, { state: 'closed' });
    const closed = x.run();
    assert.equal(closed.code, 1, closed.out);
    assert.match(closed.out, /열린 PR이 없다/);
    // 아직 push하지 않은 브랜치도 같다
    sh('git', ['switch', '-q', '-c', 'feat/20261209-not-pushed'], x.t.worktree);
    const local = x.run();
    assert.equal(local.code, 1, local.out);
    assert.match(local.out, /열린 PR이 없다/);
    assert.equal(x.tip(), '');
  } finally {
    x.fx.cleanup();
  }
});

test('update-turn: 원격을 읽지 못하면 이유를 알리고 1이다', async () => {
  const x = await setup();
  try {
    sh('git', ['remote', 'set-url', 'origin', path.join(x.fx.dir, 'gone.git')], x.fx.root);
    for (const args of [[], ['--release'], ['--status']]) {
      const r = x.run(args);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /원격/);
    }
  } finally {
    x.fx.cleanup();
  }
});
