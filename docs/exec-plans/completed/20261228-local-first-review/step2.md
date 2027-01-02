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
- `local`이면 `pre-review`가 고르는 검증자는 `reviewersFor`의 결과 그대로다. 규모로 줄이지 않는다(`localReviewers`의 규칙은 `ci`에만 쓴다). 증거가 요구하는 수와 같아야 한다.
- 반박은 PR 댓글에서 읽되 로컬 원장의 지적 번호로 맞춘다. 지금 함수는 검증 App의 원장 댓글이 없으면 빈 배열을 돌려주므로 그대로 쓸 수 없다. 재현 job은 없으므로 재현 결과는 빈 값이다.
- 제작자 승인은 `local`에서 `/harness accept F<번호> <지문>`이다. 지문은 지적의 등급, 파일, 제목, 근거 해시를 해시한 앞 12자다. 원장 항목에는 근거가 없으므로 로컬 원장에만 등록할 때의 근거 해시를 선택 필드로 더한다(`ci` 원장에는 쓰지 않는다). `note`는 판정마다 바뀌므로 지문에 넣지 않는다. `gates`와 로컬이 원장의 지적에서 다시 계산해 같을 때만 인정한다. 댓글 작성자가 제작자이고 고쳐진 적이 없어야 하는 규칙은 지금과 같다. 게시 시각 규칙은 `local`에 쓰지 않는다. 지문이 없는 승인은 `local`에서 인정하지 않고 이유를 알린다.
- 증거 댓글은 열린 지적마다 번호, 등급, 파일, 제목, 지문과 그대로 붙여 쓸 승인 줄을 사람이 읽게 보인다.
- `ci`에서는 지금처럼 원장에 쓰지 않는다.

### 3. 증거 (`scripts/ci/local-review.ts`)

- 형식: `{ version: 1, reviews: { reviewer, mode: 'code' | 'plan', verdict, headSha, patch, model, effort, cli, promptHash, planHash, at }[], ledger }`. 판정한 head와 patch-id는 증거 전체가 아니라 판정마다 둔다. 검증자마다 마지막 `code` 판정과 마지막 `plan` 판정만 담는다.
- 순수 함수 `checkEvidence(o)`가 `review/claude`, `review/codex`, `review-ledger`의 상태와 계획 승인을 돌려준다. 아래를 모두 만족해야 success다.
  - 작성자가 설정 `github.bot`이나 `github.owner`인 댓글만 증거로 본다. 다른 계정이 단 표식 댓글은 세지 않고 건너뛴다(공개 리포에서 외부인이 댓글로 병합을 막지 못하게 한다. 지금 원장 읽기와 같다). 허용된 작성자의 증거가 둘 이상이면 error다.
  - `code` 판정은 필요한 검증자마다 따로 head에 묶는다: 그 판정의 head가 지금 head이거나, 지금 head가 그 head에 main 병합만 더한 갱신이다. 한 검증자의 승인이 다른 검증자의 옛 승인을 살리지 않는다. 뒤의 경우는 `binding.ts`의 이어받기 조건을 그대로 쓴다. patch-id와 파일 비교는 `gates`가 git으로 다시 계산하고 증거에 적힌 값만 믿지 않는다.
  - 위험도에 필요한 검증자(`reviewersFor`)의 마지막 판정이 모두 승인이다. 계획만 담은 head가 아니면 `mode: code`의 승인만 센다. `plan` 판정은 G1과, 계획만 담은 head의 `review/*`에만 쓴다. 둘 다 head가 아니라 아래 조건으로 묶는다. 판정한 head가 계획만 담았고(`gates`가 git으로 다시 본다) 그 head에서 다시 계산한 계획 핵심 섹션의 해시가 지금 PR의 해시와 같으면 승인이다. 증거에 적힌 `planHash`를 그대로 믿지 않는다. 그 뒤에 구현 커밋이 더해져도 유지되고, 핵심 섹션이 바뀌면 무효다. 지금 `plan-gate`의 규칙과 같다. 필요하지 않은 검증자는 "해당 없음(통과)"이다. 오타 기준(ADR-0009)과 확인된 revert PR의 처리는 지금과 같다.
  - 리뷰 모델과 강도가 `gates`가 커밋 트레일러로 다시 계산한 등급의 값이거나 더 높은 등급의 값이다.
  - 프롬프트 해시가 main이나 1라운드 base의 프롬프트와 같다. 1라운드 base는 증거에 적힌 값이므로, `gates`가 git으로 그 커밋이 `origin/main`의 조상인지 확인한 뒤에만 쓴다.
  - 원장에 열린 P0·P1이 없다. `accepted`인 지적은 `gates`가 제작자의 승인 댓글을 기존 함수(`accept-load.ts`)로 읽고 지문을 맞춰 다시 확인한다. 승인이 없으면 열린 지적으로 본다.
- 증거가 없거나, 읽지 못하거나, 형식이 틀리면 위험도와 관계없이 세 상태 모두 error다(fail-closed). 성공의 설명은 `로컬 승인 (<모델>/<강도>) patch:<id>` 꼴이다.
- 성공이 아니면 설명을 고정된 사유 코드로 시작한다. 코드는 상수 하나(`EVIDENCE_REASONS`)에 두고 step5의 시험도 이 값을 쓴다. 원인이 다르면 코드도 다르다.

  | 코드                  | 뜻                                                    | 상태    |
  | --------------------- | ----------------------------------------------------- | ------- |
  | `evidence-missing`    | 댓글을 끝까지 읽었고 허용된 작성자의 증거 댓글이 없다 | error   |
  | `evidence-unreadable` | 댓글을 읽지 못했다                                    | error   |
  | `evidence-invalid`    | 허용된 작성자의 증거가 형식이 틀리거나 둘 이상이다    | error   |
  | `evidence-stale`      | 다른 head나 다른 변경의 판정이다                      | failure |
  | `review-missing`      | 필요한 검증자의 판정이 없다                           | failure |
  | `review-changes`      | 그 검증자의 마지막 판정이 수정 요청이다               | failure |
  | `level-low`           | 정한 등급보다 낮은 모델이나 강도다                    | failure |
  | `prompt-mismatch`     | 프롬프트 해시가 다르다                                | failure |
  | `open-blocking`       | 원장에 열린 P0·P1이 있다(`review-ledger`)             | failure |

- 증거의 글은 PR 작성자가 쓴 값이다. 설명과 요약에 넣을 때 `oneLine`·`cleanDescription`을 거친다.

### 4. `gates`와 기록

- `local`이면 판정 결과에 세 상태를 더하고 기록 job이 함께 쓴다. `ci`이면 더하지 않고, 결과 파일에 들어 있어도 기록 job이 쓰지 않는다.
- `review/*`와 `review-ledger`를 쓰는 주체는 main의 설정 하나가 정한다. `local`이면 `review-plan`이 `claude=false`, `codex=false`를 내서 판정 job이 돌지 않고, `record-review`와 `ledger-ci-failure`는 아무것도 쓰지 않고 정상 종료한다. `review-plan`의 `skip` 출력은 워크플로에 이어져 있지 않으므로 쓰지 않는다. 이 step에서는 워크플로 파일을 바꾸지 않는다.

  | main의 설정 | 변수 `REVIEW_MODE` | 상태를 쓰는 쪽 | 결과                                                                               |
  | ----------- | ------------------ | -------------- | ---------------------------------------------------------------------------------- |
  | `ci`        | 없음               | 판정 워크플로  | 지금과 같다                                                                        |
  | `ci`        | `local`            | 없음           | 판정이 돌지 않아 병합이 막힌다                                                     |
  | `local`     | 없음               | `gates`        | 증거로 판정한다. 초안에서도 `check`·`gates`가 돌고 판정 워크플로의 짧은 job이 돈다 |
  | `local`     | `local`            | `gates`        | 이 계획의 목표 상태다                                                              |

- 설정을 `local`로 바꾸기 전에 받은 CI 승인은 이어지지 않는다. `gates`가 증거를 요구해 다시 쓴다.
- `plan-gate`의 G1은 `local`에서 원장 대신 `checkEvidence`가 돌려준 계획 승인을 본다. `plan-gate`는 지금처럼 두 검증자를 모두 요구하므로, `reviewersFor`가 필요 없다고 한 검증자는 승인한 것으로 돌려준다(CI에서 "해당 없음(통과)"이 하는 일과 같다). 위험도는 `gates`가 다시 계산한 값이다.
- 결과 파일의 크기 상한(`RESULTS_MAX_BYTES`)을 지킨다.

### 5. 테스트

- `scripts/test/local-review.test.ts`: 위 조건마다 통과와 거부, 거부는 상태와 사유 코드까지 단언한다. 남의 표식 댓글만 있음(`evidence-missing`), 정상 증거와 남의 표식 댓글이 함께 있음(통과), 허용된 작성자의 둘 이상의 증거, 다른 head, 한 검증자의 승인만 옛 head의 것, `plan` 승인만 있는 코드 head, 계획 승인 뒤 구현을 더한 head의 G1 통과, 계획 핵심 섹션을 바꾼 head의 G1 거부, 계획만 담은 head의 `review/*` 통과와 거부, `note`가 바뀌어도 같은 지문, 제작자 댓글이 없는 `accepted`, 지문이 다른 승인, 번호가 다른 지적으로 바뀐 승인, `origin/main`의 조상이 아닌 1라운드 base, 공백만 바꾼 커밋, 낮은 등급의 모델, 열린 P1, 깨진 형식
- `scripts/test/gates.test.ts`, `scripts/test/plan-gate.test.ts`: 두 방식의 결과, 위험도 low인 중규모 계획이 검증자 하나의 승인으로 G1을 통과하는 것, PR이 설정을 `local`로 바꿔도 main의 값을 쓰는 것
- `scripts/test/review-mode.test.ts`: main의 설정이 `local`이면 `review-plan`이 두 검증자를 모두 끄고 `record-review`·`ledger-ci-failure`가 쓰지 않는 것, `ci`이면 지금과 같은 것
- `scripts/test/pre-review.test.ts`: 로컬 원장의 라운드와 동결, `local`에서 위험도 normal·규모 medium이면 두 검증자를 모두 부르는 것, `ci`에서 원장을 쓰지 않는 것

## Acceptance Criteria

```bash
node --test scripts/test/local-review.test.ts scripts/test/review-mode.test.ts
node --test scripts/test/gates.test.ts scripts/test/plan-gate.test.ts
node --test scripts/test/pre-review.test.ts scripts/test/ledger.test.ts scripts/test/record.test.ts
```

## 금지사항

- 증거에 적힌 patch-id, 위험도, 등급, 제작자 승인을 다시 계산하지 않고 믿지 마라. 이유: 증거는 작성자가 쓰는 값이다.
- `ci` 방식의 판정, 원장, 기록의 동작을 바꾸지 마라. 이유: 되돌릴 길이고, 외부 개발자가 있는 리포가 쓴다.
- 로컬 판정을 검증 App의 CI 판정과 같은 문구로 기록하지 마라. 이유: 보장 수준이 다르다는 것이 상태에 보여야 한다.
