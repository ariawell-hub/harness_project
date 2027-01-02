# Step 2: reject-trial

## 읽어야 할 파일

- `docs/harness/workflow.md` 5절 "로컬 판정 방식"
- `lab/local-first/README.md`의 "시험 결과"

## 작업

변수 `REVIEW_MODE=local`이 들어간 뒤, 다른 PR을 병합하기 전에 한다. 시험 PR은 이 step의 PR과 다른 PR이다.

### 1. 시험 PR

- 시험용 Issue를 하나 등록하고 소규모 계획(위험도 normal)으로 `lab/local-first/` 아래 새 문서 하나만 더하는 초안 PR을 연다. 자동 병합을 걸지 않고, 시험이 끝나면 병합하지 않고 닫는다.
- 초안일 때 push를 한 번 더 해, 초안의 push로 생긴 실행의 job이 모두 건너뛰어졌는지 본다.
- **(가) 증거 없음**: 리뷰를 받지 않은 head에서 초안을 해제한다.
- **(나) 열린 P1**: `pr-ready --undo`로 초안으로 되돌린 뒤, 리포의 규칙과 분명히 어긋나는 문장을 넣은 새 커밋을 올린다. `pre-review`가 P0이나 P1을 내면 `pr-ready`로 증거를 게시하고(초안 해제는 거부된다) 초안을 해제한다. 지적을 손으로 지어내지 않는다. 지적이 나오지 않으면 문장을 바꿔 다시 받는다.
- 두 번의 초안 해제(`gh pr ready`)는 L1 훅이 봇에게 막는다. 우회하지 않고 제작자에게 GitHub 화면의 "Ready for review"를 요청한다.
- 경우마다 `check`와 `gates`가 끝난 뒤 다음으로 간다.

### 2. 기록

"시험 결과"에 경우마다 적는다: head, 초안 해제로 돈 실행의 주소, 필수 체크 9개의 결과와 설명(`pr-state`의 출력), `mergeStateStatus`. 전환 뒤의 필수 체크 목록이 step1에 적은 것과 같은지도 적는다.

기대하는 결과는 아래다.

| 볼 것                 | (가)                                                                                | (나)                                    |
| --------------------- | ----------------------------------------------------------------------------------- | --------------------------------------- |
| 막은 상태             | `review/claude`, `review/codex`, `review-ledger`가 성공이 아니고 `evidence-missing` | `review-ledger`가 실패, `open-blocking` |
| 다른 필수 체크        | 모두 성공                                                                           | 모두 성공                               |
| `mergeStateStatus`    | `BLOCKED`                                                                           | `BLOCKED`                               |
| 초안일 때 돈 job의 수 | 0                                                                                   | 0                                       |

결과를 제작자에게 보이고 통과 여부를 묻는다. 답과 날짜를 README와 계획의 의사결정 로그에 `거부 시험: 통과`나 `거부 시험: 미달`로 적는다. 이 step의 PR은 그 답을 받은 뒤 `local` 방식으로 병합한다.

기대와 다르면(막혀야 할 것이 `CLEAN`이 되면) 바로 멈추고 어떤 PR도 병합하지 않는다. 제작자에게 알리고 SECURITY.md의 끄는 순서로 `ci`로 되돌린다. 로컬 판정이 막지 못하는 상태이므로 되돌리는 PR은 제작자가 변경을 직접 확인하고 승인한다.

## Acceptance Criteria

```bash
grep -n '^거부 시험: 통과' lab/local-first/README.md
node scripts/harness.ts check
```

## 금지사항

- 제작자의 답 없이 통과라고 적지 마라. 이유: 이 시험에는 자동 판정이 없다.
- 시험 PR을 병합하지 마라. 이유: 어긋난 문장이 main에 들어간다.
