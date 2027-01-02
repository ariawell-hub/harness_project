# Step 4: record

## 읽어야 할 파일

- step3의 "1. 시험"(시험 기간, 후보 PR, 표본의 정의)과 Issue #345의 댓글
- `lab/local-first/README.md`의 "시험 결과"
- `docs/decisions/ADR-0010-local-first-review.md`의 "예상 금액", "되돌리는 조건"
- `docs/harness/actions-cost.md`
- `docs/harness/design.md` 10.1절 "판정 방식"

## 작업

설정은 이미 `ci`다. 거부 시험이 `통과`가 아니면 1과 2를 하지 않고 README에 `병합 시험: 하지 않음`과 까닭을 적은 뒤 4로 간다.

### 1. 사실

- 후보 PR마다 사실을 README에 적는다: head의 수, 초안 해제의 수, 병합했는지(못 했으면 막은 체크와 까닭), 병합할 때의 필수 체크와 설명(step3의 "병합 시각의 체크"대로 조회한 9개. `review/*`와 `review-ledger`가 로컬 증거로 쓰였는지), 병합 커밋의 main `check` 결과, 되돌리기 PR의 유무. 표본은 `표본 PR #<번호>`로, 나머지 후보 PR은 `표본 밖 PR #<번호>`로 시작하는 줄에 적고 표본이 아닌 까닭(병합되지 않음, 네 번째 이후, 로컬 증거가 아님, 병합 시각의 체크가 `확인 불가`)을 붙인다.
- README에 `시험 끝:`으로 시작하는 줄로 Issue의 `시험 끝` 댓글의 시각(UTC)과 까닭을 적는다.

### 2. 금액

- **금액은 참고값이다. 통과의 기준이 아니다.** 시험이 끝난 뒤 `node scripts/harness.ts actions-cost --since <표본 PR들을 연 날 가운데 가장 이른 날> --until <시험이 끝난 날> --save lab/local-first/trial-cost.jsonl`을 돌리고(날짜는 UTC), README에 `참고 금액:`으로 시작하는 줄로 적는다: 표본 PR마다의 금액, 기간 전체의 금액, 요약 표의 "PR 하나당 금액(PR 밖 포함)", ADR-0010의 기준 $0.07과 예상값. $0.07과는 "PR 하나당 금액(PR 밖 포함)"을 견준다. 아래 한계를 함께 적는다.
  - 같은 날의 이 계획의 PR이 섞일 수 있고, 기간 전에 생긴 실행을 다시 돌린 것은 빠질 수 있다.
  - 실패한 job만 다시 실행한 PR은 금액이 많게 나온다. PR별 금액에는 병합 뒤 main의 실행이 없고 센트로 반올림돼 있다.
- 병합된 표본이 0개면 명령을 돌리지 않고 `참고 금액: 재지 못함 (표본 없음)`을 적는다. 1~2개면 그 표본으로 잰다. 명령이 세 번 이어서 실패하면 `참고 금액: 재지 못함 (<조회 기간>, <오류>)`을 적는다.

### 3. 판단

- 위 1과 2의 기록을 제작자에게 보이고 통과인지 묻는다. **통과 여부는 제작자가 그 기록을 보고 정한다.** 이 계획은 자동으로 `미달`로 만드는 조건을 두지 않는다. 답을 `병합 시험: 통과`(또는 `미달`)로 적고 까닭을 덧붙인다. `통과`는 표본이 3개일 때만 고를 수 있다. 모자라면 물을 때 그렇게 알린다.
- 물을 때 눈여겨볼 것을 함께 짚는다: 막혀서 병합하지 못하거나 늦어진 PR, 로컬 증거가 아닌 것으로 병합된 PR, main의 `check` 실패, 금액이 기준 $0.07을 넘었는지.

### 4. 마무리

- step1의 승인을 요청한 때부터 설정이 `ci`로 돌아온 때까지 다른 계정에 쓰기 권한을 준 적이 있는지 제작자에게 묻고(3에서 물을 때 함께. 3을 하지 않으면 따로) 답을 README에 적는다. 그 기간의 외부 PR도 적는다. 병합된 것이 있으면 번호와 시각을 적고 제작자에게 알린다.
- step3에서 받은 변수의 답을 README에 `변수 확인: 없음`으로 적고 날짜와 초안에서 돈 `check`의 주소를 덧붙인다.
- `docs/SECURITY.md`, `docs/harness/workflow.md`, `docs/harness/design.md`, ADR-0010, `lab/local-first/README.md`의 "끝나기 전에는 켜지 않는다"와 ADR-0010의 상태 줄을 시험 결과로 바꾼다. 통과면 설계서 10.1절의 고르는 기준(제작자와 봇만 쓰는 비공개 리포)에 맞는 리포에서 쓸 수 있다고 적고, 아니면 쓰지 않는다고 적는다. 시험을 위한 예외("예외는 하나다 … 다른 리포에는 예외가 없다")를 지운다. ADR-0010의 "예상 금액"에 잰 값을 더한다.
- 변경 조각 `docs/harness/changes/20270102-local-trial-s4.md`를 더한다.

## Acceptance Criteria

```bash
grep -nE '^병합 시험: (통과|미달|하지 않음)' lab/local-first/README.md
grep -q '^병합 시험: 하지 않음' lab/local-first/README.md || grep -n '^시험 끝:' lab/local-first/README.md
test "$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'")" = ci
grep -n '^이 리포의 설정: `ci`' lab/local-first/README.md
grep -n '^변수 확인: 없음' lab/local-first/README.md
# 통과면 서로 다른 표본이 정확히 3개다
! grep -q '^병합 시험: 통과' lab/local-first/README.md || test "$(grep -oE '^표본 PR #[0-9]+' lab/local-first/README.md | sort -u | wc -l)" -eq 3
# 병합 시험을 했으면 참고 금액을 적었다. 재지 못했으면 까닭이 괄호 안에 있고, 쟀으면 보존 기록이 읽힌다
grep -q '^병합 시험: 하지 않음' lab/local-first/README.md || grep -nE '^참고 금액: .' lab/local-first/README.md
! grep -q '^참고 금액: 재지 못함' lab/local-first/README.md || grep -nE '^참고 금액: 재지 못함 \(.+\)' lab/local-first/README.md
! grep -q '^참고 금액: ' lab/local-first/README.md || grep -q '^참고 금액: 재지 못함' lab/local-first/README.md || node scripts/harness.ts actions-cost --from lab/local-first/trial-cost.jsonl
! grep -rnE '끝나기 전에는 켜지 않는다|다른 리포에는 예외가 없다' docs/SECURITY.md docs/harness/workflow.md docs/harness/design.md docs/decisions/ADR-0010-local-first-review.md lab/local-first/README.md
test -f docs/harness/changes/20270102-local-trial-s4.md
node scripts/harness.ts check
```

명령으로 가릴 수 없는 것은 아래를 사람이 확인한다. 세션이 항목마다 근거(문서의 줄이나 실행의 주소)를 PR 본문에 적고, 제작자가 승인할 때 본다. 하나라도 어긋나면 이 step은 완료가 아니다.

- 병합 시험을 했으면: `표본 PR`과 `표본 밖 PR`을 합친 것이 step3의 후보 PR 전부(GitHub의 PR 목록)와 같고, `표본 PR`은 step3의 표본의 정의대로 고른 것과 같다.
- 병합 시험을 했으면: PR마다 적은 사실(병합, 막은 체크, 로컬 증거, main `check`)이 GitHub의 기록과 같다. 병합할 때의 필수 체크 9개는 step3의 "병합 시각의 체크"에 적은 두 조회의 출력과 같고, 가릴 수 없던 것은 `확인 불가`로 적혀 있다.
- 금액을 재지 못했으면 결과와 관계없이 까닭(표본 없음, 또는 조회 기간과 오류)이 명령의 출력과 맞는다.
- 금액을 쟀으면: `actions-cost --from lab/local-first/trial-cost.jsonl`의 출력에서 조회 기간, 표본 PR마다의 금액, 기간 전체의 금액, "PR 하나당 금액(PR 밖 포함)"이 README에 적은 값과 같고, 기간이 2에 적은 시작하는 날과 끝나는 날이다.
- 외부 참여: step1의 승인을 요청한 때부터 설정을 실제로 `ci`로 바꾼 PR의 병합 시각(step3에서 Issue에 적은 것)까지의 외부 PR(GitHub의 목록)과 쓰기 권한에 대한 제작자의 답이 README에 사실대로 적혀 있다. 없었으면 없다고 적혀 있다. 있었으면 Issue에 본 시각과 한 일의 댓글이 있다.
- 제작자의 답이 README에 적은 것과 같다.

## 금지사항

- 비용이 크거나 다시 실행한 PR을 표본에서 빼지 마라. 이유: 참고 금액이 실제보다 낮게 보인다.
- 제작자의 답 없이 통과라고 적지 마라. 이유: 이 시험에는 자동 판정이 없다.
