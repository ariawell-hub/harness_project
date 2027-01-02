# Step 3: merge-trial

## 읽어야 할 파일

- `lab/local-first/README.md`의 "시험 결과"
- `docs/decisions/ADR-0010-local-first-review.md`의 "예상 금액", "되돌리는 조건"
- `docs/harness/actions-cost.md`
- `docs/SECURITY.md`의 "로컬 판정 방식의 변수 (제작자)", "방식을 바꿀 때 열린 PR", "비상 복구"
- `docs/harness/workflow.md` 5절 "로컬 판정 방식", `docs/harness/design.md` 10.1절 "판정 방식"

## 작업

거부 시험이 `미달`이면 1과 2를 하지 않는다. README에 `병합 시험: 하지 않음`을 적고, 3의 변수 확인과 문서 정리만 한다(설정은 step2에서 이미 `ci`다).

### 1. 표본

- **시험 기간**: step2의 PR이 병합된 시각부터 README의 `시험 끝:` 줄에 적은 시각까지다.
- **후보 PR**: 시험 기간에 열린 PR 가운데 이 계획의 PR과 되돌리기 PR(`revert/<SHA>`)을 뺀 전부다. Issue #339와 #343의 PR을 먼저 쓰고, 모자라면 다른 Issue의 실제 작업 PR을 쓴다.
- **표본**: 후보 PR 가운데 시험 기간에 **로컬 증거로** 병합된 것을 병합 시각 순으로 세운 처음 3개다. 로컬 증거가 아닌 것으로 병합된 PR은 표본이 아니다.
- 후보 PR을 열 때마다 번호를 Issue #345의 댓글로 적는다. 병합되지 못한 PR도 지우지 않는다.
- 표본 3개가 병합되고 그 병합 커밋의 main `check`가 끝나면 시험을 끝낸다. 그 전에 끝낼지는 제작자가 정한다. 세션은 아래 가운데 하나가 생기면 사실을 제작자에게 알리고 계속할지 묻는다: 증거와 승인을 갖춘 PR이 `local` 방식의 체크에 막혔다, 거부 시험이 끝나고 30일이 지났다(계속한다고 답하면 30일마다 다시 묻는다).
- **외부 개발자가 참여하면 묻지 않고 바로 시험을 끝내고 3의 `ci` 복귀를 시작한다**(ADR-0010 "되돌리는 조건"). 제작자와 봇이 아닌 계정이 PR을 열거나 이 리포의 쓰기 권한을 받은 때다. 그 PR은 병합하지 않고 SECURITY.md의 끄는 순서대로 닫으며, 까닭을 PR에 적는다. 통과 여부는 복귀와 별도로 제작자에게 묻는다.

### 2. 재는 것

- 후보 PR마다 사실을 README에 적는다: head의 수, 초안 해제의 수, 병합했는지(못 했으면 막은 체크와 까닭), 병합할 때의 필수 체크와 설명(`pr-state`의 출력. `review/*`와 `review-ledger`가 로컬 증거로 쓰였는지), 병합 커밋의 main `check` 결과, 되돌리기 PR의 유무. 표본은 `표본 PR #<번호>`로, 나머지 후보 PR은 `표본 밖 PR #<번호>`로 시작하는 줄에 적고 표본이 아닌 까닭(병합되지 않음, 네 번째 이후, 로컬 증거가 아님)을 붙인다.
- README에 `시험 끝:`으로 시작하는 줄로 끝낸 시각(UTC)과 까닭(표본 3개를 채움, 제작자가 끝냄, 외부 개발자의 참여)을 적는다.
- **금액은 참고값이다. 통과의 기준이 아니다.** 시험이 끝난 뒤 `node scripts/harness.ts actions-cost --since <표본 PR들을 연 날 가운데 가장 이른 날> --until <시험이 끝난 날> --save lab/local-first/trial-cost.jsonl`을 돌리고(날짜는 UTC), README에 `참고 금액:`으로 시작하는 줄로 적는다: 표본 PR마다의 금액, 기간 전체의 금액, 요약 표의 "PR 하나당 금액(PR 밖 포함)", ADR-0010의 기준 $0.07과 예상값. $0.07과는 "PR 하나당 금액(PR 밖 포함)"을 견준다. 아래 한계를 함께 적는다.
  - 같은 날의 이 계획의 PR이 섞일 수 있고, 기간 전에 생긴 실행을 다시 돌린 것은 빠질 수 있다.
  - 실패한 job만 다시 실행한 PR은 금액이 많게 나온다. PR별 금액에는 병합 뒤 main의 실행이 없고 센트로 반올림돼 있다.
- 병합된 표본이 0개면 명령을 돌리지 않고 `참고 금액: 재지 못함 (표본 없음)`을 적는다. 1~2개면 그 표본으로 잰다. 명령이 세 번 이어서 실패하면 `참고 금액: 재지 못함`과 조회 기간, 오류를 적는다. 금액을 재지 못해도 `ci`로 되돌리는 일은 막지 않는다.

### 3. 결정과 마무리

- 위 2의 기록을 README의 "시험 결과"에 적어 제작자에게 보이고 통과인지 묻는다. **통과 여부는 제작자가 그 기록을 보고 정한다.** 이 계획은 자동으로 `미달`로 만드는 조건을 두지 않는다. 답을 `병합 시험: 통과`(또는 `미달`)로 적고 까닭을 덧붙인다. `통과`는 표본이 3개일 때만 고를 수 있다. 모자라면 물을 때 그렇게 알린다.
- 물을 때 눈여겨볼 것을 함께 짚는다: 막혀서 병합하지 못하거나 늦어진 PR, 로컬 증거가 아닌 것으로 병합된 PR, main의 `check` 실패, 금액이 기준 $0.07을 넘었는지.
- 결과와 관계없이 이 리포를 `ci`로 되돌린다. SECURITY.md의 끄는 순서대로 한다: 남은 다른 PR을 닫고, 제작자가 변수를 지운 뒤, 이 step의 초안 PR을 열어 설정을 `ci`로 바꾼다. 막히면 그 순서에 적힌 대로 한다.
- 변수는 제작자가 설정 화면에서 `REVIEW_MODE`가 목록에 없는 것을 확인해 답한다. 답을 README에 `변수 확인: 없음`으로 적고 날짜를 덧붙인다. 이 step의 초안 PR에서 `check`가 도는 것도 보아 그 실행의 주소를 함께 적는다. 둘이 맞을 때만 병합한다. 병합한 뒤 main의 설정이 `ci`인지 보고 Issue에 적는다.
- `docs/SECURITY.md`, `docs/harness/workflow.md`, `docs/harness/design.md`, ADR-0010, `lab/local-first/README.md`의 "끝나기 전에는 켜지 않는다"와 ADR-0010의 상태 줄을 시험 결과로 바꾼다. 통과면 설계서 10.1절의 고르는 기준(제작자와 봇만 쓰는 비공개 리포)에 맞는 리포에서 쓸 수 있다고 적고, 아니면 쓰지 않는다고 적는다. 시험을 위한 예외("예외는 하나다 … 다른 리포에는 예외가 없다")를 지우고, README에서 이 리포의 설정을 `ci`로 고친다. ADR-0010의 "예상 금액"에 잰 값을 더한다.
- 변경 조각 `docs/harness/changes/20270102-local-trial-s3.md`를 더한다.

## Acceptance Criteria

```bash
grep -nE '^병합 시험: (통과|미달|하지 않음)' lab/local-first/README.md
grep -q '^병합 시험: 하지 않음' lab/local-first/README.md || grep -n '^시험 끝:' lab/local-first/README.md
# 이 리포의 설정과 변수를 되돌렸다
test "$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'")" = ci
grep -n '^변수 확인: 없음' lab/local-first/README.md
# 통과면 서로 다른 표본이 정확히 3개다
! grep -q '^병합 시험: 통과' lab/local-first/README.md || test "$(grep -oE '^표본 PR #[0-9]+' lab/local-first/README.md | sort -u | wc -l)" -eq 3
# 병합 시험을 했으면 참고 금액이나 재지 못한 까닭을 적었고, 쟀으면 보존 기록이 읽힌다
grep -q '^병합 시험: 하지 않음' lab/local-first/README.md || grep -nE '^참고 금액: .' lab/local-first/README.md
! grep -q '^표본 PR #' lab/local-first/README.md || grep -q '^참고 금액: 재지 못함' lab/local-first/README.md || node scripts/harness.ts actions-cost --from lab/local-first/trial-cost.jsonl
! grep -rnE '끝나기 전에는 켜지 않는다|다른 리포에는 예외가 없다' docs/SECURITY.md docs/harness/workflow.md docs/harness/design.md docs/decisions/ADR-0010-local-first-review.md lab/local-first/README.md
test -f docs/harness/changes/20270102-local-trial-s3.md
node scripts/harness.ts check
```

명령으로 가릴 수 없는 것은 아래를 사람이 확인한다. 세션이 항목마다 근거(문서의 줄이나 실행의 주소)를 PR 본문에 적고, 제작자가 승인할 때 본다. 하나라도 어긋나면 이 step은 완료가 아니다.

- 병합 시험을 했으면: README의 `표본 PR`과 `표본 밖 PR`을 합친 것이 위 1의 후보 PR 전부(GitHub의 PR 목록에서 시험 기간에 열린 것)와 같다. 시험이 끝난 뒤에 열린 PR은 보지 않는다.
- 병합 시험을 했으면: 후보 PR 가운데 아래 둘을 모두 만족하는 것만 남겨 병합 시각 순으로 세웠을 때, 처음 3개(모자라면 있는 만큼)가 `표본 PR`로 적은 것과 같다. 시험 기간 안에 병합됐다. 병합 head의 `review/*`와 `review-ledger`가 로컬 증거로 성공했다(GitHub의 상태 설명과 증거 댓글).
- 병합 시험을 했으면: 시험 기간에 제작자와 봇이 아닌 계정의 PR이 없다. 있으면 그것이 시험을 끝낸 까닭으로 적혀 있다.
- `하지 않음`이면: 거부 시험이 `미달`이라는 기록이 README에 있다. 후보 PR은 대조하지 않는다.
- 병합 시험을 했으면: PR마다 적은 사실(병합, 막은 체크, 로컬 증거, main `check`)이 GitHub의 기록과 같다.
- `미달`이면: 얻은 자료와 얻지 못한 자료의 까닭이 README에 있다.
- 모든 결과에서: 이 PR의 설정이 `ci`이고, 제작자가 변수가 없다고 답했고, 초안에서 `check`가 돌았다.
- 제작자의 답이 README에 적은 것과 같다.

## 금지사항

- 비용이 크거나 다시 실행한 PR을 표본에서 빼지 마라. 이유: 참고 금액이 실제보다 낮게 보인다.
- 제작자의 답 없이 통과라고 적지 마라. 이유: 이 시험에는 자동 판정이 없다.
