// 로컬 판정 방식(ADR-0010)의 읽기·쓰기: 로컬 원장 파일, PR 댓글, git으로 다시 재는 값. 판정 규칙은 local-review.ts에 있다.
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { listAcceptComments, type Graphql } from './accept-load.ts';
import { changeDiffers, changedOnBaseSince, patchId, samePrContent } from './binding.ts';
import { parkFor, type Ledger, type Reviewer } from './ledger.ts';
import { listComments, type IssueComment, type LedgerApi } from './ledger-store.ts';
import {
  EVIDENCE_REASONS,
  checkEvidence,
  evidenceFrom,
  rejectAll,
  toEvidence,
  type Evidence,
  type EvidenceCheck,
  type EvidenceSource,
  type LocalReview,
} from './local-review.ts';
import {
  applyLocalAccepts,
  localAccepts,
  needsAccepts,
  type AcceptComment,
  type AcceptOutcome,
  type LocalAccept,
} from './owner-accept.ts';
import { planAt, planMode } from './plan-hash.ts';
import { parseRebuttals, type Rebuttal } from './rebuttal.ts';
import { planHeadReview, planLevel, planReview } from './review-plan.ts';
import { REVIEWER_PROMPTS, pinnedPrompt, promptFiles } from './review-round.ts';
import type { RevertCheck } from '../gates/revert-check.ts';
import { changedFiles } from '../gates/risk-gate.ts';
import type { HarnessConfig } from '../lib/config.ts';
import { gitTry } from '../lib/git.ts';
import { parseBranch } from '../lib/plan.ts';

/** `$(git rev-parse --git-dir)/harness/` 아래의 로컬 원장. 형식은 증거와 같다(판정과 원장) */
export const LOCAL_LEDGER = 'review-ledger.json';

/** 로컬 원장을 읽는다. 없으면 null, 깨졌으면 예외(새로 시작하면 열린 지적과 라운드가 조용히 사라진다) */
export function readLocalLedger(file: string): Evidence | null {
  if (!existsSync(file)) return null;
  let e: Evidence | null = null;
  try {
    e = toEvidence(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    // 아래에서 깨진 것으로 본다
  }
  if (!e) throw new Error(`로컬 원장이 깨졌다: ${file}`);
  return e;
}

/** 쓰다 끊겨도 반만 쓴 파일이 남지 않게 옆에 쓰고 이름을 바꾼다 */
export function writeLocalLedger(file: string, e: Evidence): void {
  const next = `${file}.${process.pid}.tmp`;
  writeFileSync(next, JSON.stringify(e, null, 2) + '\n');
  renameSync(next, file);
}

/**
 * 로컬 원장을 잠그고 읽어 고친다: 나란히 도는 `pre-review`가 서로의 판정을 덮어쓰지 않게 한다. apply가 null을 돌려주면 쓰지
 * 않는다. 다른 쪽은 잠깐만 잠그므로, waitMs 안에 풀리지 않으면 죽은 프로세스가 남긴 것으로 보고 예외를 던진다(지우지 않는다)
 */
export function updateLocalLedger(
  file: string,
  apply: (before: Evidence | null) => Evidence | null,
  waitMs = 30_000,
): void {
  const lock = `${file}.lock`;
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (e) {
      // Windows는 지우는 중인 파일을 만들 때 EPERM·EACCES·EBUSY를 낸다
      if (!/^(EEXIST|EPERM|EACCES|EBUSY)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e;
      if (Date.now() > until)
        throw new Error(
          `로컬 원장의 잠금이 풀리지 않는다. 다른 pre-review가 돌고 있지 않으면 지운다: ${lock}`,
          { cause: e },
        );
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    const next = apply(readLocalLedger(file));
    if (next) writeLocalLedger(file, next);
  } finally {
    unlinkSync(lock);
  }
}

export const promptHash = (prompt: string): string =>
  createHash('sha256').update(prompt).digest('hex');

/**
 * `pre-review`의 라운드 입력: 로컬 원장에 구현 대기와 제작자 승인을 반영하고, 로컬 원장의 번호로 맞춘 반박을 고른다.
 * PR이 없으면 승인과 반박이 없다. 댓글을 읽지 못하면 예외다(확인하지 못한 승인을 유지하지 않는다)
 */
export async function readLocalRound(o: {
  ledger: Ledger | null;
  pr: { get: LedgerApi['get']; graphql: Graphql; repo: string; number: number } | null;
  owner: string;
  recorderBot: string;
  planOnly: boolean;
}): Promise<{
  ledger: Ledger | null;
  accepts: LocalAccept[];
  ignored: AcceptOutcome['ignored'];
  rebuttals: Rebuttal[];
}> {
  if (!o.ledger) return { ledger: null, accepts: [], ignored: [], rebuttals: [] };
  const parked = parkFor(o.ledger, o.planOnly);
  const accepts =
    o.pr && needsAccepts(parked) ? localAccepts(await listAcceptComments(o.pr), o.owner) : [];
  const outcome = applyLocalAccepts(parked, accepts);
  const ledger = parkFor(outcome.ledger, o.planOnly);
  let rebuttals: Rebuttal[] = [];
  if (o.pr) {
    const pr = (await o.pr.get(`repos/${o.pr.repo}/pulls/${o.pr.number}`)) as {
      user?: { login?: unknown };
    } | null;
    rebuttals = parseRebuttals({
      comments: await listComments(o.pr),
      ledger,
      author: typeof pr?.user?.login === 'string' ? pr.user.login : '',
      recorderBot: o.recorderBot,
      repo: o.pr.repo,
    });
  }
  return { ledger, accepts, ignored: outcome.ignored, rebuttals };
}

/** 증거와 제작자 승인을 읽을 PR 댓글. 승인은 편집 이력이 있는 댓글(GraphQL)로만 본다 */
export interface PrComments {
  list: () => Promise<IssueComment[]>;
  accepts: () => Promise<AcceptComment[]>;
}

/**
 * `gates`가 로컬 판정의 증거를 검사한다. 필요한 검증자, 등급, patch, 계획 해시, 프롬프트는 PR 체크아웃(데이터)과 main의
 * 설정으로 다시 잰다. 던지지 않는다: 오류가 나면 세 상태를 모두 막는다(fail-closed)
 */
export async function localReview(o: {
  /** PR head 체크아웃(전체 이력과 main의 원격 추적 ref가 있어야 한다) */
  root: string;
  /** main 설정 */
  cfg: HarnessConfig;
  /** merge-base */
  base: string;
  branch: string;
  headSha: string;
  /** 확인된 revert PR이면 검증자가 필요 없다 */
  revert?: RevertCheck;
  /** 없으면(PR 번호를 모른다) 증거를 읽지 못한 것이다 */
  comments?: PrComments;
  /** main의 끝을 가리키는 ref. 없으면 설정의 원격 이름으로 정한다(작업 PC). CI 체크아웃은 원격 이름이 다르다 */
  main?: string;
}): Promise<EvidenceCheck> {
  const unreadable = (why: string) => ({ code: EVIDENCE_REASONS.unreadable, why });
  try {
    let source: EvidenceSource;
    try {
      source = o.comments
        ? evidenceFrom(await o.comments.list(), [o.cfg.github.bot, o.cfg.github.owner])
        : unreadable('PR 번호를 몰라 댓글을 읽지 못했다');
    } catch {
      source = unreadable('PR 댓글을 읽지 못했다');
    }
    const { root, cfg, base } = o;
    const main = o.main ?? `refs/remotes/${cfg.github.remote}/${cfg.github.defaultBranch}`;
    // PR의 이력에 없는 head는 찾지 못한 것으로 본다: push하기 전에 고쳐 쓴 커밋은 작업 PC에만 남고 CI의 체크아웃에는 없다
    const mergeBase = (head: string): string | null => {
      if (!gitTry(['merge-base', '--is-ancestor', head, o.headSha], root).ok) return null;
      const r = gitTry(['merge-base', head, main], root);
      return r.ok ? r.stdout.trim() : null;
    };
    const plan = planReview(o);
    const now = planMode(o);
    const planOnly = now.mode === 'plan';
    const patch = patchId(root, base);
    const prFiles = changedFiles(root, base).map((f) => f.path);
    const id = parseBranch(o.branch)?.id;
    // 프롬프트는 main의 끝과 원장에 적힌 1라운드 base의 것을 인정한다. 뒤의 것은 증거에 적힌 값이라 main의 조상일 때만 쓴다
    const promptBases = [main];
    if (
      'ledger' in source &&
      gitTry(['merge-base', '--is-ancestor', source.ledger.promptBase, main], root).ok
    )
      promptBases.push(source.ledger.promptBase);
    const promptHashes = (reviewer: Reviewer, mode: LocalReview['mode']) =>
      promptBases.flatMap((rev) => {
        const sha = gitTry(['rev-parse', '--verify', '-q', `${rev}^{commit}`], root);
        try {
          const files = promptFiles(REVIEWER_PROMPTS[reviewer], mode);
          return sha.ok
            ? [promptHash(pinnedPrompt({ baseDir: root, promptBase: sha.stdout.trim(), files }))]
            : [];
        } catch {
          return []; // 그 커밋에 프롬프트 파일이 없다
        }
      });
    let accepts: LocalAccept[] | null = [];
    if ('ledger' in source && needsAccepts(parkFor(source.ledger, planOnly))) {
      try {
        accepts = o.comments ? localAccepts(await o.comments.accepts(), cfg.github.owner) : null;
      } catch {
        accepts = null;
      }
    }
    return checkEvidence({
      source,
      patch,
      planOnly,
      planHash: now.hash,
      need: plan,
      levels: cfg.review.levels,
      level: planLevel({ root, cfg, base, risk: plan.risk }).level,
      codeDiffers: (head) => {
        if (head === o.headSha) return null;
        const oldBase = mergeBase(head);
        if (oldBase === null) return '판정한 head를 찾지 못했다';
        return changeDiffers({
          patch,
          prFiles,
          oldHead: head,
          oldPatch: patchId(root, oldBase, head),
          changedOnBaseSince: (old) => changedOnBaseSince(root, main, old),
          samePrContent: (old) => samePrContent(root, old, prFiles),
        });
      },
      planAt: (head) => {
        const oldBase = mergeBase(head);
        const at = oldBase !== null && id ? planAt(root, oldBase, head, id) : null;
        return at && oldBase !== null
          ? { ...at, ...planHeadReview({ root, cfg, base: oldBase, branch: o.branch, head }) }
          : null;
      },
      promptHashes,
      accepts,
    });
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200);
    return rejectAll(unreadable(`판정 중 오류: ${msg}`));
  }
}
