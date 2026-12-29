// 어떤 검증자가 필요한가(10.1절 검증자 구성·위험도별 검증 수준).
// 낮음: 작성 도구와 다른 도구 1명(B). 보통·높음: A + B. 실행하지 않는 검증자는 기록 job이 "해당 없음(통과)"으로 쓴다.
import { harnessGuard } from '../gates/harness-guard.ts';
import type { RevertCheck } from '../gates/revert-check.ts';
import { assessRisk, changedFiles, type Risk, type RiskSignal } from '../gates/risk-gate.ts';
import { prAuthors } from '../lib/author-model.ts';
import type { HarnessConfig } from '../lib/config.ts';
import { parseBranch, parseDoc } from '../lib/plan.ts';
import { planReader, planTextAt } from '../lib/plan-read.ts';
import { authorText, reviewLevel, type Author, type ReviewModel } from '../lib/review-level.ts';
import { matchesAny } from '../lib/util.ts';
import { tinyChange } from './tiny-change.ts';

export function reviewersFor(risk: Risk, author: string): { claude: boolean; codex: boolean } {
  if (risk !== 'low') return { claude: true, codex: true };
  // 다른 도구 1명: Codex가 썼으면 Claude, 그 밖(Claude Code, 사람, 알 수 없음)은 Codex
  return author === 'codex' ? { claude: true, codex: false } : { claude: false, codex: true };
}

/**
 * PR 트리의 계획 frontmatter `author`. 없거나 읽지 못하면 ''(작성자를 모른다, Issue #194): 계획 자리가
 * 링크·서브모듈이거나 git 색인을 읽지 못한 경우다. 던지지 않는다. planReview가 위험도 계산의 catch(위험도 high)에
 * 닿기 전에 부르기 때문이다. 같은 실패는 위험도 계산에서도 나서 high와 두 검증자가 된다
 */
export function planAuthor(root: string, branch: string): string {
  return planFront(root, branch).author;
}

/** PR 트리의 계획 frontmatter `author`·`size`. 없거나 읽지 못하면 ''. 던지지 않는다(planAuthor와 같은 이유) */
function planFront(root: string, branch: string): { author: string; size: string } {
  const none = { author: '', size: '' };
  const b = parseBranch(branch);
  if (!b) return none;
  let text: string | null;
  try {
    const reader = planReader(root);
    const ref = reader.find(b.id);
    text = ref ? reader.read(ref.file) : null;
  } catch {
    return none;
  }
  if (text === null) return none;
  const fm = parseDoc(text).frontmatter;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return { author: str(fm?.author), size: str(fm?.size) };
}

export interface ReviewPlan {
  risk: Risk;
  reasons: string[];
  author: string;
  claude: boolean;
  codex: boolean;
}

/**
 * 판정 워크플로의 첫 job이 쓰는 계산. gates 워크플로와 같은 위험도가 나오도록 harness-guard 신호를 함께 본다.
 * 계산하지 못하면 높음으로 본다(fail-closed, 두 검증자).
 */
export function planReview(o: {
  root: string;
  cfg: HarnessConfig;
  base: string;
  branch: string;
  /** revert-check 결과. 확인된 revert PR은 검증자를 돌리지 않는다(10.3절). 위험도 계산은 그대로 한다 */
  revert?: RevertCheck;
}): ReviewPlan {
  const { author, size } = planFront(o.root, o.branch);
  let risk: Risk = 'high';
  let reasons: string[];
  // 위험도를 정상 계산했는가: harness-guard와 assessRisk가 모두 던지지 않았다. 둘 다 잡아 high로 두므로(fail-closed)
  // high만 보고는 가릴 수 없다. 오타 기준의 판정 생략은 정상 계산한 high에서만 한다(gates의 risk-gate는 따로 계산한다)
  let riskOk = false;
  try {
    let signals: RiskSignal[];
    let guardOk = true;
    try {
      signals = harnessGuard({ root: o.root, base: o.base, cfg: o.cfg, prBody: null }).signals;
    } catch {
      guardOk = false;
      signals = [{ risk: 'high', reason: 'harness-guard가 판정하지 못했다' }];
    }
    ({ risk, reasons } = assessRisk({ ...o, signals }));
    riskOk = guardOk;
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200);
    reasons = [`위험도를 계산하지 못했다: ${msg}`];
  }
  if (o.revert?.verified)
    return {
      risk,
      reasons: [...reasons, 'revert-check가 확인한 revert PR'],
      author,
      claude: false,
      codex: false,
    };
  // 오타 기준(ADR-0009): 소규모 계획만 본다. 위험도 high(제작자 승인이 걸린다)일 때만 LLM 판정을 생략한다
  if (size === 'small') {
    const t = tinyChange({ root: o.root, base: o.base, branch: o.branch });
    if (!t.ok) reasons = [...reasons, `오타 기준 불충족: ${t.reason}`];
    else if (!riskOk)
      reasons = [...reasons, '오타 기준 충족이나 위험도를 정상 계산하지 못해 판정한다'];
    else if (risk === 'high')
      return {
        risk,
        reasons: [...reasons, `오타 기준 충족: ${t.reason}`],
        author,
        claude: false,
        codex: false,
      };
    else reasons = [...reasons, `오타 기준 충족이나 위험도 ${risk}라 판정한다(제작자 승인 없음)`];
  }
  return { risk, reasons, author, ...reviewersFor(risk, author) };
}

export interface LevelPlan {
  level: string;
  claude: ReviewModel;
  codex: ReviewModel;
  /** 사람이 읽는 줄: 등급과 모델, 등급을 모르는 작성 모델 */
  lines: string[];
}

/** PR을 쓴 모델에 맞는 리뷰 모델(ADR-0010 결정 7). 커밋을 읽지 못하면 작성 모델을 모르는 것으로 본다(top) */
export function planLevel(o: {
  root: string;
  cfg: HarnessConfig;
  base: string;
  risk: Risk;
  /** 이 커밋까지의 작성 모델만 본다. 없으면 지금 HEAD */
  head?: string;
}): LevelPlan {
  let authors: Author[] = [];
  try {
    authors = prAuthors(o.root, o.base, o.head);
  } catch {
    // 아래에서 작성자 없음으로 본다
  }
  const r = reviewLevel({ authors, risk: o.risk, levels: o.cfg.review.levels });
  const by = authors.map(authorText).join(', ') || '모름';
  const lines = [
    `리뷰 모델: ${r.level} — claude ${authorText(r.claude)}, codex ${authorText(r.codex)}(작성: ${by})`,
  ];
  if (r.unknown.length)
    lines.push(`등급을 모르는 작성 모델(top으로 본다): ${r.unknown.join(', ')}`);
  return { level: r.level, claude: r.claude, codex: r.codex, lines };
}

/**
 * 계획만 담은 그 커밋에서 필요했던 검증자와 등급. 로컬 판정의 계획 승인(ADR-0010)을 다시 잴 때 쓴다: 계획 승인은 그 뒤의
 * 구현이 위험도를 올려도 유지되므로(CI의 원장과 같다) 지금 head가 아니라 판정한 커밋의 위험도로 정한다. 계산하지 못하면
 * 높음이다. harness-guard는 체크아웃만 볼 수 있어, 그 커밋이 보호 경로를 바꿨으면(신호가 있을 수 있으면) 높음으로 본다
 */
export function planHeadReview(o: {
  root: string;
  cfg: HarnessConfig;
  /** 그 커밋의 merge-base */
  base: string;
  branch: string;
  head: string;
}): { need: { claude: boolean; codex: boolean }; level: string } {
  let risk: Risk = 'high';
  let author = '';
  try {
    const prot = changedFiles(o.root, o.base, o.head).some((f) =>
      matchesAny(f.path, o.cfg.protectedPaths),
    );
    const signals: RiskSignal[] = prot ? [{ risk: 'high', reason: '보호 경로 변경' }] : [];
    const b = parseBranch(o.branch);
    const text = b ? planTextAt(o.root, o.head, b.id) : null;
    const fm = text === null ? null : parseDoc(text).frontmatter;
    author = typeof fm?.author === 'string' ? fm.author : '';
    risk = assessRisk({ ...o, signals }).risk;
  } catch {
    // 높음으로 둔다
  }
  return { need: reviewersFor(risk, author), level: planLevel({ ...o, risk }).level };
}
