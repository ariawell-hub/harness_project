// 로컬 판정 방식(ADR-0010) 테스트의 공용 자료: 계획만 담은 커밋과 코드 커밋이 있는 PR 리포, 그 PR의 증거와 댓글.
import path from 'node:path';
import { emptyLedger, type Entry, type Ledger, type Reviewer } from '../ci/ledger.ts';
import type { IssueComment } from '../ci/ledger-store.ts';
import { promptHash } from '../ci/local-evidence.ts';
import { renderEvidence, type Evidence, type LocalReview } from '../ci/local-review.ts';
import type { AcceptComment } from '../ci/owner-accept.ts';
import { REVIEWER_PROMPTS, pinnedPrompt, promptFiles } from '../ci/review-round.ts';
import { loadConfig, type HarnessConfig } from '../lib/config.ts';
import { commitAll, fixtureConfig, gitInit, sh, tmp, write } from './helpers.ts';

export const ID = '20261228-demo';
export const DIR = `docs/exec-plans/active/${ID}`;
export const BRANCH = `feat/${ID}-s0`;
/** fixtureConfig의 계정 */
export const BOT = 'harness-bot';
export const OWNER = 'maker';

const PLAN = (risk: string, author: string) => `---
id: ${ID}
issue: 3
type: feat
status: active
size: medium
risk: ${risk}
author: ${author}
owner: runner-1
claimed_at: 2026-12-28T09:00:00+09:00
---
# 데모

## 목표와 수용 기준
- 데모 함수를 만든다

## 범위 / 비범위
- src/demo.ts만

## 관련 파일·문서
- src/demo.ts

## 발견 사항
- 없음

## 검증 방법과 결과
- node --test
`;
export const STEP = (what = '파일을 만든다') =>
  `# Step 0: s0\n\n## 작업\n- ${what}\n\n## Acceptance Criteria\n\`\`\`bash\ntest -f src/demo.ts\n\`\`\`\n`;
const INDEX = (status: string) =>
  JSON.stringify({
    plan: ID,
    steps: [
      { step: 0, name: 's0', status },
      { step: 1, name: 's1', status: 'pending' },
    ],
  });

/** 작성 모델 트레일러가 있는 커밋. 기본은 top 등급의 값이다 */
export const commitBy = (root: string, msg: string, author = 'claude-opus-5-6/xhigh') =>
  commitAll(root, `${msg}\n\nHarness-Author: ${author}`);

export interface LocalRepo {
  root: string;
  /** main의 설정. PR 트리의 설정과 다를 수 있다 */
  cfg: HarnessConfig;
  base: string;
  /** 계획만 담은 커밋 */
  planHead: string;
  /** 구현까지 담은 커밋. `code: false`면 planHead와 같다 */
  head: string;
}

export const fetchMain = (root: string) =>
  sh('git', ['update-ref', 'refs/remotes/origin/main', 'refs/heads/main'], root);

/** main에서 파일 하나를 바꾸고 PR 브랜치로 돌아온다. main의 새 끝을 돌려준다 */
export function advanceMain(root: string, file: string, content: string): string {
  sh('git', ['checkout', '-q', 'main'], root);
  write(root, file, content);
  const sha = commitAll(root, `main: ${file}`);
  fetchMain(root);
  sh('git', ['checkout', '-q', BRANCH], root);
  return sha;
}

export function localRepo(
  o: {
    reviewMode?: string;
    risk?: string;
    author?: string;
    /** 계획 커밋의 작성 모델 */
    planBy?: string;
    code?: boolean;
    config?: Record<string, unknown>;
  } = {},
): LocalRepo {
  const root = path.join(tmp('local-review-'), 'pr');
  gitInit(root);
  const ci = { reviewMode: o.reviewMode ?? 'local', recorderBot: 'recorder[bot]' };
  write(
    root,
    'harness.config.json',
    JSON.stringify(fixtureConfig({ planReview: { required: true }, ci, ...o.config })),
  );
  for (const f of ['prompt.md', 'prompt-codex.md', 'prompt-plan.md'])
    write(root, `scripts/cross-review/${f}`, `${f}의 지시\n`);
  const base = commitAll(root, 'init');
  fetchMain(root);
  sh('git', ['checkout', '-q', '-b', BRANCH], root);
  write(root, `${DIR}/plan.md`, PLAN(o.risk ?? 'normal', o.author ?? 'claude-code'));
  write(root, `${DIR}/step0.md`, STEP());
  write(root, `${DIR}/step1.md`, STEP().replace('Step 0: s0', 'Step 1: s1'));
  write(root, `${DIR}/index.json`, INDEX('pending'));
  const planHead = commitBy(root, 'plan', o.planBy);
  let head = planHead;
  if (o.code ?? true) {
    write(root, 'src/demo.ts', 'export const a = 1;\n');
    write(root, `${DIR}/index.json`, INDEX('completed'));
    head = commitBy(root, 'code');
  }
  return { root, cfg: loadConfig(root), base, planHead, head };
}

/** top 등급의 리뷰 모델 */
const MODEL: Record<Reviewer, Pick<LocalReview, 'model' | 'effort'>> = {
  claude: { model: 'claude-opus-5-6', effort: 'xhigh' },
  codex: { model: 'gpt-6.3-astra', effort: 'high' },
};

export function review(
  r: LocalRepo,
  reviewer: Reviewer,
  mode: LocalReview['mode'] = 'code',
  over: Partial<LocalReview> = {},
): LocalReview {
  const files = promptFiles(REVIEWER_PROMPTS[reviewer], mode);
  return {
    reviewer,
    mode,
    verdict: 'approve',
    headSha: mode === 'plan' ? r.planHead : r.head,
    patch: '',
    ...MODEL[reviewer],
    cli: 'fake 1.0.0',
    promptHash: promptHash(pinnedPrompt({ baseDir: r.root, promptBase: r.base, files })),
    planHash: '',
    at: '2026-12-28T00:00:00.000Z',
    ...over,
  };
}

export const entry = (over: Partial<Entry> = {}): Entry => ({
  id: 'F1',
  severity: 'P1',
  reviewer: 'codex',
  file: 'src/demo.ts',
  line: 1,
  title: '값이 틀리다',
  repro: '',
  status: 'open',
  note: '',
  round: 1,
  rejectedBy: [],
  evidenceHash: '0123456789abcdef',
  ...over,
});

/** 두 검증자가 구현과 계획을 모두 승인한 증거 */
export function evidence(
  r: LocalRepo,
  o: { reviews?: LocalReview[]; findings?: Entry[]; ledger?: Partial<Ledger> } = {},
): Evidence {
  const reviews = o.reviews ?? [
    review(r, 'claude', 'plan'),
    review(r, 'codex', 'plan'),
    review(r, 'claude'),
    review(r, 'codex'),
  ];
  return {
    version: 1,
    reviews,
    ledger: {
      ...emptyLedger(r.base),
      rounds: reviews.map((x) => ({ reviewer: x.reviewer, head: x.headSha, id: ROUND_ID })),
      findings: o.findings ?? [],
      ...o.ledger,
    },
  };
}

export const ROUND_ID = '0123456789abcdef';

export const comment = (body: string, login = BOT): IssueComment => ({
  id: 1,
  user: { login },
  body,
});
export const ownerComment = (body: string, over: Partial<AcceptComment> = {}): AcceptComment => ({
  databaseId: 9,
  author: { login: OWNER },
  body,
  createdAt: '2026-12-28T01:00:00Z',
  lastEditedAt: null,
  editor: null,
  userContentEdits: { totalCount: 0 },
  ...over,
});

/** PR 댓글: 증거와 제작자 댓글 */
export const comments = (e: Evidence | null, accepts: AcceptComment[] = []) => ({
  list: async () => (e ? [comment(renderEvidence(e))] : []),
  accepts: async () => accepts,
});
