# Step 2: local-evidence

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든 파일: `scripts/lib/review-level.ts`, `scripts/lib/author-model.ts`
- `scripts/ci/ledger.ts`, `scripts/ci/ledger-store.ts`, `scripts/ci/binding.ts`, `scripts/ci/gates.ts`, `scripts/ci/results.ts`, `scripts/ci/record.ts`, `scripts/ci/review-plan.ts`, `scripts/ci/plan-hash.ts`, `scripts/gates/plan-gate.ts`
- `docs/harness/design.md` 10.2절 (4), 10.3절 "승인 결속 기준", 10.4절

## 작업

### 1. 설정 `ci.reviewMode`

- 값은 `ci`와 `local`이고 없으면 `ci`다. 다른 값은 설정 오류다. 판정 job은 main의 설정에서 읽는다. PR이 이 값을 바꿔도 그 PR의 판정에는 쓰이지 않는다. 바꾸는 PR은 `harness-guard`가 위험도 높음으로 올린다.

### 2. 로컬 원장

- `local`이면 `pre-review`가 판정을 원장(`applyVerdict`, `applyPlanReview`)에 적용해 `$(git rev-parse --git-dir)/harness/review-ledger.json`에 둔다. 동결, 재판정 횟수, P0·P1을 닫는 규칙은 CI 원장과 같은 함수를 쓴다.
- 반박과 제작자의 `/harness accept`는 지금처럼 PR 댓글에서 읽는다. 재현 job은 없으므로 재현 결과는 빈 값이다.
- `ci`에서는 지금처럼 원장에 쓰지 않는다.

### 3. 증거 (`scripts/ci/local-review.ts`)

- 형식: `{ version: 1, reviews: { reviewer, mode: 'code' | 'plan', verdict, headSha, patch, model, effort, cli, promptHash, planHash, at }[], ledger }`. 판정한 head와 patch-id는 증거 전체가 아니라 판정마다 둔다. 검증자마다 마지막 `code` 판정과 마지막 `plan` 판정만 담는다.
- 순수 함수 `checkEvidence(o)`가 `review/claude`, `review/codex`, `review-ledger`의 상태와 계획 승인을 돌려준다. 아래를 모두 만족해야 success다.
  - 증거 댓글의 작성자가 설정 `github.bot`이나 `github.owner`다. 증거 댓글이 둘 이상이면 error다.
  - 필요한 검증자마다 따로 본다: 그 판정의 head가 지금 head이거나, 지금 head가 그 head에 main 병합만 더한 갱신이다. 한 검증자의 승인이 다른 검증자의 옛 승인을 살리지 않는다. 뒤의 경우는 `binding.ts`의 이어받기 조건을 그대로 쓴다. patch-id와 파일 비교는 `gates`가 git으로 다시 계산하고 증거에 적힌 값만 믿지 않는다.
  - 위험도에 필요한 검증자(`reviewersFor`)의 마지막 판정이 모두 승인이다. 계획만 담은 head가 아니면 `mode: code`의 승인만 센다. `plan` 승인은 G1에만 쓴다. 필요하지 않은 검증자는 "해당 없음(통과)"이다. 오타 기준(ADR-0009)과 확인된 revert PR의 처리는 지금과 같다.
  - 리뷰 모델과 강도가 `gates`가 커밋 트레일러로 다시 계산한 등급의 값이거나 더 높은 등급의 값이다.
  - 프롬프트 해시가 main이나 1라운드 base의 프롬프트와 같다.
  - 원장에 열린 P0·P1이 없다. `accepted`인 지적은 `gates`가 제작자의 승인 댓글을 기존 함수(`accept-load.ts`)로 다시 확인하고, 승인이 없으면 열린 지적으로 본다.
- 읽지 못하거나 형식이 틀리면 세 상태 모두 error다(fail-closed). 설명은 `로컬 승인 (<모델>/<강도>) patch:<id>` 꼴이다.
- 증거의 글은 PR 작성자가 쓴 값이다. 설명과 요약에 넣을 때 `oneLine`·`cleanDescription`을 거친다.

### 4. `gates`와 기록

- `local`이면 판정 결과에 세 상태를 더하고 기록 job이 함께 쓴다. `ci`이면 더하지 않고, 결과 파일에 들어 있어도 기록 job이 쓰지 않는다.
- `review/*`와 `review-ledger`를 쓰는 주체는 main의 설정 하나가 정한다. `local`이면 `review-plan`이 `skip=true`를 내서 판정과 기록 job이 돌지 않고, `record-review`도 쓰기를 거부한다. 워크플로 파일은 바꾸지 않아도 된다.

  | main의 설정 | 변수 `REVIEW_MODE` | 상태를 쓰는 쪽 | 결과                                                               |
  | ----------- | ------------------ | -------------- | ------------------------------------------------------------------ |
  | `ci`        | 없음               | 판정 워크플로  | 지금과 같다                                                        |
  | `ci`        | `local`            | 없음           | 판정이 돌지 않아 병합이 막힌다                                     |
  | `local`     | 없음               | `gates`        | 증거로 판정한다. 초안에서도 `check`·`gates`와 첫 job의 요금이 든다 |
  | `local`     | `local`            | `gates`        | 이 계획의 목표 상태다                                              |

- 설정을 `local`로 바꾸기 전에 받은 CI 승인은 이어지지 않는다. `gates`가 증거를 요구해 다시 쓴다.
- `plan-gate`의 G1은 `local`에서 원장 대신 증거의 계획 승인을 본다. 해시와 필요한 검증자의 규칙은 같다.
- 결과 파일의 크기 상한(`RESULTS_MAX_BYTES`)을 지킨다.

### 5. 테스트

- `scripts/test/local-review.test.ts`: 위 조건마다 통과와 거부. 남의 댓글, 둘 이상의 증거, 다른 head, 한 검증자의 승인만 옛 head의 것, `plan` 승인만 있는 코드 head, 제작자 댓글이 없는 `accepted`, 공백만 바꾼 커밋, 낮은 등급의 모델, 열린 P1, 깨진 형식
- `scripts/test/gates.test.ts`, `scripts/test/plan-gate.test.ts`: 두 방식의 결과, PR이 설정을 `local`로 바꿔도 main의 값을 쓰는 것
- `scripts/test/review-plan.test.ts`, `scripts/test/record.test.ts`(없으면 그 함수를 보는 기존 테스트 파일): main의 설정이 `local`이면 판정도 기록도 하지 않는 것, `ci`이면 지금과 같은 것
- `scripts/test/pre-review.test.ts`: 로컬 원장의 라운드와 동결, `ci`에서 쓰지 않는 것

## Acceptance Criteria

```bash
node --test scripts/test/local-review.test.ts
node --test scripts/test/gates.test.ts scripts/test/plan-gate.test.ts
node --test scripts/test/pre-review.test.ts scripts/test/ledger.test.ts
```

## 금지사항

- 증거에 적힌 patch-id, 위험도, 등급, 제작자 승인을 다시 계산하지 않고 믿지 마라. 이유: 증거는 작성자가 쓰는 값이다.
- `ci` 방식의 판정, 원장, 기록의 동작을 바꾸지 마라. 이유: 되돌릴 길이고, 외부 개발자가 있는 리포가 쓴다.
- 로컬 판정을 검증 App의 CI 판정과 같은 문구로 기록하지 마라. 이유: 보장 수준이 다르다는 것이 상태에 보여야 한다.
