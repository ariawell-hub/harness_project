# Step 1: reviewer-level

## 읽어야 할 파일

- `docs/exec-plans/active/20261222-pre-review-level/plan.md`
- 앞 step에서 만든·바꾼 파일: `scripts/commands/pre-review.ts`, `scripts/commands/pre-review-claude.ts`, `scripts/test/pre-review.test.ts`, `scripts/test/pre-review-claude.test.ts`, `scripts/test/fixtures/fake-claude.ts`
- `scripts/ci/review-plan.ts`(`reviewersFor`, `planAuthor`, `planReview`), `scripts/lib/plan-read.ts`
- `docs/harness/workflow.md` 5절 "push 전 사전 리뷰", `docs/harness/design.md` 10.1절과 13.3절의 "로컬 사전 점검", `docs/decisions/ADR-0008-actions-cost.md`의 A2 행과 갱신 이력

## 작업

### 1. 리뷰어 고르기 (`scripts/commands/pre-review.ts`)

- 순수 함수 `localReviewers(o: { risk, size, author, ci })`를 내보낸다. `ci`는 `planReview`가 돌려준 CI 검증자(`{ claude, codex }`)다. 돌려주는 값은 `{ claude: boolean; codex: boolean; reason: string }`이다.
  - `risk === 'high'`이거나 `size`가 `large`이거나 `size`를 모르면(빈 값, 알 수 없는 값) `ci` 그대로다.
  - 그 밖이면 `reviewersFor('low', author)`와 `ci`가 함께 고른 검증자다(둘 다 참인 것만).
  - 그래서 CI가 돌리지 않는 검증자는 어느 경우에도 고르지 않는다.
  - `reason`은 출력에 쓰는 한 줄이다. 예: "위험도 high → CI 검증자 모두", "규모 medium·위험도 normal → 작성 도구(claude-code)와 다른 검증자 하나".
- 계획의 `size`는 판정 폴더(PR 트리)의 계획 frontmatter에서 읽는다. `planAuthor`처럼 계획을 찾고 읽는 데 실패하면 빈 값을 돌려주고 던지지 않는다.
- `--reviewer`를 주지 않으면 `localReviewers`로 고르고 "리뷰어: <이름들> — <이유>"를 낸다. 위험도와 `ci`는 `planReview`의 값을 쓴다. 고른 것이 없으면 "해당 없음"(종료 코드 0)이다.
- `--reviewer`를 주면 지금처럼 그 검증자만 돈다.

### 2. 두 리뷰어 실행 (`pre-review.ts`)

- 판정 폴더 준비와 검증 입력은 한 번만 한다. 고른 리뷰어를 Claude, Codex 순서로 하나씩 돈다. 리뷰어마다 라운드 입력을 그 검증자로 다시 쓴다.
- 앞 리뷰어의 결과(0·1·2)와 관계없이 다음 리뷰어를 돈다.
- 리뷰어별 출력 줄은 `pre-review: [<검증자>] …`로 시작한다. 리뷰어를 하나만 돌릴 때도 같다.
- 종료 코드: 한 리뷰어라도 1이면 1, 아니면 한 리뷰어라도 2면 2, 모두 0이면 0. 마지막 줄에 리뷰어별 결과를 한 줄로 요약한다(예: `pre-review: 결과 — claude 차단 지적 없음, codex 수정 요청`).
- `--probe-only`면 고른 리뷰어의 사전 측정만 차례로 한다.

### 3. 테스트 (`scripts/test/pre-review.test.ts`, `scripts/test/pre-review-claude.test.ts`)

- `localReviewers` 표
  - low·small·claude-code → codex만, low·large·claude-code → codex만(CI가 하나만 돌린다)
  - normal·medium·claude-code → codex만, normal·medium·codex → claude만, normal·small·사람(빈 author) → codex만
  - normal·large → 둘, high·small → 둘, normal·크기 모름 → 둘
  - `ci`가 Codex만이면(low) large여도 Codex만, `ci`가 둘 다 거짓이면 아무것도 고르지 않는다
- 명령(가짜 Claude·Codex)
  - 기본 고르기: 위험도 high인 계획 → 두 리뷰어 모두 불린다(Claude가 먼저). 위험도 normal·규모 medium·작성 claude-code인 계획 → Codex만 불린다. 출력에 고른 리뷰어와 이유가 있다.
  - 종료 코드 조합: (0, 0) → 0, (1, 0) → 1, (0, 1) → 1, (2, 1) → 1, (0, 2) → 2, (2, 0) → 2. 앞 리뷰어가 1이나 2여도 다음 리뷰어가 불린다.
  - 리뷰어별 라운드 입력: Claude와 Codex의 직전 판정 head가 다른 원장을 준비한다. 가짜 Claude·Codex가 불린 시점에 판정 폴더의 라운드 입력(`.harness-review/ledger.md`와 `round-changed.txt`)을 기록하게 하고, 각자의 검증자·라운드·바뀐 파일이 그 검증자의 원장 기록과 맞는지 단언한다(두 번째 리뷰어가 첫 번째의 입력을 받지 않는다).
  - 리뷰어별 줄의 접두어와 마지막 요약 줄.
  - `--reviewer codex`면 위험도 high여도 Codex만 불린다.

### 4. 절차와 문서

- `docs/harness/workflow.md` 5절 "push 전 사전 리뷰"
  - 리뷰어 고르기 규칙(위험도 high나 규모 large면 CI 검증자 모두, 그 밖은 작성 도구와 다른 검증자 하나)과, 명령이 고른 리뷰어를 알려 준다는 것.
  - 종료 코드의 합치는 규칙. 3회 상한은 명령 한 번을 1회로 센다. 남은 리뷰어만 다시 돌릴 때는 `--reviewer <검증자>`를 쓴다.
  - Windows: Claude의 `.exe` 경로를 `HARNESS_CLAUDE_CMD`로 줄 수 있다. Claude 사전 측정은 작은 모델을 한 번 부른다(`--probe-only` 포함).
  - "CI와 같은 Codex 판정"처럼 Codex만 적힌 문장을 고친다.
- `docs/harness/design.md`: 10.1절의 사전 리뷰 문장, 13.3절 "로컬 사전 점검"의 `pre-review` 설명(Claude 판정의 격리: `--restricted`와 사전 측정, 리뷰어 고르기).
- `docs/decisions/ADR-0008-actions-cost.md`: 갱신 이력에 이 계획(Issue #321)의 변경을 한 줄 더한다. A2 행의 결정은 바꾸지 않는다.
- `docs/harness/changes/20261222-pre-review-level-s1.md`에 한 줄을 쓴다.

### 5. Windows 손 확인(AC 밖)

- step0이 병합된 main 체크아웃에서 이 worktree로 `node scripts/harness.ts pre-review --worktree <경로> --reviewer claude --probe-only`를 돌려 항목이 모두 기대대로인지 진행 로그에 적는다.
- 이 step의 구현 head는 같은 진입점의 `--reviewer claude`로 사전 리뷰를 받고 결과를 진행 로그에 적는다. 기본 고르기는 이 step이 병합되기 전에는 main 진입점에 없으므로 위 3의 통합 테스트로 확인한다.

## Acceptance Criteria

```bash
node --test scripts/test/pre-review.test.ts scripts/test/pre-review-claude.test.ts
grep -n "HARNESS_CLAUDE_CMD" docs/harness/workflow.md
grep -nF -- "--reviewer" docs/harness/workflow.md
node -e "const s=require('fs').readFileSync('docs/harness/design.md','utf8').split('\n');const sec=a=>{const i=s.findIndex(l=>l.startsWith(a));const j=s.findIndex((l,k)=>k>i&&/^#{2,3} /.test(l));return s.slice(i,j<0?undefined:j)};const hit=(a,re)=>sec(a).some(l=>/pre-review/.test(l)&&/Claude/.test(l)&&re.test(l));process.exit(hit('### 10.1 ',/./)&&hit('### 13.3 ',/--restricted/)?0:1)"
grep -n "#321" docs/decisions/ADR-0008-actions-cost.md
test -f docs/harness/changes/20261222-pre-review-level-s1.md
node scripts/harness.ts check
```

## 금지사항

- CI가 그 위험도에서 돌리지 않는 검증자를 기본 고르기에 넣지 마라. 이유: 사전 리뷰의 목적은 CI 판정 라운드를 줄이는 것이다(의사결정 로그).
- 규모를 모를 때 검증자를 줄이는 쪽으로 정하지 마라. 이유: 틀리면 CI에서 지적이 나와 라운드가 는다. 늘리는 쪽은 사용량만 는다.
- 앞 리뷰어의 결과로 다음 리뷰어를 건너뛰지 마라. 이유: 지적을 한 번에 고쳐야 push와 판정 라운드가 준다.
- `.github/workflows/`와 `scripts/ci/`를 바꾸지 마라. 이유: CI 판정은 그대로 둔다(제작자 결정).
- runner가 사전 리뷰를 돌리게 하지 마라. 이유: Issue #317의 범위다.
- 사전 리뷰 결과를 커밋 상태·PR 댓글·원장에 쓰지 마라. 이유: 병합 판단에는 CI 판정만 쓴다(설계서 10.1절).
