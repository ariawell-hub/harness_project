# Step 3: merge-trial

## 읽어야 할 파일

- `lab/local-first/README.md`의 "시험 결과"
- `docs/decisions/ADR-0010-local-first-review.md`의 "예상 금액", "되돌리는 조건"
- `docs/harness/actions-cost.md`

## 작업

### 1. 표본

- 거부 시험을 통과한 뒤에 열어 `local`로 병합한 실제 작업 PR의 처음 3개다(Issue #339와 #343의 PR). 이 계획의 step PR은 세지 않는다. 비용을 본 뒤에 표본을 바꾸지 않는다.
- 적어도 하나는 코드를 바꾸고, 적어도 하나는 계획 검증(G1)을 거친다. 처음 3개가 이것을 채우지 못하면 채울 때까지 표본을 더하고, 더한 것까지 모두 평균에 넣는다.

### 2. 재는 것

- PR마다: head의 수, 초안 해제의 수, 실행과 돈 job의 수(초안일 때와 준비 완료 뒤), 병합 커밋의 main `check` 결과, 되돌리기 PR의 유무
- 금액: 세 PR이 병합되고 마지막 실행이 끝난 뒤 `node scripts/harness.ts actions-cost --since <첫 PR을 연 날> --until <마지막 병합일> --save lab/local-first/trial-cost.json`을 돌린다.
  - PR당 금액 = (표본 PR에 이어진 job + 표본의 병합 커밋으로 main에서 돈 job + PR을 찾지 못한 job)의 금액 합 ÷ 표본의 수. 다시 실행한 시도도 넣는다. 찾지 못한 job을 모두 넣는 것은 금액이 낮게 보이지 않게 하려는 것이다.
  - 단가를 모르는 러너의 분이 0이 아니면 금액을 정하지 않는다. 단가를 더한 뒤 다시 모은다.

### 3. 결정과 마무리

- 결과를 "시험 결과"에 적고 제작자에게 통과 여부와 시험 뒤의 방식을 한 번에 묻는다. 답을 README에 `병합 시험: 통과`(또는 `미달`)와 `시험 뒤의 방식: ci`(또는 `local`)로 적는다. 금액이 $0.07을 넘거나 main에서 실패가 생겼으면 `미달`이고, 방식은 `ci`다.
- 방식이 `ci`면 SECURITY.md의 끄는 순서대로 제작자가 변수를 먼저 지운 뒤, 이 step의 PR에서 설정을 `ci`로 바꾼다. 방식이 `local`이면 설정을 그대로 둔다.
- `docs/SECURITY.md`, `docs/harness/workflow.md`, `docs/harness/design.md`, ADR-0010, `lab/local-first/README.md`의 "시험이 끝나기 전에는 켜지 않는다"를 시험 결과로 바꾼다. ADR-0010의 "예상 금액"에 잰 값을 더한다.
- 변경 조각 `docs/harness/changes/20270102-local-trial-s3.md`를 더한다.

## Acceptance Criteria

```bash
grep -nE '^병합 시험: (통과|미달)' lab/local-first/README.md
MODE=$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'") && grep -n "^시험 뒤의 방식: $MODE" lab/local-first/README.md
node scripts/harness.ts actions-cost --from lab/local-first/trial-cost.json
! grep -rn '시험이 끝나기 전에는 켜지 않는다' docs/SECURITY.md docs/harness/workflow.md docs/harness/design.md docs/decisions/ADR-0010-local-first-review.md lab/local-first/README.md
test -f docs/harness/changes/20270102-local-trial-s3.md
node scripts/harness.ts check
```

## 금지사항

- 비용이 크거나 다시 실행한 PR을 표본에서 빼지 마라. 이유: 실제 비용이 한도를 넘어도 낮게 보인다.
- 제작자의 답 없이 통과나 방식을 적지 마라. 이유: 이 시험에는 자동 판정이 없다.
