// pr-ready: 승인 요청 전 조건(절차서 5절)을 확인하고 PR의 초안을 해제한다(Issue #78 step2).
//   pr-ready        : 조건 확인 → 초안 해제 → 승인 요청 표시(그때의 HEAD sha)
//   pr-ready --undo : 초안으로 되돌리고 표시를 지운다(승인 요청을 거둔다)
// main에 뒤처진 것은 막지 않는다: 승인 뒤에 갱신하고, main 병합만 더한 갱신은 승인이 유지된다(ADR-0008 F3).
// main과 충돌하면(mergeStateStatus DIRTY) 승인 뒤 갱신이 PR 변경분을 바꿔 승인이 철회될 수 있어 거부한다.
// 로컬 판정 방식(ci.reviewMode: local, ADR-0010)이면 이 트리의 check와 로컬 판정의 증거도 확인한다. 증거는 PR 댓글로 게시한다.
// 승인하거나 보호 설정을 바꾸지 않는다(R20). 초안 상태와 증거 댓글만 바꾼다.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { listAcceptComments, type Graphql } from '../ci/accept-load.ts';
import { judgePlan } from '../ci/gates.ts';
import { COMMENTS_MAX } from '../ci/ledger-store.ts';
import {
  LOCAL_LEDGER,
  localReview,
  readLocalLedger,
  updateLocalLedger,
} from '../ci/local-evidence.ts';
import {
  EVIDENCE_REASONS,
  continues,
  evidenceComments,
  evidenceFrom,
  renderEvidence,
  type Evidence,
  type EvidenceSource,
} from '../ci/local-review.ts';
import { clearApprovalMarker, writeApprovalMarker } from '../lib/approval.ts';
import { CONFIG_FILE, loadConfig, type HarnessConfig } from '../lib/config.ts';
import {
  gitTry,
  harnessStateDir,
  isClean,
  repoInfo,
  revParse,
  showFile,
  type RepoInfo,
} from '../lib/git.ts';
import { GitHubError, getGitHub, type GitHubPort } from '../lib/github.ts';
import { findPlan, parseBranch, parseDoc, readIndex } from '../lib/plan.ts';
import { remoteReviewMode } from '../lib/review-mode.ts';
import { runCheck } from './check.ts';
import { ghGraphql } from './pre-review.ts';
import { TaskError } from './task.ts';

export interface PrReadyResult {
  pr: number;
  undone: boolean;
  sha: string | null;
}

const firstLine = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 300);

interface LocalPr {
  info: RepoInfo;
  /** 메인 체크아웃의 설정 */
  cfg: HarnessConfig;
  gh: GitHubPort;
  graphql: Graphql;
  pr: number;
  head: string;
  /** 원격 기본 브랜치와의 merge-base */
  base: string;
}

/** PR 댓글을 gates가 읽는 꼴로 */
function listOf(o: LocalPr) {
  const list = o.gh.prComments(o.pr);
  if (list.length >= COMMENTS_MAX)
    stop(o, `댓글이 ${list.length}개라 gates가 끝까지 읽지 못한다. 새 PR로 옮겨라`);
  return list.map((c) => ({ id: c.id, user: { login: c.author }, body: c.body }));
}

const authorsOf = (o: LocalPr) => [o.cfg.github.bot, o.cfg.github.owner];
const ledgerFile = (o: LocalPr) => path.join(harnessStateDir(o.info, 'worktree'), LOCAL_LEDGER);

function stop(o: LocalPr, why: string): never {
  throw new TaskError(`pr-ready: ${why}. PR #${o.pr}은 그대로다`);
}

function readLedger(o: LocalPr): Evidence | null {
  try {
    return readLocalLedger(ledgerFile(o));
  } catch (e) {
    return stop(o, firstLine(e));
  }
}

/**
 * 로컬 원장의 판정을 PR의 증거 댓글로 게시한다. 게시된 증거가 로컬 원장보다 앞서면(다른 작업 PC에서 판정했다) 그대로 둔다:
 * 옛 원장으로 덮으면 그 뒤에 나온 지적이 사라진다. 이어지지 않는 두 원장은 어느 쪽도 고르지 않는다
 */
function publishEvidence(o: LocalPr): void {
  const local = readLedger(o);
  const mine = evidenceComments(listOf(o), authorsOf(o));
  const posted = evidenceFrom(mine, authorsOf(o));
  if ('code' in posted && posted.code !== EVIDENCE_REASONS.missing)
    return stop(o, `${posted.why}. 제작자에게 그 댓글을 정리해 달라고 요청하라`);
  if (!local?.reviews.length) return;
  if ('ledger' in posted && !continues(posted.ledger, local.ledger)) {
    if (continues(local.ledger, posted.ledger)) return;
    return stop(
      o,
      `로컬 원장과 PR의 증거가 서로 다른 판정을 담고 있다(다른 작업 PC에서도 판정했다). 증거를 따르려면 제작자가 로컬 원장을 지운다: ${ledgerFile(o)}`,
    );
  }
  try {
    const body = renderEvidence(local);
    if (mine.length === 0) o.gh.comment(o.pr, body);
    else if (mine[0].body !== body) o.gh.editComment(Number(mine[0].id), body);
  } catch (e) {
    return stop(o, `증거 댓글을 쓰지 못했다(${firstLine(e)})`);
  }
}

/** GitHub에 있는 증거를 gates와 같은 함수로 검사하고 그 증거를 돌려준다. 통과하지 못하면 이유와 고치는 법을 담아 던진다 */
async function requireEvidence(o: LocalPr): Promise<EvidenceSource> {
  const { info, cfg, base, head } = o;
  const target = { root: info.root, cfg, base, branch: info.branch, headSha: head };
  const comments = listOf(o);
  const ev = await localReview({
    ...target,
    comments: {
      list: async () => comments,
      accepts: () =>
        listAcceptComments({ graphql: o.graphql, repo: o.gh.repoSlug(), number: o.pr }),
    },
  });
  const failed = [...ev.results, await judgePlan(target, ev)].filter((r) => r.state !== 'success');
  if (!failed.length) return evidenceFrom(comments, authorsOf(o));
  const open = failed.some((r) => r.description.startsWith(EVIDENCE_REASONS.open));
  throw new TaskError(
    [
      `pr-ready: 로컬 판정의 증거가 통과하지 못했다. PR #${o.pr}은 그대로다`,
      ...failed.flatMap((r) => [
        `- ${r.context}: ${r.description}`,
        ...r.details.map((d) => `    ${d.replaceAll('\n', '\n    ')}`),
      ]),
      `고치는 법: main 체크아웃에서 \`node scripts/harness.ts pre-review --worktree ${info.root}\`로 다시 판정받고 pr-ready를 다시 실행하라(한 검증자만 부르려면 \`--reviewer\`)`,
      ...(open
        ? [
            '열린 차단 지적은 고치고 다시 판정받는다. 고치지 않고 받아들이려면 제작자에게 승인을 요청하라: PR의 증거 댓글에 지적과 승인 줄이 있다. 승인을 받은 뒤에도 그 지적을 낸 검증자가 다시 판정해야 한다',
          ]
        : []),
    ].join('\n'),
  );
}

/**
 * 검사한 증거에 이 PC의 마지막 판정이 있을 때만 초안을 해제한다. 게시하고 검사하는 사이에 pre-review가 끝났거나 다른 작업
 * PC가 댓글을 덮었을 수 있다. 원장을 잠근 채 해제해 그 사이에 끝나는 판정이 빠지지 않게 한다
 */
function release(o: LocalPr, checked: EvidenceSource): void {
  try {
    updateLocalLedger(ledgerFile(o), (mine) => {
      if (mine?.reviews.length && !('ledger' in checked && continues(mine.ledger, checked.ledger)))
        stop(o, '검사하는 동안 판정이 더해져 PR의 증거에 없다. pr-ready를 다시 실행하라');
      o.gh.setDraft(o.pr, false);
      return null;
    });
  } catch (e) {
    if (e instanceof TaskError || e instanceof GitHubError) throw e;
    stop(o, firstLine(e));
  }
}

/**
 * 확인에 쓰는 메인 체크아웃의 설정(ours: 읽은 때의 원문)이 원격 기본 브랜치의 끝과 어긋났는가. 판정 방식이 다르거나 읽지
 * 못하면 어긋난 것이다. 로컬 판정 방식이면 등급·위험도 규칙도 gates와 같아야 하므로 파일 전체를 견준다
 */
function configDiffers(root: string, baseRef: string, ours: string, cfg: HarnessConfig): boolean {
  if (cfg.ci.reviewMode !== 'local') return remoteReviewMode(root, cfg) !== 'ci';
  const lf = (s: string | null) => s?.replaceAll('\r\n', '\n');
  return lf(showFile(root, baseRef, CONFIG_FILE)) !== lf(ours);
}

export async function prReady(
  cwd: string,
  opts: { undo?: boolean; github?: GitHubPort; graphql?: Graphql } = {},
): Promise<PrReadyResult> {
  const info = repoInfo(cwd);
  const b = parseBranch(info.branch);
  if (info.isMainCheckout || !b) {
    throw new TaskError(
      `브랜치 ${info.branch}가 계획 브랜치가 아니다\n고치는 법: 작업 worktree 안에서 실행하라`,
    );
  }
  const ref = findPlan(info.root, b.id);
  if (!ref) throw new TaskError(`계획 ${b.id}를 찾을 수 없다`);
  const gh = opts.github ?? getGitHub(info.root);
  const pr = gh.findPRByBranch(info.branch);
  if (!pr || pr.state !== 'open') {
    throw new TaskError(
      `브랜치 ${info.branch}의 열린 PR이 없다\n고치는 법: 먼저 \`gh pr create --draft\`로 초안 PR을 올려라`,
    );
  }
  if (opts.undo) {
    if (!pr.isDraft) gh.setDraft(pr.number, true);
    clearApprovalMarker(info);
    return { pr: pr.number, undone: true, sha: null };
  }

  const cfg = loadConfig(info.mainRoot);
  const cfgText = readFileSync(path.join(info.mainRoot, CONFIG_FILE), 'utf8');
  const remote = cfg.github.remote;
  const base = `${remote}/${cfg.github.defaultBranch}`;
  // 짧은 이름은 같은 이름의 로컬 브랜치가 먼저 잡힌다
  const baseRef = `refs/remotes/${base}`;
  const local = cfg.ci.reviewMode === 'local';
  // 댓글을 고쳐도 gates는 다시 돌지 않는다. 준비된 PR의 증거를 바꾸면 옛 증거로 낸 성공 상태가 남는다
  if (local && !pr.isDraft)
    throw new TaskError(
      `pr-ready: PR #${pr.number}은 이미 초안이 아니다\n고치는 법: 다시 확인하려면 \`node scripts/harness.ts pr-ready --undo\`로 초안으로 되돌린 뒤 실행하라`,
    );
  /** 조건을 모두 확인하고 push된 HEAD를 돌려준다. 하나라도 안 되면 이유를 모두 담아 던진다 */
  const confirm = (mergeState: string): string => {
    const problems: string[] = [];

    let done = ref.where === 'completed';
    if (!done && ref.kind === 'multi') {
      done = readIndex(info.root, ref).steps[b.step ?? 0]?.status === 'completed';
    } else if (!done) {
      const text = readFileSync(path.join(info.root, ref.file), 'utf8');
      done = parseDoc(text).frontmatter?.status === 'completed';
    }
    if (!done)
      problems.push('이 step이 완료 처리되지 않았다 → `node scripts/harness.ts complete-step`');

    if (!isClean(info.root)) problems.push('커밋하지 않은 변경이 있다 → 커밋하거나 되돌려라');

    const fetched = gitTry(['fetch', '-q', remote], info.root).ok;
    if (!fetched) problems.push(`\`git fetch ${remote}\`가 실패했다 → 네트워크를 확인하라`);
    const head = revParse('HEAD', info.root);
    const pushed = revParse(`refs/remotes/${remote}/${info.branch}`, info.root);
    if (!head || head !== pushed)
      problems.push(
        `HEAD가 ${remote}/${info.branch}와 다르다(push하지 않은 커밋) → \`git push ${remote} ${info.branch}\``,
      );
    // gates는 원격 기본 브랜치의 설정으로 돈다. 메인 체크아웃이 뒤처졌으면 다른 방식으로 확인하게 된다
    if (configDiffers(info.root, baseRef, cfgText, cfg))
      problems.push(
        `메인 체크아웃의 판정 설정이 원격(${base})과 다르다 → \`node scripts/harness.ts start\`로 맞춘다`,
      );
    if (mergeState === 'DIRTY')
      problems.push(
        `main과 충돌한다 → \`git merge ${base}\`로 풀고 check·push(docs/harness/workflow.md 5절)`,
      );

    if (problems.length) {
      throw new TaskError(
        `pr-ready: 승인 요청 전 조건이 안 됐다. PR #${pr.number}은 그대로다.\n- ${problems.join('\n- ')}`,
      );
    }
    return head!;
  };
  const head = confirm(pr.mergeState);
  if (local) {
    /** GitHub의 PR과 이 트리가 확인한 것 그대로인가. 확인은 오래 걸려 그사이 다른 세션이나 다른 PC가 바꿀 수 있다 */
    const unchanged = (): void => {
      const p = gh.getPR(pr.number);
      if (p?.state !== 'open' || !p.isDraft || p.headSha !== head)
        throw new TaskError(
          `pr-ready: PR #${pr.number}이 확인한 것과 다르다(상태 ${p?.state ?? '없음'}${p && !p.isDraft ? '·초안 아님' : ''}, head ${p?.headSha.slice(0, 12) || '?'}, 확인한 head ${head.slice(0, 12)}). 초안 상태는 바꾸지 않았다\n고치는 법: \`git fetch\`로 원격 브랜치를 확인하고 pr-ready를 다시 실행하라`,
        );
      if (confirm(p.mergeState) !== head)
        throw new TaskError(
          `pr-ready: 확인하는 동안 HEAD가 바뀌었다. PR #${pr.number}은 그대로다\n고치는 법: pr-ready를 다시 실행하라`,
        );
    };
    const mb = gitTry(['merge-base', baseRef, head], info.root);
    if (!mb.ok) throw new TaskError(`pr-ready: ${base}와의 merge-base를 찾지 못했다`);
    const from = mb.stdout.trim();
    // CI의 check처럼 이 트리의 설정으로 돌린다. 같은 트리의 통과는 캐시로 인정한다
    if (!(await runCheck(info, loadConfig(info.root), { base: from })).ok)
      throw new TaskError(
        `pr-ready: check가 실패했다. PR #${pr.number}은 그대로다\n고치는 법: 위 출력의 실패를 고쳐 커밋하고, 다시 판정받아 push한 뒤 pr-ready를 다시 실행하라`,
      );
    unchanged();
    const graphql = opts.graphql ?? ghGraphql(info.root);
    const target: LocalPr = { info, cfg, gh, graphql, pr: pr.number, head, base: from };
    publishEvidence(target);
    const checked = await requireEvidence(target);
    unchanged();
    release(target, checked);
  } else if (pr.isDraft) gh.setDraft(pr.number, false);
  writeApprovalMarker(info, head);
  return { pr: pr.number, undone: false, sha: head };
}
