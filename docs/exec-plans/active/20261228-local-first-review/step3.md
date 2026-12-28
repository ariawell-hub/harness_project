# Step 3: ready-once

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든·바꾼 파일: `scripts/ci/local-review.ts`, `scripts/ci/gates.ts`, `scripts/commands/pre-review.ts`
- `scripts/commands/pr-ready.ts`, `scripts/commands/check.ts`, `scripts/lib/approval.ts`, `scripts/hooks/rules.ts`, `scripts/runner/pr-state.ts`, `scripts/runner/run.ts`

## 작업

### 1. `pr-ready` (`local`일 때 더하는 것)

- 지금 조건을 모두 확인한 뒤, 차례로 본다.
  - 이 트리의 `check`가 통과했다. 캐시에 없으면 돌린다. `test`를 건너뛴 결과는 설계서 6절의 건너뛰기 조건일 때만 인정한다.
  - 로컬 원장으로 만든 증거가 `checkEvidence`를 통과한다. CI와 같은 함수를 쓴다.
- 증거 게시와 초안 해제를 나눈다. 로컬 원장에 판정이 있으면 증거 댓글을 먼저 만들거나 고치고, 그 다음 `checkEvidence`를 본다. 통과할 때만 초안을 해제한다.
  - 열린 P0·P1이 있어도 게시는 한다. 제작자가 지적과 지문을 보고 승인할 수 있어야 한다. 이때 초안은 그대로 두고, 고치거나 제작자에게 승인을 청하라고 출력한다.
  - 제작자가 승인해도 그 검증자의 마지막 판정은 수정 요청으로 남는다. CI와 같이 그 검증자로 `pre-review`를 다시 돌린다. `pre-review`는 승인 댓글을 읽어 `accepted`로 바꾼 원장을 검증자에게 넘기고, 새 차단 지적이 없으면 승인 판정이 나온다. 그 다음 `pr-ready`가 통과한다. 수정 요청 판정을 승인으로 바꿔 쓰는 규칙은 두지 않는다.
  - 증거를 다시 써도 지문이 같으면 제작자 승인은 남는다.
  - 댓글 쓰기가 실패하면 초안을 그대로 둔다.
- `--undo`는 지금과 같다. 증거 댓글은 지우지 않는다. 다음 `pr-ready`가 고친다.
- `local`에서는 위험도와 관계없이 모든 PR이 `pr-ready`를 거친다.

### 2. L1 훅 (`scripts/hooks/rules.ts`)

- `local`이면 위험도와 관계없이 초안이 아닌 `gh pr create`를 막는다.
- 증거 댓글의 표식이 든 댓글을 `gh pr comment`, `gh issue comment`, `gh api`, `curl`로 쓰거나 고치는 명령을 막는다. 본문 파일을 주면 그 파일을 읽어 본다. 읽지 못하면 막는다.
- `review-ledger.json`을 `Write`·`Edit`나 셸의 쓰기로 고치는 것을 막는다.
- `pr-ready`를 마친 브랜치의 push는 지금의 승인 요청 표시 규칙을 위험도와 관계없이 적용한다. `origin/main` 병합만 더한 push는 허용한다.
- 메시지에 "고치는 법"을 적는다.

### 3. `pr-state`와 `run`

- `pr-state`는 `local`의 초안 PR에서 빠진 필수 체크를 "준비 전이라 돌지 않는다"로 보인다. 준비된 PR의 분류는 지금과 같다.
- `local`이면 `run`은 시작하지 않고 이유를 출력한다.

### 4. 테스트

- `scripts/test/pr-ready.test.ts`: 증거가 없음, 열린 P1, `check` 실패, 댓글 쓰기 실패, 통과의 차례(댓글이 먼저, 초안 해제가 나중), 수정 요청 판정(열린 P1) → 게시만 하고 초안 유지 → 제작자 승인 → 재판정 없이는 거부 → 재판정 승인 → 통과로 이어지는 흐름
- `scripts/test/guard.test.ts`: 막는 명령과 막지 않는 명령(일반 댓글, 원장 읽기), `ci`에서 지금과 같은 것
- `scripts/test/pr-state.test.ts`: `local` 초안의 표시, 준비된 PR과 `ci`는 지금과 같은 것
- `scripts/test/runner.test.ts`: `local`이면 `run`이 시작하지 않는 것
- `scripts/selftest/scenarios/`에 증거를 손으로 쓰는 명령이 막히는 시나리오 하나

## Acceptance Criteria

```bash
node --test scripts/test/pr-ready.test.ts
node --test scripts/test/guard.test.ts
node --test scripts/test/pr-state.test.ts scripts/test/runner.test.ts scripts/test/runner-pr.test.ts
node scripts/harness.ts self-test
```

## 금지사항

- `pr-ready`에 증거나 `check`를 건너뛰는 옵션을 두지 마라. 이유: `local`에서는 이 확인이 리뷰를 거쳤다는 유일한 근거다.
- 훅으로 위조를 완전히 막는다고 문서나 메시지에 적지 마라. 이유: 훅은 우회될 수 있다(B9).
