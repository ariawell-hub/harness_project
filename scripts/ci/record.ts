// 기록 job(gates 워크플로 record): 판정 결과를 검사한 뒤 검증 App 토큰으로 PR head에 커밋 상태를 쓴다(10.4절).
// LLM을 실행하지 않고 PR 코드를 실행하지 않는다. 토큰 값은 어떤 출력에도 넣지 않는다.
import { setTimeout as delay } from 'node:timers/promises';
import { log } from '../lib/util.ts';
import { patchOf, withPatch } from './binding.ts';
import { isUnavailableValue } from './codex-scan.ts';
import { mergeSelfTest } from './selftest-result.ts';
import {
  highEntropy,
  secretNeedles,
  validateVerdict,
  verdictStatus,
  type Finding,
  type Verdict,
} from './verdict.ts';
import {
  cleanDescription,
  LEDGER_CONTEXT,
  REVIEW_CONTEXTS,
  RECORDED_CONTEXTS,
  SHA_RE,
  toStatuses,
  validateResults,
  type GateResults,
  type StatusPayload,
} from './results.ts';

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface RecordOptions {
  /** 판정 job이 넘긴 결과 파일 내용. 없으면 null */
  raw: string | null;
  headSha: string;
  /** owner/name */
  repo: string;
  targetUrl: string;
  post: (p: StatusPayload) => Promise<void>;
  contexts?: readonly string[];
  /**
   * 자체 테스트(selftest job, 12.4절). 주면 harness-guard 결과에 합친다: 필요한데 보고서가 없거나 깨졌으면 error,
   * 실패한 시나리오가 있으면 failure다. `report`는 PR 코드를 실행한 job이 쓴 값이다
   */
  selfTest?: { needed: boolean; report: unknown | null };
}

export async function recordStatuses(
  o: RecordOptions,
): Promise<{ ok: boolean; reason: string | null }> {
  if (!REPO_RE.test(o.repo)) throw new Error(`repo 형식 오류(owner/name): ${o.repo.slice(0, 80)}`);
  if (!SHA_RE.test(o.headSha)) throw new Error('head SHA가 40자리 소문자 hex가 아니다');
  const contexts = o.contexts ?? RECORDED_CONTEXTS;
  let value: GateResults | null = null;
  let reason: string | null = null;
  if (o.raw === null || o.raw.trim() === '') reason = '판정 결과 없음(판정 job 실패)';
  else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(o.raw);
    } catch {
      reason = '판정 결과 JSON 파싱 실패';
    }
    if (!reason) {
      const v = validateResults(parsed, { headSha: o.headSha, contexts });
      if (v.ok) value = v.value;
      else reason = `판정 결과 형식 오류: ${v.reason}`;
    }
  }
  const st = o.selfTest;
  if (value && st)
    value = {
      ...value,
      results: value.results.map((g) =>
        g.context === 'harness-guard' ? mergeSelfTest(g, { ...st, headSha: o.headSha }) : g,
      ),
    };
  const statuses = toStatuses(value, contexts, reason ?? '');
  // 로컬 판정 방식은 필수 상태를 모두 이 job이 쓴다. 같은 head를 다시 판정할 때 새 성공을 먼저 쓰면 막는 상태를 쓰기 전까지
  // 앞 판정의 성공과 합쳐져 병합될 수 있다. 막는 상태를 먼저 쓰고, 그것을 쓰지 못하면 던져 성공도 쓰지 않는다
  if (contexts.includes(LEDGER_CONTEXT))
    statuses.sort((a, b) => Number(a.state === 'success') - Number(b.state === 'success'));
  for (const s of statuses) await o.post(s);
  return { ok: value !== null, reason };
}

/** 로그 한 줄로: 줄바꿈·제어 문자를 공백으로. 판정 본문이 러너의 워크플로 명령 줄(`::…`)을 만들지 못하게 한다 */
export function oneLine(s: string): string {
  return s
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * 기록 job이 판정 하나를 로그에 내는 줄(10.1절): 판정 한 줄, 그 뒤 지적마다 세 줄(위치·제목, 근거, 제안).
 * 원장에는 위치와 제목만 남으므로 근거·제안은 이 줄에서 본다. 사람(절차서 5절)과 runner
 * (`runner/review.ts`의 `parseReviewLog`)가 읽는다. 형식을 바꾸면 병합 전후 실행의 로그가 달라져 읽기가 깨진다.
 * 본문은 PR 내용에 영향받는 LLM 출력이다. 한 줄로 만들고 접두어를 붙여 워크플로 명령 줄이 생기지 않게 한다
 */
export function reviewLogLines(v: Verdict): string[] {
  const lines = [
    `record-review: 판정 ${v.verdict} (검증자가 본 위험도 ${v.risk}) — ${oneLine(v.summary)}`,
  ];
  for (const f of v.findings)
    lines.push(
      `  [${f.severity}] ${oneLine(f.file)}:${f.line} ${oneLine(f.title)}`,
      `    근거: ${oneLine(f.evidence)}`,
      `    제안: ${oneLine(f.suggestion)}`,
    );
  return lines;
}

export interface RecordReviewOptions {
  context: string;
  /** 위험도·작성 도구·오타 기준으로 이 검증자가 필요한가 */
  needed: boolean;
  /** 판정 job이 넘긴 verdict.json 내용. 없으면 null */
  raw: string | null;
  /** 판정에 있으면 안 되는 비밀 값(기록 job이 아는 것). 값은 어떤 출력에도 넣지 않는다 */
  secrets: string[];
  headSha: string;
  repo: string;
  post: (p: StatusPayload) => Promise<void>;
  /** 지금 head의 patch-id(plan job이 base 스크립트로 계산). 승인 상태에 적어 이어받기의 근거로 쓴다(10.3절) */
  patch?: string;
  /** 승인을 이어받을 원래 head SHA(plan job의 판정). 있으면 판정 없이 success를 쓴다 */
  carriedFrom?: string;
  /** 형식 검사와 시크릿 스캔을 통과한 판정을 받는다(로그 출력용) */
  onVerdict?: (v: Verdict) => void;
  /**
   * 판정 job이 넘긴 사용 한도 값(`usage-limit`, `usage-limit@YYYY-MM-DDTHH:MMZ`. Issue #223). 판정이 없을 때만 보고,
   * `isUnavailableValue`를 통과할 때만 설명을 바꾼다. 상태는 그대로 error다
   */
  unavailable?: string;
  /**
   * 원장이 미루는 새 지적인가(Issue #262·#267, 원장의 등록 규칙으로 만든다). 차단 지적이 모두 미뤄지는 P1이고
   * resolutions에 open이 없으면 통과다. 없으면 지금 규칙(승인이고 차단 지적이 없을 때만 통과)이다
   */
  deferred?: (f: Finding, index: number, v: Verdict) => boolean;
}

const LIMIT_PREFIX = '판정 없음: 검증자 사용 한도(';
const LIMIT_SUFFIX = '). 풀린 뒤 판정 워크플로를 다시 실행한다';
const LIMIT_UNKNOWN = '풀리는 시각 모름';
const LIMIT_DESC_RE =
  /^판정 없음: 검증자 사용 한도\((?:풀림 (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) UTC|풀리는 시각 모름)\)\. 풀린 뒤 판정 워크플로를 다시 실행한다$/;

/** 한도 값의 설명(140자 안). 값은 `isUnavailableValue`를 통과한 것이다 */
function usageLimitDescription(value: string): string {
  const at = /@(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})Z$/.exec(value);
  return `${LIMIT_PREFIX}${at ? `풀림 ${at[1]} ${at[2]} UTC` : LIMIT_UNKNOWN}${LIMIT_SUFFIX}`;
}

/**
 * `recordReview`가 사용 한도로 쓴 설명인가. 그렇다면 풀리는 시각(`YYYY-MM-DD HH:MM`, UTC. 모르면 null)을 돌려준다.
 * 이 모듈이 만든 설명만 알아본다(runner의 CI 대기 알림이 쓴다. Issue #223)
 */
export function usageLimitOf(description: string): { at: string | null } | null {
  const m = LIMIT_DESC_RE.exec(description);
  if (!m) return null;
  if (m[1] === undefined) return { at: null };
  const value = `usage-limit@${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}Z`;
  return isUnavailableValue(value) ? { at: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` } : null;
}

/** 검증자 판정을 검사한 뒤 review/* 상태 하나를 쓴다. 판정이 없거나 깨졌거나 비밀이 보이면 error(fail-closed) */
export async function recordReview(o: RecordReviewOptions): Promise<StatusPayload> {
  if (!(REVIEW_CONTEXTS as readonly string[]).includes(o.context))
    throw new Error(`review context가 아니다: ${o.context.slice(0, 40)}`);
  if (!REPO_RE.test(o.repo)) throw new Error(`repo 형식 오류(owner/name): ${o.repo.slice(0, 80)}`);
  if (!SHA_RE.test(o.headSha)) throw new Error('head SHA가 40자리 소문자 hex가 아니다');
  const done = async (state: StatusPayload['state'], description: string) => {
    const p = { context: o.context, state, description: cleanDescription(description) };
    await o.post(p);
    return p;
  };
  if (!o.needed)
    return done('success', '해당 없음(위험도·작성 도구·오타 기준으로 이 검증자는 실행하지 않는다)');
  if (o.carriedFrom) {
    if (!SHA_RE.test(o.carriedFrom)) return done('error', '이어받을 원래 SHA 형식 오류');
    const d = withPatch(`이어받음 ${o.carriedFrom.slice(0, 12)}`, o.patch ?? '');
    if (patchOf(d) === null) return done('error', '이어받기에 patch가 없다');
    return done('success', d);
  }
  if (o.raw === null || o.raw.trim() === '') {
    // 사용 한도: 상태는 그대로 error(fail-closed)이고 설명만 이유와 풀리는 시각을 적는다(Issue #223)
    if (o.unavailable !== undefined && isUnavailableValue(o.unavailable))
      return done('error', usageLimitDescription(o.unavailable));
    return done('error', '판정 없음(판정 job 실패 또는 유출 검사 불통과)');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(o.raw);
  } catch {
    return done('error', '판정 JSON 파싱 실패');
  }
  const v = validateVerdict(parsed);
  if (!v.ok) return done('error', `판정 형식 오류: ${v.reason}`);
  const text = JSON.stringify(v.value);
  if (secretNeedles(o.secrets)(text)) return done('error', '판정에 비밀 값이 보여 기록하지 않는다');
  if (highEntropy(text))
    return done('error', '판정에 토큰처럼 보이는 문자열이 있어 기록하지 않는다');
  o.onVerdict?.(v.value);
  const d = o.deferred;
  const s = verdictStatus(v.value, d ? (f, i) => d(f, i, v.value) : undefined);
  // 승인에만 patch를 적는다. 다음 head가 같은 patch면 이 승인을 이어받는다
  return done(
    s.state,
    s.state === 'success' ? withPatch(s.description, o.patch ?? '') : s.description,
  );
}

/** 커밋 상태 쓰기의 다시 시도에 쓰는 값(ms) */
export interface StatusRetry {
  /** 상태 하나에 보내는 요청 수의 상한(첫 요청 포함) */
  attempts: number;
  /** n번째 실패 뒤 다음 요청까지 기다리는 시간 */
  waitsMs: readonly number[];
  /** 요청 하나의 시간 제한 */
  timeoutMs: number;
  /** poster 하나가 다시 시도(대기 + 둘째부터의 요청)에 쓸 수 있는 시간 */
  budgetMs: number;
  /** 다시 보내는 요청에 남겨야 하는 시간. 상한까지 이만큼 남지 않으면 보내지 않는다 */
  minRequestMs: number;
}

/**
 * 커밋 상태 쓰기의 다시 시도(10.4절). GitHub API의 일시 오류(HTTP 5xx, 응답 없음)에만 한다.
 * `budgetMs`는 record job의 시간 제한(5분) 안에 끝나게 하는 값이다: 다시 보내는 요청은 상한까지 남은 시간 안에서만 보낸다
 */
export const STATUS_RETRY: StatusRetry = {
  attempts: 4,
  waitsMs: [2_000, 6_000, 15_000],
  timeoutMs: 30_000,
  budgetMs: 60_000,
  minRequestMs: 5_000,
};

/** 실패한 요청 하나. `what`은 로그에 내도 되는 고정된 글(상태 코드, 오류의 종류)이고 `body`는 응답 본문의 앞부분이다 */
interface PostFailure {
  retryable: boolean;
  what: string;
  body: string | null;
}

/**
 * 커밋 상태 하나를 쓰는 함수를 만든다. 일시 오류면 `STATUS_RETRY`대로 다시 보내고, 그래도 실패하거나
 * 다시 보낼 오류가 아니면(HTTP 4xx) 예외다(fail-closed: 부르는 쪽이 거기서 끝난다).
 * 같은 상태를 두 번 써도 결과는 같다(GitHub은 context마다 마지막 상태를 쓴다). 그래서 응답을 받지 못한 요청도 다시 보낸다.
 * 다시 시도를 알리는 줄에는 context, 상태 코드, 오류의 종류만 넣는다(토큰·응답 본문을 넣지 않는다)
 */
export function githubStatusPoster(o: {
  token: string;
  repo: string;
  sha: string;
  targetUrl: string;
  apiUrl?: string;
  /** 다시 시도를 알리는 줄을 받는다. 기본은 표준 출력 */
  log?: (line: string) => void;
  /** 테스트용: 대기, 시계(ms), 다시 시도의 값 */
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
  retry?: Partial<StatusRetry>;
}): (p: StatusPayload) => Promise<void> {
  const api = (o.apiUrl ?? 'https://api.github.com').replace(/\/$/, '');
  const url = `${api}/repos/${o.repo}/statuses/${o.sha}`;
  const say = o.log ?? log;
  const sleep = o.sleep ?? ((ms: number) => delay(ms));
  const now = o.now ?? (() => performance.now());
  const R: StatusRetry = { ...STATUS_RETRY, ...o.retry };
  /** 이 poster가 다시 시도에 쓴 시간(ms): 대기를 시작한 때부터 그 요청이 끝날 때까지를 더한다 */
  let spentMs = 0;
  /**
   * 다시 시도(상한 확인부터 다시 보낸 요청이 끝날 때까지)는 poster 안에서 한 번에 하나씩 한다.
   * 동시에 쓰는 상태들이 저마다 같은 `spentMs`를 보고 다시 보내면 합해서 상한을 넘는다. 첫 요청은 함께 보내도 된다
   */
  let turn: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = turn.then(fn);
    turn = run.catch(() => undefined);
    return run;
  };
  /** 요청 하나. 시간 제한은 요청마다 새로 건다(앞 요청의 만료된 신호를 물려받지 않는다) */
  const once = async (p: StatusPayload, limitMs: number): Promise<PostFailure | null> => {
    // 시간 제한은 정수(ms)여야 한다. 신호는 try 밖에서 만든다: 값이 틀려 나는 예외를 "응답 없음"으로 읽지 않는다
    const signal = AbortSignal.timeout(Math.max(1, Math.floor(limitMs)));
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${o.token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ...p, target_url: o.targetUrl }),
        signal,
      });
    } catch (e) {
      // 오류의 글은 넣지 않는다. 종류(이름)만 쓴다
      const name = e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'Error';
      return { retryable: true, what: `응답 없음(${name})`, body: null };
    }
    if (res.ok) return null;
    const body = (await res.text().catch(() => '')).slice(0, 300);
    return { retryable: res.status >= 500, what: `HTTP ${res.status}`, body };
  };
  const failed = (p: StatusPayload, f: PostFailure, sent: number, overBudget: boolean) =>
    new Error(
      `커밋 상태 기록 실패(${p.context}): ${f.what}${f.body === null ? '' : ` ${f.body}`}${sent > 1 ? ` (${sent}회 시도)` : ''}${overBudget ? ' (시간 상한)' : ''}`,
    );
  return async (p) => {
    let f = await once(p, R.timeoutMs);
    for (let sent = 1; f; sent++) {
      const wait = R.waitsMs[sent - 1];
      if (!f.retryable || sent >= R.attempts || wait === undefined) throw failed(p, f, sent, false);
      const last = f;
      f = await oneAtATime(async () => {
        // 상한까지 대기 뒤에 요청 하나를 보낼 시간이 남아야 다시 보낸다
        if (spentMs + wait + R.minRequestMs > R.budgetMs) throw failed(p, last, sent, true);
        say(
          `record: 커밋 상태 기록 다시 시도(${p.context}): ${last.what}, ${wait / 1000}초 뒤 ${sent + 1}/${R.attempts}번째`,
        );
        const from = now();
        try {
          await sleep(wait);
          // 대기가 예정보다 길어졌을 수 있다. 남은 시간을 다시 재서, 모자라면 보내지 않고 요청의 시간 제한도 남은 시간으로 줄인다
          const left = R.budgetMs - spentMs - (now() - from);
          if (left < R.minRequestMs) throw failed(p, last, sent, true);
          return await once(p, Math.min(R.timeoutMs, left));
        } finally {
          spentMs += now() - from;
        }
      });
    }
  };
}
