// runner의 발산 감지와 되돌리기, 오래 열린 지적, 구현 대기인 지적. 계획 20261115-runner-pr-flow step5
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { emptyLedger, type Entry, type Ledger, type Reviewer } from '../ci/ledger.ts';
import type { Severity } from '../ci/verdict.ts';
import { readAttempts, recordAttempt } from '../lib/attempts.ts';
import { repoInfo } from '../lib/git.ts';
import { divergence } from '../runner/divergence.ts';
import {
  deadlocked,
  failedResponses,
  LONG_OPEN_REJUDGED,
  longOpen,
  openBlocking,
  readReviewState,
  settledResponses,
  type ReviewState,
} from '../runner/review.ts';
import { sh } from './helpers.ts';
import {
  setup,
  run,
  pick,
  setAll,
  reviewChecks,
  openPr,
  finding,
  judged,
  postLedger,
  reviewSessions,
  BASE,
} from './runner-review-fixture.ts';

// ---------- step5: 발산 감지와 되돌리기 ----------

const FILE = 'out/demo-feature-s0.txt';
const roundFails = (worktree: string) =>
  readAttempts(repoInfo(worktree)).filter((a) => a.key === 'review-round' && !a.ok);
const codeDiff = (worktree: string, from: string, to: string) =>
  sh(
    'git',
    ['diff', '--name-only', from, to, '--', '.', ':(exclude)docs/exec-plans'],
    worktree,
  ).trim();

test('runner: 대응 뒤 새 차단 지적이 해소보다 많으면 마지막 대응을 git revert로 되돌려 일반 push하고 review-round 실패로 센다. 되돌린 head의 라운드는 평가하지 않는다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    const h0 = pr.head();
    let ledger = judged(emptyLedger(BASE), 'codex', h0, [finding('P1', FILE, 1, '첫째')]);
    postLedger(t, pr.number, ledger);
    reviewChecks(t, h0, 'codex');
    assert.equal(await run(t.fx.root), 'idle');
    const h1 = pr.head();
    assert.notEqual(codeDiff(pr.worktree, h0, h1), '', '대응이 코드를 바꿨다');
    // 검증자가 h1을 판정했다: F1은 해소, 새 P1 두 건(해소 1 < 새 2)
    ledger = judged(
      ledger,
      'codex',
      h1,
      [finding('P1', FILE, 5, '새 하나'), finding('P1', FILE, 6, '새 둘')],
      [{ id: 'F1', status: 'fixed', note: '' }],
    );
    postLedger(t, pr.number, ledger);
    reviewChecks(t, h1, 'codex');
    const sessions = reviewSessions(t).length;
    await run(t.fx.root, true);
    const h2 = pr.head();
    assert.notEqual(h2, h1, '되돌림 커밋을 올린다');
    sh('git', ['merge-base', '--is-ancestor', h1, h2], pr.worktree); // 옛 head가 새 head의 조상이다(force push 없음)
    assert.equal(codeDiff(pr.worktree, h0, h2), '', '코드는 대응 전과 같다');
    assert.match(
      sh('git', ['log', '--format=%s', `${h1}..${h2}`], pr.worktree),
      /^Revert "fix\(F1\)/m,
      '되돌리기는 git revert 커밋이다',
    );
    assert.equal(
      reviewSessions(t).length,
      sessions,
      '발산을 감지한 바퀴에서는 새 세션을 띄우지 않는다',
    );
    let fails = roundFails(pr.worktree);
    assert.equal(fails.length, 1);
    assert.equal(fails[0].kind, 'review');
    assert.match(fails[0].detail ?? '', /새 차단 지적 2건\(F2, F3\)/);
    assert.doesNotMatch(
      fails[0].detail ?? '',
      /새 하나|새 둘/,
      '실패 기록에 지적 제목을 넣지 않는다',
    );
    const plan = sh(
      'git',
      ['show', `${h2}:docs/exec-plans/completed/${pr.id}/plan.md`],
      pr.worktree,
    );
    assert.match(plan, /^- \S+ 발산\(review-round\): .*되돌린 커밋: [0-9a-f]{7}/m);
    let state = readReviewState(pr.worktree);
    assert.equal(state.round?.evaluated, true);
    assert.equal(state.reverted, h2);
    assert.equal(t.events('review-reverted').length, 1);
    assert.equal(pick(t.fx.root).task.kind, 'idle', '되돌린 head의 판정을 기다린다');
    assert.equal(t.raw().prs[0].state, 'open');

    // 되돌린 head h2의 판정: 되돌려서 F1이 다시 열렸고 F2·F3은 사라졌다
    ledger = judged(
      ledger,
      'codex',
      h2,
      [],
      [
        { id: 'F1', status: 'open', note: '' },
        { id: 'F2', status: 'fixed', note: '' },
        { id: 'F3', status: 'fixed', note: '' },
      ],
    );
    postLedger(t, pr.number, ledger);
    reviewChecks(t, h2, 'codex');
    assert.equal(await run(t.fx.root), 'idle');
    const h3 = pr.head();
    assert.notEqual(h3, h2);
    assert.equal(reviewSessions(t).length, sessions + 1, 'F1에 다시 대응한다');
    assert.equal(roundFails(pr.worktree).length, 1, '되돌린 head 자체는 평가하지 않는다');
    state = readReviewState(pr.worktree);
    assert.equal(state.round?.base, h2);
    assert.equal(
      state.round?.evaluated,
      true,
      '되돌린 head에서 시작한 라운드는 발산을 평가하지 않는다',
    );
    assert.equal(state.reverted, null);
    // h3 판정: 또 새 P1 두 건. 평가하지 않는 라운드라 되돌리지 않고 대응한다
    ledger = judged(
      ledger,
      'codex',
      h3,
      [finding('P1', FILE, 7, '또 하나'), finding('P1', FILE, 8, '또 둘')],
      [{ id: 'F1', status: 'fixed', note: '' }],
    );
    postLedger(t, pr.number, ledger);
    reviewChecks(t, h3, 'codex');
    assert.equal(await run(t.fx.root), 'idle');
    const h4 = pr.head();
    assert.notEqual(h4, h3);
    assert.equal(roundFails(pr.worktree).length, 1);
    assert.equal(reviewSessions(t).length, sessions + 3, '새 지적 두 건에 대응한다');
    assert.doesNotMatch(sh('git', ['log', '--format=%s', `${h3}..${h4}`], pr.worktree), /^Revert/m);
    // 그다음 라운드는 다시 평가한다
    assert.equal(readReviewState(pr.worktree).round?.evaluated, false);
  } finally {
    t.fx.cleanup();
  }
});

test('runner: 되돌릴 수정 커밋이 없는 라운드(반박만)의 발산은 실패로 한 번만 세고, 같은 head를 두 번 평가하지 않는다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    const h0 = pr.head();
    let ledger = judged(emptyLedger(BASE), 'codex', h0, [finding('P1', FILE, 1, '첫째')]);
    postLedger(t, pr.number, ledger);
    reviewChecks(t, h0, 'codex');
    writeFileSync(
      t.behavior,
      JSON.stringify({ 'demo-feature': { steps: 1, review: ['rebut', 'fail', 'fail'] } }),
    );
    assert.equal(await run(t.fx.root), 'idle');
    const h1 = pr.head();
    // 검증자가 반박을 받아들이지 않았고 새 P1 두 건을 냈다
    ledger = judged(
      ledger,
      'codex',
      h1,
      [finding('P1', FILE, 5, '새 하나'), finding('P1', FILE, 6, '새 둘')],
      [{ id: 'F1', status: 'open', note: '' }],
    );
    postLedger(t, pr.number, ledger);
    reviewChecks(t, h1, 'codex');
    const sessions = reviewSessions(t).length;
    await run(t.fx.root, true);
    assert.equal(roundFails(pr.worktree).length, 1);
    assert.match(roundFails(pr.worktree)[0].detail ?? '', /되돌릴 수정 커밋이 없다/);
    assert.equal(pr.head(), h1, '되돌릴 것이 없으면 올리지 않는다');
    assert.equal(reviewSessions(t).length, sessions, '감지한 바퀴에서는 세션을 띄우지 않는다');
    assert.equal(t.events('review-reverted').length, 0);
    // 같은 head, 같은 원장으로 다시 돌아도 한 번만 센다. 이제 대응 세션을 띄운다
    await run(t.fx.root, true);
    await run(t.fx.root, true);
    assert.equal(roundFails(pr.worktree).length, 1, '같은 head를 두 번 평가하지 않는다');
    assert.equal(reviewSessions(t).length, sessions + 2);
  } finally {
    t.fx.cleanup();
  }
});

test('runner: 대응을 올린 head에서 CI check가 실패하면 수정 세션을 덧대지 않고 그 대응을 되돌린다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    const h0 = pr.head();
    postLedger(
      t,
      pr.number,
      judged(emptyLedger(BASE), 'codex', h0, [finding('P1', FILE, 1, '첫째')]),
    );
    reviewChecks(t, h0, 'codex');
    assert.equal(await run(t.fx.root), 'idle');
    const h1 = pr.head();
    // 대응 head에서 check가 실패했다(판정 워크플로는 돌지 않는다)
    setAll(t, h1, {
      check: 'failure',
      'plan-gate': null,
      'review/claude': null,
      'review/codex': null,
      'review-ledger': null,
    });
    assert.equal(pick(t.fx.root).task.kind, 'fix-pr');
    const prompts = t.prompts().length;
    await run(t.fx.root, true);
    assert.equal(t.prompts().length, prompts, '세션을 띄우지 않는다');
    const h2 = pr.head();
    assert.notEqual(h2, h1);
    sh('git', ['merge-base', '--is-ancestor', h1, h2], pr.worktree);
    assert.equal(codeDiff(pr.worktree, h0, h2), '');
    const fails = roundFails(pr.worktree);
    assert.equal(fails.length, 1);
    assert.match(fails[0].detail ?? '', /check.*실패/);
    assert.equal(readReviewState(pr.worktree).reverted, h2);
    // 대응 라운드가 아닌 head의 check 실패는 지금처럼 수정 세션이다
    setAll(t, h2, {
      check: 'failure',
      'plan-gate': null,
      'review/claude': null,
      'review/codex': null,
      'review-ledger': null,
    });
    await run(t.fx.root, true);
    assert.equal(t.prompts().length, prompts + 1);
    assert.match(t.prompts().at(-1)!.prompt, /## CI 실패/);
    assert.equal(roundFails(pr.worktree).length, 1);
  } finally {
    t.fx.cleanup();
  }
});

test('runner: review-round 실패가 3회면 프롬프트에 방법 전환 지시를 넣고, 5회면 계획을 멈추고 중단 보고를 올린다', async () => {
  const t = setup();
  try {
    const pr = await openPr(t);
    let ledger = judged(emptyLedger(BASE), 'codex', pr.head(), [finding('P1', FILE, 1, '첫째')]);
    postLedger(t, pr.number, ledger);
    reviewChecks(t, pr.head(), 'codex');
    const info = repoInfo(pr.worktree);
    const diverged = (n: number) => {
      for (let i = 0; i < n; i++)
        recordAttempt(info, {
          plan: pr.id,
          step: 0,
          key: 'review-round',
          ok: false,
          kind: 'review',
          detail: '새 차단 지적 2건(F8, F9)이 해소 1건보다 많다',
        });
    };
    diverged(2);
    await run(t.fx.root);
    assert.doesNotMatch(reviewSessions(t).at(-1)!.prompt, /방법 전환 지시/, '2회까지는 그대로');
    const head = pr.head();
    ledger = judged(ledger, 'codex', head, [], [{ id: 'F1', status: 'open', note: '' }]);
    postLedger(t, pr.number, ledger);
    reviewChecks(t, head, 'codex');
    diverged(1);
    await run(t.fx.root);
    const prompt = reviewSessions(t).at(-1)!.prompt;
    assert.match(prompt, /## 방법 전환 지시 \(10\.2절 \(7\)/);
    assert.match(prompt, /열린 질문/);
    assert.match(prompt, /### 질문:/);
    // 5회: 멈춘다
    const head2 = pr.head();
    ledger = judged(ledger, 'codex', head2, [], [{ id: 'F1', status: 'open', note: '' }]);
    postLedger(t, pr.number, ledger);
    reviewChecks(t, head2, 'codex');
    diverged(2);
    const sessions = reviewSessions(t).length;
    assert.equal(await run(t.fx.root), 'human');
    assert.equal(reviewSessions(t).length, sessions);
    const issue = t.raw().issues[0];
    assert.ok(issue.labels.includes('needs-human'));
    const report = issue.comments.find((c) => c.body.includes('## 중단 보고'))!;
    assert.match(report.body, /실패 키: .*review-round\(5회\)/);
    const dir = path.join(pr.worktree, 'docs/exec-plans/active', pr.id);
    assert.match(readFileSync(path.join(dir, 'plan.md'), 'utf8'), /^status: blocked/m);
  } finally {
    t.fx.cleanup();
  }
});

// ---------- 오래 열린 지적: 재판정 3회 뒤에도 열려 있다 (9.1절, Issue #165) ----------

/** 그 검증자가 지적 하나를 열어 둔 채 판정을 n번 더 낸 원장 */
function rejudgedOpen(l: Ledger, reviewer: Reviewer, id: string, n: number): Ledger {
  let out = l;
  for (let i = 0; i < n; i++)
    out = judged(out, reviewer, `r${i}`, [], [{ id, status: 'open', note: '' }]);
  return out;
}

test('longOpen: 열린 차단 지적의 재판정 수가 3 이상이면 오래 열린 지적이다. 원장만으로 센다', () => {
  assert.equal(LONG_OPEN_REJUDGED, 3);
  const first = judged(emptyLedger(BASE), 'codex', 'h0', [finding('P1', 'src/a.ts', 1, '하나')]);
  assert.deepEqual(longOpen(rejudgedOpen(first, 'codex', 'F1', 2)), []);
  assert.deepEqual(
    longOpen(rejudgedOpen(first, 'codex', 'F1', 3)).map((x) => [x.entry.id, x.rejudged]),
    [['F1', 3]],
  );
  assert.deepEqual(
    longOpen(rejudgedOpen(first, 'codex', 'F1', 4)).map((x) => [x.entry.id, x.rejudged]),
    [['F1', 4]],
  );
  // 2번째 판정에서 등록된 지적은 그 검증자의 판정이 5번일 때부터다
  let late = judged(emptyLedger(BASE), 'codex', 'h0', []);
  late = judged(late, 'codex', 'h1', [finding('P1', 'src/a.ts', 1, '늦게 나온 지적')]);
  assert.deepEqual(longOpen(rejudgedOpen(late, 'codex', 'F1', 2)), []);
  assert.deepEqual(
    longOpen(rejudgedOpen(late, 'codex', 'F1', 3)).map((x) => [x.entry.id, x.rejudged]),
    [['F1', 3]],
  );
  // 다른 검증자의 판정은 세지 않는다
  let other = first;
  for (let i = 0; i < 5; i++) other = judged(other, 'claude', `c${i}`, []);
  assert.deepEqual(longOpen(other), []);
});

test('longOpen: 미룬 지적·닫힌 지적·받아들인 지적·P2·P3은 대상이 아니고, P0은 대상이다. ID 번호 순이다', () => {
  const severity = (i: number): Severity =>
    i === 1 ? 'P0' : i === 2 ? 'P2' : i === 3 ? 'P3' : 'P1';
  const many = Array.from({ length: 10 }, (_, i) =>
    finding(severity(i), 'src/a.ts', i + 1, `지적 ${i + 1}`),
  );
  let l = judged(emptyLedger(BASE), 'codex', 'h0', many);
  for (let i = 0; i < 3; i++)
    l = judged(
      l,
      'codex',
      `h${i + 1}`,
      [],
      [
        { id: 'F5', status: 'fixed', note: '' },
        { id: 'F6', status: 'rejected', note: '' },
      ],
    );
  // P2·P3은 등록될 때 미룸이 된다. 등급만으로 빠지는지 보려고 열림으로 바꿔 둔다
  const status: Record<string, Entry['status']> = {
    F3: 'open',
    F4: 'open',
    F7: 'deferred',
    F8: 'accepted',
  };
  l = { ...l, findings: l.findings.map((e) => ({ ...e, status: status[e.id] ?? e.status })) };
  assert.deepEqual(
    l.findings.map((e) => `${e.id}:${e.severity}:${e.status}`),
    [
      'F1:P1:open',
      'F2:P0:open',
      'F3:P2:open',
      'F4:P3:open',
      'F5:P1:fixed',
      'F6:P1:rejected',
      'F7:P1:deferred',
      'F8:P1:accepted',
      'F9:P1:open',
      'F10:P1:open',
    ],
  );
  assert.deepEqual(
    longOpen(l).map((x) => x.entry.id),
    ['F1', 'F2', 'F9', 'F10'],
  );
});

// ---------- 구현 대기(parked): 계획만 담은 head에서 판정할 수 없는 코드 지적 (Issue #212) ----------

/** 그 지적들의 상태를 바꾼 원장(기록 job이 구현 대기로 두거나 되돌린 것) */
const withStatus = (l: Ledger, status: Entry['status'], ...ids: string[]): Ledger => ({
  ...l,
  findings: l.findings.map((e) => (ids.includes(e.id) ? { ...e, status } : e)),
});

test('settledResponses·failedResponses: 구현 대기인 지적의 대응은 성공으로도 실패로도 세지 않고 남긴다', () => {
  let l = judged(emptyLedger(BASE), 'codex', 'h0', [finding('P1', 'src/a.ts', 3, '코드 지적')]);
  const state: ReviewState = {
    responses: { F1: [{ head: 'h1', kind: 'fix', counted: false }] },
    round: null,
    pending: [],
    rebuttals: {},
    reverted: null,
  };
  // 대응을 올린 head가 계획만 담고 있어 그 지적이 구현 대기가 됐다(그 검증자가 그 head를 판정했다)
  l = judged(l, 'codex', 'h1', []);
  const parked = withStatus(l, 'parked', 'F1');
  assert.deepEqual(settledResponses(state, parked), [], '닫힌 것이 아니다');
  assert.deepEqual(failedResponses(state, parked), [], '열린 채 남은 것도 아니다');
  assert.equal(state.responses.F1[0].counted, false, '대응 기록이 그대로 남는다');
  // 코드가 다시 올라와 열림으로 돌아왔고 그 검증자가 대응 head를 판정했다: 지금의 규칙대로 실패다
  assert.deepEqual(failedResponses(state, withStatus(parked, 'open', 'F1')), ['F1']);
  assert.deepEqual(settledResponses(state, withStatus(parked, 'open', 'F1')), []);
  // 고쳐진 것으로 닫히면 닫힌 대응이다
  for (const closed of ['fixed', 'rejected', 'deferred', 'accepted'] as const) {
    assert.deepEqual(settledResponses(state, withStatus(parked, closed, 'F1')), ['F1'], closed);
    assert.deepEqual(failedResponses(state, withStatus(parked, closed, 'F1')), [], closed);
  }
});

test('openBlocking·longOpen·deadlocked·divergence: 구현 대기인 지적은 대응 대상도, 오래 열린 지적도, 교착도, 발산 신호도 아니다', () => {
  const h = (c: string) => c.repeat(40);
  let l = judged(emptyLedger(BASE), 'codex', h('0'), [
    finding('P1', 'src/a.ts', 1, '구현 대기가 될 것'),
    finding('P0', 'src/b.ts', 2, '열린 채인 것'),
  ]);
  for (const c of ['1', '2', '3'])
    l = judged(
      l,
      'codex',
      h(c),
      [],
      [
        { id: 'F1', status: 'open', note: '' },
        { id: 'F2', status: 'open', note: '' },
      ],
    );
  const parked = withStatus(l, 'parked', 'F1');
  assert.deepEqual(
    openBlocking(parked).map((e) => e.id),
    ['F2'],
  );
  assert.deepEqual(
    longOpen(l).map((x) => x.entry.id),
    ['F1', 'F2'],
  );
  assert.deepEqual(
    longOpen(parked).map((x) => x.entry.id),
    ['F2'],
  );
  // 교착: 반박 2회, 둘째 반박 head를 그 검증자가 판정했다
  const reb = (head: string) => ({
    head,
    kind: 'rebuttal' as const,
    counted: true,
    evidence: 'src/a.ts',
    summary: '요지',
  });
  const state: ReviewState = {
    responses: { F1: [reb(h('1')), reb(h('2'))] },
    round: null,
    pending: [],
    rebuttals: {},
    reverted: null,
  };
  assert.deepEqual(deadlocked(state, l), ['F1']);
  assert.deepEqual(deadlocked(state, parked), []);
  // 발산: 구현 대기는 새 차단 지적으로도 해소로도 세지 않는다
  const before = {
    open: [
      { id: 'F1', file: 'src/a.ts', line: 1 },
      { id: 'F2', file: 'src/b.ts', line: 2 },
    ],
    maxId: 2,
    head: h('3'),
  };
  assert.deepEqual(divergence(before, parked), { diverged: false, signals: [] });
  // 대응 전에는 열려 있지 않던 지적이 구현 대기로 보여도 새 지적이 아니다
  assert.deepEqual(divergence({ ...before, open: [before.open[1]] }, parked), {
    diverged: false,
    signals: [],
  });
  // 견줌: 같은 자리에서 열림이면 다시 열린 새 차단 지적으로 센다
  assert.equal(divergence({ ...before, open: [before.open[1]] }, l).diverged, true);
});
