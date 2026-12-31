// actions-cost의 계산·렌더·보존 기록(계획 20261121-actions-cost-design step0). 입출력이 없는 함수만 본다.
// 출력에 PR 제목·브랜치 이름이 들어갈 길은 없다: 입력 타입(JobRecord)에 그 필드가 없다.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  OTHER,
  actionsCost,
  billedMinutes,
  formatSaved,
  fromSaved,
  knownNamesFrom,
  parseSaved,
  recordCells,
  renderCost,
  runnerRate,
  toSaved,
  type CostRow,
  type JobRecord,
  type KnownNames,
  type SavedJob,
} from '../metrics/actions-cost.ts';
import { SourceError, type Period } from '../metrics/source.ts';
import { HARNESS_ROOT } from './helpers.ts';

const PERIOD: Period = { since: '2026-11-17', until: '2026-11-18' };
const KNOWN: KnownNames = new Map([
  ['check', new Set(['check'])],
  ['gates', new Set(['evaluate', 'record', 'selftest'])],
  ['judge-codex', new Set(['plan', 'judge'])],
]);
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

let nextRun = 1;
/** `seconds`초를 돈 job. 넘긴 필드만 바꾼다 */
function job(over: Partial<JobRecord> & { seconds?: number } = {}): JobRecord {
  const { seconds = 30, ...rest } = over;
  const start = Date.parse('2026-11-17T01:00:00Z');
  return {
    runId: nextRun++,
    workflow: 'check',
    job: 'check',
    attempt: 1,
    event: 'pull_request',
    createdAt: '2026-11-17T00:59:00Z',
    conclusion: 'success',
    startedAt: new Date(start).toISOString(),
    completedAt: new Date(start + seconds * 1000).toISOString(),
    labels: ['ubuntu-latest'],
    steps: 5,
    pr: 7,
    head: SHA_A,
    offPr: false,
    ...rest,
  };
}
const cost = (jobs: JobRecord[], known = KNOWN, period = PERIOD) =>
  actionsCost(jobs, period, known);
const render = (jobs: JobRecord[], known = KNOWN, period = PERIOD) =>
  renderCost(cost(jobs, known, period), period);

/** 렌더의 표에서 첫 칸이 `first`인 행의 칸들 */
function rowOf(text: string, first: string): string[] | null {
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());
    if (cells[0] === first) return cells;
  }
  return null;
}

test('청구 분: 초를 분으로 올림하고 최소 1분이다', () => {
  assert.equal(billedMinutes(job({ seconds: 59 })), 1);
  assert.equal(billedMinutes(job({ seconds: 60 })), 1);
  assert.equal(billedMinutes(job({ seconds: 61 })), 2);
  assert.equal(billedMinutes(job({ seconds: 0 })), 1, '0초이지만 단계가 있는 job은 1분');
  assert.equal(billedMinutes(job({ seconds: 425 })), 8);
});

test('청구 분: 돌지 않은 job은 0분이다', () => {
  assert.equal(billedMinutes(job({ conclusion: 'skipped' })), 0);
  assert.equal(billedMinutes(job({ steps: 0 })), 0);
  assert.equal(billedMinutes(job({ startedAt: null })), 0);
  assert.equal(billedMinutes(job({ completedAt: null })), 0);
  assert.equal(billedMinutes(job({ startedAt: '시각 아님' })), 0);
  const r = cost([job({ conclusion: 'skipped' }), job({ steps: 0 }), job({ seconds: 61 })]);
  assert.equal(r.idleJobs, 2);
  assert.equal(r.ranJobs, 1);
  assert.equal(r.minutes, 2);
});

test('청구 분: 끝이 시작보다 이르면 0초로 보고 1분이다', () => {
  const j = job();
  assert.equal(billedMinutes({ ...j, startedAt: j.completedAt, completedAt: j.startedAt }), 1);
});

test('시도: 같은 실행의 시도가 다르면 각각 센다', () => {
  const r = cost([
    job({ runId: 900, attempt: 1, seconds: 61 }),
    job({ runId: 900, attempt: 2, seconds: 61 }),
  ]);
  assert.equal(r.minutes, 4);
  assert.equal(r.runs, 1);
  assert.equal(r.rerunMinutes, 2);
});

test('시도: 일부 job만 다시 실행하면 다시 돈 job만 두 번 청구된다', () => {
  // 시도 1에서 evaluate·record가 돌고 시도 2에서 record만 다시 돈다
  const jobs = [
    job({ runId: 901, workflow: 'gates', job: 'evaluate', attempt: 1, seconds: 20 }),
    job({ runId: 901, workflow: 'gates', job: 'record', attempt: 1, seconds: 20 }),
    job({ runId: 901, workflow: 'gates', job: 'record', attempt: 2, seconds: 20 }),
  ];
  const r = cost(jobs);
  const byJob = new Map(r.byJob.map((x) => [x.name, x]));
  assert.equal(byJob.get('gates / evaluate')?.minutes, 1);
  assert.equal(byJob.get('gates / record')?.minutes, 2);
  assert.equal(byJob.get('gates / record')?.jobs, 2);
  assert.equal(r.rerunMinutes, 1);
  assert.deepEqual(
    toSaved(jobs, KNOWN).map((s) => [s.job, s.attempt]),
    [
      ['evaluate', 1],
      ['record', 1],
      ['record', 2],
    ],
  );
});

test('단가: 확인한 라벨 하나뿐일 때만 금액을 낸다', () => {
  assert.deepEqual(runnerRate(['ubuntu-latest']), { kind: 'priced', usdPerMinute: 0.006 });
  assert.equal(runnerRate(['ubuntu-24.04']).kind, 'priced');
  assert.equal(runnerRate(['ubuntu-22.04']).kind, 'priced');
  assert.deepEqual(runnerRate(['macos-latest']), { kind: 'unknown', usdPerMinute: 0 });
  assert.equal(runnerRate(['ubuntu-latest', 'gpu']).kind, 'unknown');
  assert.equal(runnerRate([]).kind, 'unknown');
  assert.deepEqual(runnerRate(['self-hosted', 'linux']), { kind: 'self-hosted', usdPerMinute: 0 });
});

test('단가: 모르는 러너와 self-hosted는 금액에 들지 않고 분이 따로 나온다', () => {
  const r = cost([
    job({ seconds: 61 }),
    job({ seconds: 130, labels: ['macos-latest'] }),
    job({ seconds: 200, labels: ['self-hosted'] }),
  ]);
  assert.equal(r.minutes, 2);
  assert.equal(r.usd, 0.012);
  assert.equal(r.unknownMinutes, 3);
  assert.equal(r.selfHostedMinutes, 4);
  assert.equal(r.ranJobs, 3);
});

test('단가: arm64 2코어와 1코어 러너의 단가를 안다', () => {
  assert.deepEqual(runnerRate(['ubuntu-24.04-arm']), { kind: 'priced', usdPerMinute: 0.005 });
  assert.deepEqual(runnerRate(['ubuntu-slim']), { kind: 'priced', usdPerMinute: 0.002 });
  // 확인한 라벨 하나뿐일 때만이다. 쓰기로 하지 않은 arm64 라벨은 단가표에 없다
  assert.equal(runnerRate(['ubuntu-24.04-arm', 'gpu']).kind, 'unknown');
  assert.equal(runnerRate(['ubuntu-slim', 'gpu']).kind, 'unknown');
  assert.equal(runnerRate(['ubuntu-22.04-arm']).kind, 'unknown');
  // 지금까지 알던 라벨은 그대로다
  for (const l of ['ubuntu-latest', 'ubuntu-24.04', 'ubuntu-22.04'])
    assert.deepEqual(runnerRate([l]), { kind: 'priced', usdPerMinute: 0.006 }, l);
});

/** 러너가 섞인 입력: x64 5분, arm64 4분, 1코어 5분, 모르는 러너 5분, self-hosted 6분. 모두 PR 7에 이어진다 */
function runnerMix(): JobRecord[] {
  return [
    job({ seconds: 300 }),
    job({ seconds: 240, labels: ['ubuntu-24.04-arm'] }),
    job({ seconds: 300, labels: ['ubuntu-slim'] }),
    job({ seconds: 300, labels: ['macos-latest'] }),
    job({ seconds: 360, labels: ['self-hosted'] }),
  ];
}
/** 줄의 금액을 밀리달러 정수로 되돌려 더한다(달러로 나눈 값끼리 더하면 부동소수점 오차가 난다) */
const milliOf = (list: CostRow[]) => list.reduce((n, x) => n + Math.round(x.usd * 1000), 0);
const sumOf = (list: CostRow[], key: 'jobs' | 'minutes') => list.reduce((n, x) => n + x[key], 0);

test('단가: 러너가 섞이면 job마다 그 러너의 단가를 곱해 더한다', () => {
  const r = cost(runnerMix());
  assert.equal(r.days, 2);
  assert.equal(r.ranJobs, 5);
  assert.equal(r.minutes, 14);
  // 5분 × 6 + 4분 × 5 + 5분 × 2 = 60밀리달러
  assert.equal(r.usdMilli, 60);
  assert.equal(r.usd, 0.06);
  assert.equal(r.unknownMinutes, 5);
  assert.equal(r.selfHostedMinutes, 6);
  assert.equal(r.prs, 1);
  assert.equal(r.perPrUsd, 0.06);
  // 60밀리달러 ÷ 2일 × 30일
  assert.equal(r.monthlyUsd, 0.9);
});

test('러너별: 러너마다 돈 job, 청구 분, 금액을 낸다', () => {
  const r = cost(runnerMix());
  // 청구 분 내림차순, 같으면 이름 오름차순. 단가를 모르는 러너와 self-hosted는 청구 분과 금액이 0이다
  assert.deepEqual(r.byRunner, [
    { name: 'ubuntu-latest', jobs: 1, minutes: 5, usd: 0.03 },
    { name: 'ubuntu-slim', jobs: 1, minutes: 5, usd: 0.01 },
    { name: 'ubuntu-24.04-arm', jobs: 1, minutes: 4, usd: 0.02 },
    { name: OTHER, jobs: 1, minutes: 0, usd: 0 },
    { name: 'self-hosted', jobs: 1, minutes: 0, usd: 0 },
  ]);
  assert.equal(sumOf(r.byRunner, 'jobs'), r.ranJobs);
  assert.equal(sumOf(r.byRunner, 'minutes'), r.minutes);
  assert.equal(milliOf(r.byRunner), r.usdMilli);
  // 돌지 않은 job은 들지 않는다
  const idle = cost([...runnerMix(), job({ conclusion: 'skipped', labels: ['ubuntu-slim'] })]);
  assert.deepEqual(idle.byRunner, r.byRunner);
  // 라벨이 여럿이면 단가를 모르는 러너다. self-hosted가 들어 있으면 self-hosted다
  const many = cost([
    job({ seconds: 61, labels: ['ubuntu-slim', 'gpu'] }),
    job({ seconds: 61, labels: ['ubuntu-22.04-arm'] }),
    job({ seconds: 61, labels: ['self-hosted', 'ubuntu-slim'] }),
    job({ seconds: 61, labels: [] }),
  ]);
  assert.deepEqual(many.byRunner, [
    { name: OTHER, jobs: 3, minutes: 0, usd: 0 },
    { name: 'self-hosted', jobs: 1, minutes: 0, usd: 0 },
  ]);
  assert.equal(many.unknownMinutes, 6);
  assert.equal(many.selfHostedMinutes, 2);
  // 한 러너만 쓴 기간은 한 줄이고 전체와 같다
  const one = cost([job({ seconds: 61 }), job({ seconds: 30 })]);
  assert.deepEqual(one.byRunner, [{ name: 'ubuntu-latest', jobs: 2, minutes: 3, usd: 0.018 }]);
  assert.deepEqual(cost([]).byRunner, []);
});

test('러너별: 줄의 금액은 밀리달러 정수로 더해야 전체와 같다', () => {
  // arm64 20분 $0.10 + 1코어 100분 $0.20. 달러 숫자를 그대로 더하면 0.30000000000000004다
  const r = cost([
    job({ seconds: 1200, labels: ['ubuntu-24.04-arm'] }),
    job({ seconds: 6000, labels: ['ubuntu-slim'] }),
  ]);
  assert.equal(r.usdMilli, 300);
  assert.deepEqual(r.byRunner, [
    { name: 'ubuntu-slim', jobs: 1, minutes: 100, usd: 0.2 },
    { name: 'ubuntu-24.04-arm', jobs: 1, minutes: 20, usd: 0.1 },
  ]);
  assert.equal(milliOf(r.byRunner), 300);
  assert.equal(sumOf(r.byRunner, 'minutes'), r.minutes);
});

/** 렌더에서 `**title**`로 시작하는 줄 다음부터 다음 `**`로 시작하는 줄 앞까지의 줄 */
function sectionOf(text: string, title: string): string[] {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => l.startsWith(`**${title}**`));
  assert.ok(from >= 0, `"${title}" 구간이 없다`);
  const rest = lines.slice(from + 1);
  const to = rest.findIndex((l) => l.startsWith('**'));
  return to < 0 ? rest : rest.slice(0, to);
}
const cellsOf = (line: string) =>
  line
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());

test('렌더: 러너별 구간에 러너마다 한 행이 있고 워크플로별 표보다 앞이다', () => {
  const text = render(runnerMix());
  const tableLines = sectionOf(text, '러너별').filter((l) => l.startsWith('|'));
  assert.deepEqual(cellsOf(tableLines[0]), ['러너', '돈 job', '청구 분', '금액', '비율']);
  // 머리 줄과 구분 줄을 뺀 자료 행이 다섯이다: 러너, 돈 job, 청구 분, 표시 금액
  assert.deepEqual(
    tableLines.slice(2).map((l) => cellsOf(l).slice(0, 4)),
    [
      ['ubuntu-latest', '1', '5', '$0.03'],
      ['ubuntu-slim', '1', '5', '$0.01'],
      ['ubuntu-24.04-arm', '1', '4', '$0.02'],
      [OTHER, '1', '0', '$0.00'],
      ['self-hosted', '1', '0', '$0.00'],
    ],
  );
  const lines = text.split('\n');
  const at = (title: string) => lines.findIndex((l) => l.startsWith(`**${title}**`));
  assert.ok(at('러너별') >= 0 && at('러너별') < at('워크플로별'));
  // 다른 구간에는 러너의 행이 없다
  assert.equal(lines.filter((l) => l.startsWith('| ubuntu-slim')).length, 1);
  // 단가 안내 문장 한 줄에 세 단가가 모두 있다
  const notes = lines.filter((l) => l.includes('$0.006'));
  assert.equal(notes.length, 1);
  assert.ok(notes[0].includes('$0.005') && notes[0].includes('$0.002'), notes[0]);
});

test('올림으로 붙은 분, 1분 미만 job, 30일 환산', () => {
  // 30초 + 90초 = 실제 2분, 청구 1 + 2 = 3분. 기간 2일
  const r = cost([job({ seconds: 30 }), job({ seconds: 90 })]);
  assert.equal(r.days, 2);
  assert.equal(r.minutes, 3);
  assert.equal(r.actualSeconds, 120);
  assert.equal(r.roundingMinutes, 1);
  assert.equal(r.subMinuteJobs, 1);
  assert.equal(r.subMinuteMinutes, 1);
  assert.equal(r.monthlyMinutes, 45);
  assert.equal(r.monthlyUsd, 0.27);
});

test('PR head 하나당 평균: 분자와 분모가 head가 있는 job이다', () => {
  const linked = [
    job({ seconds: 61, head: SHA_A }),
    job({ seconds: 61, head: SHA_B, pr: 8 }),
    job({ seconds: 61, head: SHA_B, pr: 8 }),
  ];
  const base = cost(linked);
  assert.equal(base.heads, 2);
  assert.equal(base.headMinutes, 6);
  assert.equal(base.perHead, 3);
  // PR 밖 실행과 PR을 찾지 못한 실행이 있어도 값이 변하지 않는다
  const mixed = cost([
    ...linked,
    job({ seconds: 600, pr: null, head: null, offPr: true, event: 'push' }),
    job({ seconds: 600, pr: null, head: null, offPr: false, event: 'workflow_run' }),
  ]);
  assert.equal(mixed.perHead, 3);
  assert.equal(mixed.heads, 2);
  // 같은 head에서 실행이 더 돌면 분모는 그대로이고 분자만 는다
  const again = cost([...linked, job({ seconds: 61, head: SHA_A })]);
  assert.equal(again.heads, 2);
  assert.equal(again.perHead, 4);
  // 같은 커밋을 head로 가진 두 PR: head는 PR과 커밋의 쌍이라 둘이다(커밋으로 세면 하나에 2.0이다)
  const shared = cost([
    job({ seconds: 30, pr: 7, head: SHA_A }),
    job({ seconds: 30, pr: 8, head: SHA_A }),
  ]);
  assert.deepEqual([shared.prs, shared.heads, shared.perHead], [2, 2, 1]);
  assert.equal(cost([job({ pr: null, head: null, offPr: true })]).perHead, null);
});

test('PR head 하나당 금액: head가 있는 job의 금액 ÷ head 수이고 러너 단가를 센다', () => {
  // 같은 2분이 x64(분당 6밀리달러)·arm64(5)·1코어(2) 러너에서 돌았다: 청구 분은 같고 금액만 다르다
  const on = (labels: string[]) => cost([job({ seconds: 61, labels })]);
  const x64 = on(['ubuntu-latest']);
  const arm = on(['ubuntu-24.04-arm']);
  const slim = on(['ubuntu-slim']);
  assert.deepEqual([x64.perHead, arm.perHead, slim.perHead], [2, 2, 2]);
  assert.deepEqual([x64.perHeadUsd, arm.perHeadUsd, slim.perHeadUsd], [0.012, 0.01, 0.004]);
  // PR 밖 실행, PR을 찾지 못한 실행, PR에 이어졌지만 head가 없는 job의 금액은 분자에 들지 않는다
  const linked = [
    job({ seconds: 61, head: SHA_A }),
    job({ seconds: 61, head: SHA_B, pr: 8, labels: ['ubuntu-slim'] }),
  ];
  const mixed = cost([
    ...linked,
    job({ seconds: 600, pr: null, head: null, offPr: true, event: 'push' }),
    job({ seconds: 600, pr: null, head: null, offPr: false, event: 'workflow_run' }),
    job({ seconds: 600, pr: 7, head: null }),
  ]);
  // (2분 × 6 + 2분 × 2) ÷ head 2개 = 8밀리달러. PR 7의 head 없는 10분(60밀리달러)은 PR에는 들고 분자에는 없다
  assert.equal(mixed.byPr.find((x) => x.name === '#7')?.minutes, 12);
  assert.equal(mixed.perHeadUsd, 0.008);
  assert.equal(mixed.perHead, 2, '분의 값과 같은 job을 센다');
  assert.equal(mixed.headMilli, 16, '분자는 head가 있는 job의 밀리달러 정수다');
  // 다시 실행한 시도의 금액도 분자에 든다: (12 + 4 + 12) ÷ 2 = 14밀리달러
  const rerun = cost([...linked, job({ seconds: 61, head: SHA_A, attempt: 2 })]);
  assert.equal(rerun.perHeadUsd, 0.014);
  assert.equal(rerun.headMilli, 28);
  // 돌지 않은 job만 있는 head도 분모에 든다: 12 ÷ 2 = 6밀리달러
  const idle = cost([job({ seconds: 61 }), job({ pr: 8, head: SHA_B, conclusion: 'skipped' })]);
  assert.deepEqual([idle.heads, idle.perHeadUsd], [2, 0.006]);
  // head가 없으면 없다
  assert.equal(cost([job({ pr: null, head: null, offPr: true })]).perHeadUsd, null);
  // 보존 기록을 거쳐도 같다
  assert.equal(cost(fromSaved(toSaved(linked, KNOWN))).perHeadUsd, cost(linked).perHeadUsd);
});

test('PR 하나당 평균: PR에 이어진 실행만 센 값과 PR 밖 포함 값의 분모가 같다', () => {
  const linked = [job({ seconds: 61, pr: 7 }), job({ seconds: 61, pr: 8, head: SHA_B })];
  const base = cost(linked);
  assert.equal(base.prs, 2);
  assert.equal(base.perPrLinked, 2);
  assert.equal(base.perPrAll, 2);
  const mixed = cost([
    ...linked,
    job({ seconds: 121, pr: null, head: null, offPr: true }),
    job({ seconds: 61, pr: null, head: null, offPr: false }),
  ]);
  assert.equal(mixed.prs, 2);
  assert.equal(mixed.perPrLinked, 2, 'PR 밖 실행이 있어도 변하지 않는다');
  assert.equal(mixed.perPrAll, 4.5, '전체 9분 ÷ PR 2개');
  assert.equal(mixed.perPrUsd, 0.027, '전체 $0.054 ÷ PR 2개');
  assert.equal(mixed.usdMilli, 54, '밀리달러 정수');
  const none = cost([job({ pr: null, head: null, offPr: true })]);
  assert.equal(none.perPrLinked, null);
  assert.equal(none.perPrAll, null);
  assert.equal(none.perPrUsd, null);
});

test('PR·head 수: 돌지 않은 job만 있는 PR과 head도 분모에 든다', () => {
  // PR 1은 2분을 썼고, PR 2에는 건너뛴 job만 있다: PR도 head도 둘이고 평균은 1.0분이다
  const jobs = [
    job({ seconds: 61, pr: 1, head: SHA_A }),
    job({ pr: 2, head: SHA_B, conclusion: 'skipped' }),
  ];
  const r = cost(jobs);
  assert.deepEqual([r.prs, r.heads], [2, 2]);
  assert.deepEqual([r.perPrLinked, r.perPrAll, r.perHead], [1, 1, 1]);
  assert.equal(r.perPrUsd, 0.006, '전체 $0.012 ÷ PR 2개');
  assert.deepEqual([r.ranJobs, r.idleJobs, r.minutes], [1, 1, 2], '돈 job과 청구 분은 그대로다');
  // PR별 표에도 그 PR이 0분으로 나온다(PR 수와 표의 행 수가 같다)
  assert.deepEqual(
    r.byPr.map((x) => [x.name, x.jobs, x.minutes]),
    [
      ['#1', 1, 2],
      ['#2', 0, 0],
    ],
  );
  // 같은 PR의 다른 head에 돌지 않은 job만 있어도 head로 센다
  const more = cost([...jobs, job({ pr: 1, head: SHA_B, steps: 0 })]);
  assert.deepEqual([more.prs, more.heads, more.perHead], [2, 3, 2 / 3]);
  // 보존 기록을 거쳐도 같다
  assert.deepEqual(cost(fromSaved(toSaved(jobs, KNOWN))), r);
  // PR이 없는 돌지 않은 job은 세지 않는다
  assert.equal(cost([job({ pr: null, head: null, conclusion: 'skipped' })]).prs, 0);
});

test('PR별: pr이 없는 job은 offPr에 따라 두 행으로 나뉜다', () => {
  const r = cost([
    job({ seconds: 61, pr: 7 }),
    job({ seconds: 61, pr: 7 }),
    job({ seconds: 61, pr: 12, head: SHA_B }),
    job({ seconds: 121, pr: null, head: null, offPr: true }),
    job({ seconds: 181, pr: null, head: null, offPr: false }),
  ]);
  assert.deepEqual(
    r.byPr.map((x) => [x.name, x.minutes]),
    [
      ['#7', 4],
      ['#12', 2],
    ],
  );
  assert.equal(r.offPr.minutes, 3);
  assert.equal(r.unlinked.minutes, 4);
  const text = renderCost(r, PERIOD);
  assert.deepEqual(rowOf(text, 'PR 밖(main 등)')?.slice(1, 3), ['1', '3']);
  assert.deepEqual(rowOf(text, 'PR을 찾지 못함')?.slice(1, 3), ['1', '4']);
});

test('날짜별: 기간의 모든 날이 나오고 실행이 만들어진 날에 든다', () => {
  const r = cost([
    job({ seconds: 61, createdAt: '2026-11-17T23:59:59Z' }),
    job({ seconds: 61, createdAt: '2026-11-18T00:00:00Z' }),
    job({ seconds: 61, createdAt: '2026-11-18T10:00:00Z' }),
  ]);
  // 다른 표와 같이 청구 분 내림차순이다
  assert.deepEqual(
    r.byDay.map((x) => [x.name, x.minutes]),
    [
      ['2026-11-18', 4],
      ['2026-11-17', 2],
    ],
  );
  const empty = cost([job({ seconds: 61, createdAt: '2026-11-18T00:00:00Z' })]);
  assert.deepEqual(
    empty.byDay.map((x) => [x.name, x.jobs, x.minutes]),
    [
      ['2026-11-18', 1, 2],
      ['2026-11-17', 0, 0],
    ],
  );
});

test('기록 칸: 일곱 칸의 값과 렌더의 그 행이 같다', () => {
  const jobs = [
    job({ seconds: 61, pr: 7 }),
    job({ seconds: 61, pr: 8, head: SHA_B }),
    job({ seconds: 61, pr: null, head: null, offPr: true }),
  ];
  const r = cost(jobs);
  const cells = recordCells(r, PERIOD);
  // 청구 6분, PR 2개(PR 밖 포함 6 ÷ 2), head 2개(4분 ÷ 2, 24밀리달러 ÷ 2), 6분 × $0.006 ÷ 2일 × 30일
  assert.deepEqual(cells, [
    '2026-11-17~2026-11-18',
    '6',
    '3.0',
    '$0.018',
    '2.0',
    '$0.012',
    '$0.54',
  ]);
  const text = renderCost(r, PERIOD);
  assert.deepEqual(rowOf(text, cells[0]), cells);
  // "기록 칸" 표의 머리 줄도 일곱 칸이다(요약 표의 첫 행도 "기간"이라 "기록 칸" 뒤에서 찾는다)
  const record = text.slice(text.indexOf('**기록 칸**'));
  assert.deepEqual(rowOf(record, '기간'), [
    '기간',
    '청구 분',
    'PR 하나당 청구 분',
    'PR 하나당 금액',
    'PR head 하나당 청구 분',
    'PR head 하나당 금액',
    '30일 환산 금액',
  ]);
  const none = cost([job({ pr: null, head: null, offPr: true, seconds: 61 })]);
  assert.deepEqual(recordCells(none, PERIOD), [
    '2026-11-17~2026-11-18',
    '2',
    '해당 없음',
    '해당 없음',
    '해당 없음',
    '해당 없음',
    '$0.18',
  ]);
});

test('요약: PR head 하나당 금액이 PR head 하나당 청구 분 바로 다음 행이다', () => {
  const text = render([job({ seconds: 61 }), job({ seconds: 61, labels: ['ubuntu-slim'] })]);
  const lines = text.split('\n');
  const at = (first: string) => lines.findIndex((l) => rowOf(l, first) !== null);
  assert.ok(at('PR head 하나당 청구 분') > 0);
  assert.equal(at('PR head 하나당 금액'), at('PR head 하나당 청구 분') + 1);
  // head 하나, 2분 × 6 + 2분 × 2 = 16밀리달러
  assert.deepEqual(rowOf(text, 'PR head 하나당 금액'), [
    'PR head 하나당 금액',
    '$0.016 (16밀리달러 ÷ head 1개)',
  ]);
  assert.deepEqual(rowOf(text, 'PR 하나당 금액(PR 밖 포함)'), [
    'PR 하나당 금액(PR 밖 포함)',
    '$0.016 (16밀리달러 ÷ PR 1개)',
  ]);
});

test('요약: 판단에 쓰는 두 금액은 분자와 분모를 정수로 함께 내 반올림한 표시값이 같아도 가른다', () => {
  // head(=PR) 10개에 x64 166분(996밀리달러)과 arm64 1분(5밀리달러): 1001밀리달러 ÷ 10 = $0.1001
  const base = Array.from({ length: 10 }, (_, i) =>
    job({ pr: i + 1, head: SHA_A, seconds: (i === 0 ? 13 : 17) * 60 }),
  );
  const before = [...base, job({ pr: 1, head: SHA_A, seconds: 60, labels: ['ubuntu-24.04-arm'] })];
  // 1코어 1분(2밀리달러)이 더 돌았다: 1003밀리달러 ÷ 10 = $0.1003
  const after = [...before, job({ pr: 1, head: SHA_A, seconds: 60, labels: ['ubuntu-slim'] })];
  const b = cost(before);
  const c = cost(after);
  assert.deepEqual([b.headMilli, b.heads, c.headMilli, c.heads], [1001, 10, 1003, 10]);
  const shown = (jobs: JobRecord[], first: string) => rowOf(render(jobs), first)?.[1];
  // 기록 칸의 표시값은 둘 다 $0.100이다
  assert.equal(recordCells(b, PERIOD)[5], '$0.100');
  assert.equal(recordCells(c, PERIOD)[5], '$0.100');
  assert.equal(shown(before, 'PR head 하나당 금액'), '$0.100 (1001밀리달러 ÷ head 10개)');
  assert.equal(shown(after, 'PR head 하나당 금액'), '$0.100 (1003밀리달러 ÷ head 10개)');
  assert.equal(shown(before, 'PR 하나당 금액(PR 밖 포함)'), '$0.100 (1001밀리달러 ÷ PR 10개)');
  assert.equal(shown(after, 'PR 하나당 금액(PR 밖 포함)'), '$0.100 (1003밀리달러 ÷ PR 10개)');
  // 분모가 0이면 견줄 수 없다
  const none = [job({ pr: null, head: null, offPr: true, seconds: 61 })];
  assert.equal(shown(none, 'PR head 하나당 금액'), '해당 없음');
  assert.equal(shown(none, 'PR 하나당 금액(PR 밖 포함)'), '해당 없음');
});

test('렌더: 입력의 순서를 바꿔도 출력이 같다', () => {
  const jobs = [
    job({ workflow: 'gates', job: 'evaluate', seconds: 20 }),
    job({ workflow: 'gates', job: 'record', seconds: 20, pr: 9, head: SHA_B }),
    job({ seconds: 400 }),
    job({ workflow: 'judge-codex', job: 'judge', seconds: 300, pr: null, head: null }),
    job({ conclusion: 'skipped', workflow: 'gates', job: 'selftest' }),
  ];
  const a = render(jobs);
  assert.equal(render([...jobs].reverse()), a);
  assert.equal(render([jobs[2], jobs[0], jobs[4], jobs[1], jobs[3]]), a);
  // 청구 분 내림차순, 같으면 이름 오름차순
  const names = cost(jobs).byJob.map((x) => x.name);
  assert.deepEqual(names, [
    'check / check',
    'judge-codex / judge',
    'gates / evaluate',
    'gates / record',
  ]);
});

test('렌더: 표의 줄마다 표시 폭이 같다(prettier가 다시 맞추지 않는 모양)', () => {
  const text = render([
    job({ seconds: 61 }),
    job({ workflow: 'gates', job: 'evaluate', seconds: 5, pr: null, head: null, offPr: true }),
  ]);
  const wide = (s: string) =>
    [...s].reduce((n, ch) => n + (/[ᄀ-ᅟ⺀-꓏가-힣＀-｠]/.test(ch) ? 2 : 1), 0);
  const blocks = text
    .trimEnd()
    .split('\n\n')
    .filter((b) => b.startsWith('|'));
  assert.ok(blocks.length >= 5, '표가 다섯 개 이상이다');
  for (const b of blocks) {
    const widths = new Set(b.split('\n').map(wide));
    assert.equal(widths.size, 1, `표의 줄 폭이 다르다:\n${b}`);
  }
  assert.ok(!/[ \t]$/m.test(text), '줄 끝 공백이 없다');
  assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'));
});

test('렌더: 허용 목록에 없는 이름은 글자가 무난해도 (기타)로 합쳐진다', () => {
  const jobs = [
    job({ seconds: 61 }),
    // 목록에 없는 워크플로(외부 PR이 더한 파일), 계정 이름처럼 보이는 job
    job({ workflow: 'deploy', job: 'octocat', seconds: 61 }),
    // 아는 워크플로의 모르는 job
    job({ workflow: 'gates', job: 'ignore-rules', seconds: 61 }),
    job({ workflow: 'gates', job: 'evaluate', seconds: 61 }),
  ];
  const text = render(jobs);
  for (const bad of ['deploy', 'octocat', 'ignore-rules']) assert.ok(!text.includes(bad), bad);
  const r = cost(jobs);
  assert.deepEqual(new Map(r.byWorkflow.map((x) => [x.name, x.minutes])).get(OTHER), 2);
  const byJob = new Map(r.byJob.map((x) => [x.name, x.minutes]));
  assert.equal(byJob.get(OTHER), 2);
  assert.equal(byJob.get(`gates / ${OTHER}`), 2);
  assert.equal(byJob.get('gates / evaluate'), 2);
});

test('렌더: 목록에 있어도 글자 조건에 어긋나는 이름은 (기타)다', () => {
  const long = 'a'.repeat(41);
  const known: KnownNames = new Map([
    ['check', new Set(['check', '[x](http://e.test)', 'a\nb', long, 'has space'])],
    ['wf|pipe', new Set(['job'])],
  ]);
  const jobs = [
    job({ job: '[x](http://e.test)', seconds: 61 }),
    job({ job: 'a\nb', seconds: 61 }),
    job({ job: long, seconds: 61 }),
    job({ job: 'has space', seconds: 61 }),
    job({ workflow: 'wf|pipe', job: 'job', seconds: 61 }),
  ];
  const text = render(jobs, known);
  for (const bad of ['http://e.test', 'a\nb', long, 'has space', 'wf|pipe'])
    assert.ok(!text.includes(bad), bad);
  const byJob = new Map(cost(jobs, known).byJob.map((x) => [x.name, x.minutes]));
  assert.equal(byJob.get(`check / ${OTHER}`), 8);
  assert.equal(byJob.get(OTHER), 2);
});

test('knownNamesFrom: 이 리포의 워크플로 파일에서 이름을 읽는다', () => {
  const dir = path.join(HARNESS_ROOT, '.github', 'workflows');
  const files = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((name) => ({ name, text: readFileSync(path.join(dir, name), 'utf8') }));
  const known = knownNamesFrom(files);
  // check job의 `name`은 식이다(ADR-0010). 식의 글자는 이름이 아니다
  assert.deepEqual([...(known.get('check') ?? [])], ['same-tree', 'check']);
  assert.deepEqual([...(known.get('gates') ?? [])].sort(), ['evaluate', 'record', 'selftest']);
  assert.ok(known.get('judge-codex')?.has('judge'));
  assert.ok(!known.has('check.yml'));
});

test('knownNamesFrom: jobs 아래의 키와 name 값만 읽는다', () => {
  const known = knownNamesFrom([
    {
      name: 'build.yaml',
      text: [
        'name: 표시 이름',
        'on:',
        '  push:',
        'env:',
        '  not-a-job:',
        'jobs:',
        '  unit:',
        "    name: 'unit-tests'",
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: step-name',
        '  lint: # 주석',
        '    name: "lint"',
        'other:',
        '  after-jobs:',
      ].join('\n'),
    },
  ]);
  assert.deepEqual([...known.keys()], ['build']);
  assert.deepEqual([...(known.get('build') ?? [])].sort(), ['lint', 'unit', 'unit-tests']);
});

// ---- 보존 기록 ----

/** 돈 job, 돌지 않은 job 세 가지, 목록에 없는 이름, 모르는 라벨, self-hosted, 시도 둘, PR 밖, PR을 찾지 못함, 같은 head의 실행 여럿, 같은 커밋을 head로 가진 두 PR */
function mixedJobs(): JobRecord[] {
  return [
    job({ runId: 11, seconds: 425 }),
    job({ runId: 11, attempt: 2, seconds: 61 }),
    job({ runId: 12, workflow: 'gates', job: 'evaluate', seconds: 21 }),
    job({ runId: 12, workflow: 'gates', job: 'selftest', conclusion: 'skipped' }),
    job({ runId: 12, workflow: 'gates', job: 'record', steps: 0 }),
    job({ runId: 13, workflow: 'gates', job: 'record', startedAt: null }),
    job({ runId: 14, workflow: 'evil-workflow', job: 'evil-job', seconds: 70 }),
    job({ runId: 15, workflow: 'gates', job: 'evil-name', seconds: 70 }),
    job({ runId: 16, labels: ['evil-label'], seconds: 100 }),
    job({ runId: 17, labels: ['self-hosted', 'evil-box'], seconds: 100 }),
    job({ runId: 18, pr: null, head: null, offPr: true, event: 'push', seconds: 400 }),
    job({ runId: 19, workflow: 'judge-codex', job: 'plan', pr: null, head: null, seconds: 15 }),
    job({ runId: 20, pr: 9, head: SHA_B, seconds: 59, createdAt: '2026-11-18T03:00:00Z' }),
    job({ runId: 21, pr: 9, head: SHA_B, seconds: 0, createdAt: '2026-11-18T04:00:00Z' }),
    // PR 7과 PR 9가 커밋 A를 함께 가진다
    job({ runId: 22, pr: 9, head: SHA_A, seconds: 30 }),
  ];
}

test('보존 기록: 보존 기록을 거친 계산이 원래 입력의 계산과 같은 글이다', () => {
  const jobs = mixedJobs();
  const back = fromSaved(toSaved(jobs, KNOWN));
  assert.equal(render(back), render(jobs));
  assert.deepEqual(cost(back), cost(jobs));
  assert.equal(cost(jobs).heads, 3, '(7, A), (9, A), (9, B)');
  // 파일을 거쳐도 같다
  const parsed = parseSaved(formatSaved(toSaved(jobs, KNOWN), PERIOD));
  assert.deepEqual(parsed.period, PERIOD);
  assert.equal(render(fromSaved(parsed.jobs)), render(jobs));
});

test('보존 기록: SHA, 목록에 없는 이름, 모르는 라벨이 파일에 없다', () => {
  const text = formatSaved(toSaved(mixedJobs(), KNOWN), PERIOD);
  for (const bad of [SHA_A, SHA_B, 'evil', 'pull_request', 'success', 'T01:00'])
    assert.ok(!text.includes(bad), bad);
  const saved = toSaved(mixedJobs(), KNOWN);
  assert.deepEqual(
    saved.find((s) => s.run === 14),
    {
      run: 14,
      attempt: 1,
      workflow: OTHER,
      job: OTHER,
      day: '2026-11-17',
      seconds: 70,
      labels: ['ubuntu-latest'],
      pr: 7,
      head: 1,
      offPr: false,
    },
  );
  assert.equal(saved.find((s) => s.run === 15)?.job, OTHER);
  assert.equal(saved.find((s) => s.run === 15)?.workflow, 'gates');
  // 순번은 (PR, 커밋) 쌍마다 하나다: (7, A)=1, (9, A)=2, (9, B)=3
  assert.equal(saved.find((s) => s.run === 22)?.head, 2);
  assert.equal(saved.find((s) => s.run === 20)?.head, 3);
  assert.equal(saved.find((s) => s.run === 18)?.head, null);
  assert.equal(saved.find((s) => s.run === 13)?.seconds, null);
  assert.equal(saved.find((s) => s.run === 21)?.seconds, 0);
});

test('보존 기록: 바꾼 라벨의 단가 분류가 바꾸기 전과 같다', () => {
  for (const labels of [
    ['ubuntu-latest'],
    ['ubuntu-22.04'],
    ['ubuntu-24.04-arm'],
    ['ubuntu-slim'],
    ['ubuntu-22.04-arm'],
    ['macos-latest'],
    ['ubuntu-latest', 'gpu'],
    ['ubuntu-slim', 'gpu'],
    ['self-hosted', 'linux', 'x64'],
    [],
  ]) {
    const [s] = toSaved([job({ labels })], KNOWN);
    assert.deepEqual(runnerRate(s.labels), runnerRate(labels), labels.join(','));
    for (const l of s.labels)
      assert.ok(
        [
          'ubuntu-latest',
          'ubuntu-24.04',
          'ubuntu-22.04',
          'ubuntu-24.04-arm',
          'ubuntu-slim',
          'self-hosted',
          OTHER,
        ].includes(l),
      );
  }
});

test('보존 기록: arm64·1코어 라벨이 그대로 남고 다시 계산한 값이 같다', () => {
  const jobs = [...runnerMix(), job({ seconds: 61, labels: ['ubuntu-22.04-arm'] })];
  const saved = toSaved(jobs, KNOWN);
  assert.deepEqual(
    saved.map((s) => s.labels),
    [
      ['ubuntu-latest'],
      ['ubuntu-24.04-arm'],
      ['ubuntu-slim'],
      [OTHER],
      ['self-hosted'],
      // 단가표에 없는 라벨은 남지 않는다
      [OTHER],
    ],
  );
  const text = formatSaved(saved, PERIOD);
  assert.ok(text.includes('["ubuntu-24.04-arm"]') && text.includes('["ubuntu-slim"]'));
  assert.ok(!text.includes('ubuntu-22.04-arm') && !text.includes('macos-latest'));
  // 파일을 거친 계산이 GitHub에서 읽은 입력의 계산과 같다
  const back = fromSaved(parseSaved(text).jobs);
  assert.deepEqual(cost(back), cost(jobs));
  assert.equal(render(back), render(jobs));
  assert.equal(cost(back).usdMilli, 60);
  assert.equal(cost(back).unknownMinutes, 7);
  // 파일의 줄에 직접 적은 라벨: 단가표의 라벨은 받고 밖의 라벨은 거부한다
  const HEAD =
    '{"version":1,"since":"2026-11-17","until":"2026-11-18","count":1,"columns":["run","attempt","workflow","job","day","seconds","labels","pr","head","offPr"]}';
  const row = (label: string) =>
    `${HEAD}\n[1,1,"check","check","2026-11-17",61,["${label}"],5,1,false]\n`;
  for (const label of ['ubuntu-24.04-arm', 'ubuntu-slim']) {
    const [s] = parseSaved(row(label)).jobs;
    assert.deepEqual(s.labels, [label]);
  }
  assert.throws(
    () => parseSaved(row('ubuntu-22.04-arm')),
    (e: unknown) => e instanceof SourceError && /라벨/.test(e.message),
  );
});

test('보존 기록: 형식은 머리 줄과 job마다 한 줄이고 입력 순서와 무관하다', () => {
  const saved = toSaved(mixedJobs(), KNOWN);
  const text = formatSaved(saved, PERIOD);
  assert.equal(formatSaved([...saved].reverse(), PERIOD), text);
  const lines = text.split('\n');
  assert.equal(lines.pop(), '', '마지막 줄도 줄바꿈으로 끝난다');
  assert.equal(lines.length, saved.length + 1);
  assert.deepEqual(JSON.parse(lines[0]), {
    version: 1,
    since: '2026-11-17',
    until: '2026-11-18',
    count: saved.length,
    columns: [
      'run',
      'attempt',
      'workflow',
      'job',
      'day',
      'seconds',
      'labels',
      'pr',
      'head',
      'offPr',
    ],
  });
  assert.equal(lines[1], '[11,1,"check","check","2026-11-17",425,["ubuntu-latest"],7,1,false]');
  assert.deepEqual(parseSaved(text), { period: PERIOD, jobs: parseSaved(text).jobs });
  assert.deepEqual(new Set(parseSaved(text).jobs.map((j) => JSON.stringify(j))).size, saved.length);
  assert.equal(formatSaved(parseSaved(text).jobs, PERIOD), text);
});

test('보존 기록: 어긋난 파일은 SourceError다', () => {
  const HEAD =
    '{"version":1,"since":"2026-11-17","until":"2026-11-18","count":1,"columns":["run","attempt","workflow","job","day","seconds","labels","pr","head","offPr"]}';
  const ROW = '[1,1,"check","check","2026-11-17",61,["ubuntu-latest"],5,1,false]';
  assert.equal(parseSaved(`${HEAD}\n${ROW}\n`).jobs.length, 1);
  const row = (cells: unknown[]) => `${HEAD}\n${JSON.stringify(cells)}\n`;
  const ok: unknown[] = JSON.parse(ROW);
  const set = (i: number, v: unknown) => ok.map((c, k) => (k === i ? v : c));
  const bad: [string, string][] = [
    ['빈 글', ''],
    ['머리 줄뿐인데 count가 1', `${HEAD}\n`],
    ['version이 다름', `${HEAD.replace('"version":1', '"version":2')}\n${ROW}\n`],
    ['columns가 다름', `${HEAD.replace('"run","attempt"', '"attempt","run"')}\n${ROW}\n`],
    ['줄이 하나 더 있음', `${HEAD}\n${ROW}\n${ROW}\n`],
    ['줄이 빠져 count와 다름', `${HEAD.replace('"count":1', '"count":2')}\n${ROW}\n`],
    [
      'since가 날짜가 아님',
      `${HEAD.replace('2026-11-17","until', '2026-13-01","until')}\n${ROW}\n`,
    ],
    [
      'since가 until보다 뒤',
      `${HEAD.replace('"until":"2026-11-18"', '"until":"2026-11-16"')}\n${ROW}\n`,
    ],
    ['머리 줄이 JSON이 아님', `x\n${ROW}\n`],
    ['줄이 배열이 아님', `${HEAD}\n{"run":1}\n`],
    ['배열 길이가 다름', row(ok.slice(0, 9))],
    ['수 자리에 글자열', row(set(0, '1'))],
    ['run이 0', row(set(0, 0))],
    ['attempt가 소수', row(set(1, 1.5))],
    ['seconds가 음수', row(set(5, -1))],
    ['seconds가 소수', row(set(5, 1.5))],
    ['기간 밖의 날짜', row(set(4, '2026-11-19'))],
    ['날짜 꼴이 아닌 day', row(set(4, '2026-11-17T00:00:00Z'))],
    ['글자 조건에 어긋난 워크플로', row(set(2, 'has space'))],
    ['글자 조건에 어긋난 job', row(set(3, '[x](y)'))],
    ['41자 이름', row(set(3, 'a'.repeat(41)))],
    ['정해 둔 것 밖의 라벨', row(set(6, ['macos-latest']))],
    ['labels가 배열이 아님', row(set(6, 'ubuntu-latest'))],
    ['pr이 null인데 head가 있음', row(set(7, null))],
    ['pr이 있는데 offPr이 참', row(set(9, true))],
    ['offPr이 참·거짓이 아님', row(set(9, 0))],
    ['head가 0', row(set(8, 0))],
    ['끝에 남는 글', `${HEAD}\n${ROW}\n남는 글`],
    ['끝에 빈 줄', `${HEAD}\n${ROW}\n\n`],
    ['마지막 줄바꿈 없음', `${HEAD}\n${ROW}`],
  ];
  for (const [what, text] of bad)
    assert.throws(() => parseSaved(text), SourceError, `통과하면 안 된다: ${what}`);
  // (기타)와 null은 받아들인다
  const fine: SavedJob[] = parseSaved(
    row([2, 3, OTHER, OTHER, '2026-11-18', null, [OTHER, 'self-hosted'], null, null, true]),
  ).jobs;
  assert.equal(fine[0].workflow, OTHER);
});

test('보존 기록: 파일의 이름도 계산에서 허용 목록을 다시 거친다', () => {
  // 손으로 고친 파일에 글자 조건은 맞지만 목록에 없는 이름이 들어 있다
  const text =
    '{"version":1,"since":"2026-11-17","until":"2026-11-18","count":1,"columns":["run","attempt","workflow","job","day","seconds","labels","pr","head","offPr"]}\n' +
    '[1,1,"check","injected-name","2026-11-17",61,["ubuntu-latest"],5,1,false]\n';
  const out = render(fromSaved(parseSaved(text).jobs));
  assert.ok(!out.includes('injected-name'));
  assert.ok(out.includes(`check / ${OTHER}`));
});
