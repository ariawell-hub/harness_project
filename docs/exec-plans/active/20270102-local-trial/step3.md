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

- 거부 시험을 통과한 뒤에 열어 `local`로 병합한 실제 작업 PR 가운데 병합된 시각이 이른 처음 3개다(Issue #339와 #343의 PR). 이 계획의 step PR은 세지 않는다. 비용을 본 뒤에 표본을 바꾸지 않는다.
- 두 Issue의 PR로 모자라면 그 뒤에 연 다른 Issue의 실제 작업 PR을 넣는다.
- 표본으로 들어갈 PR은 열 때 진행 로그에 번호를 적는다. 병합되지 못한 PR도 적은 것을 지우지 않는다.
- 아래면 표본을 더 기다리지 않고 그때까지의 자료로 `미달`로 끝낸다: 필요한 증거와 승인을 모두 갖춘 PR이 `local` 방식 때문에 24시간 안에 병합되지 않는다(head와 막은 체크를 기록한다). 거부 시험을 통과한 날부터 30일 안에 표본 3개를 채우지 못한다.

### 2. 재는 것

- **초안 job은 그 자리에서 센다.** 나중에 시각으로 추론하지 않는다.
  - 표본이 될 PR은 초안의 push마다 그 head로 `check`와 `gates`의 실행이 생겨서 모두 끝난 것을 본 뒤에 다음 일(push, `pr-ready`)을 한다. 초안으로 되돌릴 때(`--undo`)도 앞 실행이 모두 끝난 뒤에 하고, 초안인 동안 다시 실행하지 않는다.
  - `pr-ready` 직전에 그 PR의 모든 head의 실행 목록(실행 번호, 시도 번호, 워크플로, 상태, 돈 job의 수)을 조회해 PR에 댓글로 남긴다. 앞선 준비 완료 때 이미 적은 실행을 뺀 나머지에서 돈 job이 초안 job이다. 끝나지 않은 실행이 있으면 해제하지 않는다.
  - 이 순서를 지키지 못했거나 댓글이 없는 PR은 초안 job 0개를 입증하지 못한 것이므로 `미달`의 까닭이 된다.
- PR마다 준비 완료 뒤의 실행 목록, 병합 커밋의 main `check` 결과, 되돌리기 PR의 유무를 적는다.
- 병합할 때 `review/*`와 `review-ledger`의 설명이 `로컬 승인`으로 시작하거나 로컬 증거로 쓰였다는 것을 `pr-state`의 출력으로 남긴다.
- 금액: 표본이 모두 병합되고 그 병합 커밋의 실행까지 모두 끝나면 병합되지 못한 후보 PR을 닫고, 그날(UTC)이 지난 뒤에 모은다. `node scripts/harness.ts actions-cost --since <진행 로그에 적은 첫 PR을 연 날> --until <마지막 실행이 생긴 날> --save lab/local-first/trial-cost.jsonl`이다. 기간이 이미 지났으므로 새 실행은 더해지지 않는다.
  - 모으기 전과 후에 그 기간에 생긴 **리포 전체의 실행 목록**(실행 번호, 시도 번호, 상태)을 조회한다. PR에 이어지지 않은 실행도 든다. 두 목록이 같고 모두 끝났으며, job이 돈 실행과 시도가 저장된 파일에 모두 있어야 한다. 하나라도 어긋나면 금액을 정하지 못한 것이다.
  - 저장된 파일의 줄에서 아래를 골라 청구 분 × 단가를 밀리달러 정수로 더한다. 다시 실행한 시도도 넣는다. 센트로 반올림된 표의 값을 더하지 않는다.
    - 표본 PR의 job, 그리고 진행 로그에 적었지만 병합되지 못한 PR의 job
    - 표본의 병합 커밋으로 main에서 돈 실행의 job
    - PR을 찾지 못한 job. 시험이 아닌 커밋으로 main에서 돈 실행은 커밋 SHA로 가려 뺀다. 가리지 못한 것은 넣는다
  - 단가를 모르는 러너의 분이 0이 아니면 금액을 입증하지 못한 것이므로 `미달`이다.
- README에 표본마다 `표본 PR #<번호>: 초안 job <수>, <밀리달러>밀리달러` 한 줄과, 마지막에 `PR당 금액: <밀리달러 합> ÷ <표본 수>` 한 줄을 적는다. 표본 수는 병합된 표본만 센다. 표본 PR의 것이 아닌 job은 마지막 줄의 합에 넣고 무엇인지 적는다. 뺀 main 실행도 번호를 적는다.

### 3. 결정과 마무리

- 결과를 "시험 결과"에 적고 제작자에게 통과 여부를 묻는다. 답을 README에 `병합 시험: 통과`(또는 `미달`)로 적는다.
- 아래 가운데 하나라도 있으면 `미달`이다: 초안일 때 돈 job이 있다, PR당 금액이 70밀리달러를 넘거나 정하지 못했다, 표본의 병합 뒤 main의 `check`가 실패했다, 로컬 증거가 아닌 것으로 병합됐다, 위 1의 기한 안에 표본을 채우지 못했다.
- 결과와 관계없이 이 리포를 `ci`로 되돌린다. SECURITY.md의 끄는 순서대로 한다: 남은 다른 PR을 닫고, 제작자가 변수를 지운 뒤, 이 step의 초안 PR을 열어 설정을 `ci`로 바꾼다. 막히면 그 순서에 적힌 대로 한다.
- 변수는 제작자가 설정 화면에서 `REVIEW_MODE`가 목록에 없는 것을 확인해 답한다. 답을 README에 `변수 확인: 없음`으로 적고 날짜를 덧붙인다. 이 step의 초안 PR에서 `check`가 도는 것도 보아 그 실행의 주소를 함께 적는다. 둘이 맞을 때만 병합한다. 병합한 뒤 main의 설정이 `ci`인지 보고 Issue에 적는다.
- `docs/SECURITY.md`, `docs/harness/workflow.md`, `docs/harness/design.md`, ADR-0010, `lab/local-first/README.md`의 "끝나기 전에는 켜지 않는다"와 ADR-0010의 상태 줄을 시험 결과로 바꾼다. 통과면 설계서 10.1절의 고르는 기준(제작자와 봇만 쓰는 비공개 리포)에 맞는 리포에서 쓸 수 있다고 적고, 아니면 쓰지 않는다고 적는다. 시험을 위한 예외("예외는 하나다 … 다른 리포에는 예외가 없다")를 지우고, README에서 이 리포의 설정을 `ci`로 고친다. ADR-0010의 "예상 금액"에 잰 값을 더한다.
- 변경 조각 `docs/harness/changes/20270102-local-trial-s3.md`를 더한다.

## Acceptance Criteria

```bash
grep -nE '^병합 시험: (통과|미달|하지 않음)' lab/local-first/README.md
# 이 리포의 설정과 변수를 되돌렸다
test "$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'")" = ci
grep -n '^변수 확인: 없음' lab/local-first/README.md
# 통과면 서로 다른 표본이 정확히 3개이고 모두 초안 job이 0이다
! grep -q '^병합 시험: 통과' lab/local-first/README.md || test "$(grep -oE '^표본 PR #[0-9]+: 초안 job 0,' lab/local-first/README.md | sort -u | wc -l)" -eq 3
! grep -q '^병합 시험: 통과' lab/local-first/README.md || test "$(grep -cE '^표본 PR #' lab/local-first/README.md)" -eq 3
# 통과면 평균이 70밀리달러 이하고 보존 기록이 읽힌다
! grep -q '^병합 시험: 통과' lab/local-first/README.md || grep -E '^PR당 금액: [0-9]+ ÷ [0-9]+' lab/local-first/README.md | awk '{ ok = ($5 == 3 && $3 <= 210) } END { exit !ok }'
! grep -q '^병합 시험: 통과' lab/local-first/README.md || node scripts/harness.ts actions-cost --from lab/local-first/trial-cost.jsonl
! grep -rnE '끝나기 전에는 켜지 않는다|다른 리포에는 예외가 없다' docs/SECURITY.md docs/harness/workflow.md docs/harness/design.md docs/decisions/ADR-0010-local-first-review.md lab/local-first/README.md
test -f docs/harness/changes/20270102-local-trial-s3.md
node scripts/harness.ts check
```

명령으로 가릴 수 없는 것은 아래를 사람이 확인한다. 세션이 항목마다 근거(문서의 줄이나 실행의 주소)를 PR 본문에 적고, 제작자가 승인할 때 본다. 하나라도 어긋나면 이 step은 완료가 아니다.

- README의 표본과 실행 목록이 GitHub의 기록과 같다: PR, 실행 번호와 시도, 초안이었는지, 로컬 증거로 병합됐는지.
- `통과`면: 금액의 합을 보존 기록에서 다시 계산한 값이 README의 값과 같다. 계산에 쓴 한 줄 명령과 출력을 PR 본문에 적는다.
- `통과`면: 표본 3개가 진행 로그에 적은 PR 가운데 병합된 시각이 이른 처음 3개다.
- `미달`이나 `하지 않음`이면: 얻은 자료와 얻지 못한 자료의 까닭이 README에 있다. 표본 3개와 금액은 없어도 된다.
- 모든 결과에서: 이 PR의 설정이 `ci`이고, 제작자가 변수가 없다고 답했고, 초안에서 `check`가 돌았다.
- 제작자의 답이 README에 적은 것과 같다.

## 금지사항

- 비용이 크거나 다시 실행한 PR을 표본에서 빼지 마라. 이유: 실제 비용이 한도를 넘어도 낮게 보인다.
- 제작자의 답 없이 통과라고 적지 마라. 이유: 이 시험에는 자동 판정이 없다.
