# Step 6: pilot-script

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- `.github/workflows/check.yml`, `.github/workflows/check-ready.yml`, `.github/workflows/gates.yml`, `.github/workflows/review-trigger.yml`(이벤트와 취소 그룹)
- `scripts/metrics/actions-cost.ts`, `scripts/metrics/actions-source.ts`, `scripts/ci/local-review.ts`
- 앞선 구현: 커밋 `82d87ae`의 `lab/local-first/pilot.ts`와 `scripts/test/local-first-pilot.test.ts`(2027-01-02에는 로컬에만 있다. step5를 이어 갈 때 이 커밋 위에 스크립트를 빼는 커밋을 올려 PR #342의 이력에 남긴다). 아래 3절과 다른 곳은 옮기지 않는다.

## 작업

### 1. 재기 (`lab/local-first/pilot.ts`)

시험은 두 단계이고 단계마다 재고 확인한다. 거부 시험을 통과하기 전에는 병합된 PR이 없으므로 따로 돌 수 있어야 한다.

- `measure --stage reject --missing <PR> --open <PR> --out <파일>`: 거부 시험 PR 둘을 잰다. 병합된 PR을 요구하지 않는다.
- `measure --stage merged --prs <PR 3개 이상> --out <파일>`: `local`로 병합한 PR을 잰다.
- GitHub API를 읽기만 하고, 손으로 적는 값은 받지 않는다. 자료원은 아래로 정한다.
  - push와 그 head: 리포의 activity 기록(`repos/{owner}/{repo}/activity?ref=refs/heads/<브랜치>`). 실행과 따로 남고, push마다 시각과 앞뒤 SHA가 있고, 브랜치를 지운 뒤에도 읽힌다(PR #341로 확인했다, 2027-01-02). `branch_creation`, `push`, `force_push`의 뒤 SHA를 head로 본다(새 브랜치의 첫 push는 `branch_creation`으로 남는다). 실행 목록이나 커밋 목록으로 head를 짐작하지 않는다.
  - 준비 완료와 되돌리기, 다시 열기, 닫기, 병합: PR 타임라인. 리뷰와 철회: 리뷰 기록과 타임라인. 제목·본문·base의 수정: 수정 기록. 초안 상태는 타임라인의 때로 정한다.
  - 잰 기간의 모든 워크플로의 실행과 job, 커밋 상태의 전체 이력(쓴 App, 설명, 쓴 때, 실행 주소).
  - head마다 이름이 정확히 `check`인 체크의 이력(결론, 시작과 끝, App). 건너뛴 것도 적는다.
  - PR이 바꾼 파일 목록, base와 head의 계획 해시, 증거 댓글(`<!-- harness-local-review:v1 -->`)의 계획 판정(검증자, 판정, 계획 해시).
  - 시험 PR의 병합 커밋마다 되돌리기 PR(자동 되돌리기가 만드는 이름의 브랜치)을 조회한 결과. 없어도 조회했다는 것과 빈 목록을 적는다. 이 칸이 없으면 `verify`가 거부한다.
  - main의 필수 체크 등록(이름과 App. `repos/{owner}/{repo}/branches/main`의 `protection.required_status_checks.checks`, 2027-01-02에 봇 토큰으로 읽히는 것을 확인했다)과, 거부 시험 PR이 열려 있을 때의 `mergeStateStatus`.
- 잰 기간은 자료에서 정한다. 시작은 시험 PR의 가장 이른 생성 시각이고, 끝은 시험 PR과 그 병합 커밋에 이어진 실행이 모두 끝난 때다. 시작과 끝을 파일에 적고 `verify`가 다시 계산해 견준다.
- 금액의 단가와 분 올림은 `actions-cost`와 같은 함수를 쓴다. 금액은 시험 PR에 이어진 모든 워크플로의 job과 병합 커밋의 main 실행을 더한다. 잰 기간에 돌았고 어느 PR의 것인지 가릴 수 없는 `workflow_run` 실행의 과금 job은 따로 적고 금액에 모두 더한다. 시험이 아닌 것이 분명한 실행은 더하지 않는다: 시험이 아닌 PR에 이어진 실행, 시험 PR의 병합 커밋이 아닌 main push의 실행, 예약·수동 실행.
- 아래는 불완전한 측정이다: 전체 개수보다 적게 읽었다, 아직 도는 job이 있다, 병합 커밋의 main `check` 실행이 없다, main의 `check`가 실패나 시간 초과로 끝났는데 그것이 일으킬 `revert` 실행이 없거나 아직 돈다, 첫 시도가 실패했는데 자동 재시도(2차 시도)의 결과가 아직 없다, 거부 시험 PR이 이미 닫혔다, `mergeStateStatus`가 비었거나 `UNKNOWN`이다, 타임라인의 커밋과 activity의 마지막 head가 맞지 않는다. 이때 `--out` 파일은 쓰지 않고, 까닭과 읽은 자료를 `<파일 이름>.incomplete.json`에 쓰고 종료 코드 2로 끝낸다. `verify`는 이 파일을 받지 않는다.

### 2. 확인

종료 코드: 통과 0, 실패 1, 시험 조건을 지키지 않아 판단하지 않음 2, 단가를 몰라 예산을 정하지 못함 3. 여럿이면 1, 2, 3의 차례로 앞의 것을 낸다. 조건 위반과 관계없이 확인되는 실패가 있으면 1이다. 5분 안에 겹친 일들의 창에서 생긴 실행 수의 차이는 까닭을 알 수 없으므로 실패로 세지 않고 2로 끝낸다.

- 두 단계 모두 3절의 규칙을 적용한다. 초안일 때의 과금 job은 3절의 네 워크플로만이 아니라 모든 워크플로에서 센다. job이 시작한 때가 아니라 실행을 일으킨 일로 가른다: 3절의 일에 이어진 실행은 준비된 때의 것이고, 나머지는 실행이 생긴 때의 초안 상태로 정한다. 준비 완료로 생긴 실행이 러너를 기다리는 동안 초안으로 되돌려도 초안의 과금이 아니다. 과금 job인지는 금액이 아니라 러너로 가른다: GitHub 호스팅 러너에서 돈 job은 단가를 몰라도 과금 job이고, 러너의 종류를 알 수 없으면 2다.
- `verify --stage reject <파일>`: 네트워크 없이 아래를 본다.
  - 초안 생략의 실측: 초안일 때 시작한 `check`가 없고, 준비 완료로 바꾼 뒤 그 head의 `check`가 끝나기 전에는 필수 체크를 채울 수 있는 `check`가 없었다. 결론이 success인 것만이 아니라 이름이 정확히 `check`인 skipped·neutral도 채운 것으로 본다. 초안일 때 돈 과금 job이 0개다.
  - 증거 없음 PR: 검증 App이 쓴 `review/claude`·`review/codex`·`review-ledger`가 모두 error이고 사유 코드가 모두 `evidence-missing`이다. `evidence-unreadable`이나 `evidence-invalid`면 실패다.
  - 열린 P1 PR: 검증 App이 쓴 `review-ledger`가 failure이고 사유 코드가 `open-blocking`이다.
  - 검증 App의 `review/claude`·`review/codex`·`review-ledger`가 main의 필수 체크로 등록돼 있고, 잰 때 두 PR의 `mergeStateStatus`가 `BLOCKED`다. 상태만 쓰이고 필수로 등록되지 않았으면 실패다.
  - 두 PR 모두 병합되지 않았고, `review/*`와 `review-ledger` 밖의 필수 체크는 성공이다.
- `verify --stage merged <파일> [--doc <문서>]`: 같은 방식으로 아래를 본다.
  - 서로 다른 PR 3개 이상이 병합됐고, 코드를 바꾼 것과 G1을 거친 것이 하나 이상씩 있다. 코드를 바꾼 것은 바꾼 파일에 `docs/` 밖의 `.ts` 파일이 있는 PR이다. G1을 거친 것은 head의 계획 해시가 base와 다르고, 증거 댓글에 그 해시의 계획 판정이 필요한 검증자의 승인으로 있는 PR이다. `plan-gate`의 성공만으로 세지 않는다.
  - 필수 체크가 모두 병합할 때 성공이었고, 로컬 판정으로 승인됐다.
  - 초안일 때 돈 과금 job이 0개다. 준비된 head마다 `check`와 `gates`의 첫 검증이 한 번씩이고, 재검증은 3절의 규칙으로 일과 맞는다.
  - 준비된 head마다 첫 `gates` 실행의 `record`가 성공했고, 검증 App의 필수 상태를 모두 그 실행이 썼다. 상태에 적힌 실행 주소로 잇는다. 그 가운데 `review/claude`·`review/codex`·`review-ledger`는 성공이다. 나중 실행이 쓴 상태로 대신하지 않는다. `selftest`가 필요한데 빠지면 `record`가 `harness-guard`를 성공으로 쓰지 않으므로 병합할 때의 상태로 드러난다.
  - 병합 커밋의 main `check` 워크플로 실행은 가장 최근 시도의 결론이 success다. 같은 트리라 `check` job을 건너뛴 실행도 결론이 success이므로 통과다. 다음 병합으로 취소된 실행(cancelled)은 2다. 또 시험 PR의 병합을 되돌리는 PR이 없다. 되돌리기 PR이 생겼으면 그 비용을 더하지 않고 실패(1)로 본다.
  - PR당 금액의 평균이 $0.07 이하다. 합산할 job 가운데 단가를 모르는 러너의 것이 있으면, 아는 금액만으로 이미 넘으면 1, 아니면 종료 코드 3(예산 미확정)이다. 모르는 러너의 이름과 PR 번호를 적는다. 단가를 모르는 job을 0으로 세어 통과시키지 않는다.
  - 통과하면 요약 표(PR마다 금액과 `check` 횟수, 평균)를 출력한다. 표는 prettier가 다시 맞추지 않는 모양으로 낸다(`actions-cost`의 표와 같은 폭 계산). `--doc`을 주면 그 문서에 같은 표가 글자까지 그대로 있어야 한다.
- 잰 파일의 요약은 믿지 않고 원자료에서 다시 계산해 견준다. 칸이 빠지거나 꼴이 틀리면 거부한다(종료 코드 1).

### 3. 실행과 그것을 일으킨 일을 잇는 규칙

앞선 구현은 잇단 일의 실행을 시각으로 가려내려다 지적이 이어졌다(F9, F11, F13, F14와 그 뒤의 사전 리뷰). 이번에는 가려내지 않는다. 가려야 하는 기록은 판단하지 않는다.

- 이 규칙의 대상(과금은 2절대로 모든 워크플로에서 센다)은 시험 PR의 `check`·`check-ready`·`gates`·`review-trigger` 실행 가운데 job이 하나라도 돈 것이다. 모든 job을 건너뛴 실행은 일이 없어도 되고 금액이 0이다.
- 일이 돌리는 실행은 아래와 같다.

  | 일                              | 실행                                                                   |
  | ------------------------------- | ---------------------------------------------------------------------- |
  | 준비 완료                       | `check-ready`, `gates`                                                 |
  | 준비된 채의 push, 다시 열기     | `check`, `gates`                                                       |
  | 준비된 채의 제목·본문·base 수정 | `gates`                                                                |
  | 준비된 채의 리뷰와 철회         | `review-trigger`. 그 실행이 끝난 일이 `gates`(`workflow_run`)를 돌린다 |
  | 병합                            | main의 `check`. 병합 커밋의 SHA로 잇고 아래 간격을 적용하지 않는다     |

- 일(병합은 빼고)은 파일에 든 모든 시험 PR을 통틀어 서로 5분 넘게 떨어져 있어야 한다. 병합한 뒤의 일도 센다. `review-trigger`가 끝난 때끼리도 5분 넘게 떨어져 있어야 한다. 어기면 조건 위반(2)이고, 겹친 두 일과 PR 번호를 적는다.
- 일마다 표의 실행이 5분 안에 정확히 하나 생겨야 한다. `gates`(`workflow_run`)의 5분은 리뷰가 아니라 `review-trigger`가 끝난 때부터 센다. 러너를 오래 기다린 정상 기록을 거부하지 않는다.
- 5분 안에는 없고 다음 일(병합은 빼고)이 일어나기 전에 같은 이벤트의 실행이 생겼으면 늦은 실행이라 조건 위반(2)이다. 그것도 없거나 둘 이상이거나 일이 없는 실행이 있으면 실패(1)다.
- PR에 이어진 실행이 다른 시험 PR의 일에 맞으면 실패다. `gates`(`workflow_run`) 실행은 그 실행 주소가 적힌 검증 App의 상태가 시험 PR의 head에 있을 때만 그 PR의 것이다. 때가 맞는다는 것만으로 잇지 않는다. 커밋 상태는 PR별로 나뉘지 않으므로, 시험 PR의 head를 head로 쓰는 다른 PR이 있거나 그것을 확인하지 못했으면 조건 위반(2)이다. `measure`는 head마다 그 커밋을 쓰는 PR의 목록을 적는다. 그런 상태가 없는 실행은 금액에만 넣는다.
- 병합 전의 리뷰에 이어진 `gates`가 없을 때, 그 5분 안에 어느 PR의 것인지 알 수 없는 `gates`가 있으면 2, 없으면 1이다.
- 이어진 `gates`가 하나 있어도 같은 5분 안에 어느 PR의 것인지 알 수 없는 `gates`가 더 있으면 2다. 상태를 쓰기 전에 실패한 중복 실행일 수 있다. 같은 PR의 것으로 확인된 `gates`가 둘이면 1이다.
- 취소된 실행을 봐주는 규칙, 취소 그룹의 추정, 여러 일과 여러 실행의 짝 맞추기를 두지 않는다.
- 병합한 뒤의 일로 돈 실행은 없어도 된다(잰 기간 밖일 수 있다). 있으면 금액에 넣는다.
- `review-trigger`를 다시 실행하면 새 `gates`가 생기고, `gates`를 다시 실행하면 상태에 적힌 실행 주소가 첫 시도와 같아 어느 시도가 썼는지 알 수 없다. 둘 가운데 하나라도 2차 시도가 있으면 조건 위반(2)이다.
- 같은 PR의 앞 일이 돌린 실행이 끝나기 전에 다음 일(병합은 빼고)이 일어났으면 조건 위반(2)이다. 앞 실행이 취소될 수 있다. 병합은 `gates`를 취소하지 않고, 자동 병합은 `record`가 마지막 필수 상태를 쓴 직후 그 실행이 끝나기 전에 일어나는 것이 정상이다.
- 초안이 아닌 채로 연 PR은 조건 위반(2)이다.
- 그 밖의 다시 실행한 것(2차부터)은 일이 필요 없고 금액에 넣는다. 마지막 head의 `check`는 병합할 때의 가장 최근 시도가 성공이어야 한다.

### 4. 시험 PR에서 지킬 것 (`lab/local-first/README.md`)

- 3절의 5분 간격, 시험하는 동안 시험이 아닌 PR에 리뷰를 내지 않는 것, 시험마다 새 브랜치의 새 커밋으로 PR을 여는 것, 제목과 본문을 준비 완료 전에 끝내는 것, `review-trigger`와 `gates`를 다시 실행하지 않는 것, 초안으로 여는 것, 앞 일의 실행이 끝난 뒤에 다음 일을 하는 것, 시험 PR을 병합한 뒤 그 병합 커밋의 main `check`가 끝날 때까지 시험이 아닌 PR도 병합하지 않는 것을 적는다. 승인 뒤에는 main 병합만 더한 push만 한다. 다른 커밋을 올리면 승인이 1초 안팎에 자동으로 철회되어 간격을 지킬 수 없으므로, 고칠 것이 있으면 `pr-ready --undo`로 초안으로 되돌린 뒤 올린다.
- 이을 수 없는 과금 job은 시험이 아닌 PR의 것이라도 금액에 더해져 평균이 실제보다 클 수 있다는 것을 적는다.

### 5. 테스트 (`scripts/test/local-first-pilot.test.ts`)

- 재기(가짜 GitHub 응답): 여러 쪽의 목록을 다 읽는 것, 이을 수 없는 과금 job을 금액에 더하는 것, 한 push에 커밋이 여러 개일 때 head를 하나로 세는 것, 브랜치를 만든 push 하나뿐인 PR을 재는 것, 잰 기간의 시작과 끝. 불완전한 측정마다 `--out`을 쓰지 않고 종료 코드 2와 진단 파일을 남기는 것
- 거부 단계: 병합된 PR 없이 통과하는 것. 빈 파일, PR 하나 누락, 모든 필수 체크가 성공한 채 닫힌 PR, 다른 체크만 실패한 PR, 다른 App이 쓴 상태, 사유 코드가 다른 error(`evidence-unreadable`), 준비 직후의 옛 성공, 초안이나 `check`가 끝나기 전에 이름이 `check`인 skipped 결과, 초안에서 돈 `judge-claude`의 과금 job 하나를 거부하는 것. 상태는 쓰였지만 필수로 등록되지 않은 기록을 거부하는 것. 두 초안 해제가 5분 안이면 2로 끝나는 것. 준비 완료로 생긴 `check-ready`가 초안으로 되돌린 뒤에 시작한 기록을 초안 과금으로 세지 않는 것
- 병합 단계: 통과하는 것. 빈 파일, PR 2개, 병합되지 않은 PR, 초안에서 돈 job, 금액 초과, 준비된 head의 `check`와 `gates`가 모두 없는 기록, 첫 `gates`의 `record`가 빠지고 승인 뒤의 실행만 상태를 쓴 기록, 문서만 바꾼 PR뿐인 기록, 계획 해시가 base와 같아 G1을 다시 확인하지 않은 PR뿐인 기록, `--doc`의 표가 다른 것을 거부하는 것
- 잇는 규칙: 5분 간격을 어긴 두 일(같은 PR, 다른 PR, 병합 뒤의 일)과 늦은 실행, `review-trigger`나 `gates`의 2차 시도(첫 시도는 실패 상태를 쓰고 2차만 성공을 쓴 기록 포함), 같은 PR의 준비 완료 둘이 5분 안에 겹쳐 실행이 둘인 기록, 앞 실행이 끝나기 전의 다음 일, 초안이 아닌 채로 연 PR이 2로 끝나는 것, `review-trigger`가 6분 기다린 정상 기록이 통과하는 것, 간격을 지킨 기록에서 일마다 실행 하나를 빼거나 더하면 1로 끝나는 것, PR과 실행이 적힌 순서를 바꿔도 결과가 같은 것
- 리뷰의 `gates`: 시험 PR의 것이 빠지고 다른 PR의 실행이 같은 5분 안에 있는 기록이 2로, 그런 실행도 없는 기록이 1로 끝나는 것. 승인 뒤의 `gates`가 마지막 상태를 쓴 직후, 끝나기 전에 병합된 정상 기록이 통과하는 것
- main `check`의 첫 시도가 실패하고 재시도를 요청했지만 2차 시도가 아직 보이지 않으면 재기가 2로 끝나고, 2차 시도가 성공한 뒤에는 통과하는 것
- 같은 head를 쓰는 다른 PR의 `gates`만 있는 기록이 2로 끝나는 것
- 리뷰의 `gates`가 둘이고 하나만 상태를 쓴 기록이 2로 끝나는 것
- main `check`: 같은 트리라 job을 건너뛴 정상 기록이 통과하고, 취소된 실행이 2로 끝나는 것. 되돌리기 PR의 조회 칸이 없는 기록을 거부하는 것
- 거부 단계와 병합 단계 모두: 초안에서 단가를 모르는 호스팅 러너의 job이 돈 기록이 1로, 러너의 종류를 모르는 기록이 2로 끝나는 것
- 금액: 단가를 모르는 러너의 job이 든 기록이 3으로, 아는 금액만으로 넘는 기록이 1로 끝나는 것. 시험이 아닌 main push와 시험이 아닌 PR의 실행을 더하지 않는 것. main `check`의 실패와 되돌리기 PR이 있는 기록을 거부하는 것
- 요약 표를 prettier로 돌려도 같은 것
- 잰 자료의 칸과 항목을 하나씩 지우면 모두 거부하는 것
- `lab/local-first/pilot.ts`를 `protectedPaths`에 더하고 `codeowners --write`로 `.github/CODEOWNERS`를 다시 만든다. 테스트가 읽는 파일이라, 이 파일만 바꿔도 `check`가 `test`를 건너뛰지 않게 한다.

### 6. 설정 전환 (마지막 작업)

- 이 리포의 `harness.config.json`에서 `ci.reviewMode`를 `local`로 바꾼다. 이 PR은 main의 설정(`ci`)으로 판정받는다.
- 병합되면 바로 제작자에게 변수 `REVIEW_MODE=local`을 요청하고 step7의 거부 시험을 시작한다. 이 PR이 병합된 때부터 거부 시험을 통과할 때까지 이 리포에서 다른 PR을 병합하지 않는다. 이유: 그 사이의 PR은 시험하지 않은 방식으로 판정받는다.

## Acceptance Criteria

```bash
node --test scripts/test/local-first-pilot.test.ts
node --test scripts/test/check-skip.test.ts
grep -n 'lab/local-first/pilot.ts' harness.config.json
grep -n '5분' lab/local-first/README.md
grep -n '"reviewMode": "local"' harness.config.json
node scripts/harness.ts check
```

## 금지사항

- 잇단 일의 실행을 시각으로 가려내는 규칙을 더하지 마라. 이유: 시간 배치마다 반례가 나와 같은 파일에서 수정 요청이 다섯 번 이어졌다. 가릴 수 없는 기록은 거부하고 시험을 다시 한다.
- 변수 `REVIEW_MODE`를 이 step이 병합되기 전에 넣도록 요청하지 마라. 이유: 재지 못하는 시험을 시작하게 된다.
