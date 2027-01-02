# Step 3: merge-trial

## 읽어야 할 파일

- step1의 "외부 참여"
- `lab/local-first/README.md`의 "시험 결과"
- `docs/SECURITY.md`의 "로컬 판정 방식의 변수 (제작자)", "방식을 바꿀 때 열린 PR", "비상 복구"
- `docs/harness/workflow.md` 5절 "로컬 판정 방식"

## 작업

시험하고 `ci`로 되돌리는 것까지만 한다. 결과의 정리와 통과 여부는 step4에서 한다. 되돌리는 일이 기록이나 답을 기다리지 않게 하기 위해서다.

거부 시험이 `통과`가 아니면 설정은 step2에서 이미 `ci`다. 1을 하지 않고, 2의 확인과 변경 조각만 이 PR에 담는다.

### 1. 시험

- **시험 기간**: step2의 PR이 병합된 시각부터 Issue #345에 `시험 끝: <까닭>` 댓글을 남긴 시각까지다.
- **후보 PR**: 시험 기간에 제작자나 봇이 연 PR 가운데 이 계획의 PR과 되돌리기 PR(`revert/<SHA>`)을 뺀 전부다. Issue #339와 #343의 PR을 먼저 쓰고, 모자라면 다른 Issue의 실제 작업 PR을 쓴다.
- **표본**: 후보 PR 가운데 시험 기간에 로컬 증거로 병합된 것을 병합 시각 순으로 세운 처음 3개다. 로컬 증거로 병합됐다는 것은 병합 head에서 그 PR에 필요한 검증자의 `review/*`가 `로컬 승인`으로, `review-ledger`가 로컬 원장으로 성공했다는 뜻이다. 필요하지 않은 검증자의 `해당 없음`은 괜찮다. 필요한 검증자가 하나도 없는 PR은 표본이 아니다. 상태는 아래 "병합 시각의 체크"로 본다.
- **병합 시각의 체크**: PR의 `mergedAt`까지 남은 것 가운데 이름마다 마지막 것이다. 병합 뒤에 다시 돈 결과는 보지 않는다. 출처가 둘이라 나눠 조회한다.
  - `check`: `gh api 'repos/{owner}/{repo}/commits/<병합 head SHA>/check-runs?filter=all&per_page=100' --paginate`에서 이름이 `check`이고 `app.id`가 15368인 것의 `completed_at`
  - 나머지 필수 체크: `gh api 'repos/{owner}/{repo}/commits/<병합 head SHA>/statuses?per_page=100' --paginate`에서 `creator.login`이 `harness-recorder[bot]`인 것의 `created_at`. 다른 계정이 남긴 같은 이름의 상태는 보지 않는다
  - 시각이 `mergedAt`과 같은 초인 것은 넣을 때와 뺄 때의 결론(상태와 설명의 종류)이 같으면 그 결론을 쓴다. 다르거나 기록이 없으면 `확인 불가`로 적는다. `review/*`나 `review-ledger`가 `확인 불가`인 PR은 표본이 아니다
- 시험하는 동안 step1의 "외부 참여"를 그 절에 적은 때마다 확인하고 댓글을 남긴다.
- 후보 PR을 열 때마다 번호를 Issue #345의 댓글로 적는다.
- 아래 가운데 하나가 생기면 `시험 끝` 댓글을 남기고 2로 간다.
  - 표본 3개가 병합되고 그 병합 커밋의 main `check`가 끝났다.
  - step1의 "외부 참여"가 생겼다.
  - 제작자가 끝내라고 했다. 증거와 승인을 갖춘 PR이 `local` 방식의 체크에 막혔거나, 거부 시험이 끝나고 30일이 지났으면(그 뒤로는 30일마다) 세션이 사실을 알리고 끝낼지 묻는다.

### 2. 되돌리기

- SECURITY.md의 끄는 순서대로 한다: 남은 다른 PR을 닫고, 제작자가 변수를 지운 뒤, 이 step의 초안 PR에서 설정을 `ci`로 바꾼다. 막히면 그 순서에 적힌 대로 한다. 이 PR에는 설정, `lab/local-first/README.md`의 `이 리포의 설정:` 줄(`ci`로), 변경 조각, 계획 파일만 담는다.
- 변수는 제작자가 설정 화면에서 `REVIEW_MODE`가 목록에 없는 것을 확인해 답한다. 이 step의 초안 PR에서 `check`가 도는 것도 본다. 변수가 없다는 답과 초안의 `check`를 모두 확인하면 병합한다. 다른 답은 기다리지 않는다. 병합한 뒤 main의 설정이 `ci`인지 보고, **설정을 실제로 `ci`로 바꾼 PR의 번호와 병합 시각**을 Issue에 적는다(step2의 PR, 이 PR, 또는 비상 복구의 PR).
- 변경 조각 `docs/harness/changes/20270102-local-trial-s3.md`를 더한다.

## Acceptance Criteria

```bash
test "$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'")" = ci
grep -n '^이 리포의 설정: `ci`' lab/local-first/README.md
test -f docs/harness/changes/20270102-local-trial-s3.md
node scripts/harness.ts check
```

명령으로 가릴 수 없는 것은 아래를 사람이 확인한다. 세션이 항목마다 근거(댓글이나 실행의 주소)를 PR 본문에 적고, 제작자가 승인할 때 본다. 시험의 통과 여부와 금액은 이 PR의 조건이 아니다.

- 제작자가 변수가 없다고 답했고, 이 PR의 초안에서 `check`가 돌았다.
- 병합 시험을 했으면: Issue에 `시험 끝` 댓글과 까닭이 있다.

## 금지사항

- 결과의 정리, 금액, 통과 여부를 기다리느라 이 PR을 미루지 마라. 이유: 그동안 리포가 `local`로 남는다.
- 이 PR에서 판정 코드나 워크플로를 바꾸지 마라. 이유: 되돌리기는 설정 한 줄로 끝나야 한다.
