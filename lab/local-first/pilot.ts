// 로컬 우선 검증의 시험을 재고 확인한다(ADR-0010, Issue #333 step5·6). 단계마다 따로 재고 따로 확인한다.
//   node lab/local-first/pilot.ts measure --stage reject --missing <PR> --open <PR> --out <파일>
//   node lab/local-first/pilot.ts measure --stage merged --prs <PR 3개 이상, 쉼표로> --out <파일>
//   node lab/local-first/pilot.ts verify --stage reject|merged <파일>
// measure는 GitHub을 읽기만 하고 손으로 적는 값을 받지 않는다. verify는 네트워크를 쓰지 않고, 파일의 요약을 믿지 않고
// 잰 원자료에서 다시 계산해 견준다. 하나라도 어긋나거나 빠지면 종료 코드 1이다.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { LOCAL_APPROVAL } from '../../scripts/ci/binding.ts';
import type { IssueComment } from '../../scripts/ci/ledger-store.ts';
import { EVIDENCE_REASONS, evidenceFrom } from '../../scripts/ci/local-review.ts';
import { loadConfig } from '../../scripts/lib/config.ts';
import { runSync } from '../../scripts/lib/exec.ts';
import {
  billedMinutes,
  fromSaved,
  knownNamesFrom,
  runnerRate,
  toSaved,
  type JobRecord,
} from '../../scripts/metrics/actions-cost.ts';
import { ghActionsSource } from '../../scripts/metrics/actions-source.ts';
import type { Period } from '../../scripts/metrics/source.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** GitHub Actions App. 필수 체크 `check`의 출처다 */
const ACTIONS_APP_ID = 15368;
/** 수용 기준 6: PR당 금액의 평균이 이보다 크면 안 된다(천분의 1달러) */
const MAX_MILLI = 70;
/**
 * 일이 일어난 뒤 그 실행이 생기기까지의 시간(리뷰는 실측 11~19초)과 `gates` 한 번이 도는 시간보다 넉넉한 값.
 * 이보다 잇달아 일어난 일은 앞 실행을 취소할 수 있다
 */
const GATES_MS = 5 * 60_000;
const CHECK_WORKFLOWS = ['check', 'check-ready'];
const REVIEW_CONTEXTS = ['review/claude', 'review/codex', 'review-ledger'];

export type Stage = 'reject' | 'merged';
export type Role = 'missing' | 'open' | 'merged';

export interface PilotJob {
  run: number;
  attempt: number;
  workflow: string;
  job: string;
  event: string;
  /** 실행이 만들어진 시각 */
  at: string;
  /** PR의 head. 병합 뒤 main에서 돈 job이면 null */
  head: string | null;
  /** 돈 시간(초). 건너뛴 job은 null */
  seconds: number | null;
  labels: string[];
}
export interface PilotPr {
  pr: number;
  role: Role;
  createdAt: string;
  /** 거부 시험은 닫기 전에 잰다. 그때는 null */
  closedAt: string | null;
  mergedAt: string | null;
  draftAtOpen: boolean;
  /** 초안 상태가 바뀐 때 */
  changes: { at: string; draft: boolean }[];
  /** 닫았다가 다시 연 때 */
  reopened: string[];
  /** 제목·본문·base를 바꾼 때. `gates`만 다시 돈다 */
  edited: string[];
  /** 리뷰를 내거나 철회한 때. `gates`가 `workflow_run`으로 다시 돈다 */
  reviewed: string[];
  /** 바꾼 파일 가운데 문서·계획·lab이 아닌 것의 수 */
  codeFiles: number;
  /** 증거에 승인된 계획 판정(G1)이 있는가 */
  planReviewed: boolean;
  /** PR의 head였던 커밋과 head가 된 때. `jobs`와 따로 실행 목록에서 읽어, job이 빠진 head를 드러낸다 */
  heads: { head: string; at: string }[];
  lastHead: string;
  jobs: PilotJob[];
  /** 그 head들에 있는 `check`라는 이름의 체크. 다시 실행한 것도 시도마다 하나씩이다 */
  checks: {
    head: string;
    /** Actions 실행 번호. 다른 App의 것이면 null */
    run: number | null;
    startedAt: string;
    completedAt: string | null;
    conclusion: string | null;
    app: number;
  }[];
  /** 마지막 head의 필수 체크 가운데 커밋 상태인 것. 병합된 PR은 병합할 때의 것이다. `by`는 쓴 계정이다 */
  required: { context: string; state: string; by: string; description: string }[];
}
/**
 * 첫 검증과 재검증의 수. 첫 검증은 준비 완료나 준비된 채의 push가 만든 실행이다(없으면 0).
 * 재검증은 실행을 만든 이벤트로 나누고, 다시 실행한 것은 `rerun`이다
 */
interface Counted {
  first: number;
  again: Record<string, number>;
}
export interface Summary {
  pr: number;
  /** 초안일 때 만들어진 실행의 과금되는 job 수 */
  draftJobs: number;
  /** 비공개 리포였다면 청구됐을 금액. 단가를 모르는 러너가 있으면 null */
  usd: number | null;
  /** 준비 완료 상태에서 PR의 head였던 커밋 */
  heads: { head: string; check: Counted; gates: Counted }[];
}
export interface PilotFile {
  version: 1;
  stage: Stage;
  prs: PilotPr[];
  /**
   * 잰 기간에 돌았지만 어느 PR의 것인지 이을 수 없는 과금되는 job. 병합 직전에 시작해 상태를 남기지 못한 실행이 이렇다.
   * 적게 센 값이 "예산 안"이라는 판단을 만들지 않게 금액에 모두 더한다
   */
  unlinked: PilotJob[];
  summary: Summary[];
}

// ---------- 계산 ----------

const ms = (iso: string) => {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`시각이 아니다: ${String(iso).slice(0, 40)}`);
  return t;
};

const minutes = (j: PilotJob): number =>
  billedMinutes(
    fromSaved([
      {
        run: j.run,
        attempt: j.attempt,
        workflow: j.workflow,
        job: j.job,
        day: j.at.slice(0, 10),
        seconds: j.seconds,
        labels: j.labels,
        pr: null,
        head: null,
        offPr: true,
      },
    ])[0],
  );

function draftAt(p: PilotPr, t: number): boolean {
  let draft = p.draftAtOpen;
  for (const c of p.changes) if (ms(c.at) <= t) draft = c.draft;
  return draft;
}

/** 닫힌 뒤의 수정과 리뷰로 돈 것은 병합을 위한 검증이 아니다(금액에는 넣는다) */
const closedAt = (p: PilotPr): number => (p.closedAt === null ? Infinity : ms(p.closedAt));

interface HeadSpan {
  head: string;
  from: number;
  to: number;
  /** 이 커밋이 head인 동안 처음으로 준비 완료였던 때. 없으면 null */
  readyAt: number | null;
  /** head인 동안 준비 완료로 다시 바꾸거나 닫았다 다시 연 때. `check`와 `gates`가 다시 돈다 */
  restarted: number[];
  /** head인 동안 준비 완료로 바꾼 때 전부. `check`는 check-ready가 돌린다 */
  byReady: number[];
  /** 준비된 채로 push했거나 다시 연 때. `check`는 check.yml이 돌린다 */
  byPush: number[];
  /** 준비된 head의 제목·본문·base를 바꾼 때. `gates`만 다시 돈다 */
  edited: number[];
}
function headSpans(p: PilotPr): HeadSpan[] {
  const sorted = p.heads
    .map((h) => ({ head: h.head, from: ms(h.at) }))
    .sort((a, b) => a.from - b.from);
  return sorted.map(({ head, from }, i) => {
    const to = sorted[i + 1]?.from ?? closedAt(p);
    const within = (times: string[]) => times.map(ms).filter((x) => x >= from && x < to);
    /** 초안일 때의 것은 아무것도 돌리지 않는다 */
    const inReady = (times: string[]) => within(times).filter((x) => !draftAt(p, x));
    const ready = within(p.changes.filter((c) => !c.draft).map((c) => c.at));
    // head가 된 때와 같은 초의 준비 완료는 이 head를 다시 돌린 것이 아니다
    const drafted = draftAt(p, from) || ready[0] === from;
    const reopened = inReady(p.reopened);
    return {
      head,
      from,
      to,
      readyAt: drafted ? (ready[0] ?? null) : from,
      restarted: [...ready.slice(drafted ? 1 : 0), ...reopened],
      byReady: ready,
      byPush: [...(drafted ? [] : [from]), ...reopened],
      edited: inReady(p.edited),
    };
  });
}

/** 준비된 head에서 돈 것만 센다. `causes`는 같은 이벤트로 다시 돌린 때다 */
function count(
  p: PilotPr,
  span: HeadSpan,
  o: { workflows: string[]; job: string; event: string; causes: number[] },
): Counted {
  const ran = p.jobs
    .filter(
      (j) =>
        j.head === span.head &&
        o.workflows.includes(j.workflow) &&
        j.job === o.job &&
        minutes(j) > 0 &&
        !draftAt(p, ms(j.at)) &&
        ms(j.at) < closedAt(p),
    )
    .sort((a, b) => ms(a.at) - ms(b.at) || a.run - b.run || a.attempt - b.attempt);
  // 수정·리뷰·다시 열기로 돈 것이나 다시 실행한 것만 있으면, 첫 실행은 취소됐거나 기록에서 빠진 것이다
  const first = ran.find(
    (j) => j.attempt === 1 && j.event === o.event && !o.causes.some((c) => c <= ms(j.at)),
  );
  const again: Record<string, number> = {};
  for (const j of ran)
    if (j !== first) {
      const why = j.attempt > 1 ? 'rerun' : j.event;
      again[why] = (again[why] ?? 0) + 1;
    }
  return { first: first ? 1 : 0, again };
}

function milliOf(jobs: PilotJob[]): number | null {
  let sum = 0;
  for (const j of jobs) {
    const m = minutes(j);
    if (!m) continue;
    const rate = runnerRate(j.labels);
    if (rate.kind !== 'priced') return null;
    sum += m * Math.round(rate.usdPerMinute * 1000);
  }
  return sum;
}

function summarize(p: PilotPr): Summary {
  const milli = milliOf(p.jobs);
  return {
    pr: p.pr,
    draftJobs: p.jobs.filter((j) => j.head !== null && minutes(j) > 0 && draftAt(p, ms(j.at)))
      .length,
    usd: milli === null ? null : milli / 1000,
    heads: headSpans(p)
      .filter((h) => h.readyAt !== null)
      .map((h) => ({
        head: h.head,
        check: count(p, h, {
          workflows: CHECK_WORKFLOWS,
          job: 'check',
          event: 'pull_request',
          causes: h.restarted,
        }),
        gates: count(p, h, {
          workflows: ['gates'],
          job: 'evaluate',
          event: 'pull_request_target',
          causes: [...h.restarted, ...h.edited],
        }),
      })),
  };
}

export const record = (stage: Stage, prs: PilotPr[], unlinked: PilotJob[] = []): PilotFile => ({
  version: 1,
  stage,
  prs,
  unlinked,
  summary: prs.map(summarize),
});

// ---------- 확인 ----------

type Is = (v: unknown) => boolean;
const isText: Is = (v) => typeof v === 'string';
const isFlag: Is = (v) => typeof v === 'boolean';
const isTime: Is = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isSha: Is = (v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
const whole =
  (min: number): Is =>
  (v) =>
    Number.isSafeInteger(v) && (v as number) >= min;
const orNull =
  (is: Is): Is =>
  (v) =>
    v === null || is(v);
const listOf =
  (is: Is): Is =>
  (v) =>
    Array.isArray(v) && v.every(is);
/** 칸이 모두 있고 꼴이 맞는가. 아니면 그 칸의 이름을 담아 던진다. 빠진 칸은 계산에서 조용히 0이나 거짓이 된다 */
const shape =
  <T>(fields: Record<keyof T, Is>): Is =>
  (v) => {
    for (const [key, is] of Object.entries<Is>(fields))
      if (!is(obj(v)[key])) throw new Error(`${key}가 없거나 꼴이 틀리다`);
    return true;
  };
const isJob = shape<PilotJob>({
  run: whole(1),
  attempt: whole(1),
  workflow: isText,
  job: isText,
  event: isText,
  at: isTime,
  head: orNull(isSha),
  seconds: orNull(whole(0)),
  labels: listOf(isText),
});
const isPr = shape<PilotPr>({
  pr: whole(1),
  role: isText,
  createdAt: isTime,
  closedAt: orNull(isTime),
  mergedAt: orNull(isTime),
  draftAtOpen: isFlag,
  changes: listOf(shape<PilotPr['changes'][number]>({ at: isTime, draft: isFlag })),
  reopened: listOf(isTime),
  edited: listOf(isTime),
  reviewed: listOf(isTime),
  codeFiles: whole(0),
  planReviewed: isFlag,
  heads: listOf(shape<PilotPr['heads'][number]>({ head: isSha, at: isTime })),
  lastHead: isSha,
  jobs: listOf(isJob),
  checks: listOf(
    shape<PilotPr['checks'][number]>({
      head: isSha,
      run: orNull(whole(1)),
      startedAt: isTime,
      completedAt: orNull(isTime),
      conclusion: orNull(isText),
      app: whole(1),
    }),
  ),
  required: listOf(
    shape<PilotPr['required'][number]>({
      context: isText,
      state: isText,
      by: isText,
      description: isText,
    }),
  ),
});

/** 어긋난 점들. 비어 있으면 통과다 */
export function verify(file: unknown, stage: string): string[] {
  try {
    const f = file as PilotFile | null;
    if (f?.version !== 1 || !Array.isArray(f.prs) || !f.prs.length)
      return ['형식: 잰 파일이 아니거나 PR이 없다'];
    if (stage !== 'reject' && stage !== 'merged') return [`단계는 reject나 merged다: ${stage}`];
    if (f.stage !== stage) return [`단계가 다르다: ${stage}를 확인하는데 파일은 ${f.stage}다`];
    f.prs.forEach(isPr);
    if (!listOf(isJob)(f.unlinked)) return ['형식: 이을 수 없는 job의 목록이 없다'];
    const out: string[] = [];
    if (!isDeepStrictEqual(f.summary, f.prs.map(summarize)))
      out.push('요약이 잰 원자료에서 다시 계산한 값과 다르다');
    if (new Set(f.prs.map((p) => p.pr)).size !== f.prs.length) out.push('같은 PR이 두 번 있다');
    const { ci } = loadConfig(ROOT);
    if (!ci.recorderBot) return ['설정 ci.recorderBot이 없어 상태의 출처를 확인할 수 없다'];
    const ctx: Context = {
      bot: ci.recorderBot,
      contexts: ci.requiredChecks.filter((c) => c.source === 'recorder').map((c) => c.context),
    };
    for (const p of f.prs)
      if (
        f.unlinked.some(
          (j) =>
            minutes(j) > 0 &&
            // 초안의 리뷰는 `gates`를 돌리지 않는다. 리뷰로 돈 것이면 다른 PR의 것이다
            !(j.workflow === 'gates' && j.event === 'workflow_run') &&
            ms(j.at) >= ms(p.createdAt) &&
            (p.closedAt === null || ms(j.at) < ms(p.closedAt)) &&
            draftAt(p, ms(j.at)),
        )
      )
        out.push(`#${p.pr}: 초안일 때 어느 PR의 것인지 이을 수 없는 job이 돌았다`);
    return [...out, ...(stage === 'reject' ? verifyReject(f, ctx) : verifyMerged(f, ctx))];
  } catch (e) {
    return [`형식: 읽을 수 없는 값이 있다(${e instanceof Error ? e.message : String(e)})`];
  }
}

interface Context {
  bot: string;
  /** 검증 App이 쓰는 필수 체크 */
  contexts: string[];
}

function verifyReject(f: PilotFile, ctx: Context): string[] {
  const out: string[] = [];
  for (const role of ['missing', 'open'] as const) {
    const n = f.prs.filter((p) => p.role === role).length;
    if (n !== 1) out.push(`${role} PR이 ${n}개다. 하나여야 한다`);
  }
  if (f.prs.length !== 2) out.push(`거부 시험은 PR 2개다. ${f.prs.length}개가 있다`);
  for (const p of f.prs) {
    const bad = (why: string) => out.push(`#${p.pr}(${p.role}): ${why}`);
    if (p.mergedAt !== null) bad('병합됐다');
    recordsAgree(p, bad);
    draftSkipped(p, bad);
    checkPassed(p, bad);
    statusesAsExpected(p, ctx, bad);
  }
  return out;
}

/** 검증 App이 쓴 필수 체크가 모두 있고, 역할마다 기대한 상태인가. 병합된 PR은 모두 성공이다 */
function statusesAsExpected(p: PilotPr, ctx: Context, bad: (why: string) => void): void {
  for (const context of ctx.contexts) {
    const [got, more] = p.required.filter((r) => r.context === context);
    if (!got) bad(`${context} 상태가 없다`);
    else if (more) bad(`${context} 상태가 둘 이상이다`);
    else if (got.by !== ctx.bot) bad(`${context}를 검증 App이 아닌 ${got.by}가 썼다`);
    else {
      const [state, code] =
        p.role === 'missing' && REVIEW_CONTEXTS.includes(context)
          ? ['error', EVIDENCE_REASONS.missing]
          : p.role === 'open' && context === 'review-ledger'
            ? ['failure', EVIDENCE_REASONS.open]
            : ['success', null];
      // 열린 지적이 있는 PR의 review/*는 판정마다 다르다. 여기서 정하지 않는다
      if (p.role === 'open' && context.startsWith('review/')) continue;
      if (got.state !== state || (code !== null && !got.description.startsWith(`${code}: `)))
        bad(
          `${context}가 ${got.state}(${got.description})다. ${state}${code ? `(${code})` : ''}여야 한다`,
        );
    }
  }
}

/** 돈 것 가운데 첫 시도. 다시 실행한 것(2차부터)은 그대로 까닭이라 따로 견주지 않는다 */
const firstTries = (jobs: PilotJob[], workflows: string[], job: string): PilotJob[] =>
  jobs.filter(
    (j) => workflows.includes(j.workflow) && j.job === job && j.attempt === 1 && minutes(j) > 0,
  );
const gatesRuns = (jobs: PilotJob[]) => firstTries(jobs, ['gates'], 'evaluate');

/** 초안에서 검사가 돌지 않았고, 준비 완료로 바꾸기 전에 시작한 `check`가 없는가 */
function draftSkipped(p: PilotPr, bad: (why: string) => void): void {
  const { draftJobs } = summarize(p);
  if (draftJobs) bad(`초안에서 과금되는 job이 ${draftJobs}개 돌았다`);
  if (draftAt(p, Infinity)) bad('잰 때 초안이다. 초안이라는 것만으로도 병합할 수 없다');
  const last = headSpans(p).at(-1);
  if (last?.head !== p.lastHead || !draftAt(p, last.from) || last.readyAt === null)
    return bad('마지막 head가 초안을 거쳐 준비 완료가 되지 않아 초안 생략을 잴 수 없다');
  const ready = last.readyAt;
  if (
    p.checks.some(
      (c) => draftAt(p, ms(c.startedAt)) || (c.head === p.lastHead && ms(c.startedAt) < ready),
    )
  )
    bad('초안일 때 시작한 check가 있다');
}

/** 따로 읽은 기록들이 서로 맞는가. 한쪽에만 있는 것은 다른 쪽에서 빠진 것이다 */
function recordsAgree(p: PilotPr, bad: (why: string) => void): void {
  // 초안과 준비 완료는 번갈아 온다. 어긋나면 사이의 전환이 빠졌다
  if (
    p.changes.some(
      (c, i) =>
        c.draft === (i ? p.changes[i - 1].draft : p.draftAtOpen) ||
        (i > 0 && ms(c.at) < ms(p.changes[i - 1].at)),
    )
  )
    bad('초안 전환의 기록이 번갈아, 때의 순서대로 있지 않다');
  const heads = new Set(p.heads.map((h) => h.head));
  if (p.jobs.some((j) => j.head !== null && !heads.has(j.head)))
    bad('head의 기록에 없는 커밋에서 돈 job이 있다');
  // 같은 실행의 시도마다 체크와 job이 하나씩 있다. 수까지 견줘야 마지막 시도의 체크가 빠진 것을 안다
  const rows = p.checks
    .filter((c) => c.app === ACTIONS_APP_ID)
    .map((c) => `${c.head} ${c.run}`)
    .sort();
  const ran = p.jobs
    .filter((j) => j.head !== null && CHECK_WORKFLOWS.includes(j.workflow) && j.job === 'check')
    .map((j) => `${j.head} ${j.run}`)
    .sort();
  if (!isDeepStrictEqual(rows, ran)) bad('check의 체크와 실행 기록이 서로 맞지 않는다');
}

/**
 * 마지막 head의 `check`가 통과했는가. 병합된 PR은 병합할 때를 본다. 병합한 뒤에 다시 실행한 결과는
 * 이미 한 병합을 바꾸지 않는다(금액에는 넣는다)
 */
function checkPassed(p: PilotPr, bad: (why: string) => void): void {
  const until = p.mergedAt === null ? Infinity : ms(p.mergedAt);
  const mine = p.checks.filter(
    (c) => c.head === p.lastHead && c.app === ACTIONS_APP_ID && ms(c.startedAt) <= until,
  );
  if (mine.some((c) => c.conclusion === 'skipped' || c.conclusion === 'neutral'))
    bad('검사하지 않고 성공으로 치는 check가 있다');
  // GitHub은 워크플로마다 가장 최근 것을 본다. 앞서 성공했어도 다시 실행해 실패했으면 막힌 PR이다
  const latest = new Map<string | undefined, (typeof mine)[number]>();
  for (const c of [...mine].sort((a, b) => ms(a.startedAt) - ms(b.startedAt)))
    latest.set(p.jobs.find((j) => j.run === c.run)?.workflow, c);
  if (latest.has(undefined)) bad('어느 실행의 것인지 모르는 check가 있다');
  if (!latest.size) bad('마지막 head에서 돈 check(GitHub Actions)가 없다');
  for (const c of latest.values())
    if (c.conclusion !== 'success')
      bad(`마지막 check가 통과하지 않았다(${c.conclusion ?? '도는 중'})`);
    else if (c.completedAt === null || ms(c.completedAt) < ms(c.startedAt))
      bad('통과한 check의 완료 시각이 없거나 시작보다 앞선다');
    else if (ms(c.completedAt) > until) bad('병합할 때 check가 아직 끝나지 않았다');
}

/** 그 까닭으로 돈 실행일 수 있는가. 실행은 까닭보다 늦게, 그러나 곧 생긴다 */
const follows = (run: number, cause: number) => run >= cause && run - cause < GATES_MS;
const inOrder = (times: number[]) => [...times].sort((a, b) => a - b);

/** 한 일로 돈 실행이 둘이거나 아무 일 없이 돈 실행의 수 */
function extraRuns(causes: number[], runs: number[]): number {
  const left = inOrder(causes);
  return inOrder(runs).filter((run) => {
    const i = left.findIndex((cause) => follows(run, cause));
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  }).length;
}

/** 검증을 돌린 일. 같은 취소 그룹(`group`)의 실행끼리만 뒤의 것이 앞의 것을 취소한다 */
interface Cause {
  at: number;
  group: string;
}
/** 한 PR에서 한 이벤트로 돈 것 */
interface Ran {
  pr: number;
  /** 제 실행이 있어야 하는 일 */
  needed: number[];
  /** 실행이 없어도 되는 일(취소됐을 수 있거나, 닫힌 뒤의 것) */
  others: number[];
  runs: number[];
  lost: (at: number) => void;
}

/**
 * 제 실행이 있다고 할 수 없는 `needed`마다 `lost`를 부른다. `unlinked`는 어느 PR의 것인지 모르는 실행이다.
 * 일마다 실행 하나씩, 되도록 많이 잇는다(이분 매칭). 이을 수 있는 수는 차례를 타지 않으므로 PR이나 실행이 적힌
 * 순서도 타지 않는다. 일마다 나머지 `needed`와 더 뒤에 일어난 `others`를(다른 PR의 것도) 먼저 잇고, 그러고도 이 일을
 * 더 이을 수 있어야 한다. 아니면 그 실행들은 이 일이 없어도 설명되는 것이라, 이 일의 실행이 빠졌을 수 있다
 */
function matchRuns(all: Ran[], unlinked: number[]): void {
  const runs = [
    ...all.flatMap((r) => r.runs.map((at) => ({ at, pr: r.pr }))),
    ...unlinked.map((at) => ({ at, pr: null })),
  ];
  /** 그 일로 돈 것일 수 있는 실행의 번호들 */
  const choices = (pr: number, at: number) =>
    runs.flatMap((run, i) =>
      (run.pr === null || run.pr === pr) && follows(run.at, at) ? [i] : [],
    );
  const needed = all.flatMap((r) =>
    inOrder(r.needed).map((at) => ({ at, r, can: choices(r.pr, at) })),
  );
  for (const mine of needed) {
    /** 실행마다 이은 일(그 일의 `choices`) */
    const used = new Map<number, number[]>();
    const link = (can: number[], seen = new Set<number>()): boolean =>
      can.some((run) => {
        if (seen.has(run)) return false;
        seen.add(run);
        const before = used.get(run);
        if (before && !link(before, seen)) return false;
        used.set(run, can);
        return true;
      });
    for (const c of needed) if (c !== mine) link(c.can);
    for (const r of all) for (const at of r.others) if (at > mine.at) link(choices(r.pr, at));
    if (!link(mine.can)) mine.r.lost(mine.at);
  }
}

const notFound = (name: string, event: string, at: number) =>
  `${name}가 돌 때(${new Date(at).toISOString().replace('.000Z', 'Z')})의 실행이 기록에 없다(${event})`;

/**
 * `check`와 `gates`가 돈 것이 PR에 일어난 일과 맞는가. 실행은 일보다 늦게 생겨서 그 사이에 push하면 다른 head의
 * 것이 되므로, head가 아니라 때로 잇는다. 리뷰로 돈 `gates`는 상태를 남기지 못하면 이을 수 없는 job이 되므로,
 * 모든 PR의 것을 모아 한 번에 잇게 돌려준다
 */
function runsAgree(p: PilotPr, bad: (why: string) => void): Ran[] {
  const live = (t: number) => t < closedAt(p) && !draftAt(p, t);
  const spans = headSpans(p);
  const headAt = (t: number) => spans.findLast((h) => h.from <= t)?.head ?? '';
  const inGroup = (times: number[], group = ''): Cause[] => times.map((at) => ({ at, group }));
  const byPush = spans.flatMap((h) => h.byPush);
  const byReady = spans.flatMap((h) => h.byReady);
  /** 초안일 때의 것은 아무것도 돌리지 않는다. 닫힌 뒤의 것은 돌린다 */
  const ready = (times: string[]) => times.map(ms).filter((t) => !draftAt(p, t));
  // 워크플로마다 받는 이벤트와 취소 그룹이 다르다(.github/workflows의 `on`과 `concurrency`)
  const why: Record<string, Record<string, Cause[]>> = {
    check: { pull_request: inGroup(byPush) },
    'check-ready': { pull_request: inGroup(byReady) },
    gates: {
      pull_request_target: inGroup([...byPush, ...byReady, ...ready(p.edited)]),
      // 리뷰로 돈 것의 그룹은 리뷰한 때의 head다
      workflow_run: ready(p.reviewed).map((at) => ({ at, group: headAt(at) })),
    },
  };
  const reviews: Ran[] = [];
  for (const [name, events] of Object.entries(why)) {
    const ran = name === 'gates' ? gatesRuns(p.jobs) : firstTries(p.jobs, [name], 'check');
    for (const event of new Set([...Object.keys(events), ...ran.map((j) => j.event)])) {
      const causes = [...(events[event] ?? [])].sort((a, b) => a.at - b.at);
      const runs = ran.filter((j) => j.event === event).map((j) => ms(j.at));
      const before = causes.filter((c) => live(c.at));
      // 초안에서 돈 것은 따로 세고, 닫힌 뒤와 main에서 돈 것은 세지 않는다.
      // 그래도 일의 실행으로는 인정한다. 닫히기 직전의 일로 돈 것은 닫힌 뒤에 생길 수 있다
      const extra = extraRuns(
        before.map((c) => c.at),
        runs.filter(live),
      );
      if (extra) bad(`${name}가 까닭 없이 ${extra}번 더 돌았다(${event})`);
      // 잇단 일은 같은 그룹의 앞 실행을 취소할 수 있어 마지막 것의 실행만 있으면 된다
      const needed = before.filter(
        (c, i) => !before.slice(i + 1).some((n) => n.group === c.group && n.at - c.at < GATES_MS),
      );
      const all: Ran = {
        pr: p.pr,
        needed: needed.map((c) => c.at),
        others: causes.filter((c) => !needed.includes(c)).map((c) => c.at),
        runs,
        lost: (at) => bad(notFound(name, event, at)),
      };
      if (event === 'workflow_run') reviews.push(all);
      else matchRuns([all], []);
    }
  }
  return reviews;
}

function verifyMerged(f: PilotFile, ctx: Context): string[] {
  const out: string[] = [];
  if (f.prs.length < 3) out.push(`병합한 PR이 ${f.prs.length}개다. 3개 이상이어야 한다`);
  if (!f.prs.some((p) => p.codeFiles > 0)) out.push('코드를 바꾼 PR이 없다');
  if (!f.prs.some((p) => p.planReviewed)) out.push('계획 검증(G1)을 거친 PR이 없다');
  let sum: number | null = milliOf(f.unlinked);
  if (sum === null) out.push('PR에 이을 수 없는 job의 단가를 모른다');
  const reviews: Ran[] = [];
  for (const p of f.prs) {
    const bad = (why: string) => out.push(`#${p.pr}: ${why}`);
    if (p.role !== 'merged' || p.mergedAt === null || p.closedAt === null) bad('병합되지 않았다');
    recordsAgree(p, bad);
    checkPassed(p, bad);
    statusesAsExpected(p, ctx, bad);
    reviews.push(...runsAgree(p, bad));
    if (!p.jobs.some((j) => j.head === null && minutes(j) > 0))
      bad('병합 뒤 main에서 돈 job의 기록이 없다');
    if (
      !p.required.some(
        (r) =>
          r.context.startsWith('review/') &&
          r.by === ctx.bot &&
          r.state === 'success' &&
          r.description.startsWith(LOCAL_APPROVAL),
      )
    )
      bad('로컬 판정으로 승인된 PR이 아니다');
    const s = summarize(p);
    if (s.draftJobs) bad(`초안에서 과금되는 job이 ${s.draftJobs}개 돌았다`);
    if (s.heads.at(-1)?.head !== p.lastHead) bad('마지막 head의 실행 기록이 없다');
    for (const h of s.heads) {
      const at = h.head.slice(0, 7);
      if (h.check.first !== 1) bad(`${at}: check가 돌지 않았다`);
      if (h.gates.first !== 1) bad(`${at}: gates가 돌지 않았다`);
    }
    const milli = milliOf(p.jobs);
    if (milli === null) bad('단가를 모르는 러너에서 돈 job이 있다');
    sum = sum === null || milli === null ? null : sum + milli;
  }
  const unlinked = gatesRuns(f.unlinked).filter((j) => j.event === 'workflow_run');
  matchRuns(
    reviews,
    unlinked.map((j) => ms(j.at)),
  );
  if (sum !== null && sum > MAX_MILLI * f.prs.length)
    out.push(
      `PR당 금액의 평균이 $${(sum / f.prs.length / 1000).toFixed(4)}다. $0.07 이하여야 한다`,
    );
  return out;
}

// ---------- 재기 ----------

export interface PilotGitHub {
  /** `repos/<리포>/` 아래 경로의 항목 전부. 하나짜리 응답이면 항목이 하나다 */
  list(path: string): unknown[];
  /** PR 본문의 수정 기록(때). 처음 쓴 것도 들어 있다. REST에는 없다 */
  bodyEdits(pr: number): string[];
  jobs(period: Period): JobRecord[];
}

const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('응답 항목이 객체가 아니다');
  return v as Record<string, unknown>;
};
const text = (v: unknown, what: string): string => {
  if (typeof v !== 'string') throw new Error(`${what}가 글이 아니다`);
  return v;
};
/** 문서·계획·lab. 그 밖의 파일을 바꾼 PR이 코드 변경이다 */
const isCode = (f: string) => !/^(docs|lab)\//.test(f) && !f.endsWith('.md');
/** 병합 뒤 main의 실행이 자정을 넘겨 만들어질 수 있다 */
const AFTER_MERGE_MS = 10 * 60_000;

export function measure(o: {
  root: string;
  stage: Stage;
  prs: { pr: number; role: Role }[];
  gh: PilotGitHub;
  now?: number;
}): PilotFile {
  const { gh, now = Date.now() } = o;
  const cfg = loadConfig(o.root);
  const authors = [cfg.github.bot, cfg.github.owner];
  const contexts = cfg.ci.requiredChecks
    .filter((c) => c.source === 'recorder')
    .map((c) => c.context);
  const dir = path.join(o.root, '.github', 'workflows');
  const known = knownNamesFrom(
    readdirSync(dir)
      .filter((f) => /\.ya?ml$/.test(f))
      .map((name) => ({ name, text: readFileSync(path.join(dir, name), 'utf8') })),
  );

  const pulls = o.prs.map(({ pr, role }) => {
    const v = obj(gh.list(`pulls/${pr}`)[0]);
    const closedAt = v.closed_at === null ? null : text(v.closed_at, 'closed_at');
    if (o.stage === 'merged' && closedAt === null)
      throw new Error(`PR #${pr}이 아직 닫히지 않았다`);
    const mergedAt = v.merged_at === null ? null : text(v.merged_at, 'merged_at');
    // main의 실행은 job보다 먼저 읽는다. 끝난 것을 확인한 뒤에 읽은 job 목록에는 빠진 것이 없다
    const mainRuns =
      mergedAt === null
        ? []
        : gh
            .list(
              `actions/runs?head_sha=${text(v.merge_commit_sha, 'merge_commit_sha')}&event=push`,
            )
            .map(obj);
    return {
      pr,
      role,
      v,
      createdAt: text(v.created_at, 'created_at'),
      closedAt,
      mergedAt,
      mainRuns,
    };
  });
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const from = Math.min(...pulls.map((p) => ms(p.createdAt)));
  const to = Math.max(
    ...pulls.map((p) => (p.closedAt === null ? now : ms(p.closedAt) + AFTER_MERGE_MS)),
  );
  const all = gh.jobs({ since: day(from), until: day(Math.min(to, now)) });
  for (const { pr, mergedAt, mainRuns } of pulls)
    if (
      mergedAt !== null &&
      (!mainRuns.length ||
        mainRuns.some((r) => r.status !== 'completed' || !all.some((j) => j.runId === r.id)))
    )
      throw new Error(
        `PR #${pr}의 병합 커밋에서 돈 main의 실행이 아직 다 보이지 않는다. 잠시 뒤 다시 재라`,
      );
  const inSpan = all.filter((j) => ms(j.createdAt) >= from && ms(j.createdAt) <= to);
  const running = inSpan.filter((j) => j.conclusion === null);
  if (running.length)
    throw new Error(
      `아직 도는 job이 있다: ${[...new Set(running.map((j) => j.runId))].join(', ')}. 끝난 뒤 다시 재라`,
    );

  /** 이름과 라벨을 거르고 초로 바꾼다 */
  const toJobs = (list: JobRecord[]): PilotJob[] => {
    const saved = toSaved(list, known);
    return list
      .map((j, i) => ({
        run: j.runId,
        attempt: j.attempt,
        workflow: saved[i].workflow,
        job: saved[i].job,
        event: j.event,
        at: j.createdAt,
        head: j.pr === null ? null : j.head,
        seconds: saved[i].seconds,
        labels: saved[i].labels,
      }))
      .sort((a, b) => a.run - b.run || a.attempt - b.attempt);
  };

  const prs = pulls.map(({ pr, role, v, createdAt, closedAt, mergedAt, mainRuns }): PilotPr => {
    const lastHead = text(obj(v.head).sha, 'head.sha');
    const events = gh.list(`issues/${pr}/timeline`).map(obj);
    const when = (e: Record<string, unknown>) => text(e.created_at, 'created_at');
    const timesOf = (...names: string[]) =>
      events.filter((e) => names.includes(String(e.event))).map(when);
    const changes = events
      .filter((e) => e.event === 'ready_for_review' || e.event === 'convert_to_draft')
      .map((e) => ({ at: when(e), draft: e.event === 'convert_to_draft' }))
      .sort((a, b) => ms(a.at) - ms(b.at));
    // 전환 하나가 빠지면 초안일 때 돈 것을 준비된 때의 것으로 본다
    if (changes.length && changes.at(-1)!.draft !== v.draft)
      throw new Error(`PR #${pr}의 전환 기록이 지금의 초안 상태와 맞지 않는다. 다시 재라`);
    const mine = all.filter(
      (j) => j.pr === pr || (j.offPr && mainRuns.some((r) => r.id === j.runId)),
    );
    const jobs = toJobs(mine);
    // GitHub은 커밋을 250개까지만 준다
    const commits = gh.list(`pulls/${pr}/commits`).map((c) => text(obj(c).sha, 'sha'));
    if (commits.length !== v.commits)
      throw new Error(
        `PR #${pr}의 커밋을 다 읽지 못했다(${String(v.commits)}개 가운데 ${commits.length}개)`,
      );
    const { ref, repo } = obj(v.head);
    const until = closedAt === null ? Infinity : ms(closedAt);
    const heads: PilotPr['heads'] = [];
    const checks: PilotPr['checks'] = [];
    for (const head of new Set([...commits, lastHead, ...jobs.flatMap((j) => j.head ?? [])])) {
      const runs = gh.list(`actions/runs?head_sha=${head}`).map(obj);
      // 같은 커밋이 다른 PR의 head였을 수 있다. 이 PR의 실행은 그 저장소의 그 브랜치에서, PR이 열려 있는 동안 생긴다
      const own = runs.filter((r) => {
        const at = ms(text(r.created_at, 'created_at'));
        return r.head_repo === repo && r.head_branch === ref && at >= ms(createdAt) && at <= until;
      });
      // push마다 실행이 생기므로(건너뛰거나 취소돼도) 그 커밋의 첫 실행이 head가 된 때다
      const [first] = own
        .filter((r) => String(r.event).startsWith('pull_request'))
        .map((r) => text(r.created_at, 'created_at'))
        .sort((a, b) => ms(a) - ms(b));
      if (first) heads.push({ head, at: first });
      else if (head !== lastHead) continue;
      for (const c of gh.list(`commits/${head}/check-runs?check_name=check&filter=all`)) {
        const r = obj(c);
        const id = /\/actions\/runs\/(\d+)\//.exec(String(r.html_url))?.[1];
        const run = id === undefined ? null : Number(id);
        const startedAt = text(r.started_at, 'started_at');
        // 마지막 head에 있는 것은 다른 PR의 것이어도 닫히기 전이면 GitHub이 이 PR의 필수 체크로 센다. 남겨서 어긋나게 한다
        const counted = head === lastHead && ms(startedAt) <= until;
        if (!counted && runs.some((x) => x.id === run && !own.includes(x))) continue;
        checks.push({
          head,
          run,
          startedAt,
          completedAt: r.completed_at === null ? null : text(r.completed_at, 'completed_at'),
          conclusion: r.conclusion === null ? null : text(r.conclusion, 'conclusion'),
          app: Number(obj(r.app).id),
        });
      }
    }
    // 문맥마다 가장 최근 상태(응답은 최신이 먼저다). 병합한 뒤에 쓴 것은 병합을 허락한 것이 아니다
    const statuses = gh
      .list(`commits/${lastHead}/statuses`)
      .map(obj)
      .filter((s) => mergedAt === null || ms(text(s.created_at, 'created_at')) <= ms(mergedAt));
    const required = contexts.flatMap((context) => {
      const s = statuses.find((x) => x.context === context);
      return s
        ? [
            {
              context,
              state: text(s.state, 'state'),
              by: text(obj(s.creator).login, 'creator'),
              description: typeof s.description === 'string' ? s.description : '',
            },
          ]
        : [];
    });
    const evidence = evidenceFrom(gh.list(`issues/${pr}/comments`) as IssueComment[], authors);
    return {
      pr,
      role,
      createdAt,
      closedAt,
      mergedAt,
      draftAtOpen: changes.length ? !changes[0].draft : v.draft === true,
      changes,
      reopened: timesOf('reopened'),
      edited: [
        ...timesOf('renamed', 'base_ref_changed'),
        ...gh.bodyEdits(pr).filter((t) => ms(t) > ms(createdAt)),
      ],
      reviewed: timesOf('reviewed', 'review_dismissed'),
      codeFiles: gh
        .list(`pulls/${pr}/files`)
        .filter((x) => isCode(text(obj(x).filename, 'filename'))).length,
      planReviewed:
        'reviews' in evidence &&
        evidence.reviews.some((r) => r.mode === 'plan' && r.verdict === 'approve'),
      heads,
      lastHead,
      jobs,
      checks,
      required,
    };
  });
  const unlinked = inSpan.filter((j) => j.pr === null && !j.offPr && billedMinutes(j) > 0);
  return record(o.stage, prs, toJobs(unlinked));
}

/** 응답에서 쓸 항목만 한 줄에 JSON 하나로 */
const jqFor = (p: string): string =>
  p.startsWith('actions/runs?')
    ? '.workflow_runs[] | {id, status, event, head_branch, head_repo: .head_repository.full_name, created_at} | tojson'
    : p.includes('/check-runs?')
      ? '.check_runs[] | {html_url, started_at, completed_at, conclusion, app: {id: .app.id}} | tojson'
      : p.endsWith('/timeline')
        ? '.[] | {event, created_at: (.created_at // .submitted_at)} | tojson'
        : p.endsWith('/statuses')
          ? '.[] | {context, state, description, created_at, creator: {login: .creator.login}} | tojson'
          : p.endsWith('/files')
            ? '.[] | {filename} | tojson'
            : p.endsWith('/commits')
              ? '.[] | {sha} | tojson'
              : p.endsWith('/comments')
                ? '.[] | {id, user: {login: .user.login}, body} | tojson'
                : '{created_at, closed_at, merged_at, merge_commit_sha, draft, commits, head: {sha: .head.sha, ref: .head.ref, repo: .head.repo.full_name}} | tojson';

const EDITS_QUERY = `query($owner: String!, $repo: String!, $pr: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $pr) { userContentEdits(first: 100) { totalCount nodes { editedAt } } }
  }
}`;

function realGitHub(): PilotGitHub {
  const source = ghActionsSource({
    cwd: ROOT,
    progress: (line) => process.stderr.write(`${line}\n`),
  });
  return {
    jobs: (period) => source.jobs(period),
    bodyEdits: (pr) => {
      const args = ['-F', 'owner={owner}', '-F', 'repo={repo}', '-F', `pr=${pr}`];
      const r = runSync(
        'gh',
        [
          ...['api', 'graphql', '-f', `query=${EDITS_QUERY}`, ...args],
          ...['--jq', '.data.repository.pullRequest.userContentEdits | tojson'],
        ],
        { cwd: ROOT, timeoutMs: 120_000 },
      );
      if (r.code !== 0) throw new Error(`PR #${pr}의 본문 수정 기록: gh 종료 코드 ${r.code}`);
      const v = JSON.parse(r.stdout) as { totalCount: number; nodes: { editedAt: string }[] };
      if (v.totalCount !== v.nodes.length)
        throw new Error(`PR #${pr}의 본문 수정 기록을 다 읽지 못했다(${v.totalCount}개)`);
      return v.nodes.map((n) => n.editedAt);
    },
    list: (p) => {
      const query = /^pulls\/\d+$/.test(p) ? '' : `${p.includes('?') ? '&' : '?'}per_page=100`;
      const url = `repos/{owner}/{repo}/${p}${query}`;
      const r = runSync('gh', ['api', '--paginate', url, '--jq', jqFor(p)], {
        cwd: ROOT,
        timeoutMs: 120_000,
      });
      if (r.code !== 0) throw new Error(`${p}: gh 종료 코드 ${r.code}`);
      return r.stdout
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as unknown);
    },
  };
}

function main(args: string[]): number {
  const [command, ...rest] = args;
  const { values: v, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      stage: { type: 'string' },
      missing: { type: 'string' },
      open: { type: 'string' },
      prs: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const stage = v.stage ?? '';
  if (command === 'verify' && positionals.length === 1) {
    let file: unknown;
    try {
      file = JSON.parse(readFileSync(positionals[0], 'utf8'));
    } catch {
      file = null;
    }
    const problems = verify(file, stage);
    if (problems.length) {
      process.stderr.write(`pilot verify: 어긋난 점 ${problems.length}건\n`);
      for (const p of problems) process.stderr.write(`- ${p}\n`);
      return 1;
    }
    process.stdout.write(`pilot verify: ${stage} 통과\n`);
    return 0;
  }
  const num = (s: string | undefined) => {
    if (!s || !/^[1-9]\d*$/.test(s)) throw new Error(`PR 번호가 아니다: ${s ?? '(없음)'}`);
    return Number(s);
  };
  if (
    command === 'measure' &&
    !positionals.length &&
    v.out &&
    ['reject', 'merged'].includes(stage)
  ) {
    const prs: { pr: number; role: Role }[] =
      stage === 'reject'
        ? [
            { pr: num(v.missing), role: 'missing' },
            { pr: num(v.open), role: 'open' },
          ]
        : (v.prs ?? '').split(',').map((s) => ({ pr: num(s.trim()), role: 'merged' as const }));
    const f = measure({ root: ROOT, stage: stage as Stage, prs, gh: realGitHub() });
    writeFileSync(v.out, `${JSON.stringify(f, null, 2)}\n`);
    process.stdout.write(`pilot measure: ${v.out}에 PR ${prs.length}개를 적었다\n`);
    return 0;
  }
  process.stderr.write('사용법은 이 파일의 첫 주석에 있다\n');
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`pilot: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  }
}
