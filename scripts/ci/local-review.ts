// 로컬 판정의 증거(ADR-0010): `pre-review`가 작업 PC에서 낸 판정과 원장을 PR 댓글 하나로 남기고, `gates`가 검사해
// `review/claude`·`review/codex`·`review-ledger`와 계획 승인(G1)을 정한다. 설정 `ci.reviewMode`가 `local`일 때만 쓴다.
// 증거는 PR 작성자가 쓰는 값이다. git으로 다시 잴 수 있는 것(patch, 바뀐 파일, 계획 해시, 등급, 프롬프트)과 제작자 승인은
// 적힌 값을 믿지 않고 다시 잰 값(CheckOptions)으로 정한다. 이 파일은 순수 함수만 둔다. 읽고 재는 쪽은 local-evidence.ts다.
import { createHash } from 'node:crypto';
import { oneLine } from './record.ts';
import { LOCAL_APPROVAL, withPatch } from './binding.ts';
import type { IssueComment } from './ledger-store.ts';
import {
  REVIEWERS,
  applyPlanReview,
  applyVerdict,
  cell,
  emptyLedger,
  ledgerStatus,
  newEntryStatus,
  parkFor,
  roundsOf,
  toLedger,
  type Entry,
  type Ledger,
  type PlanReview,
  type Reviewer,
} from './ledger.ts';
import {
  applyLocalAccepts,
  fingerprint,
  needsAccepts,
  sameLogin,
  type LocalAccept,
} from './owner-accept.ts';
import {
  LEDGER_CONTEXT,
  PLAN_HASH_RE,
  SHA_RE,
  cleanDescription,
  type GateResult,
} from './results.ts';
import { verdictStatus, type Verdict } from './verdict.ts';
import {
  EFFORTS,
  MODEL_RE,
  meetsLevel,
  type Effort,
  type ReviewLevel,
} from '../lib/review-level.ts';

/** 판정 하나. 값은 모두 `pre-review`가 적는다 */
export interface LocalReview {
  reviewer: Reviewer;
  /** plan: 계획 폴더만 바꾼 head의 판정(계획 검증). code: 그 밖 */
  mode: 'code' | 'plan';
  /** 원장이 미루는 지적을 뺀 결과(CI의 `review/*`와 같은 규칙) */
  verdict: Verdict['verdict'];
  headSha: string;
  /** 판정한 head의 patch-id. 사람이 보는 값이다. 결속은 gates가 다시 잰 값으로 정한다 */
  patch: string;
  model: string;
  effort: Effort;
  /** CLI의 버전 줄 */
  cli: string;
  /** 검증자에게 준 프롬프트의 sha256 */
  promptHash: string;
  /** 판정한 head의 계획 해시. 계획 폴더가 없으면 ''. 사람이 보는 값이다 */
  planHash: string;
  at: string;
}

/** 로컬 원장 파일과 증거 댓글이 함께 쓰는 형식. 검증자마다 마지막 code 판정과 마지막 plan 판정만 둔다 */
export interface Evidence {
  version: 1;
  reviews: LocalReview[];
  ledger: Ledger;
}

const CLI_MAX = 100;
const REVIEW_KEYS = [
  'reviewer',
  'mode',
  'verdict',
  'headSha',
  'patch',
  'model',
  'effort',
  'cli',
  'promptHash',
  'planHash',
  'at',
];

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const keysAre = (o: object, keys: readonly string[]) =>
  Object.keys(o).length === keys.length && keys.every((k) => k in o);
const matches = (v: unknown, re: RegExp) => typeof v === 'string' && re.test(v);

function validReview(r: unknown): r is LocalReview {
  return (
    isObj(r) &&
    keysAre(r, REVIEW_KEYS) &&
    (REVIEWERS as readonly unknown[]).includes(r.reviewer) &&
    (r.mode === 'code' || r.mode === 'plan') &&
    (r.verdict === 'approve' || r.verdict === 'request_changes') &&
    matches(r.headSha, SHA_RE) &&
    (r.patch === '' || matches(r.patch, SHA_RE)) &&
    matches(r.model, MODEL_RE) &&
    (EFFORTS as readonly unknown[]).includes(r.effort) &&
    typeof r.cli === 'string' &&
    r.cli.length <= CLI_MAX &&
    matches(r.promptHash, PLAN_HASH_RE) &&
    (r.planHash === '' || matches(r.planHash, PLAN_HASH_RE)) &&
    typeof r.at === 'string' &&
    r.at.length <= 40 &&
    !Number.isNaN(Date.parse(r.at))
  );
}

/** 원장이 만들 수 있는 P0의 상태인가: 미루지 않고(동결·범위 밖은 P1뿐이다), 두 검증자가 모두 동의해야 기각된다 */
const possible = (e: Entry) =>
  e.severity !== 'P0' ||
  (e.status !== 'deferred' &&
    (e.status !== 'rejected' || REVIEWERS.every((r) => e.rejectedBy.includes(r))));

/** JSON으로 읽은 값이 증거 형식이면 증거로, 아니면 null */
export function toEvidence(raw: unknown): Evidence | null {
  if (!isObj(raw) || !keysAre(raw, ['version', 'reviews', 'ledger']) || raw.version !== 1)
    return null;
  const { reviews } = raw;
  if (!Array.isArray(reviews) || !reviews.every(validReview)) return null;
  if (new Set(reviews.map((r) => `${r.reviewer}/${r.mode}`)).size !== reviews.length) return null;
  const ledger = toLedger(raw.ledger);
  return ledger?.findings.every(possible) && ledger.rounds.every((r) => r.id)
    ? { version: 1, reviews, ledger }
    : null;
}

/** 등록한 뒤 바뀌지 않는 지적의 값 */
const FIXED_KEYS = ['id', 'reviewer', 'severity', 'file', 'line', 'title', 'round'] as const;

/**
 * to가 from에서 이어진 원장인가(같아도 참). 라운드는 뒤에만 붙고 라운드의 id는 직전 원장과 그 판정의 해시이므로, 앞쪽
 * 라운드가 모두 같으면 같은 판정을 거친 것이다. 앞선 지적은 바뀌지 않는 값 그대로 남아 있어야 한다(손으로 고친 증거에서
 * 열린 지적이 사라지지 않게). 라운드가 같은데 내용이 다르면 이어진 것이 아니다
 */
export function continues(from: Ledger, to: Ledger): boolean {
  const n = from.rounds.length;
  if (n === to.rounds.length) return JSON.stringify(from) === JSON.stringify(to);
  return (
    from.promptBase === to.promptBase &&
    JSON.stringify(from.rounds) === JSON.stringify(to.rounds.slice(0, n)) &&
    from.findings.every((a) => to.findings.some((b) => FIXED_KEYS.every((k) => a[k] === b[k])))
  );
}

export const EVIDENCE_MARKER = '<!-- harness-local-review:v1 -->';
const DATA_RE = /<!-- harness-local-review-data:([A-Za-z0-9+/=]*) -->/g;
/** GitHub 댓글 본문 상한 */
const COMMENT_MAX = 65_536;

const isBlocking = (e: Entry) => e.severity === 'P0' || e.severity === 'P1';
/** 병합을 막는 지적 */
export const openEntries = (l: Ledger) =>
  l.findings.filter((e) => e.status === 'open' && isBlocking(e));
const where = (e: Entry) => (e.line > 0 ? `${e.file}:${e.line}` : e.file) || '(위치 없음)';
/** 제작자가 그대로 붙여 쓰는 승인 줄 */
/** 제작자가 그 지적의 남은 위험을 받아들일 때 다는 댓글 */
export const acceptLine = (e: Entry) => `/harness accept ${e.id} ${fingerprint(e)}`;

/** 증거 댓글 본문. 기계는 끝의 숨은 자료(base64 JSON)만 읽는다. 댓글 상한을 넘으면 예외 */
export function renderEvidence(e: Evidence): string {
  const lines = [
    EVIDENCE_MARKER,
    '## 로컬 판정의 증거',
    '',
    '작업 PC의 `pre-review`가 낸 판정이다. CI가 낸 판정이 아니다(ADR-0010). `gates`가 git과 댓글로 다시 확인해 `review/*`와 `review-ledger`를 정한다. 직접 고치지 않는다.',
    '',
    '| 검증자 | 판정 | 결과 | head | 모델 | CLI | 시각 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...e.reviews.map(
      (r) =>
        `| ${[
          r.reviewer,
          r.mode === 'plan' ? '계획' : '구현',
          r.verdict === 'approve' ? '승인' : '수정 요청',
          `\`${r.headSha.slice(0, 12)}\``,
          `${r.model}/${r.effort}`,
          cell(r.cli) || '—',
          cell(r.at),
        ].join(' | ')} |`,
    ),
    '',
    `원장: ${cell(ledgerStatus(e.ledger).description)}`,
    '',
  ];
  const open = openEntries(e.ledger);
  if (open.length) {
    lines.push(
      '### 열린 차단 지적',
      '',
      '고치지 않고 남은 위험을 받아들이려면 제작자가 그 지적의 승인 줄만 적은 댓글을 단다. 다른 글을 함께 적거나 댓글을 고치면 인정되지 않는다.',
      '',
    );
    for (const x of open)
      lines.push(
        `- ${x.id} · ${x.severity} · ${x.reviewer} · ${cell(where(x))} · ${cell(x.title) || '—'} · 지문 \`${fingerprint(x)}\``,
        '',
        '  ```text',
        `  ${acceptLine(x)}`,
        '  ```',
        '',
      );
  }
  const data = Buffer.from(JSON.stringify(e), 'utf8').toString('base64');
  lines.push(`<!-- harness-local-review-data:${data} -->`);
  const body = lines.join('\n');
  if (body.length > COMMENT_MAX)
    throw new Error(`증거가 ${body.length}자라 댓글 상한(${COMMENT_MAX}자)을 넘는다`);
  return body;
}

/** 댓글 본문의 증거. 숨은 자료가 하나가 아니거나 형식이 다르면 null */
export function parseEvidence(body: string): Evidence | null {
  const found = [...body.matchAll(DATA_RE)];
  if (found.length !== 1) return null;
  try {
    return toEvidence(JSON.parse(Buffer.from(found[0][1], 'base64').toString('utf8')));
  } catch {
    return null;
  }
}

/** 성공이 아닌 상태의 설명은 이 코드로 시작한다. 원인이 다르면 코드도 다르다 */
export const EVIDENCE_REASONS = {
  /** 댓글을 끝까지 읽었고 허용된 작성자의 증거 댓글이 없다 */
  missing: 'evidence-missing',
  /** 댓글을 읽지 못했거나 판정하다 오류가 났다 */
  unreadable: 'evidence-unreadable',
  /** 허용된 작성자의 증거가 형식이 틀리거나 둘 이상이다 */
  invalid: 'evidence-invalid',
  /** 다른 head나 다른 변경의 판정이다 */
  stale: 'evidence-stale',
  /** 필요한 검증자의 판정이 없다 */
  noReview: 'review-missing',
  /** 그 검증자의 마지막 판정이 수정 요청이다 */
  changes: 'review-changes',
  /** 정한 등급보다 낮은 모델이나 강도다 */
  level: 'level-low',
  /** 프롬프트 해시가 다르다 */
  prompt: 'prompt-mismatch',
  /** 원장에 열린 P0·P1이 있다 */
  open: 'open-blocking',
} as const;
export type EvidenceReason = (typeof EVIDENCE_REASONS)[keyof typeof EVIDENCE_REASONS];
interface Problem {
  code: EvidenceReason;
  why: string;
}

const R = EVIDENCE_REASONS;

/** 증거를 읽은 결과. 증거이거나, 쓸 수 없는 이유다 */
export type EvidenceSource = Evidence | Problem;

/**
 * 증거 댓글을 고른다. 허용된 작성자(봇·제작자 계정)의 댓글만 센다. 남이 단 표식 댓글은 건너뛴다: 공개 리포에서 외부인이
 * 댓글로 병합을 막지 못하게 한다
 */
export const evidenceComments = (
  comments: readonly IssueComment[],
  authors: readonly string[],
): IssueComment[] =>
  comments.filter((c) => {
    const login = c?.user?.login;
    return (
      typeof login === 'string' &&
      authors.some((a) => sameLogin(a, login)) &&
      typeof c.body === 'string' &&
      c.body.startsWith(EVIDENCE_MARKER)
    );
  });

/** PR 댓글의 증거. 허용된 작성자의 증거가 둘 이상이면 어느 것인지 정하지 않는다 */
export function evidenceFrom(
  comments: readonly IssueComment[],
  authors: readonly string[],
): EvidenceSource {
  const mine = evidenceComments(comments, authors);
  if (mine.length === 0) return { code: R.missing, why: '로컬 판정의 증거 댓글이 없다' };
  if (mine.length > 1)
    return { code: R.invalid, why: `증거 댓글이 ${mine.length}개다. 하나만 남긴다` };
  return (
    parseEvidence(mine[0].body as string) ?? { code: R.invalid, why: '증거 댓글의 형식이 다르다' }
  );
}

export interface LocalRound {
  verdict: Verdict;
  /** 이 검증자의 직전 판정 이후 바뀐 파일(review-round.ts의 RoundInput). 모르면 null */
  changed: readonly string[] | null;
  outside: readonly string[];
  /** 원장을 새로 만들 때 적을 프롬프트 버전(origin/main의 끝) */
  promptBase: string;
  /** 인정된 제작자 승인 댓글. PR이 없으면 빈 배열 */
  accepts: readonly LocalAccept[];
  /** 검증자가 보고 판정한 원장. 그사이 다른 검증자가 고친 지적에 낸 답은 버린다. 없으면 before의 원장을 본 것이다 */
  seen?: Ledger | null;
  /** 증거에 적을 값. verdict는 이 함수가 정한다 */
  review: Omit<LocalReview, 'verdict'>;
}

/**
 * 판정 하나를 로컬 원장에 반영한다(입력은 바꾸지 않는다). 순서와 규칙은 CI의 기록 job(ledger-store.ts의 recordLedger,
 * harness.ts의 record-review)과 같다. 다른 것은 둘이다: 승인은 지문으로 묶고, 재현 job이 없어 재현 결과는 빈 값이다
 */
export function applyLocalRound(
  before: Evidence | null,
  o: LocalRound,
): { evidence: Evidence; state: 'success' | 'failure'; description: string } {
  const { reviewer, headSha, mode, planHash } = o.review;
  const planOnly = mode === 'plan';
  const start = parkFor(before?.ledger ?? emptyLedger(o.promptBase), planOnly);
  const accepted = applyLocalAccepts(start, o.accepts);
  let ledger = parkFor(accepted.ledger, planOnly);
  // 계획 전용 판정은 범위 밖으로 미루지 않고, 동결 검사에는 나누기 전 목록을 쓴다
  const outside = planOnly ? [] : o.outside;
  // 바뀐 파일을 모르면 지적한 파일이 모두 바뀐 것으로 본다: 상태도 원장도 새 지적을 동결하지 않는다(ci의 원장은 모두 동결한다)
  const changed =
    o.changed === null
      ? [...o.verdict.findings, ...ledger.findings].map((f) => f.file)
      : planOnly
        ? [...o.changed, ...o.outside]
        : o.changed;
  const round = roundsOf(ledger, reviewer) + 1;
  const status = verdictStatus(
    o.verdict,
    planOnly
      ? undefined
      : (f) =>
          newEntryStatus(f, {
            round,
            changed: new Set(changed),
            outside: new Set(outside),
            repro: '',
          }).status === 'deferred',
  );
  // 승인이 철회돼 이번에 다시 열린 지적은 같은 판정으로 닫지 않는다
  const reopened = new Set(accepted.reopened);
  // 판정하는 동안 근거가 바뀐 지적에 낸 답도 쓰지 않는다: 옛 근거를 보고 낸 P0의 기각 동의가 새 근거에 적용되지 않게 한다
  const printOf = (l: Ledger | null, id: string) => {
    const e = l?.findings.find((x) => x.id === id);
    return e && fingerprint(e);
  };
  const seen = o.seen === undefined ? ledger : o.seen;
  const current = (id: string) => printOf(seen, id) === printOf(ledger, id);
  ledger = applyVerdict(ledger, {
    reviewer,
    verdict: {
      ...o.verdict,
      resolutions: o.verdict.resolutions.filter((r) => !reopened.has(r.id) && current(r.id)),
    },
    headSha,
    changedSinceLastRound: changed,
    outsideSinceLastRound: outside,
    planOnly,
    local: {
      id: createHash('sha256')
        .update(JSON.stringify([before?.ledger ?? null, o]))
        .digest('hex')
        .slice(0, 16),
    },
  });
  if (planOnly)
    ledger = applyPlanReview(ledger, {
      reviewer,
      hash: planHash,
      headSha,
      approved: status.state === 'success',
    });
  ledger = parkFor(applyLocalAccepts(ledger, o.accepts).ledger, planOnly);
  const review: LocalReview = {
    ...o.review,
    verdict: status.state === 'success' ? 'approve' : 'request_changes',
    cli: oneLine(o.review.cli).slice(0, CLI_MAX),
  };
  const others = (before?.reviews ?? []).filter((r) => r.reviewer !== reviewer || r.mode !== mode);
  return { evidence: { version: 1, reviews: [...others, review], ledger }, ...status };
}

export interface CheckOptions {
  source: EvidenceSource;
  /** 다시 잰 지금 head의 patch-id */
  patch: string;
  /** 지금 PR이 계획 폴더만 바꿨는가 */
  planOnly: boolean;
  /** 지금 계획의 해시. 계획 폴더가 없으면 '' */
  planHash: string;
  /** 위험도·작성 도구·오타 기준·revert로 다시 정한 필요한 검증자 */
  need: Record<Reviewer, boolean>;
  levels: ReviewLevel[];
  /** 커밋 트레일러와 위험도로 다시 정한 등급의 이름 */
  level: string;
  /** 그 head의 변경이 지금 변경과 다른 이유. 같으면 null */
  codeDiffers: (headSha: string) => string | null;
  /** 그 head가 계획만 담았는가, 그 head의 계획 해시, 그 head의 위험도로 정한 등급과 검증자. 다시 재지 못하면 null */
  planAt: (
    headSha: string,
  ) => { planOnly: boolean; hash: string; level: string; need: Record<Reviewer, boolean> } | null;
  /** 인정하는 프롬프트의 해시(main과, main의 조상으로 확인된 1라운드 base) */
  promptHashes: (reviewer: Reviewer, mode: LocalReview['mode']) => readonly string[];
  /** 제작자의 승인 댓글. 읽지 못했으면 null */
  accepts: readonly LocalAccept[] | null;
}

export interface EvidenceCheck {
  /** `review/claude`, `review/codex`, `review-ledger` */
  results: GateResult[];
  /** plan-gate(G1)가 볼 계획 승인. 필요하지 않은 검증자는 승인한 것으로 넣는다. 계획 판정이 없으면 null */
  planReview: Pick<PlanReview, 'hash' | 'approvals'> | null;
  /** 증거를 읽지 못해 계획 승인을 알 수 없는 이유(plan-gate는 error다) */
  planError: string | null;
  /** 계획 승인으로 세지 않은 판정과 이유 */
  planNotes: string[];
}

const ERRORS: readonly EvidenceReason[] = [R.missing, R.unreadable, R.invalid];
/** 요약의 코드 블록에 넣는 한 줄 */
const textLine = (s: string) => oneLine(s).replace(/`/g, "'").slice(0, 300);
const MAX_DETAILS = 20;

function result(context: string, p: Problem, details: string[] = []): GateResult {
  return {
    context,
    state: ERRORS.includes(p.code) ? 'error' : 'failure',
    description: cleanDescription(`${p.code}: ${oneLine(p.why)}`),
    details: details.slice(0, MAX_DETAILS).map(textLine),
  };
}
const success = (context: string, description: string): GateResult => ({
  context,
  state: 'success',
  description: cleanDescription(description),
  details: [],
});

/** 세 상태를 모두 같은 이유로 막는다 */
export function rejectAll(p: Problem): EvidenceCheck {
  return {
    results: [...REVIEWERS.map((r) => `review/${r}`), LEDGER_CONTEXT].map((c) => result(c, p)),
    planReview: null,
    planError: p.code === R.missing ? null : `${p.code}: ${oneLine(p.why)}`,
    planNotes: [],
  };
}

/** 증거로 세 상태와 계획 승인을 정한다 */
export function checkEvidence(o: CheckOptions): EvidenceCheck {
  const none = REVIEWERS.every((r) => !o.need[r]);
  const skipped = (r: Reviewer) =>
    success(
      `review/${r}`,
      '해당 없음(로컬 판정 방식. 위험도·작성 도구·오타 기준·revert로 이 검증자는 필요 없다)',
    );
  if ('code' in o.source) {
    // 검증자가 하나도 필요 없는 PR(오타 기준, 확인된 revert)은 판정이 없으므로 증거도 없다. 읽지 못했거나 깨졌으면 열린
    // 지적이 있는지 알 수 없어 막는다
    if (o.source.code !== R.missing || !none) return rejectAll(o.source);
    return {
      results: [
        ...REVIEWERS.map(skipped),
        success(LEDGER_CONTEXT, '로컬 원장 없음(필요한 검증자가 없다)'),
      ],
      planReview: { hash: o.planHash, approvals: [...REVIEWERS] },
      planError: null,
      planNotes: [],
    };
  }
  const { reviews, ledger: stored } = o.source;

  const judge = (reviewer: Reviewer, mode: LocalReview['mode']): LocalReview | Problem => {
    const kind = mode === 'plan' ? '계획 검증' : '구현 판정';
    const r = reviews.find((x) => x.reviewer === reviewer && x.mode === mode);
    if (!r) return { code: R.noReview, why: `${reviewer}의 ${kind}이 없다` };
    const at = `${reviewer}의 ${kind}(${r.headSha.slice(0, 12)})`;
    let level = o.level;
    if (mode === 'code') {
      const differs = o.codeDiffers(r.headSha);
      if (differs !== null) return { code: R.stale, why: `${at} — ${differs}` };
    } else {
      const p = o.planAt(r.headSha);
      if (!p) return { code: R.stale, why: `${at} — 판정한 head의 계획을 다시 읽지 못했다` };
      if (!p.planOnly) return { code: R.stale, why: `${at} — 계획만 담은 head가 아니다` };
      if (p.hash !== o.planHash)
        return { code: R.stale, why: `${at} — 그 뒤 계획 핵심 섹션이 바뀌었다` };
      level = p.level;
    }
    if (r.verdict !== 'approve') return { code: R.changes, why: `${at}의 결과가 수정 요청이다` };
    if (!meetsLevel(r, reviewer, level, o.levels))
      return { code: R.level, why: `${at}의 ${r.model}/${r.effort}는 ${level} 등급보다 낮다` };
    if (!o.promptHashes(reviewer, mode).includes(r.promptHash))
      return { code: R.prompt, why: `${at}의 프롬프트가 main이나 1라운드의 것이 아니다` };
    return r;
  };

  const results = REVIEWERS.map((reviewer): GateResult => {
    if (!o.need[reviewer]) return skipped(reviewer);
    const r = judge(reviewer, o.planOnly ? 'plan' : 'code');
    if ('code' in r) return result(`review/${reviewer}`, r);
    return {
      ...success(
        `review/${reviewer}`,
        withPatch(`${LOCAL_APPROVAL} (${r.model}/${r.effort})`, o.patch),
      ),
      details: [textLine(`판정한 head ${r.headSha}, CLI ${r.cli}, ${r.at}`)],
    };
  });

  // 원장: 제작자 승인은 저장된 상태를 믿지 않고 댓글에서 다시 계산한다
  let ledger = parkFor(stored, o.planOnly);
  if (needsAccepts(ledger) && o.accepts === null)
    results.push(
      result(LEDGER_CONTEXT, { code: R.unreadable, why: '제작자 승인 댓글을 읽지 못했다' }),
    );
  else {
    const accepted = applyLocalAccepts(ledger, o.accepts ?? []);
    ledger = parkFor(accepted.ledger, o.planOnly);
    const s = ledgerStatus(ledger);
    results.push(
      s.state === 'success'
        ? success(LEDGER_CONTEXT, `로컬 원장: ${s.description}`)
        : result(LEDGER_CONTEXT, { code: R.open, why: s.description }, [
            ...openEntries(ledger).map((e) => `${e.id} ${e.severity} ${where(e)} ${e.title}`),
            ...accepted.ignored.map((x) => `인정하지 않은 승인 ${x.id}: ${x.reason}`),
          ]),
    );
  }

  // 계획 승인에 필요한 검증자는 지금 head가 아니라 이 계획을 판정한 head의 위험도로 정한다: 뒤의 구현이 위험도를 올리거나
  // 계획의 risk를 내려도 계획은 그대로다. 그 head에서 필요 없던 검증자는 CI의 원장처럼 승인으로 센다. 이 계획에 판정을 낸
  // 검증자는 늘 넣는다(수정 요청이 빠지지 않게). 이 계획의 판정이 없으면 지금 head의 위험도로 정한다
  const planNeeds = reviews.flatMap((r) => {
    const p = r.mode === 'plan' ? o.planAt(r.headSha) : null;
    return p?.planOnly && p.hash === o.planHash ? [{ ...p.need, [r.reviewer]: true }] : [];
  });
  const plans = REVIEWERS.filter((r) =>
    planNeeds.length ? planNeeds.some((n) => n[r]) : o.need[r],
  ).map((r) => ({ reviewer: r, judged: judge(r, 'plan') }));
  const refused = plans.flatMap(({ reviewer, judged }) =>
    'code' in judged ? [{ ...judged, reviewer }] : [],
  );
  const hasPlan = none || plans.some((p) => !('code' in p.judged && p.judged.code === R.noReview));
  return {
    results,
    planReview: hasPlan
      ? {
          hash: o.planHash,
          approvals: REVIEWERS.filter((r) => !refused.some((x) => x.reviewer === r)),
        }
      : null,
    planError: null,
    planNotes: refused.map((x) => `로컬 증거(${x.reviewer}) ${x.code}: ${oneLine(x.why)}`),
  };
}
