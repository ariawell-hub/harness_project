# Step 1: turn-on

## 읽어야 할 파일

- `docs/SECURITY.md`의 "로컬 판정 방식의 변수 (제작자)", "방식을 바꿀 때 열린 PR", "비상 복구"
- `lab/local-first/README.md`

## 작업

1. `harness.config.json`의 `ci`에 `"reviewMode": "local"`을 더한다. 다른 키는 바꾸지 않는다.
2. `lab/local-first/README.md`에 "시험 결과" 절을 만들고, 전환 전의 main 필수 체크 목록(이름과 App 번호. `gh api repos/<owner>/<repo>/branches/main --jq .protection.required_status_checks.checks`)을 적는다. 목록은 설정의 `ci.requiredChecks`와 이름과 출처(`actions`는 15368, `recorder`는 `ci.recorderAppId`)가 모두 같아야 한다. 다르면 켜지 않고 제작자에게 알린다. 같은 파일에서 이 리포의 설정이 `ci`라고 적은 글을 지우고, "시험 결과" 절의 첫 줄에 ``이 리포의 설정: `local` `` 한 줄을 둔다. 지금 설정은 이 줄에만 적는다.
3. 변경 조각 `docs/harness/changes/20270102-local-trial-s1.md`를 더한다.

4. 시험에 쓸 작업 PC에서 `node scripts/harness.ts pre-review --worktree <이 step의 worktree> --probe-only`가 종료 코드 0인 것을 확인한다(두 검증자의 사전 측정). 0이 아니면 병합하지 않고 원인을 먼저 고친다.

이 PR은 `ci` 방식으로 판정받는다. 병합하기 전에 "방식을 바꿀 때 열린 PR"의 1과 2대로 다른 PR이 없는 것을 확인한다. 병합된 뒤 main 체크아웃을 맞추고, 제작자에게 변수 `REVIEW_MODE`를 넣어 달라고 요청한다.

### 외부 참여 (이 PR을 연 때부터 main의 설정이 `ci`로 돌아올 때까지)

제작자와 봇이 아닌 계정의 PR이 열려 있거나 이 기간에 열렸거나, 그런 계정이 이 리포의 쓰기 권한을 가진 것이 외부 참여다. 생기면 묻지 않고 바로 `ci`로 되돌린다(ADR-0010 "되돌리는 조건").

- 확인: PR의 작성자(`gh pr list --state all --limit 1000 --json number,author,state,createdAt`)와 쓰기 권한이 있는 계정(`gh api 'repos/{owner}/{repo}/collaborators' --jq '.[] | select(.permissions.push) | .login'`)을 본다. 그 기간의 PR마다 승인을 요청하거나 자동 병합을 걸기 직전과 병합된 직후, 그 기간의 세션을 시작할 때, 그리고 기다리는 동안에도 하루에 한 번 이상(제작자의 답, 승인, 체크를 기다릴 때도) 보고, 본 시각과 결과를 Issue #345의 댓글로 남긴다.
- 쓰기 권한은 제작자만 줄 수 있다. 조회와 조회 사이에 주었다가 거둔 권한은 목록에 남지 않으므로, **이 PR을 열기 전에** 제작자에게 지금 쓰기 권한을 가진 다른 계정이 있는지 묻고, 답한 때부터 `ci`로 돌아왔다고 알릴 때까지는 주지 말고 줘야 하면 **주기 전에** 알려 달라고 부탁한다. 없다는 답과 그러겠다는 답을 받아 Issue에 적은 뒤에 이 PR을 연다. 그래서 답한 때부터 끝까지 빈 구간이 없다. 아래 가운데 하나라도 오면 외부 참여가 생긴 것으로 보고 아래의 순서를 바로 시작한다: 권한을 주겠다는 사전 통지(아직 주지 않았어도), 권한을 가진 계정이 있거나 있었다는 답(이미 거두었더라도). 통지를 받으면 제작자에게 `ci`로 돌아왔다고 알릴 때까지 주는 것을 미뤄 달라고 한다.
- 아래의 "생기면"은 세션이 알게 된 때다. 실제로 생긴 시각은 댓글에 함께 적는다.
- **생기면 다른 일보다 먼저** 열린 PR(이 계획의 PR과 후보 PR)의 자동 병합을 모두 끄고(`gh pr merge <번호> --disable-auto`) 초안으로 되돌린다(`pr-ready --undo`). **head의 설정이 `ci`인 복귀 PR은 뺀다**(`git show <head SHA>:harness.config.json`으로 본다). 그 PR은 그대로 병합까지 이어 가고, 필수 체크와 제작자 승인은 똑같이 받는다. 그다음 PR마다 실제로 병합됐는지 다시 본다. 끄는 사이에 병합된 것은 병합된 것으로 보고 아래에서 갈 길을 고른다.
- 이 PR이 병합되기 전이면 켜지 않는다. 시험을 시작하지 않은 것이므로 step2~4로 가지 않는다. 이 PR을 닫고 Issue에 까닭을 적은 뒤 `needs-human` 라벨을 붙인다. main의 계획 파일은 고치지 않고 이 댓글을 멈춘 기록으로 쓴다. 외부 PR과 권한이 없어지면 새 PR을 열어 이 step을 처음부터 다시 한다. 기간도 새 PR을 연 때부터 다시 센다.
- 이 PR이 병합된 뒤부터 step2의 PR이 병합되기 전까지(변수를 기다리는 동안도) 생기면 step2의 `중단`으로 간다. 이미 연 `미달`의 복귀 PR(head의 설정이 `ci`)은 고치지 않고 그대로 병합한다. 시작하지 않은 시험은 하지 않는다. step2의 PR이 병합된 뒤에 생기면(step3을 시작하기 전이라도) Issue에 `시험 끝: 외부 참여` 댓글을 남기고 step3의 "2. 되돌리기"로 바로 간다. 그 댓글의 시각이 시험 기간의 끝이다. 이미 시험을 끝내고 되돌리는 중이면 `시험 끝`의 시각은 그대로 두고 되돌리기를 이어 간다.
- 생기면 Issue #345의 댓글로 본 시각, 그 PR이나 계정, 한 일을 남긴다. 외부 PR은 병합하지 않고 SECURITY.md의 끄는 순서대로 닫으며 까닭을 적는다.

## Acceptance Criteria

```bash
test "$(node -p "require('./harness.config.json').ci.reviewMode")" = local
grep -n '^## 시험 결과' lab/local-first/README.md
grep -n '^이 리포의 설정: `local`' lab/local-first/README.md
# main에 등록된 필수 체크의 이름과 출처가 설정과 같다
gh api 'repos/{owner}/{repo}/branches/main' --jq '[.protection.required_status_checks.checks[] | "\(.context) \(.app_id)"] | sort | join("\n")' > "${TMPDIR:-/tmp}/required-now.txt"
node -p "const c=require('./harness.config.json').ci; c.requiredChecks.map((x)=>x.context+' '+(x.source==='actions'?15368:c.recorderAppId)).sort().join('\n')" | diff - "${TMPDIR:-/tmp}/required-now.txt"
test -f docs/harness/changes/20270102-local-trial-s1.md
node scripts/harness.ts check
```

명령으로 가릴 수 없는 것은 아래를 사람이 확인한다. 세션이 항목마다 근거를 PR 본문에 적고, 제작자가 승인할 때 본다. 하나라도 어긋나면 이 step은 완료가 아니다.

- README에 적은 필수 체크의 이름과 App 번호가 병합 직전의 조회 출력과 같다. 조회 출력과 README의 줄을 PR 본문에 함께 적는다.
- 승인을 요청하기 직전에 외부 참여가 없었다. 두 명령의 출력이 Issue의 댓글에 있다. 쓰기 권한을 가진 다른 계정이 없고 주기 전에 알리겠다는 제작자의 답이 Issue의 댓글에 있고, 그 시각이 이 PR을 연 시각보다 앞선다.
- `--probe-only`의 결과가 두 검증자 모두 통과다. 출력과 작업 PC의 종류를 PR 본문에 적는다.

## 금지사항

- 이 PR에서 판정 코드나 워크플로를 바꾸지 마라. 이유: 시험이 실패했을 때 설정 한 줄을 되돌리는 것으로 끝나야 한다.
