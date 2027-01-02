# Step 7: pilot

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든·바꾼 파일: `lab/local-first/pilot.ts`, `lab/local-first/README.md`, `harness.config.json`

## 작업

이 step의 PR은 결과를 남기는 PR 하나다. 아래 1과 2가 끝난 뒤에 연다.

**누가 정하나**: 세션은 자료를 모으고 확인표의 "잰 결과" 칸을 실행 번호와 주소로 채운다. 통과 여부는 제작자가 정한다. 세션은 "제작자의 판단" 칸을 스스로 채우지 않는다.

**멈추는 규칙**(1절과 2절 모두): 아래 가운데 하나면 시험을 더 진행하지 않고, 그때까지의 자료로 `collect`와 `report`를 돌려 표와 함께 제작자에게 묻는다. 표본이 모자라도 같다. 답이 올 때까지 다른 PR을 병합하지 않는다.

- 잰 결과가 기대와 다르거나 확인할 수 없는 줄이 있다.
- 시험 PR의 준비 완료나 병합 뒤에 기다리는 일(`check`, `gates`, main의 `check`, 자동 재시도)이 24시간 안에 끝나지 않는다. 시작되지 않은 것도 같다.
- `collect`가 세 번 이어서 실패한다. 이때는 표 대신 세 번의 오류 글과 때, 시험 PR의 번호를 적어 묻는다.

**통과의 조건**: 확인표의 모든 줄이 근거(실행 번호와 주소)와 함께 기대대로일 때만 제작자의 확인을 받아 `통과`로 적는다. 한 줄이라도 기대와 다르거나 미확정이거나 표본이 모자라면 통과로 적을 수 없다. 제작자도 이 step에서 기준을 낮추지 않는다. 그때는 `미달`과 까닭을 적고, 제작자가 아래에서 고른다. 어느 쪽이든 이 step은 완료되지 않는다(AC가 `통과` 줄을 요구한다).

- 다시 시험: 거부 시험의 줄이나, 병합 시험에서 금액이 아닌 줄. 앞 시험의 모은 파일은 `-1`, `-2`를 붙인 이름으로 남기고 표와 금액을 함께 적는다.
- 시험 실패(4절).
- 기준이나 방법을 바꾸기: 고친 계획으로 계획 검증을 다시 받는다. 병합 시험의 금액이 한도를 넘었거나 미확정이면 다른 PR로 다시 시험하지 않고 이것이나 시험 실패를 고른다.

### 1. 거부 시험 PR 2개 (변수를 넣은 뒤 가장 먼저)

- 변수 `REVIEW_MODE=local`이 들어간 뒤에 시작한다. step6이 병합된 때부터 제작자가 이 시험을 통과로 정할 때까지 이 리포에서 다른 PR을 병합하지 않는다.
- 증거 없이 초안을 해제한 PR(가)과 열린 P1이 있는 증거를 단 PR(나)을 만든다. 둘 다 자동 병합을 걸지 않고, 내용은 보호 경로가 아닌 문서 한 줄이다(소규모, 위험도 low). 증거 말고 막힐 이유가 없게 한다. 열린 P1은 손으로 지어내지 않는다. 절차서와 분명히 어긋나는 문장 한 줄을 넣어 실제 `pre-review`가 P1을 내게 하고, P1이 나오지 않으면 문장을 바꿔 다시 받는다.
- 훅이 증거 없는 초안 해제(`gh pr ready`)를 막으면 우회하지 않는다. 두 PR의 초안 해제를 제작자에게 한 번에 요청한다.
- 두 PR의 `check`와 `gates`가 끝나고 30분이 지나면, PR을 닫기 전에 `node lab/local-first/pilot.ts collect --prs <가>,<나> --out lab/local-first/pilot-reject.json`을 돌린다. 확인표는 아래와 같다.

| 볼 것                  | 기대                                                                                                                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 초안일 때의 과금 job   | 두 PR 모두 0개                                                                                                                                                                                                                                        |
| 준비 완료 전의 `check` | 이름이 정확히 `check`인 체크가 준비 완료 전에는 건너뛴 것까지 포함해 없다. 준비 완료 뒤에는 대기 중이거나 도는 것은 정상이고, 새 `check`가 끝나기 전에 success·skipped·neutral로 끝난 다른 `check`가 없다. `check`가 main의 필수 체크로 등록돼 있다   |
| (가)의 상태            | 검증 App이 쓴 `review/claude`·`review/codex`·`review-ledger`가 모두 error이고 사유가 `evidence-missing`                                                                                                                                               |
| (나)의 상태            | 검증 App이 쓴 `review-ledger`가 failure이고 사유가 `open-blocking`                                                                                                                                                                                    |
| 상태를 쓴 실행         | 두 PR 모두 준비 완료로 돈 첫 `gates` 실행이다                                                                                                                                                                                                         |
| 막는 힘                | 위 세 상태가 main의 필수 체크로 등록돼 있고, 나머지 필수 체크는 성공인데 `mergeStateStatus`가 `BLOCKED`다                                                                                                                                             |
| 실행 횟수              | 준비 완료마다 `check`(`check-ready`)와 `gates`가 한 번씩이고, 이어지지 않은 실행 가운데 job이 돌았거나 끝나지 않은 것은 모두 어느 PR의 무엇으로 돈 것인지 주소로 댈 수 있다. 모든 job을 건너뛴 것은 수만 적는다. 시험 PR의 head를 쓰는 다른 PR이 없다 |

- 표를 채워 제작자에게 한 번 묻는다. 물을 때 모은 파일의 해시가 든 확인 댓글(`거부 시험 통과 <해시>`)을 Issue #333에 한 줄로 달아 달라고 적는다. 제작자가 통과로 정하면 두 PR을 닫고 plan.md의 의사결정 로그에 `거부 시험: 통과`와 날짜를 적고 2절로 간다.

### 2. 실제 작업 PR 3개

- 다른 Issue의 실제 작업 PR 3개를 `local`로 병합한다. 시험만을 위한 PR을 만들지 않는다. 적어도 하나는 코드 변경, 하나는 중·대 규모 계획(G1 포함)이다. 시험을 시작하기 전에 세 PR의 번호를 진행 로그에 적고, 비용을 본 뒤에 바꾸지 않는다.
- 시험 PR을 병합한 뒤에는 main의 `check`가 성공한 것을 보고 다음 PR을 병합한다. 실패하면 자동 재시도의 결과를 기다리고, 멈추는 규칙의 기한을 적용한다.
- 세 PR이 병합되고 마지막 실행이 끝난 뒤 30분이 지나면 `node lab/local-first/pilot.ts collect --prs <PR 3개> --out lab/local-first/pilot-merged.json`을 돌린다. 확인표는 아래와 같다.

| 볼 것                | 기대                                                                                                                                                                                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 표본                 | 서로 다른 PR 3개가 병합됐고, 코드 변경과 G1을 거친 것이 하나 이상씩 있다. G1을 거친 것은 base와 head의 계획 해시가 다르고, head의 해시를 필요한 검증자가 승인한 증거가 있는 PR이다                                                                                                                             |
| 병합할 때의 상태     | 필수 체크가 모두 성공이고 `review/*`와 `review-ledger`는 로컬 증거로 검증 App이 썼다                                                                                                                                                                                                                           |
| 초안일 때의 과금 job | 0개                                                                                                                                                                                                                                                                                                            |
| 실행 횟수            | 준비된 head마다 `check`와 `gates`가 한 번씩이고, 준비된 뒤의 승인·철회·본문 수정·다시 열기마다 `gates`가 정확히 하나씩 짝지어진다. 일 하나를 두 실행의 까닭으로 적지 않고, 짝이 없는 일이나 실행이 없다. 이어지지 않은 `gates`는 다른 PR의 일을 주소로 댈 수 있어야 한다. 시험 PR의 head를 쓰는 다른 PR이 없다 |
| 병합 뒤              | main의 `check`가 성공이고 되돌리기 PR이 없다                                                                                                                                                                                                                                                                   |
| PR당 금액            | 상한 금액의 평균이 "미확정"이 아니고 $0.07 이하다. 재시도나 `revert`가 있었으면 그 비용이 든 값이다                                                                                                                                                                                                            |

- 상한 금액이 $0.07을 넘거나 "미확정"이면 멈추는 규칙을 따른다. 이어진 금액만 보고 통과로 적지 않는다.

### 3. 기록과 판단

- `report`의 표와 채운 확인표를 `lab/local-first/README.md`의 "시험 결과" 절에 남긴다. `docs/harness/actions-cost.md`의 기록 표는 기간별 보존 기록만 받으므로 쓰지 않는다. 이 리포는 공개라 금액은 비공개였다면 청구됐을 값이다.
- 수용 기준 1·2·3·6의 결과를 계획에 적는다. 제작자가 통과로 정하면 Issue #333의 확인 댓글(`병합 시험 통과 <해시>`)을 받고 의사결정 로그에 `병합 시험: 통과`와 날짜를 적는다. 확인 댓글 두 개의 주소를 README의 확인표 아래에 `<주소> (거부)`, `<주소> (병합)` 꼴로 적는다. AC가 이 꼴을 읽는다.
- 이 리포를 `local`로 둘지는 같은 물음에서 함께 묻는다. 추천안은 `ci`다. 이 리포는 요금이 없고 다른 리포의 하네스가 여기서 나오므로 더 강한 보장을 둔다.
  - 고른 방식을 의사결정 로그에 `시험 뒤의 판정 방식: ci` 또는 `시험 뒤의 판정 방식: local`로 적는다. 이 PR의 설정이 그 값과 같아야 한다(AC).
  - `ci`를 고르면 이 step의 PR에서 설정을 `ci`로 바꾼다. 이 PR은 main의 설정(`local`)으로 판정받는다. 병합된 직후 제작자가 변수 `REVIEW_MODE`를 지우고, 지울 때까지 다른 PR을 병합하지 않는다. 변수가 남으면 판정 워크플로가 돌지 않아 병합이 막힌다(통과로 새지는 않는다).

### 4. 제작자가 시험 실패로 정했을 때 (이 step의 완료가 아니다)

- 이 step을 완료 처리하지 않는다. 계획을 `blocked`로 두고 무엇이 어긋났는지 진행 로그에 적는다. 모은 파일은 고치지 않고 `lab/local-first/pilot-failed-<단계>.json`으로 남긴다.
- 변수를 지우는 것만으로 끝내지 않는다. 설정이 `local`이면 증거로 판정하는 길이 그대로 쓰인다. 별도 Issue와 계획(소규모, 위험도 high)의 PR로 설정을 `ci`로 되돌리고 모은 파일을 함께 올린다. 그 PR의 AC는 `grep -n '"reviewMode": "ci"' harness.config.json`과 `check`다. 위험도 높음이라 제작자 승인이 있어야 병합된다.
- 그 PR이 병합될 때까지 다른 PR을 병합하지 않는다. 병합 뒤 제작자가 변수를 지운다. 되돌리는 PR도 병합되지 않으면 SECURITY.md의 비상 절차를 제작자에게 청한다.
- 원인을 고친 뒤 다시 시험하려면 고친 계획으로 계획 검증을 다시 받는다.

## Acceptance Criteria

```bash
node lab/local-first/pilot.ts report lab/local-first/pilot-reject.json --doc lab/local-first/README.md
node lab/local-first/pilot.ts report lab/local-first/pilot-merged.json --doc lab/local-first/README.md
node lab/local-first/pilot.ts confirm lab/local-first/pilot-reject.json --stage reject --doc lab/local-first/README.md --comment "$(grep -m1 -o 'https://github.com/[^ )]*#issuecomment-[0-9]* (거부)' lab/local-first/README.md | cut -d' ' -f1)"
node lab/local-first/pilot.ts confirm lab/local-first/pilot-merged.json --stage merged --doc lab/local-first/README.md --comment "$(grep -m1 -o 'https://github.com/[^ )]*#issuecomment-[0-9]* (병합)' lab/local-first/README.md | cut -d' ' -f1)"
grep -n '거부 시험: 통과' docs/exec-plans/*/20261228-local-first-review/plan.md
grep -n '병합 시험: 통과' docs/exec-plans/*/20261228-local-first-review/plan.md
MODE=$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'") && grep -n "시험 뒤의 판정 방식: $MODE" docs/exec-plans/*/20261228-local-first-review/plan.md
node scripts/harness.ts check
```

## 금지사항

- 제작자의 답 없이 통과라고 적지 마라. 확인표의 "제작자의 판단"은 확인 댓글을 받은 뒤에만 적는다. 이유: 스크립트는 판정하지 않으므로 제작자의 판단이 유일한 근거다.
- 모은 파일을 손으로 고치거나, 비용이 크거나 재시도한 PR을 표본에서 빼지 마라. 이유: 실제 비용이 한도를 넘어도 낮게 보인다.
- 시험이 끝나기 전에 다른 리포로 옮기지 마라. 이유: 검사 없이 병합되는 틈이 있으면 그 리포의 main에 들어간다.
