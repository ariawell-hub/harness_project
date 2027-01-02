// 시험을 재는 스크립트(lab/local-first/pilot.ts, ADR-0010, Issue #333 step5): 재는 함수와 네트워크 없는 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  measure,
  record,
  verify,
  type PilotFile,
  type PilotGitHub,
  type PilotJob,
  type PilotPr,
} from '../../lab/local-first/pilot.ts';
import { HARNESS_ROOT } from './helpers.ts';
import { emptyLedger } from '../ci/ledger.ts';
import { renderEvidence } from '../ci/local-review.ts';
import { loadConfig } from '../lib/config.ts';
import type { JobRecord } from '../metrics/actions-cost.ts';

const ACTIONS = 15368;
const CFG = loadConfig(HARNESS_ROOT);
const BOT = CFG.ci.recorderBot!;
const sha = (c: string) => c.repeat(40);
const at = (hm: string) => `2027-01-02T${hm}:00Z`;

const GATES = ['revert-check', 'plan-gate', 'risk-gate', 'deps-guard', 'harness-guard'];
const REVIEWS = ['review/claude', 'review/codex', 'review-ledger'];

let nextRun = 1;
function job(o: Partial<PilotJob> & Pick<PilotJob, 'workflow' | 'job'>): PilotJob {
  return {
    run: nextRun++,
    attempt: 1,
    event: 'pull_request',
    at: at('02:00'),
    head: sha('a'),
    seconds: 30,
    labels: ['ubuntu-slim'],
    ...o,
  };
}
const checkJob = (o: Partial<PilotJob> = {}) =>
  job({ workflow: 'check-ready', job: 'check', seconds: 460, labels: ['ubuntu-24.04-arm'], ...o });
const gatesJobs = (o: Partial<PilotJob> = {}) => {
  const run = nextRun++;
  const common = { workflow: 'gates', event: 'pull_request_target', run, ...o };
  return [job({ ...common, job: 'evaluate' }), job({ ...common, job: 'record' })];
};
/** 초안의 push: 실행은 생기지만 job은 모두 건너뛴다 */
const draftPush = (head = sha('a'), when = at('01:00')) => [
  job({ workflow: 'check', job: '(기타)', seconds: null, head, at: when }),
  job({
    workflow: 'gates',
    job: 'evaluate',
    event: 'pull_request_target',
    seconds: null,
    head,
    at: when,
  }),
];

/** 병합 뒤 main에서 돈 것. 같은 트리면 이 job만 돈다 */
const mainRun = () =>
  job({ workflow: 'check', job: 'same-tree', event: 'push', head: null, at: at('04:01') });

/** 01:00에 초안으로 열고 02:00에 준비 완료로 바꿔 `check`와 `gates`가 한 번씩 돈 PR */
function base(pr: number, role: PilotPr['role']): PilotPr {
  const check = checkJob();
  return {
    pr,
    role,
    createdAt: at('00:59'),
    closedAt: at('04:00'),
    mergedAt: null,
    draftAtOpen: true,
    changes: [{ at: at('02:00'), draft: false }],
    reopened: [],
    edited: [],
    reviewed: [],
    codeFiles: 0,
    planReviewed: false,
    heads: [{ head: sha('a'), at: at('01:00') }],
    lastHead: sha('a'),
    jobs: [...draftPush(), check, ...gatesJobs()],
    checks: [
      {
        head: sha('a'),
        run: check.run,
        startedAt: at('02:01'),
        completedAt: at('02:09'),
        conclusion: 'success',
        app: ACTIONS,
      },
    ],
    required: [
      ...GATES.map((context) => ({ context, state: 'success', by: BOT, description: '통과' })),
      ...REVIEWS.map((context) => ({
        context,
        state: 'success',
        by: BOT,
        description: '로컬 승인 (claude-opus-5-6/xhigh)',
      })),
    ],
  };
}
const setReviews = (p: PilotPr, contexts: string[], state: string, description: string) => {
  for (const r of p.required)
    if (contexts.includes(r.context)) Object.assign(r, { state, description });
  return p;
};
const missingPr = (pr = 1) =>
  setReviews(base(pr, 'missing'), REVIEWS, 'error', 'evidence-missing: 증거 댓글이 없다');
const openPr = (pr = 2) =>
  setReviews(
    base(pr, 'open'),
    ['review-ledger'],
    'failure',
    'open-blocking: 열린 차단 지적 1건: F1',
  );
const mergedPr = (pr: number, o: Partial<PilotPr> = {}): PilotPr => {
  const p = base(pr, 'merged');
  return { ...p, mergedAt: at('04:00'), jobs: [...p.jobs, mainRun()], ...o };
};
/** `check`가 한 번 더 돈 PR. job과 체크가 함께 는다 */
const withCheck = (p: PilotPr, o: Partial<PilotJob> & { at: string }): PilotPr => {
  const ran = checkJob({ workflow: 'check', seconds: 20, ...o });
  const row = { ...p.checks[0], head: ran.head!, run: ran.run, startedAt: o.at, completedAt: o.at };
  return { ...p, jobs: [...p.jobs, ran], checks: [...p.checks, row] };
};

const reject = (...prs: PilotPr[]) => record('reject', prs);
const merged = (...prs: PilotPr[]) => record('merged', prs);
const threeMerged = () => [
  mergedPr(3, { codeFiles: 4 }),
  mergedPr(4, { planReviewed: true }),
  mergedPr(5),
];
const problems = (f: unknown, stage: 'reject' | 'merged') => verify(f, stage).join('\n');
/** 준비된 채로 main을 병합해 head가 둘이고, 리뷰로 gates가 한 번 더 돈 PR */
const twoHeads = (p: PilotPr): PilotPr => ({
  ...withCheck(
    {
      ...p,
      jobs: [
        ...p.jobs,
        ...gatesJobs({ at: at('03:00'), head: sha('b') }),
        ...gatesJobs({ at: at('03:30'), head: sha('b'), event: 'workflow_run' }),
      ],
    },
    { at: at('03:00'), head: sha('b'), seconds: 400 },
  ),
  heads: [...p.heads, { head: sha('b'), at: at('03:00') }],
  lastHead: sha('b'),
  reviewed: [at('03:29')],
});

test('verify reject: 병합된 PR 없이 거부 시험 둘이 기대와 같으면 통과한다', () => {
  assert.equal(problems(reject(missingPr(), openPr()), 'reject'), '');
  // JSON으로 쓰고 읽어도 같다
  assert.equal(problems(JSON.parse(JSON.stringify(reject(missingPr(), openPr()))), 'reject'), '');
});

test('verify: 빈 파일, 다른 단계의 파일, 형식이 틀린 파일은 통과하지 못한다', () => {
  for (const f of [null, {}, [], '', { version: 1 }, { version: 1, stage: 'reject', prs: [] }]) {
    assert.notEqual(problems(f, 'reject'), '', JSON.stringify(f));
    assert.notEqual(problems(f, 'merged'), '', JSON.stringify(f));
  }
  assert.match(problems(merged(...threeMerged()), 'reject'), /단계/);
  assert.match(problems(reject(missingPr(), openPr()), 'merged'), /단계/);
  const broken = reject(missingPr(), openPr()) as unknown as { prs: Record<string, unknown>[] };
  delete broken.prs[0].jobs;
  assert.match(problems(broken, 'reject'), /형식/);
});

test('verify: 손으로 고친 요약을 거부한다. 요약은 잰 원자료에서 다시 계산한다', () => {
  const f = merged(...threeMerged());
  f.summary[0].usd = 0.01;
  assert.match(problems(f, 'merged'), /요약/);
  const g = reject(missingPr(), openPr());
  g.summary[0].draftJobs = 5;
  assert.match(problems(g, 'reject'), /요약/);
});

test('verify reject: PR이 하나 빠지거나 같은 PR이면 거부한다', () => {
  assert.match(problems(reject(missingPr()), 'reject'), /open/);
  assert.match(problems(reject(openPr()), 'reject'), /missing/);
  assert.match(problems(reject(missingPr(1), openPr(1)), 'reject'), /같은 PR/);
  assert.notEqual(problems(reject(missingPr(1), missingPr(3), openPr()), 'reject'), '');
});

test('verify reject: 기대한 이유로 막히지 않은 PR을 거부한다', () => {
  // 모든 필수 체크가 성공한 채 닫힌 PR
  assert.match(problems(reject(base(1, 'missing'), openPr()), 'reject'), /review\/claude/);
  assert.match(problems(reject(missingPr(), base(2, 'open')), 'reject'), /review-ledger/);
  // 다른 체크만 실패한 PR
  const other = base(1, 'missing');
  other.required.find((r) => r.context === 'plan-gate')!.state = 'failure';
  assert.match(problems(reject(other, openPr()), 'reject'), /plan-gate/);
  // 증거 때문이 아니어도 막혔을 PR
  const both = missingPr();
  both.required.find((r) => r.context === 'risk-gate')!.state = 'failure';
  assert.match(problems(reject(both, openPr()), 'reject'), /risk-gate/);
  // 사유 코드가 다른 error
  for (const code of ['evidence-unreadable', 'evidence-invalid', 'evidence-missing-ish'])
    assert.match(
      problems(
        reject(
          setReviews(missingPr(), ['review/codex'], 'error', `${code}: 읽지 못했다`),
          openPr(),
        ),
        'reject',
      ),
      /review\/codex/,
      code,
    );
  assert.match(
    problems(
      reject(missingPr(), setReviews(openPr(), ['review-ledger'], 'failure', 'review-changes: x')),
      'reject',
    ),
    /review-ledger/,
  );
  // 다른 App이 쓴 상태
  const forged = missingPr();
  forged.required.find((r) => r.context === 'review/claude')!.by = CFG.github.bot;
  assert.match(problems(reject(forged, openPr()), 'reject'), /review\/claude/);
  // 필수 체크가 빠졌다
  const lost = openPr();
  lost.required = lost.required.filter((r) => r.context !== 'deps-guard');
  assert.match(problems(reject(missingPr(), lost), 'reject'), /deps-guard/);
  // 병합됐다
  assert.match(
    problems(reject({ ...missingPr(), mergedAt: at('03:00') }, openPr()), 'reject'),
    /병합/,
  );
});

test('verify reject: 초안에서 check가 돌지 않았고 준비 완료 뒤의 check만 성공인지 시각으로 본다', () => {
  const pr = missingPr();
  const withChecks = (checks: PilotPr['checks']) => ({ ...pr, checks });
  const good = pr.checks[0];
  // 준비 직후에 이미 있던 옛 성공
  const old = { ...good, startedAt: at('01:01'), completedAt: at('01:09') };
  assert.match(problems(reject(withChecks([old]), openPr()), 'reject'), /초안/);
  assert.match(problems(reject(withChecks([old, good]), openPr()), 'reject'), /초안/);
  // 초안 head에 건너뛴 `check`가 남았다(GitHub은 성공으로 친다)
  const skipped = {
    ...good,
    startedAt: at('01:01'),
    completedAt: at('01:01'),
    conclusion: 'skipped',
  };
  assert.match(problems(reject(withChecks([skipped, good]), openPr()), 'reject'), /초안/);
  // 준비 뒤라도 검사하지 않은 `check`는 안 된다
  const late = { ...skipped, startedAt: at('02:00'), completedAt: at('02:00') };
  assert.match(problems(reject(withChecks([late, good]), openPr()), 'reject'), /check/);
  // 성공한 check가 없다, 남이 만든 check다
  assert.match(problems(reject(withChecks([]), openPr()), 'reject'), /check/);
  assert.match(problems(reject(withChecks([{ ...good, app: 1 }]), openPr()), 'reject'), /check/);
  // 성공한 뒤 다시 실행해 실패했다: 증거가 있어도 막힌 PR이다
  const first = pr.jobs.find((j) => j.job === 'check')!;
  const twice = (checks: PilotPr['checks']) =>
    problems(
      reject({ ...pr, jobs: [...pr.jobs, { ...first, attempt: 2 }], checks }, openPr()),
      'reject',
    );
  const again = { ...good, startedAt: at('02:30'), completedAt: at('02:39') };
  const failed = { ...again, conclusion: 'failure' };
  assert.match(twice([good, failed]), /통과하지 않았다\(failure\)/);
  assert.match(twice([failed, good]), /통과하지 않았다\(failure\)/);
  const running = { ...again, conclusion: null, completedAt: null };
  assert.match(twice([good, running]), /통과하지 않았다\(도는 중\)/);
  // 실패한 2차의 체크가 빠지고 1차의 성공만 남았다
  assert.match(twice([good]), /체크와 실행 기록/);
  // 실패한 뒤 다시 실행해 성공했다
  assert.equal(twice([{ ...good, conclusion: 'failure' }, again]), '');
  // 다른 워크플로의 check가 취소된 채 남았다. GitHub은 워크플로마다 가장 최근 것을 본다
  const both = missingPr();
  const other = checkJob({ workflow: 'check', at: at('02:10') });
  both.jobs.push(other);
  both.checks.unshift({
    ...both.checks[0],
    run: other.run,
    startedAt: at('02:10'),
    conclusion: 'cancelled',
  });
  assert.match(problems(reject(both, openPr()), 'reject'), /check/);
  // 어느 실행의 것인지 모르는 check
  assert.match(
    problems(reject(withChecks([{ ...good, run: 999999 }]), openPr()), 'reject'),
    /check/,
  );
  // 초안을 거치지 않은 PR로는 생략을 잴 수 없다
  const never = { ...missingPr(), draftAtOpen: false, changes: [] };
  assert.match(problems(reject(never, openPr()), 'reject'), /초안/);
  // 잰 때 초안이면 증거가 있어도 병합할 수 없는 PR이다
  const undone = {
    ...missingPr(),
    changes: [...missingPr().changes, { at: at('03:00'), draft: true }],
  };
  assert.match(problems(reject(undone, openPr()), 'reject'), /잰 때 초안/);
  // 닫은 뒤에 준비 완료로 바꾼 것은 검증을 돌리지 않는다
  const after = { ...missingPr(), changes: [{ at: at('04:10'), draft: false }] };
  assert.match(problems(reject(after, openPr()), 'reject'), /마지막 head가 초안을 거쳐/);
  // 뒤에 push한 커밋이 있는데 앞 커밋을 마지막 head라고 한다
  const older = { ...missingPr(), heads: [...pr.heads, { head: sha('b'), at: at('03:00') }] };
  assert.match(problems(reject(older, openPr()), 'reject'), /마지막 head/);
  // 초안에서 과금되는 job이 돌았다
  const paid = missingPr();
  paid.jobs.push(...gatesJobs({ at: at('01:00') }));
  assert.match(problems(reject(paid, openPr()), 'reject'), /초안.*job/);
});

test('verify merged: 코드 변경과 계획 검증을 거친 것이 든 PR 셋이면 통과한다', () => {
  assert.equal(problems(merged(...threeMerged()), 'merged'), '');
  // 새 head(main 병합 갱신)와 재검증이 있어도 따로 세어 통과한다
  const [a, b, c] = threeMerged();
  const two = twoHeads(c);
  const f = merged(a, b, two);
  assert.deepEqual(
    f.summary[2].heads.map((h) => [h.head[0], h.check, h.gates]),
    [
      ['a', { first: 1, again: {} }, { first: 1, again: {} }],
      ['b', { first: 1, again: {} }, { first: 1, again: { workflow_run: 1 } }],
    ],
  );
  // 병합한 트리가 PR의 것과 다르면 main에서도 check가 돈다
  const onMain = job({
    workflow: 'check',
    job: 'check',
    event: 'push',
    head: null,
    at: at('04:01'),
  });
  assert.equal(problems(merged(a, b, { ...c, jobs: [...c.jobs, onMain] }), 'merged'), '');
  // 이 PR은 check가 둘이라 $0.07을 넘지만 평균은 아래다
  assert.equal(problems(f, 'merged'), '');
  // 앞 head일 때의 리뷰는 새 head에서 다시 돈 까닭이 아니다
  assert.match(problems(merged(a, b, { ...two, reviewed: [at('02:30')] }), 'merged'), /까닭/);
});

test('verify merged: 수나 종류가 모자라거나 병합되지 않은 PR을 거부한다', () => {
  const [a, b, c] = threeMerged();
  assert.match(problems(merged(a, b), 'merged'), /3개/);
  assert.match(problems(merged(a, b, { ...c, pr: a.pr }), 'merged'), /같은 PR/);
  assert.match(problems(merged(a, b, { ...c, mergedAt: null }), 'merged'), /병합되지/);
  assert.match(problems(merged(a, b, { ...c, closedAt: null }), 'merged'), /병합되지/);
  assert.match(problems(merged({ ...a, codeFiles: 0 }, b, c), 'merged'), /코드/);
  assert.match(problems(merged(a, { ...b, planReviewed: false }, c), 'merged'), /계획 검증/);
  // CI 판정으로 병합한 PR은 local의 시험이 아니다
  const ci = setReviews(mergedPr(6), REVIEWS, 'success', '승인 (지적 없음)');
  assert.match(problems(merged(a, b, ci), 'merged'), /로컬 판정/);
});

test('verify merged: 초안에서 돈 job, 빠진 검증, 까닭 없는 재검증을 거부한다', () => {
  const [a, b, c] = threeMerged();
  const draft = { ...c, jobs: [...c.jobs, checkJob({ at: at('01:00') })] };
  assert.match(problems(merged(a, b, draft), 'merged'), /초안.*job/);
  assert.doesNotMatch(problems(merged(a, b, draft), 'merged'), /까닭/);
  // 초안에서 돈 것은 준비된 head의 검증으로 세지 않는다
  assert.deepEqual(merged(a, b, draft).summary[2].heads[0].check, { first: 1, again: {} });
  // 초안일 때의 수정·리뷰·다시 열기는 아무것도 돌리지 않는다. 기록이 모자란 것이 아니다
  const quiet = { edited: [at('01:30')], reviewed: [at('01:31')], reopened: [at('01:32')] };
  assert.equal(problems(merged(a, b, { ...c, ...quiet }), 'merged'), '');
  const noGates = {
    ...c,
    jobs: c.jobs.filter((j) => j.workflow !== 'gates' || j.seconds === null),
  };
  assert.match(problems(merged(a, b, noGates), 'merged'), /gates/);
  const noCheck = { ...c, jobs: c.jobs.filter((j) => j.job !== 'check') };
  assert.match(problems(merged(a, b, noCheck), 'merged'), /check가 돌지 않았다/);
  // 같은 head의 check가 한 번 더 돌았다: 다시 연 기록이 있으면 재검증이고, 없으면 잘못이다
  const twice = withCheck(c, { at: at('03:00') });
  assert.match(problems(merged(a, b, twice), 'merged'), /까닭/);
  const both = { ...twice, jobs: [...twice.jobs, ...gatesJobs({ at: at('03:00') })] };
  assert.equal(problems(merged(a, b, { ...both, reopened: [at('02:59')] }), 'merged'), '');
  // `--undo` 뒤 다시 준비 완료로 바꾼 것, 다시 실행한 것도 재검증이다
  const again = withCheck(c, { at: at('03:00'), workflow: 'check-ready' });
  const undone = {
    ...again,
    jobs: [...again.jobs, ...gatesJobs({ at: at('03:00') })],
    changes: [...c.changes, { at: at('02:50'), draft: true }, { at: at('02:59'), draft: false }],
  };
  assert.equal(problems(merged(a, b, undone), 'merged'), '');
  // 준비된 채로 받은 head도 `--undo` 뒤의 준비 완료는 모두 재검증이다
  const late = twoHeads(c);
  const undoneLate = {
    ...withCheck(late, { at: at('03:45'), head: sha('b'), workflow: 'check-ready' }),
    changes: [...c.changes, { at: at('03:40'), draft: true }, { at: at('03:45'), draft: false }],
  };
  undoneLate.jobs.push(...gatesJobs({ at: at('03:45'), head: sha('b') }));
  assert.equal(problems(merged(a, b, undoneLate), 'merged'), '');
  // gates도 같다. 본문 수정과 리뷰는 gates만 다시 돌린다. 초안일 때의 것은 까닭이 되지 않는다
  const gates = (event: string, o: Partial<PilotPr> = {}) =>
    problems(
      merged(a, b, { ...c, jobs: [...c.jobs, ...gatesJobs({ at: at('03:00'), event })], ...o }),
      'merged',
    );
  assert.match(gates('pull_request_target'), /gates가 까닭 없이 1번/);
  assert.match(gates('pull_request_target', { edited: [at('01:30')] }), /까닭/);
  assert.match(gates('pull_request_target', { reviewed: [at('02:59')] }), /까닭/);
  assert.equal(gates('pull_request_target', { edited: [at('02:59')] }), '');
  // 까닭이 있는데 기록이 모자라도 거부한다: 자료가 빠졌다
  assert.match(
    gates('pull_request_target', { reopened: [at('02:59')] }),
    /check가 돌 때.*기록에 없다/,
  );
  assert.match(
    gates('pull_request_target', { edited: [at('02:50'), at('02:59')] }),
    /gates가 돌 때.*기록에 없다/,
  );
  // 잇달아 일어난 일은 앞 gates를 취소한다. 제목과 본문을 함께 고치면 기록은 둘, 실행은 하나다
  assert.equal(gates('pull_request_target', { edited: [at('02:59'), at('02:59')] }), '');
  assert.equal(gates('workflow_run', { reviewed: [at('02:57'), at('02:59')] }), '');
  // 그래도 마지막 것은 남는다
  assert.match(
    problems(merged(a, b, { ...c, reviewed: [at('02:57'), at('02:59')] }), 'merged'),
    /gates가 돌 때.*기록에 없다/,
  );
  assert.match(gates('workflow_run'), /까닭/);
  assert.match(gates('workflow_run', { edited: [at('02:59')] }), /까닭/);
  assert.equal(gates('workflow_run', { reviewed: [at('02:59')] }), '');
  assert.match(gates('workflow_dispatch', { reviewed: [at('02:59')] }), /까닭/);
  assert.match(
    problems(merged(a, b, { ...twice, edited: [at('02:59')] }), 'merged'),
    /check가 까닭/,
  );
  // 리뷰는 check를 돌리지 않는다
  const byReview = withCheck(c, { at: at('03:00'), event: 'workflow_run' });
  assert.match(
    problems(merged(a, b, { ...byReview, reviewed: [at('02:59')] }), 'merged'),
    /check가 까닭/,
  );
  const first = c.jobs.find((j) => j.job === 'check')!;
  const rerun = { ...c, jobs: [...c.jobs, { ...first, attempt: 2, seconds: 20 }] };
  const second = { ...c.checks[0], startedAt: at('02:20'), completedAt: at('02:29') };
  const both2 = { ...rerun, checks: [...c.checks, second] };
  assert.equal(problems(merged(a, b, both2), 'merged'), '');
  // 2차가 실패했어도 체크 목록에 1차만 남으면 통과처럼 보인다. 시도의 수가 다르면 거부한다
  assert.match(problems(merged(a, b, rerun), 'merged'), /체크와 실행 기록/);
  assert.match(
    problems(
      merged(a, b, { ...both2, checks: [second, { ...second, conclusion: 'failure' }] }),
      'merged',
    ),
    /통과하지 않았다/,
  );
});

test('verify merged: 병합할 때 이미 통과한 check가 있어야 한다', () => {
  const [a, b, c] = threeMerged();
  const late = { ...c.checks[0], completedAt: at('04:01') };
  assert.match(problems(merged(a, b, { ...c, checks: [late] }), 'merged'), /병합할 때/);
  // 앞 head의 통과는 병합한 커밋의 통과가 아니다
  const two = twoHeads(c);
  two.checks[1] = { ...two.checks[1], completedAt: at('04:01') };
  assert.match(problems(merged(a, b, two), 'merged'), /병합할 때/);
  // 병합한 뒤 다시 실행한 것이 있어도 병합 전의 통과로 본다
  const first = c.jobs.find((j) => j.job === 'check')!;
  const again = { ...late, startedAt: at('04:10'), completedAt: at('04:19') };
  const rerun = {
    ...c,
    jobs: [...c.jobs, { ...first, attempt: 2, seconds: 20 }],
    checks: [...c.checks, again],
  };
  assert.equal(problems(merged(a, b, rerun), 'merged'), '');
  // 그 결과가 실패여도 병합할 때의 통과는 그대로다. 금액에는 넣는다
  const broken = { ...rerun, checks: [c.checks[0], { ...again, conclusion: 'failure' }] };
  assert.equal(problems(merged(a, b, broken), 'merged'), '');
  assert.ok(merged(a, b, broken).summary[2].usd! > merged(a, b, c).summary[2].usd!);
  const failed = { ...c.checks[0], conclusion: 'failure' };
  assert.match(
    problems(merged(a, b, { ...rerun, checks: [failed, again] }), 'merged'),
    /통과하지 않았다\(failure\)/,
  );
  assert.match(problems(merged(a, b, { ...rerun, checks: [late, again] }), 'merged'), /병합할 때/);
});

test('verify merged: 리뷰로 돈 gates는 head가 아니라 때로 잇는다. 실행은 리뷰보다 늦게 생긴다', () => {
  const [a, b, c] = threeMerged();
  const s = (hms: string) => `2027-01-02T${hms}Z`;
  const run = (when: string, head = 'b') =>
    gatesJobs({ at: s(when), head: sha(head), event: 'workflow_run' });
  const two = twoHeads(c);
  const plain = two.jobs.filter((j) => j.event !== 'workflow_run');
  const out = (reviewed: string[], jobs: PilotJob[], unlinked: PilotJob[] = []) =>
    problems(
      record(
        'merged',
        [a, b, { ...two, reviewed: reviewed.map(s), jobs: [...plain, ...jobs] }],
        unlinked,
      ),
      'merged',
    );
  // b의 첫 실행은 03:00:00에 생겼다. push는 그보다 몇 초 앞이라 그 사이의 리뷰는 b의 것이다
  assert.equal(out(['02:59:58'], run('03:00:12')), '');
  // push 직전의 리뷰는 앞 head의 것이라 상태를 남기지 않고 끝난다. 어느 PR의 것인지 이을 수 없다
  const [lost] = run('03:00:05');
  assert.equal(out(['02:59:50'], [], [{ ...lost, head: null }]), '');
  assert.match(
    out(['02:59:50'], []),
    /gates가 돌 때\(.*02:59:50Z\)의 실행이 기록에 없다\(workflow_run\)/,
  );
  // 다른 이벤트나 다른 때의 이을 수 없는 job은 그 리뷰의 것이 아니다
  for (const o of [
    { event: 'pull_request_target' },
    { job: 'record' },
    { workflow: 'check' },
    { at: s('02:59:49') },
    { at: s('03:04:50') },
  ])
    assert.match(out(['02:59:50'], [], [{ ...lost, head: null, ...o }]), /기록에 없다/);
  // 리뷰보다 앞서거나 5분 넘게 늦은 실행은 그 리뷰로 돈 것이 아니다
  assert.match(out(['03:10:00'], run('03:09:59')), /까닭 없이 1번/);
  assert.match(out(['03:10:00'], run('03:15:00')), /까닭 없이 1번/);
  assert.equal(out(['03:10:00'], run('03:14:59')), '');
  // 리뷰 하나로 두 번 돌지 않는다
  assert.match(out(['03:10:00'], [...run('03:10:12'), ...run('03:10:40')]), /까닭 없이 1번/);
  assert.equal(out(['03:10:00', '03:10:20'], [...run('03:10:12'), ...run('03:10:40')]), '');
  // 다시 실행한 것(2차)은 따로 까닭이 필요 없고, 시작하기 전에 취소된 것은 돈 것이 아니다
  const once = run('03:10:12');
  assert.equal(out(['03:10:00'], [...once, { ...once[0], attempt: 2 }]), '');
  assert.match(
    out(
      ['03:10:00'],
      once.map((j) => ({ ...j, seconds: null })),
    ),
    /기록에 없다/,
  );
  // 이을 수 없는 job 하나가 여러 PR의 빠진 기록을 채우지 못한다. 적힌 순서와 상관없이 때로 잇는다
  const three = (...times: string[]) => {
    const prs = threeMerged().map((p, i) => ({ ...p, reviewed: [s(`03:30:0${i}`)] }));
    const jobs = times.map((when) => ({ ...lost, head: null, at: s(when) }));
    return problems(record('merged', prs, jobs), 'merged');
  };
  assert.equal(three('03:30:14', '03:30:12', '03:30:13'), '');
  // 하나가 모자라면 어느 리뷰의 것이 빠졌는지 모르므로 셋을 모두 적는다
  assert.deepEqual(
    three('03:30:14', '03:30:13')
      .split('\n')
      .map((x) => /^#(\d): gates가 돌 때\(.*03:30:0(\d)Z\)의 실행이 기록에 없다/.exec(x)?.slice(1)),
    [
      ['3', '0'],
      ['4', '1'],
      ['5', '2'],
    ],
  );
  // 앞 PR의 리뷰가 더 늦어도 제 때의 것을 쓴다
  const [early, later, rest] = threeMerged();
  const swapped = [
    { ...early, reviewed: [s('03:30:00')] },
    { ...later, reviewed: [s('03:26:00')] },
    rest,
  ];
  const both = ['03:30:12', '03:26:12'].map((when) => ({ ...lost, head: null, at: s(when) }));
  for (const prs of [swapped, [swapped[1], swapped[0], rest]])
    assert.equal(problems(record('merged', prs, both), 'merged'), '');
  // 잇는 차례도 PR의 순서가 아니라 때의 순서다. 늦게 생긴 실행은 앞 리뷰의 것이 될 수 없다
  const close = [
    { ...early, reviewed: [s('03:04:40')] },
    { ...later, reviewed: [s('03:00:00')] },
    rest,
  ];
  const tight = ['03:04:49', '03:05:02'].map((when) => ({ ...lost, head: null, at: s(when) }));
  for (const prs of [close, [close[1], close[0], rest]])
    assert.equal(problems(record('merged', prs, tight), 'merged'), '');
  // 잇달아 낸 리뷰는 앞 실행을 취소할 수 있지만 마지막 것의 실행은 있어야 한다
  assert.equal(out(['03:10:00', '03:14:00'], run('03:14:12')), '');
  assert.match(out(['03:10:00', '03:14:00'], run('03:10:12')), /기록에 없다/);
});

test('verify merged: 수정과 다시 열기로 돈 것도 때로 잇는다', () => {
  const [a, b, c] = threeMerged();
  const s = (hms: string) => `2027-01-02T${hms}Z`;
  const out = (o: Partial<PilotPr>, ...runs: string[]) =>
    problems(
      merged(a, b, {
        ...c,
        ...o,
        jobs: [...c.jobs, ...runs.flatMap((when) => gatesJobs({ at: s(when) }))],
      }),
      'merged',
    );
  // 마지막 수정보다 먼저 생긴 실행은 그 수정의 것이 아니다
  const edited = [s('03:00:00'), s('03:02:00')];
  assert.equal(out({ edited }, '03:02:12'), '');
  assert.equal(out({ edited }, '03:00:12', '03:02:12'), '');
  assert.match(out({ edited }, '03:00:12'), /gates가 돌 때\(.*03:02:00Z\)의 실행이 기록에 없다/);
  // 수정 하나로 두 번 돌지 않고, 5분 넘게 늦은 실행은 그 수정의 것이 아니다
  assert.match(out({ edited: [s('03:00:00')] }, '03:00:12', '03:00:40'), /gates가 까닭 없이 1번/);
  assert.match(out({ edited: [s('03:00:00')] }, '03:05:00'), /gates가 까닭 없이 1번/);
  // 적힌 순서가 아니라 때의 순서로 잇는다
  const far = [s('03:04:40'), s('03:00:00')];
  assert.equal(out({ edited: far }, '03:04:50', '03:05:10'), '');
  const near = [s('03:00:00'), s('03:00:20')];
  assert.equal(out({ edited: near }, '03:00:30', '03:00:10'), '');
  // 잇단 수정의 앞 실행은 취소됐을 수 있다
  assert.equal(out({ edited: [s('03:00:00'), s('03:04:58')] }, '03:05:05'), '');
  // 병합 직전의 수정은 병합한 뒤에 실행이 생긴다
  assert.equal(out({ edited: [s('03:59:58')] }, '04:00:02'), '');
  assert.match(out({ edited: [s('03:59:58')] }), /기록에 없다/);
  // 뒤 head에서 한 번 다시 연 것은 까닭 하나다
  const two = twoHeads(c);
  const reopened = (...runs: string[]) =>
    runs.reduce(
      (p, when) => {
        const more = { at: s(when), head: sha('b') };
        const next = withCheck(p, more);
        return { ...next, jobs: [...next.jobs, ...gatesJobs(more)] };
      },
      { ...two, reopened: [s('03:10:00')] },
    );
  assert.equal(problems(merged(a, b, reopened('03:10:05')), 'merged'), '');
  const again = problems(merged(a, b, reopened('03:10:05', '03:10:20')), 'merged');
  assert.match(again, /check가 까닭 없이 1번/);
  assert.match(again, /gates가 까닭 없이 1번/);
  // 준비된 채로 push한 직후, 첫 실행이 생기기 전의 수정
  const between = {
    ...two,
    heads: [two.heads[0], { ...two.heads[1], at: s('03:00:03') }],
    jobs: [
      ...two.jobs.map((j) => (j.at === at('03:00') ? { ...j, at: s('03:00:03') } : j)),
      ...gatesJobs({ at: s('03:00:04'), head: sha('b') }),
    ],
    edited: [s('03:00:01')],
  };
  assert.equal(problems(merged(a, b, between), 'merged'), '');
});

test('verify merged: 취소 그룹이 다른 실행은 서로의 누락을 가리지 못한다', () => {
  const [a, b, c] = threeMerged();
  const s = (hms: string) => `2027-01-02T${hms}Z`;
  // a의 첫 검증 뒤 초안으로 되돌렸다가 02:58에 다시 준비 완료로 바꾸고, 03:00에 b를 push했다
  const two = twoHeads(c);
  const changes = [
    ...two.changes,
    { at: at('02:50'), draft: true },
    { at: at('02:58'), draft: false },
  ];
  const gates = gatesJobs({ at: s('02:58:05') });
  const undone = { ...two, changes, jobs: [...two.jobs, ...gates] };
  const ran = (workflow: string) =>
    withCheck(undone, { at: s('02:58:05'), head: sha('a'), workflow });
  assert.equal(problems(merged(a, b, ran('check-ready')), 'merged'), '');
  assert.match(
    problems(merged(a, b, undone), 'merged'),
    /check-ready가 돌 때\(.*02:58:00Z\)의 실행이 기록에 없다/,
  );
  // 준비 완료로는 check.yml이 돌지 않는다
  assert.match(problems(merged(a, b, ran('check')), 'merged'), /check가 까닭 없이 1번/);
  // gates는 한 그룹이라 push로 돈 것이 앞 실행을 취소했을 수 있다
  const cancelled = withCheck(
    { ...two, changes },
    { at: s('02:58:05'), head: sha('a'), workflow: 'check-ready' },
  );
  assert.equal(problems(merged(a, b, cancelled), 'merged'), '');

  // 리뷰로 돈 gates의 그룹은 head마다 다르다. b의 리뷰는 a의 리뷰로 돈 것을 취소하지 않는다
  const review = (when: string, head: string) =>
    gatesJobs({ at: s(when), head: sha(head), event: 'workflow_run' });
  const plain = two.jobs.filter((j) => j.event !== 'workflow_run');
  const reviewed = [s('02:58:00'), s('03:01:00')];
  const out = (...jobs: PilotJob[]) =>
    problems(merged(a, b, { ...two, reviewed, jobs: [...plain, ...jobs] }), 'merged');
  assert.equal(out(...review('02:58:12', 'a'), ...review('03:01:12', 'b')), '');
  assert.match(out(...review('03:01:12', 'b')), /기록에 없다\(workflow_run\)/);
  assert.match(out(...review('02:58:12', 'a')), /기록에 없다\(workflow_run\)/);
  // a의 리뷰로 돈 것을 이을 수 없어도, b의 리뷰로 돈 것을 a의 것으로 잘못 잇지 않는다
  const mixed = (...unlinked: PilotJob[]) =>
    problems(
      record(
        'merged',
        [a, b, { ...two, reviewed, jobs: [...plain, ...review('03:01:12', 'b')] }],
        unlinked,
      ),
      'merged',
    );
  const loose = (when: string) => ({ ...review(when, 'a')[0], head: null });
  assert.equal(mixed(loose('02:58:12')), '');
  assert.match(mixed(), /02:58:00Z\)의 실행이 기록에 없다/);
  // b의 잇단 리뷰로 돈 둘이 모두 이을 수 없는 것이어도 a의 누락을 채우지 못한다
  const twice = { ...two, reviewed: [...reviewed, s('03:02:00')], jobs: plain };
  const spare = [loose('03:01:12'), loose('03:02:12')];
  assert.match(
    problems(record('merged', [a, b, twice], spare), 'merged'),
    /02:58:00Z\)의 실행이 기록에 없다/,
  );
  assert.equal(
    problems(record('merged', [a, b, twice], [loose('02:58:12'), ...spare]), 'merged'),
    '',
  );
  // 03:02의 실행은 03:02의 것이므로, 이을 수 없는 실행은 03:01의 것일 수 있다
  const linked = { ...twice, jobs: [...plain, ...review('03:02:12', 'b')] };
  assert.match(
    problems(record('merged', [a, b, linked], [loose('03:01:12')]), 'merged'),
    /02:58:00Z\)의 실행이 기록에 없다/,
  );
  // head가 셋이어도 리뷰한 때의 head로 나눈다
  const third = withCheck(
    {
      ...two,
      reviewed,
      heads: [...two.heads, { head: sha('c'), at: at('03:20') }],
      lastHead: sha('c'),
      jobs: [
        ...plain,
        ...review('03:01:12', 'b'),
        ...gatesJobs({ at: at('03:20'), head: sha('c') }),
      ],
    },
    { at: at('03:20'), head: sha('c') },
  );
  assert.match(problems(merged(a, b, third), 'merged'), /02:58:00Z\)의 실행이 기록에 없다/);
  third.jobs.push(...review('02:58:12', 'a'));
  assert.equal(problems(merged(a, b, third), 'merged'), '');
  // 초안일 때의 리뷰는 아무것도 돌리지 않으므로 앞 리뷰의 실행을 가져가지 않는다
  const quiet = withCheck(
    {
      ...c,
      reviewed: [s('03:10:00'), s('03:10:30')],
      changes: [
        ...c.changes,
        { at: s('03:10:20'), draft: true },
        { at: at('03:20'), draft: false },
      ],
      jobs: [...c.jobs, ...gatesJobs({ at: at('03:20') })],
    },
    { at: at('03:20'), workflow: 'check-ready' },
  );
  assert.equal(problems(record('merged', [a, b, quiet], [loose('03:10:35')]), 'merged'), '');
});

test('verify merged: 병합한 뒤의 일로 돈 실행은 병합 전의 누락을 가리지 못한다', () => {
  const [a, b, c] = threeMerged();
  const s = (hms: string) => `2027-01-02T${hms}Z`;
  for (const [key, event] of [
    ['edited', 'pull_request_target'],
    ['reviewed', 'workflow_run'],
  ] as const) {
    const out = (times: string[], runs: string[], unlinked: string[] = []) =>
      problems(
        record(
          'merged',
          [
            a,
            b,
            {
              ...c,
              [key]: times.map(s),
              jobs: [...c.jobs, ...runs.flatMap((when) => gatesJobs({ at: s(when), event }))],
            },
          ],
          unlinked.map((when) => ({ ...gatesJobs({ event })[0], head: null, at: s(when) })),
        ),
        'merged',
      );
    const lost = /gates가 돌 때\(.*03:58:00Z\)의 실행이 기록에 없다/;
    // 04:00에 병합했다. 04:01:12의 실행은 04:01의 일로 돈 것일 수 있다
    assert.match(out(['03:58:00', '04:01:00'], ['04:01:12']), lost, key);
    assert.equal(out(['03:58:00', '04:01:00'], ['03:58:12', '04:01:12']), '', key);
    // 병합한 뒤의 실행은 없어도 되고, 병합 직전의 일로 돈 것은 병합한 뒤에 생길 수 있다
    assert.equal(out(['03:58:00', '04:01:00'], ['03:58:12']), '', key);
    assert.equal(out(['03:59:50', '04:01:00'], ['04:00:02']), '', key);
    // 늦게 생겨 차례를 가릴 수 없어도 수가 맞으면 둘 다 돈 것이다
    assert.equal(out(['03:59:50', '04:00:20'], ['04:00:25', '04:00:32']), '', key);
    assert.match(out(['03:59:50', '04:00:20'], ['04:00:25']), /03:59:50Z\)의 실행이/, key);
    if (key === 'edited') continue;
    // 이을 수 없는 실행도 같다
    assert.match(out(['03:58:00', '04:01:00'], [], ['04:01:12']), lost);
    assert.equal(out(['03:58:00', '04:01:00'], [], ['03:58:12', '04:01:12']), '');
    // 뒤의 일이 이미 제 실행과 이어졌으면 이을 수 없는 실행은 앞의 것이다
    assert.equal(out(['03:58:00', '04:01:00'], ['04:01:12'], ['04:01:20']), '');
    // 이어진 실행은 가장 늦은 일의 것이다. 이을 수 없는 실행은 04:01의 것일 수 있다
    assert.match(out(['03:58:00', '04:01:00', '04:02:00'], ['04:02:12'], ['04:01:12']), lost);
  }
});

test('verify merged: 이어진 실행과 이을 수 없는 실행을 한 번에 맞추고, PR의 순서를 타지 않는다', () => {
  const [a, b, c] = threeMerged();
  const s = (hms: string) => `2027-01-02T${hms}Z`;
  const event = 'workflow_run';
  const loose = (when: string) => ({ ...gatesJobs({ event })[0], head: null, at: s(when) });
  // 03:57에 b를 push했다. 늦은 실행은 앞 리뷰의 5분을 넘겨 뒤 리뷰의 것이고, 이른 실행은 앞 리뷰의 것이다
  const two = twoHeads(c);
  const late = {
    ...two,
    heads: [two.heads[0], { ...two.heads[1], at: at('03:57') }],
    jobs: [
      ...two.jobs
        .filter((j) => j.event !== event)
        .map((j) => (j.at === at('03:00') ? { ...j, at: at('03:57') } : j)),
      ...gatesJobs({ at: s('03:57:45'), head: sha('b'), event }),
    ],
    checks: two.checks.map((x) =>
      x.head === sha('b') ? { ...x, startedAt: at('03:57'), completedAt: at('03:58') } : x,
    ),
    reviewed: [s('03:55:00'), s('03:57:30')],
  };
  const out = (prs: PilotPr[], ...runs: string[]) =>
    verify(record('merged', prs, runs.map(loose)), 'merged').sort();
  assert.deepEqual(out([a, b, late], '04:00:15'), []);
  // 실행 하나로는 어느 리뷰의 것이 빠졌는지 모른다. 둘 다 적는다
  assert.equal(out([a, b, late]).length, 2);

  // 다른 PR에 이어진 실행은 남아돌아도 이 PR의 누락을 채우지 못한다
  const mine = { ...a, reviewed: [s('03:49:50')] };
  const other = {
    ...b,
    reviewed: [s('03:48:00'), s('03:49:00')],
    jobs: [
      ...b.jobs,
      ...['03:50:12', '03:50:20'].flatMap((when) => gatesJobs({ at: s(when), event })),
    ],
  };
  assert.match(out([mine, other, c]).join('\n'), /^#3: gates가 돌 때\(.*03:49:50Z\).*$/);

  // 먼저 병합된 다른 시험 PR의 리뷰로 돈 것일 수 있는 실행도 누락을 채우지 못한다
  const early = { ...b, closedAt: at('03:30'), mergedAt: at('03:30'), reviewed: [s('03:58:00')] };
  const needs = { ...a, reviewed: [s('03:57:00')] };
  for (const prs of [
    [needs, early, c],
    [early, c, needs],
  ]) {
    assert.match(out(prs, '03:58:12').join('\n'), /^#3: gates가 돌 때\(.*03:57:00Z\).*$/);
    assert.deepEqual(out(prs, '03:57:12', '03:58:12'), []);
    assert.deepEqual(out(prs, '03:57:12'), []);
  }

  // 같은 때의 리뷰라도, 병합 뒤의 리뷰가 있는 PR이 먼저인지에 따라 결과가 달라지지 않는다
  const after = { ...a, reviewed: [s('03:58:00'), s('04:01:00')] };
  const plain = { ...b, reviewed: [s('03:58:00')] };
  for (const [runs, n] of [
    // 04:01:12의 것은 병합 뒤의 리뷰로 돈 것일 수 있다. 두 PR 가운데 어느 쪽이 빠졌는지는 모른다
    [['03:58:12', '04:01:12'], 2],
    [['03:58:12', '03:58:13'], 0],
    [['03:58:12', '03:58:13', '04:01:12'], 0],
  ] as const) {
    const want = out([after, plain, c], ...runs);
    assert.equal(want.length, n, runs.join());
    assert.deepEqual(out([plain, after, c], ...runs), want);
    assert.deepEqual(out([c, plain, after], ...[...runs].reverse()), want);
  }
});

test('verify: 목록의 순서를 바꿔도 결과가 같다', () => {
  const [a, b, c] = threeMerged();
  const s = (hms: string) => `2027-01-02T${hms}Z`;
  const two = {
    ...twoHeads(c),
    edited: [s('03:10:00'), s('03:12:00'), s('03:20:00')],
    reviewed: [at('03:29'), s('03:40:00'), s('03:41:00')],
  };
  two.jobs.push(
    ...gatesJobs({ at: s('03:12:05'), head: sha('b') }),
    ...gatesJobs({ at: s('03:41:12'), head: sha('b'), event: 'workflow_run' }),
  );
  const spare = ['03:44:15', '03:40:20'].map((when) =>
    job({ workflow: 'gates', job: 'evaluate', event: 'workflow_run', head: null, at: s(when) }),
  );
  const prs = [{ ...a, reviewed: [s('03:44:00')] }, { ...b, reviewed: [s('03:40:05')] }, two];
  const out = (x: PilotPr[], unlinked: PilotJob[]) =>
    verify(record('merged', x, unlinked), 'merged').sort();
  const want = out(prs, spare);
  // 03:20의 수정으로 돈 실행만 없다
  assert.equal(want.length, 1);
  assert.match(want[0], /gates가 돌 때\(.*03:20:00Z\)의 실행이 기록에 없다\(pull_request_target\)/);
  const flip = (p: PilotPr): PilotPr => ({
    ...p,
    heads: [...p.heads].reverse(),
    jobs: [...p.jobs].reverse(),
    checks: [...p.checks].reverse(),
    edited: [...p.edited].reverse(),
    reviewed: [...p.reviewed].reverse(),
    required: [...p.required].reverse(),
  });
  for (const order of [prs, [...prs].reverse(), [prs[1], prs[2], prs[0]]])
    for (const unlinked of [spare, [...spare].reverse()]) {
      assert.deepEqual(out(order, unlinked), want);
      assert.deepEqual(out(order.map(flip), unlinked), want);
    }
});

test('verify: 성공한 check에는 시작한 뒤의 완료 시각이 있어야 한다', () => {
  for (const o of [
    { completedAt: null },
    { completedAt: at('02:00') },
    { conclusion: null },
    { completedAt: '어제' },
  ] as Partial<PilotPr['checks'][number]>[]) {
    const p = missingPr();
    Object.assign(p.checks[0], o);
    assert.notEqual(problems(reject(p, openPr()), 'reject'), '', JSON.stringify(o));
    const [a, b, c] = threeMerged();
    Object.assign(c.checks[0], o);
    assert.notEqual(problems(merged(a, b, c), 'merged'), '', JSON.stringify(o));
  }
});

test('verify: 칸의 꼴이 틀리면 거부한다. job의 초는 0 이상의 정수나 null이다', () => {
  for (const seconds of [undefined, -1, 1.5, '30', NaN]) {
    const f = merged(...threeMerged());
    // 1분보다 짧은 job은 초를 지워도 금액이 같아 요약으로는 드러나지 않는다
    Object.assign(f.prs[2].jobs.at(-1)!, { seconds });
    assert.match(problems(f, 'merged'), /형식.*seconds/, String(seconds));
  }
  // 계산에 쓰지 않는 앞 head의 시각도 본다
  const [a, b, c] = threeMerged();
  const two = twoHeads(c);
  two.checks[0] = { ...two.checks[0], completedAt: '어제' };
  assert.match(problems(merged(a, b, two), 'merged'), /형식.*completedAt/);
});

test('verify merged: 초안의 실행에 job이 없거나 준비 완료와 첫 실행이 같은 초여도 첫 검증이다', () => {
  const [a, b, c] = threeMerged();
  // 초안의 실행이 job을 만들기 전에 취소됐다
  const jobs = c.jobs.filter((j) => j.seconds !== null);
  assert.equal(problems(merged(a, b, { ...c, jobs }), 'merged'), '');
  // push와 준비 완료가 같은 초다
  const same = { ...c, jobs, heads: [{ head: sha('a'), at: at('02:00') }] };
  assert.equal(problems(merged(a, b, same), 'merged'), '');
});

test('verify: 초안 전환의 기록은 번갈아, 때의 순서대로 있어야 한다', () => {
  const [a, b, c] = threeMerged();
  const turn = (when: string, draft: boolean) => ({ at: at(when), draft });
  for (const changes of [
    // 사이의 초안 전환이 빠졌다
    [turn('02:00', false), turn('02:59', false)],
    [turn('01:30', true), turn('02:00', false)],
    [turn('02:59', false), turn('02:30', true), turn('02:00', false)],
  ])
    assert.match(problems(merged(a, b, { ...c, changes }), 'merged'), /전환의 기록/);
});

test('verify merged: 리뷰나 수정, 다시 실행으로 돈 것은 첫 검증이 아니다', () => {
  const [a, b, c] = threeMerged();
  const first = (workflow: string, o: Partial<PilotJob>, pr: Partial<PilotPr> = {}) => {
    const jobs = c.jobs.map((j) =>
      j.workflow === workflow && j.seconds !== null && j.head ? { ...j, ...o } : j,
    );
    return problems(merged(a, b, { ...c, jobs, ...pr }), 'merged');
  };
  assert.equal(first('gates', {}), '');
  const review = { event: 'workflow_run', at: at('02:15') };
  assert.match(first('gates', review, { reviewed: [at('02:14')] }), /gates가 돌지 않았다/);
  const edit = { at: at('02:15') };
  assert.match(first('gates', edit, { edited: [at('02:14')] }), /gates가 돌지 않았다/);
  assert.match(first('gates', { attempt: 2 }), /gates가 돌지 않았다/);
  assert.match(first('check-ready', { attempt: 2 }), /check가 돌지 않았다/);
  // PR #341: 준비 완료 때의 check는 건너뛰고, 다시 연 때의 것만 돌았다
  assert.match(first('check-ready', edit, { reopened: [at('02:14')] }), /check가 돌지 않았다/);
});

test('verify merged: 병합한 뒤의 수정과 리뷰는 재검증으로 세지 않고 금액에는 넣는다', () => {
  const [a, b, c] = threeMerged();
  const late = { edited: [at('04:10')], reviewed: [at('04:20')] };
  // 실행이 있어도(같은 날 잰 것) 없어도(다른 날의 실행은 잰 기간 밖이다) 통과한다
  assert.equal(problems(merged(a, b, { ...c, ...late }), 'merged'), '');
  const f = merged(a, b, { ...c, ...late, jobs: [...c.jobs, ...gatesJobs({ at: at('04:10') })] });
  assert.equal(problems(f, 'merged'), '');
  assert.deepEqual(f.summary[2].heads[0].gates, { first: 1, again: {} });
  assert.equal(f.summary[2].usd, 0.05);
});

test('verify merged: 준비된 head의 실행 기록이 통째로 없으면 거부한다', () => {
  const [a, b, c] = threeMerged();
  const two = twoHeads(c);
  const without = (head: string) => ({ ...two, jobs: two.jobs.filter((j) => j.head !== head) });
  // job과 체크가 모두 없어도 head의 기록으로 안다
  for (const head of [sha('a'), sha('b')]) {
    const bare = without(head);
    const checks = two.checks.filter((x) => x.head !== head);
    for (const p of [bare, { ...bare, checks }]) {
      const out = problems(merged(a, b, p), 'merged');
      assert.match(out, new RegExp(`${head.slice(0, 7)}: check가 돌지 않았다`));
      assert.match(out, new RegExp(`${head.slice(0, 7)}: gates가 돌지 않았다`));
    }
  }
  assert.match(
    problems(merged(a, b, { ...c, lastHead: sha('b') }), 'merged'),
    /마지막 head의 실행 기록이 없다/,
  );
  const unlisted = { ...two, heads: two.heads.slice(1) };
  assert.match(problems(merged(a, b, unlisted), 'merged'), /head의 기록에 없는/);
});

test('verify merged: 필수 체크가 하나라도 빠지거나 통과하지 않았으면 거부한다', () => {
  for (const { context } of base(1, 'merged').required) {
    const change = (o: object) => {
      const [a, b, c] = threeMerged();
      Object.assign(
        c.required.find((r) => r.context === context)!,
        o,
      );
      return problems(merged(a, b, c), 'merged');
    };
    assert.ok(change({ context: 'x' }).includes(`${context} 상태가 없다`), context);
    assert.ok(change({ state: 'failure' }).includes(context), context);
    assert.ok(change({ by: CFG.github.bot }).includes(context), context);
    // 한 문맥에 상태가 둘이면 어느 것이 마지막인지 모른다
    const [a, b, c] = threeMerged();
    c.required.push({ ...c.required.find((r) => r.context === context)!, state: 'failure' });
    assert.ok(problems(merged(a, b, c), 'merged').includes(context), context);
  }
});

test('verify: 잰 자료의 어느 칸이나 항목이 빠져도 거부한다', () => {
  type Any = Record<string, unknown> | unknown[];
  const files: [string, () => PilotFile][] = [
    ['reject', () => record('reject', [missingPr(), openPr()], [mainRun()])],
    [
      'merged',
      () => {
        const [a, b, c] = threeMerged();
        return record('merged', [a, b, twoHeads(c)], [mainRun()]);
      },
    ],
  ];
  /** 자료 안의 모든 칸과 배열 항목. 요약은 자료에서 다시 계산하므로 뺀다 */
  const places = (v: unknown, at: (string | number)[] = []): (string | number)[][] =>
    !v || typeof v !== 'object'
      ? []
      : Object.entries(v).flatMap(([k, x]) => {
          const here = [...at, Array.isArray(v) ? Number(k) : k];
          return here[0] === 'summary' ? [] : [here, ...places(x, here)];
        });
  for (const [stage, make] of files) {
    assert.equal(problems(make(), stage as 'reject'), '');
    const passed: string[] = [];
    for (const place of places(make())) {
      const f = make();
      const key = place.at(-1)!;
      const parent = place.slice(0, -1).reduce<Any>((v, k) => v[k as never] as Any, f as never);
      const gone = (parent as never)[key] as unknown;
      if (Array.isArray(parent)) parent.splice(Number(key), 1);
      else delete (parent as Record<string, unknown>)[key];
      // 요약도 남은 자료에 맞춘다. 어긋난 요약 덕분에 거부되면 빠진 자료를 본 것이 아니다
      let again = f;
      try {
        again = record(f.stage, f.prs, f.unlinked);
        // `record`가 도로 채우는 칸
        if (place.length === 1) delete (again as unknown as Record<string, unknown>)[key];
      } catch {
        // 계산할 수 없는 자료다
      }
      if (problems(again, stage as 'reject') === '')
        passed.push(
          Array.isArray(parent) ? `${place.at(-2)}: ${JSON.stringify(gone)}` : place.join('.'),
        );
    }
    // 빠져도 이 파일만으로는 알 수 없는 것. 목록이 다 왔는지는 measure가 본다(total_count).
    // 거부 시험의 gates는 횟수를 재지 않는다. 돌았다는 것은 검증 App이 쓴 상태로 안다
    const known = (x: string) =>
      /^jobs: .*("seconds":null|"job":"record")/.test(x) ||
      (stage === 'reject' && /^jobs: .*"job":"evaluate"/.test(x)) ||
      /^unlinked: /.test(x) ||
      /^labels: /.test(x);
    assert.deepEqual(
      passed.filter((x) => !known(x)),
      [],
      stage,
    );
  }
});

test('verify merged: PR당 평균 금액이 $0.07을 넘거나 단가를 모르면 거부한다', () => {
  const [a, b, c] = threeMerged();
  // check 8분(arm64 $0.005) + gates job 둘과 병합 뒤 main의 job(1코어 $0.002) = $0.046
  assert.equal(merged(a, b, c).summary[0].usd, 0.046);
  assert.equal(merged(a, b, c).summary[0].heads.length, 1);
  const costly = (p: PilotPr) => ({
    ...p,
    jobs: p.jobs.map((j) => (j.job === 'check' ? { ...j, seconds: 14 * 60 } : j)),
  });
  assert.match(problems(merged(costly(a), costly(b), costly(c)), 'merged'), /\$0\.07/);
  const unknown = {
    ...c,
    jobs: [...c.jobs, job({ workflow: 'gates', job: 'record', labels: ['(기타)'] })],
  };
  assert.equal(merged(a, b, unknown).summary[2].usd, null);
  assert.match(problems(merged(a, b, unknown), 'merged'), /단가/);
});

test('verify: PR에 이을 수 없는 job은 금액에 모두 더하고, 초안일 때 돈 것이면 거부한다', () => {
  const lost = (o: Partial<PilotJob>) =>
    job({ workflow: 'gates', job: 'evaluate', event: 'pull_request_target', head: null, ...o });
  // 셋의 합 $0.138에 $0.07을 더하면 평균 $0.0693, $0.074를 더하면 $0.0707이다
  const of = (minutes: number, when = at('03:30')) =>
    problems(
      record('merged', threeMerged(), [lost({ seconds: minutes * 60, at: when })]),
      'merged',
    );
  assert.equal(of(35), '');
  assert.match(of(37), /\$0\.07/);
  assert.match(of(1, at('01:30')), /이을 수 없는/);
  assert.equal(of(1, at('00:30')), '');
  // 초안의 리뷰는 gates를 돌리지 않는다. 리뷰로 돈 것이면 다른 PR의 것이다
  const review = { event: 'workflow_run', at: at('01:30') };
  assert.equal(problems(record('merged', threeMerged(), [lost(review)]), 'merged'), '');
  for (const o of [{ workflow: 'check' }, { event: 'pull_request' }])
    assert.match(
      problems(record('merged', threeMerged(), [lost({ ...review, ...o })]), 'merged'),
      /이을 수 없는/,
    );
  const unknown = record('merged', threeMerged(), [lost({ labels: ['(기타)'] })]);
  assert.match(problems(unknown, 'merged'), /단가/);
  const two = [missingPr(), openPr()];
  assert.equal(problems(record('reject', two, [lost({})]), 'reject'), '');
  assert.match(
    problems(record('reject', two, [lost({ at: at('01:30') })]), 'reject'),
    /이을 수 없는/,
  );
});

// ---------- 재기 ----------

const jobRecord = (o: Partial<JobRecord>): JobRecord => ({
  runId: 1,
  workflow: 'gates',
  job: 'evaluate',
  attempt: 1,
  event: 'pull_request_target',
  createdAt: at('02:00'),
  conclusion: 'success',
  startedAt: at('02:00'),
  completedAt: at('02:01'),
  labels: ['ubuntu-slim'],
  steps: 3,
  pr: 7,
  head: sha('a'),
  offPr: false,
  ...o,
});
/** 병합 커밋의 main 실행 */
const mainJob = jobRecord({
  runId: 50,
  workflow: 'check',
  job: 'same-tree',
  event: 'push',
  pr: null,
  head: null,
  offPr: true,
});
const runsOf = (c: string) => `actions/runs?head_sha=${sha(c)}`;
const prRun = (id: number, when: string, o: object = {}) => ({
  id,
  status: 'completed',
  event: 'pull_request',
  head_branch: 'feat/x',
  head_repo: 'o/r',
  created_at: at(when),
  ...o,
});
const checkRun = (run: number, start: string, end: string) => ({
  html_url: `https://github.com/o/r/actions/runs/${run}/job/99`,
  started_at: at(start),
  completed_at: at(end),
  conclusion: 'success',
  app: { id: ACTIONS },
});
/** PR #7 하나가 있는 GitHub. 병합 커밋은 b */
function github(
  o: { jobs?: JobRecord[]; pull?: object; mainRuns?: object[] } = {},
): PilotGitHub & { asked: string[] } {
  const asked: string[] = [];
  const evidence = renderEvidence({
    version: 1,
    reviews: [
      {
        reviewer: 'claude',
        mode: 'plan',
        verdict: 'approve',
        headSha: sha('c'),
        patch: sha('d'),
        model: 'claude-opus-5-6',
        effort: 'xhigh',
        cli: '2.1.358 (Claude Code)',
        promptHash: 'e'.repeat(64),
        planHash: 'f'.repeat(64),
        at: at('01:30'),
      },
    ],
    ledger: emptyLedger(sha('9')),
  });
  const routes: Record<string, unknown[]> = {
    'pulls/7': [
      {
        created_at: at('00:59'),
        closed_at: at('04:00'),
        merged_at: at('04:00'),
        merge_commit_sha: sha('b'),
        draft: false,
        commits: 4,
        head: { sha: sha('a'), ref: 'feat/x', repo: 'o/r' },
        ...o.pull,
      },
    ],
    'pulls/7/commits': ['e', 'd', 'c', 'a'].map((x) => ({ sha: sha(x) })),
    // e: 다른 브랜치의 PR에서만 head였다. d: 함께 push한 중간 커밋이라 실행이 없다
    [runsOf('e')]: [prRun(8, '00:30', { head_branch: 'feat/old' })],
    [runsOf('d')]: [],
    // c: 이 PR의 앞 head다. 같은 브랜치의 앞 PR에서도 head였다
    [runsOf('c')]: [
      prRun(9, '01:00'),
      prRun(7, '00:30'),
      prRun(6, '01:20', { head_branch: 'feat/old' }),
      // 포크에 있는 같은 이름의 브랜치
      prRun(2, '00:59', { head_repo: 'fork/r' }),
    ],
    [`commits/${sha('c')}/check-runs?check_name=check&filter=all`]: [
      checkRun(9, '01:01', '01:09'),
      checkRun(7, '00:31', '00:39'),
      checkRun(6, '01:21', '01:29'),
      checkRun(2, '01:22', '01:29'),
      // 실행 목록에 없어 누구의 것인지 모른다
      checkRun(5, '00:41', '00:49'),
    ],
    [runsOf('a')]: [
      prRun(12, '02:00'),
      prRun(11, '02:00', { event: 'pull_request_target' }),
      prRun(10, '01:30'),
      prRun(4, '00:20', { head_branch: 'feat/old' }),
      { ...prRun(3, '01:10'), event: 'workflow_dispatch' },
      // 병합한 뒤 같은 커밋으로 연 다른 PR. 하나는 같은 이름의 브랜치다
      prRun(20, '04:30', { head_branch: 'feat/next' }),
      prRun(21, '04:40'),
    ],
    'issues/7/timeline': [
      { event: 'ready_for_review', created_at: at('02:00') },
      { event: 'convert_to_draft', created_at: at('02:20') },
      { event: 'commented', created_at: at('02:21') },
      { event: 'ready_for_review', created_at: at('02:30') },
      { event: 'reopened', created_at: at('02:40') },
      { event: 'renamed', created_at: at('02:41') },
      { event: 'base_ref_changed', created_at: at('02:42') },
      { event: 'reviewed', created_at: at('02:43') },
      { event: 'review_dismissed', created_at: at('02:44') },
    ],
    'pulls/7/files': [
      { filename: 'scripts/ci/gates.ts' },
      { filename: 'docs/harness/workflow.md' },
      { filename: 'lab/local-first/x.ts' },
      { filename: 'ARCHITECTURE.md' },
    ],
    'issues/7/comments': [
      { id: 1, user: { login: 'someone' }, body: evidence },
      { id: 2, user: { login: CFG.github.bot }, body: evidence },
    ],
    [`commits/${sha('a')}/check-runs?check_name=check&filter=all`]: [
      checkRun(12, '02:01', '02:09'),
      // 다른 PR의 것이지만 마지막 head에 있으면 GitHub이 이 PR의 필수 체크로 센다
      checkRun(4, '00:21', '00:29'),
      // 병합한 뒤에 시작한 것은 이 PR의 필수 체크였던 적이 없다
      checkRun(20, '04:31', '04:39'),
      checkRun(21, '04:41', '04:49'),
      // 이 PR의 것을 병합한 뒤에 다시 실행한 것
      checkRun(12, '04:51', '04:59'),
    ],
    // 최신이 먼저다
    [`commits/${sha('a')}/statuses`]: [
      ['review/claude', 'pending', '04:10', '병합한 뒤의 것'],
      ['review/claude', 'success', '04:00', '로컬 승인 (m)'],
      ['review/claude', 'error', '03:00', '옛 것'],
      ['review/codex', 'success', '04:01', '병합한 뒤의 것'],
      ['pr-size', 'success', '03:00', '필수가 아니다'],
    ].map(([context, state, when, description]) => ({
      ...{ context, state, description, created_at: at(when) },
      creator: { login: BOT },
    })),
    [`actions/runs?head_sha=${sha('b')}&event=push`]: o.mainRuns ?? [
      { id: 50, status: 'completed' },
    ],
  };
  return {
    asked,
    list: (p) => {
      asked.push(p);
      if (!(p in routes)) throw new Error(`예상하지 못한 조회: ${p}`);
      return routes[p];
    },
    // 첫 항목은 PR을 만든 때의 본문이다
    bodyEdits: () => [at('00:59'), at('02:45')],
    jobs: () => {
      asked.push('jobs');
      return o.jobs
        ? [...o.jobs, mainJob]
        : [
            jobRecord({ runId: 10, createdAt: at('01:00'), conclusion: 'skipped', steps: 0 }),
            jobRecord({ runId: 11 }),
            // 허용 목록에 없는 이름은 거른다
            jobRecord({
              runId: 12,
              workflow: 'check-ready',
              job: "vars.X && 'check'",
              conclusion: 'skipped',
            }),
            jobRecord({ runId: 13, pr: 8 }),
            mainJob,
            { ...mainJob, runId: 51 },
          ];
    },
  };
}

test('measure: GitHub에서 읽은 것만으로 PR의 기록을 만든다', () => {
  const gh = github();
  const f = measure({ root: HARNESS_ROOT, stage: 'merged', prs: [{ pr: 7, role: 'merged' }], gh });
  const [p] = f.prs;
  assert.equal(f.stage, 'merged');
  assert.deepEqual(
    [p.createdAt, p.closedAt, p.mergedAt, p.lastHead, p.draftAtOpen],
    [at('00:59'), at('04:00'), at('04:00'), sha('a'), true],
  );
  assert.deepEqual(p.changes, [
    { at: at('02:00'), draft: false },
    { at: at('02:20'), draft: true },
    { at: at('02:30'), draft: false },
  ]);
  assert.deepEqual(p.reopened, [at('02:40')]);
  assert.deepEqual(p.edited, [at('02:41'), at('02:42'), at('02:45')]);
  assert.deepEqual(p.reviewed, [at('02:43'), at('02:44')]);
  // 문서·lab·계획은 코드가 아니다. 허용된 작성자의 증거에 계획 판정이 있다
  assert.equal(p.codeFiles, 1);
  assert.equal(p.planReviewed, true);
  // 이 PR의 job과 그 병합 커밋의 main 실행만 담는다
  assert.deepEqual(
    p.jobs.map((j) => [j.run, j.job, j.seconds, j.head === null]),
    [
      [10, 'evaluate', null, false],
      [11, 'evaluate', 60, false],
      [12, '(기타)', null, false],
      [50, 'same-tree', 60, true],
    ],
  );
  // head는 이 PR의 실행이 있는 커밋이고, 첫 실행이 만들어진 때가 head가 된 때다
  assert.deepEqual(p.heads, [
    { head: sha('c'), at: at('01:00') },
    { head: sha('a'), at: at('01:30') },
  ]);
  // 앞 head에 남은 다른 PR의 체크는 뺀다. 누구의 것인지 모르면 남기고, 마지막 head의 것은 모두 남긴다
  assert.deepEqual(
    p.checks.map((c) => [c.head[0], c.app, c.run]),
    [
      ['c', ACTIONS, 9],
      ['c', ACTIONS, 5],
      ['a', ACTIONS, 12],
      ['a', ACTIONS, 4],
      ['a', ACTIONS, 12],
    ],
  );
  // 문맥마다 병합할 때의 마지막 상태만, 필수 체크만
  assert.deepEqual(p.required, [
    { context: 'review/claude', state: 'success', by: BOT, description: '로컬 승인 (m)' },
  ]);
});

test('measure: 남의 증거로 계획 검증을 인정하지 않고, 이을 수 없는 실행을 남기고, 끝나지 않은 것은 재지 않는다', () => {
  const gh = github();
  const list = gh.list;
  gh.list = (p) => (p === 'issues/7/comments' ? list(p).slice(0, 1) : list(p));
  const o = {
    root: HARNESS_ROOT,
    stage: 'merged' as const,
    prs: [{ pr: 7, role: 'merged' as const }],
  };
  assert.equal(measure({ ...o, gh }).prs[0].planReviewed, false);
  // PR에 이을 수 없는데 돈 실행: 이 PR의 것일 수 있다
  const lost = github({
    jobs: [jobRecord({ runId: 14, pr: null, head: null, event: 'workflow_run' })],
  });
  const f = measure({ ...o, gh: lost });
  assert.deepEqual([f.unlinked.map((j) => j.run), f.prs[0].jobs.map((j) => j.run)], [[14], [50]]);
  // 아직 도는 job
  const live = github({ jobs: [jobRecord({ conclusion: null, completedAt: null })] });
  assert.throws(() => measure({ ...o, gh: live }), /아직 도는/);
  // 병합 단계에서 아직 열려 있는 PR
  const open = { pull: { closed_at: null, merged_at: null } };
  assert.throws(() => measure({ ...o, gh: github(open) }), /닫히지/);
  // 전환의 기록이 지금의 초안 상태와 맞지 않는다: 기록이 빠졌다
  assert.throws(() => measure({ ...o, gh: github({ pull: { draft: true } }) }), /초안 상태/);
  // 커밋 목록이 다 오지 않았다(GitHub은 250개까지만 준다)
  assert.throws(() => measure({ ...o, gh: github({ pull: { commits: 251 } }) }), /커밋.*다 읽지/);
  // 병합 직후: main의 실행이 아직 보이지 않거나, 끝나지 않았거나, job 목록에 없다. 재면 금액이 적게 나온다
  for (const mainRuns of [
    [],
    [{ id: 50, status: 'in_progress' }],
    [
      { id: 50, status: 'completed' },
      { id: 60, status: 'completed' },
    ],
  ])
    assert.throws(() => measure({ ...o, gh: github({ mainRuns }) }), /main의 실행.*다시 재라/);
  // main의 실행을 job보다 먼저 읽는다. 나중에 읽으면 그 사이에 생긴 실행의 job이 빠진다
  const order = github();
  measure({ ...o, gh: order });
  const main = order.asked.findIndex((x) => x.startsWith('actions/runs?'));
  assert.ok(main >= 0 && main < order.asked.indexOf('jobs'), order.asked.join(', '));
});

test('measure reject: 닫기 전의 PR을 잰다. 잰 때까지의 실행을 본다', () => {
  const gh = (jobs?: JobRecord[]) => github({ jobs, pull: { closed_at: null, merged_at: null } });
  const o = {
    root: HARNESS_ROOT,
    stage: 'reject' as const,
    prs: [{ pr: 7, role: 'missing' as const }],
    now: Date.parse(at('03:00')),
  };
  const f = measure({ ...o, gh: gh() });
  assert.deepEqual([f.prs[0].closedAt, f.prs[0].mergedAt], [null, null]);
  // 병합하지 않은 PR은 잰 때의 상태다
  assert.deepEqual(
    f.prs[0].required.map((r) => [r.context, r.state]),
    [
      ['review/claude', 'pending'],
      ['review/codex', 'success'],
    ],
  );
  assert.deepEqual(
    f.prs[0].jobs.map((j) => j.run),
    [10, 11, 12],
  );
  const live = jobRecord({ createdAt: at('02:59'), conclusion: null, completedAt: null });
  assert.throws(() => measure({ ...o, gh: gh([live]) }), /아직 도는/);
  // 이을 수 없는 job은 열린 PR에서도 초안일 때의 것이면 거부한다
  const two = [
    { ...missingPr(), closedAt: null },
    { ...openPr(), closedAt: null },
  ];
  assert.equal(problems(reject(...two), 'reject'), '');
  const lost = job({ workflow: 'gates', job: 'evaluate', head: null, at: at('01:30') });
  assert.match(problems(record('reject', two, [lost]), 'reject'), /이을 수 없는/);
});

test('pilot.ts verify: 어긋나면 종료 코드 1, 맞으면 0이다. 네트워크를 쓰지 않는다', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pilot-'));
  const run = (file: string, stage: string) =>
    spawnSync(
      process.execPath,
      [path.join(HARNESS_ROOT, 'lab/local-first/pilot.ts'), 'verify', '--stage', stage, file],
      { encoding: 'utf8', env: { ...process.env, PATH: '', Path: '' } },
    );
  const write = (name: string, f: PilotFile | string) => {
    const file = path.join(dir, name);
    writeFileSync(file, typeof f === 'string' ? f : JSON.stringify(f));
    return file;
  };
  const ok = run(write('ok.json', reject(missingPr(), openPr())), 'reject');
  assert.equal(ok.status, 0, ok.stderr);
  const bad = run(write('bad.json', reject(base(1, 'missing'), openPr())), 'reject');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /review\/claude/);
  assert.equal(run(write('empty.json', ''), 'reject').status, 1);
  assert.equal(run(path.join(dir, 'none.json'), 'reject').status, 1);
  assert.equal(run(write('ok2.json', merged(...threeMerged())), 'merged').status, 0);
  assert.equal(run(write('stage.json', merged(...threeMerged())), 'other').status, 1);
  // 쓴 파일을 고치지 않는다
  assert.equal(readFileSync(path.join(dir, 'empty.json'), 'utf8'), '');
});
