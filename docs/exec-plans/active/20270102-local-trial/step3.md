# Step 3: merge-trial

## 읽어야 할 파일

- `lab/local-first/README.md`의 "시험 결과"
- `docs/decisions/ADR-0010-local-first-review.md`의 "예상 금액", "되돌리는 조건"
- `docs/harness/actions-cost.md`

## 작업

거부 시험이 `미달`이면 1과 2를 하지 않는다. README에 `병합 시험: 하지 않음`과 `시험 뒤의 방식: ci`를 적고 3의 문서 정리만 한다.

### 1. 표본

- 거부 시험을 통과한 뒤에 열어 `local`로 병합한 실제 작업 PR의 처음 3개다(Issue #339와 #343의 PR). 이 계획의 step PR은 세지 않는다. 비용을 본 뒤에 표본을 바꾸지 않는다.
- 적어도 하나는 코드를 바꾸고, 적어도 하나는 계획 검증(G1)을 거친다. 처음 3개가 이것을 채우지 못하면 채울 때까지 표본을 더하고, 더한 것까지 모두 평균에 넣는다.

### 2. 재는 것

- PR마다 실행의 목록을 적는다: 실행 번호, 워크플로, 생긴 때, 그때 초안이었는지(PR의 준비 완료와 초안 되돌리기 이벤트의 시각과 견준다), 돈 job의 수. 병합 커밋의 main `check` 결과와 되돌리기 PR의 유무도 적는다.
- 병합할 때 `review/*`와 `review-ledger`의 설명이 `로컬 승인`으로 시작하거나 로컬 증거로 쓰였다는 것을 `pr-state`의 출력으로 남긴다.
- 금액: 표본이 모두 병합되고 그 병합 커밋의 실행까지 모두 끝난 뒤 `node scripts/harness.ts actions-cost --since <첫 표본 PR을 연 날> --until <관련된 마지막 실행이 생긴 날> --save lab/local-first/trial-cost.jsonl`을 돌린다. 날짜는 UTC다. 위 목록의 실행 번호 가운데 job이 돈 것이 저장된 파일에 모두 있는지 본다.
  - 저장된 파일의 줄에서 표본 PR 번호의 job, 표본의 병합 커밋으로 main에서 돈 실행 번호의 job, PR을 찾지 못한 job을 골라 청구 분 × 단가를 밀리달러 정수로 더한다. 다시 실행한 시도도 넣는다. 찾지 못한 job을 모두 넣는 것은 금액이 낮게 보이지 않게 하려는 것이다. 센트로 반올림된 표의 값을 더하지 않는다.
  - 단가를 모르는 러너의 분이 0이 아니면 금액을 정하지 않는다. 단가를 더한 뒤 다시 모은다.
- README에 표본마다 `표본 PR #<번호>: 초안 job <수>, <밀리달러>밀리달러` 한 줄과, 마지막에 `PR당 금액: <밀리달러 합> ÷ <표본 수>` 한 줄을 적는다. main의 job과 찾지 못한 job은 병합 커밋의 PR이나 마지막 줄의 합에 넣고 어디에 넣었는지 적는다.

### 3. 결정과 마무리

- 결과를 "시험 결과"에 적고 제작자에게 통과 여부와 시험 뒤의 방식을 한 번에 묻는다. 답을 README에 `병합 시험: 통과`(또는 `미달`)와 `시험 뒤의 방식: ci`(또는 `local`)로 적는다.
- 아래 가운데 하나라도 있으면 `미달`이고, 방식은 `ci`다: 초안일 때 돈 job이 있다, PR당 금액이 70밀리달러를 넘는다, 표본의 병합 뒤 main의 `check`가 실패했다, 로컬 증거가 아닌 것으로 병합됐다.
- 방식이 `ci`면 SECURITY.md의 끄는 순서대로 제작자가 변수를 먼저 지운 뒤 이 step의 초안 PR을 열고, 그 PR에서 설정을 `ci`로 바꾼다. 방식이 `local`이면 설정과 변수를 그대로 둔다.
- 변수는 봇이 읽지 못하므로(L1 훅) 이 step의 초안 PR에서 `check`의 동작으로 확인한다: 초안인데 `check`가 돌면 변수가 없는 것이고, 건너뛰면 `local`이다. 정한 방식과 맞는 것을 확인한 뒤에 병합하고, 그 실행의 주소를 README에 `변수 확인: <주소>`로 적는다. 병합한 뒤 main의 설정이 정한 방식인지 보고 Issue에 적는다.
- `docs/SECURITY.md`, `docs/harness/workflow.md`, `docs/harness/design.md`, ADR-0010, `lab/local-first/README.md`의 "끝나기 전에는 켜지 않는다"와 ADR-0010의 상태 줄을 시험 결과로 바꾼다. ADR-0010의 "예상 금액"에 잰 값을 더한다.
- 변경 조각 `docs/harness/changes/20270102-local-trial-s3.md`를 더한다.

## Acceptance Criteria

```bash
grep -nE '^병합 시험: (통과|미달|하지 않음)' lab/local-first/README.md
MODE=$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'") && grep -n "^시험 뒤의 방식: $MODE" lab/local-first/README.md
# 통과가 아니면 방식은 ci다
grep -q '^병합 시험: 통과' lab/local-first/README.md || grep -q '^시험 뒤의 방식: ci' lab/local-first/README.md
grep -nE '^변수 확인: https://' lab/local-first/README.md
# 통과면 표본이 3개 이상이고, 초안 job이 모두 0이고, 평균이 70밀리달러 이하이며, 보존 기록이 읽힌다
if grep -q '^병합 시험: 통과' lab/local-first/README.md; then
  N=$(grep -cE '^표본 PR #[0-9]+: 초안 job 0, [0-9]+밀리달러' lab/local-first/README.md)
  test "$N" -ge 3 && test "$N" -eq "$(grep -cE '^표본 PR #' lab/local-first/README.md)"
  grep -E '^PR당 금액: [0-9]+ ÷ [0-9]+' lab/local-first/README.md | awk -v n="$N" '{ ok = ($5 == n && $3 <= 70 * n) } END { exit !ok }'
  node scripts/harness.ts actions-cost --from lab/local-first/trial-cost.jsonl
fi
! grep -rn '끝나기 전에는 켜지 않는다' docs/SECURITY.md docs/harness/workflow.md docs/harness/design.md docs/decisions/ADR-0010-local-first-review.md lab/local-first/README.md
test -f docs/harness/changes/20270102-local-trial-s3.md
node scripts/harness.ts check
```

## 금지사항

- 비용이 크거나 다시 실행한 PR을 표본에서 빼지 마라. 이유: 실제 비용이 한도를 넘어도 낮게 보인다.
- 제작자의 답 없이 통과나 방식을 적지 마라. 이유: 이 시험에는 자동 판정이 없다.
