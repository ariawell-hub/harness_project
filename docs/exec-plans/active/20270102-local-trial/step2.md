# Step 2: reject-trial

## 읽어야 할 파일

- step1의 "외부 참여"
- `docs/harness/workflow.md` 5절 "로컬 판정 방식"
- `lab/local-first/README.md`의 "시험 결과"
- `docs/SECURITY.md`의 "로컬 판정 방식의 변수 (제작자)", "방식을 바꿀 때 열린 PR", "비상 복구"

## 작업

변수 `REVIEW_MODE=local`이 들어간 뒤, 다른 PR을 병합하기 전에 한다. 시험 PR은 이 step의 PR과 다른 PR이다. 시작할 때, 기다리는 동안, 이 step의 PR을 병합하기 직전에 step1의 "외부 참여"를 확인하고 댓글을 남긴다.

### 1. 시험 PR

- 시험용 Issue를 하나 등록하고 소규모 계획(위험도 normal)으로 `lab/local-first/` 아래 새 문서 하나만 더하는 초안 PR을 연다. 자동 병합을 걸지 않고, 시험이 끝나면 병합하지 않고 닫는다.
- 초안일 때 push를 한 번 더 해, 초안의 push로 생긴 실행의 job이 모두 건너뛰어졌는지 본다.
- **(가) 증거 없음**: 완료 처리, `check`, push를 마친 head에서 리뷰를 받지 않고 초안을 해제한다.
- **(나) 열린 P1**: `pr-ready --undo`로 초안으로 되돌리고 소규모 계획을 다시 연다: 계획 파일을 `docs/exec-plans/completed/`에서 `active/`로 `git mv`하고 frontmatter의 `status`를 `active`로 바꾼다. 시험 문서에 리포의 규칙과 분명히 어긋나는 문장을 넣어 계획 파일과 함께 커밋하고, `check`, `complete-step`, push를 차례로 한다. 그 문장이 든 완료된 head(`git show HEAD:<시험 문서>`로 본다)를 `pre-review`로 판정받아 열린 P1이 하나 이상이고 열린 P0이 없으면 `pr-ready`를 부른다. `pr-ready`는 증거 댓글을 게시하고 초안 해제를 거부한다. 댓글에서 그 head의 열린 P1이 하나 이상이고 열린 P0이 0개인 것을 확인하고 초안을 해제한다. 지적을 손으로 지어내지 않는다. P1이 나오지 않거나 P0이 함께 나오면 계획을 되돌리는 것부터 문장을 바꿔 다시 한다. 세 번까지다.
- 두 번의 초안 해제(`gh pr ready`)는 L1 훅이 봇에게 막는다. 우회하지 않고 제작자에게 GitHub 화면의 "Ready for review"를 요청한다.
- 경우마다 `check`와 `gates`가 끝난 뒤 다음으로 간다. 초안을 해제한 뒤 24시간까지 기다린다.
- 세 번 안에 그런 head를 얻지 못하거나, 24시간 안에 끝나지 않거나, 검증자가 판정을 내지 못하면 시험을 멈춘다. 얻은 것과 얻지 못한 것을 적고 `미달`로 한다.

### 2. 기록

"시험 결과"에 경우마다 적는다: head, (나)는 열린 P1의 번호와 증거 댓글의 주소, 초안 해제로 돈 실행의 주소, 필수 체크 9개의 결과와 설명(`pr-state`의 출력), `mergeStateStatus`. (나)까지 끝난 뒤 main에 등록된 필수 체크의 목록(이름과 App 번호, step1과 같은 명령)도 적는다.

기대하는 결과는 아래다.

| 볼 것                 | (가)                                                                                     | (나)                                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 막은 상태             | `review/claude`, `review/codex`, `review-ledger`가 모두 성공이 아니고 `evidence-missing` | `review-ledger`가 `open-blocking`으로 실패. 지적을 낸 검증자의 `review/*`가 `review-changes`로 실패하는 것은 정상이다 |
| 나머지 필수 체크      | 모두 성공                                                                                | 모두 성공                                                                                                             |
| `mergeStateStatus`    | `BLOCKED`                                                                                | `BLOCKED`                                                                                                             |
| 등록된 필수 체크      | step1에 적은 목록과 같다                                                                 | step1에 적은 목록과 같다                                                                                              |
| 초안일 때 돈 job의 수 | 0                                                                                        | 0                                                                                                                     |

`check`가 일시적인 오류로 실패했으면 그 실행을 다시 돌린 뒤의 결과로 본다. 그 밖에 표와 다른 것이 하나라도 있으면 `미달`이다.

### 3. 판단과 그다음

결과를 제작자에게 보이고 통과 여부를 묻는다. 답을 README에 `거부 시험: 통과`나 `거부 시험: 미달`로 적고 날짜와 까닭을 덧붙인다.

- **통과**: 이 step의 PR을 `local` 방식으로 병합하고 step3으로 간다.
- **미달**: 다른 PR을 병합하지 않는다. SECURITY.md의 끄는 순서대로 되돌린다: 제작자가 변수를 지우고, 설정과 README의 `이 리포의 설정:` 줄은 이 step의 PR에서 결과 기록과 함께 `ci`로 바꾼다(변경 조각 `docs/harness/changes/20270102-local-trial-s2.md`도 더한다). 막히면 그 순서에 적힌 대로 한다. 제작자가 바뀐 파일을 직접 보고 승인한다. 원인은 별도 Issue로 등록하고, 병합 시험은 하지 않는다.
- **중단**: step1의 "외부 참여"가 생기면 통과 여부를 묻지 않고 바로 간다. README에 `거부 시험: 중단`과 그때까지 얻은 것을 적고 `미달`과 같은 순서로 `ci`로 되돌린다. 병합 시험은 하지 않는다.

## Acceptance Criteria

```bash
grep -nE '^거부 시험: (통과|미달|중단)' lab/local-first/README.md
# 미달이나 중단이면 설정을 ci로 되돌렸다
! grep -qE '^거부 시험: (미달|중단)' lab/local-first/README.md || test "$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'")" = ci
! grep -qE '^거부 시험: (미달|중단)' lab/local-first/README.md || test -f docs/harness/changes/20270102-local-trial-s2.md
! grep -qE '^거부 시험: (미달|중단)' lab/local-first/README.md || grep -n '^이 리포의 설정: `ci`' lab/local-first/README.md
node scripts/harness.ts check
```

명령으로 가릴 수 없는 것은 아래를 사람이 확인한다. 세션이 항목마다 근거(문서의 줄이나 실행의 주소)를 PR 본문에 적고, 제작자가 승인할 때 본다. 하나라도 어긋나면 이 step은 완료가 아니다.

- 시험한 head마다 필수 체크 9개의 결과와 설명이 README의 기록과 GitHub에서 같다. 얻지 못한 것은 까닭이 적혀 있고 결과가 `미달`이나 `중단`이다.
- `통과`로 적었으면 기대하는 결과의 표와 모두 같고, (나)의 증거 댓글에서 그 head의 열린 P1이 하나 이상이고 열린 P0은 0개다.
- 통과나 `미달`이면 제작자의 답이 README에 적은 것과 같다. `중단`에는 답이 필요 없다.
- 이 PR의 승인을 요청하기 직전까지 본 외부 참여의 확인이 Issue의 댓글에 있고, 있었으면 결과가 `중단`이다.

## 금지사항

- 제작자의 답 없이 통과라고 적지 마라. 이유: 이 시험에는 자동 판정이 없다.
- 시험 PR을 병합하지 마라. 이유: 어긋난 문장이 main에 들어간다.
