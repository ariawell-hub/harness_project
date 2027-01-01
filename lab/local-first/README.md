# 로컬 우선 검증의 측정 (Issue #333)

결정은 [ADR-0010](../../docs/decisions/ADR-0010-local-first-review.md), 계획은 `20261228-local-first-review`다.

## 리뷰 모델의 등급에 따른 지적 차이 (step1, 2026-12-29)

Codex가 막은 head를 Claude 두 모델이 같은 입력으로 보면 무엇을 지적하는지 쟀다. 자료는 [level-compare.json](level-compare.json)이다.

- 고른 방법: 최근 PR부터 거슬러, 1라운드에서 Codex가 P0·P1을 3건 이상 낸 head다. 계획만 담은 head 2개, 구현 head 3개다. 결과를 보기 전에 정했다.
- 입력: `pre-review`와 같은 함수로 만들었다. 기준 커밋과 프롬프트 버전은 그 PR의 1라운드 것이다. 원장은 없다.
- 실행: Claude Code 2.1.358, `pre-review`의 판정 플래그. 모델마다 한 번씩이다. Sonnet은 추론 강도를 주지 않았다(CI와 같다).

| PR   | head      | 종류 | Codex 차단 | Sonnet 5.5 차단 | Opus 5.6 xhigh 차단 | Codex와 같은 차단(Sonnet / Opus) | Opus가 P2로 짚은 Codex 차단 | 전체 지적(Sonnet / Opus) |
| ---- | --------- | ---- | ---------- | --------------- | ------------------- | -------------------------------- | --------------------------- | ------------------------ |
| #334 | `ee0c096` | 계획 | 6          | 0               | 1                   | 0 / 0                            | 2 (F2, F5)                  | 2 / 10                   |
| #325 | `10ab5d3` | 계획 | 3          | 0               | 0                   | 0 / 0                            | 1 (F2)                      | 0 / 4                    |
| #314 | `d3246df` | 구현 | 3          | 0               | 1                   | 0 / 0                            | 0                           | 0 / 3                    |
| #303 | `69b6a95` | 구현 | 3          | 0               | 0                   | 0 / 0                            | 0                           | 0 / 3                    |
| #302 | `c260e61` | 구현 | 4          | 0               | 0                   | 0 / 0                            | 1 (F3)                      | 0 / 5                    |
| 합   |           |      | 19         | 0               | 2                   | 0 / 0                            | 4                           | 2 / 25                   |

읽는 법:

- 모델 수준을 올리면 지적이 는다. 전체 지적은 2건에서 25건, 차단 지적은 0건에서 2건이 됐다. Opus의 차단 2건은 Codex가 내지 않은 것이다.
- 모델 수준만으로 Codex와의 차이가 설명되지는 않는다. Opus는 Codex가 막은 19건 가운데 4건을 짚었지만 모두 P2로 매겼다. 나머지 15건은 짚지 않았다.
- 그래서 등급을 올려도 두 검증자를 함께 쓰는 규칙(설계서 10.1절)은 그대로 둔다.

한계:

- head 5개를 한 번씩 돌린 값이다. 같은 입력도 돌릴 때마다 지적이 달라질 수 있다.
- Codex가 많이 막은 head만 골랐으므로 Codex에 유리한 표본이다. Codex가 놓치고 Claude가 막는 비율은 재지 않았다.
- 같은 문제인지는 봇(`claude-opus-5-6`)이 두 근거를 읽고 정했다.
- 이 결과로 등급표를 바꾸지 않는다.

## 워크플로 패치 적용 방법 (step5, 제작자)

[check-ready.patch](check-ready.patch)는 워크플로 두 개만 바꾼다: `check.yml`(수정)과 `check-ready.yml`(새 파일). 봇 토큰에는 `workflow` 권한이 없어 제작자가 올린다. 절차는 [SECURITY.md](../../docs/SECURITY.md)의 "워크플로 변경 절차"다.

바뀌는 것: 준비 완료로 바꾼 때(`ready_for_review`)의 `check`를 `check.yml`에서 빼고 `check-ready.yml`이 돌린다. 변수 `REVIEW_MODE`가 `local`일 때만 돈다. 검사 단계는 같다.

이유: step4의 `check.yml`은 변수가 없는 리포에서 준비 완료로 바꾸면 `check`를 건너뛴 실행을 하나 더 만들었다. GitHub은 필수 체크를 볼 때 워크플로마다 가장 최근 실행만 세므로, 그 실행이 같은 head의 앞선 통과를 가렸다. PR #341은 승인 뒤에도 `BLOCKED`였고, 닫았다 다시 열어 `check`를 새로 돌린 뒤 병합됐다.

## 시험을 재는 스크립트 (step5)

[pilot.ts](pilot.ts)는 `local` 방식의 시험 PR을 재고 확인한다. `measure`는 GitHub을 읽기만 하고, `verify`는 네트워크 없이 잰 파일의 원자료에서 다시 계산해 견준다. 사용법은 파일의 첫 주석에 있다. 거부 시험(`reject`)을 통과한 뒤에 병합 시험(`merged`)을 한다.

- 어느 PR의 것인지 이을 수 없는 과금 job(병합 직전에 시작해 상태를 남기지 못한 실행)은 `unlinked`에 따로 적고 금액에 모두 더한다. 적게 센 값으로 "예산 안"이라고 판단하지 않게 한다.
- `verify`는 칸이 빠지거나 꼴이 틀린 기록을 거부하고, 따로 읽은 head·체크·실행 기록을 맞댄다. 첫 검증은 준비 완료나 준비된 채의 push가 만든 실행만이고, 재검증의 수는 PR의 기록(수정, 리뷰, 다시 열기)과 맞아야 한다.
- `verify`가 알 수 없는 것: 과금 job의 목록이 다 왔는지. `check`, `gates`의 `evaluate`, 병합 뒤 main의 job이 빠지면 거부하지만, `gates`의 `record`·`selftest`, `review-trigger`, 이을 수 없는 job이 빠지면 금액이 적게 나올 뿐이다. 목록이 다 왔는지는 `measure`가 GitHub의 전체 개수(`total_count`)로 확인하고, 모자라면 파일을 쓰지 않는다. 그래서 파일을 손으로 고치지 않는다.
- 병합 시험의 PR에서 지킬 것: 제목과 본문은 준비 완료로 바꾸기 전에 끝낸다. 첫 `gates`가 끝나기 전에 고치면 첫 실행이 취소돼, 정상 PR인데도 `verify`가 거부한다(잘못 통과시키지는 않는다). 그 뒤에 잇달아 고치거나 리뷰하는 것은 괜찮다.
- `ci` 방식으로 병합한 PR #341을 재 보았다(2027-01-01): PR 하나에 $0.314(이을 수 없는 job $0.004 포함)이고, `verify --stage merged`는 초안에서 돈 job 25개, 준비 완료 때 돌지 않은 `check`, 로컬 판정이 아닌 승인, 금액 초과로 거부한다.

## 워크플로 패치 적용 방법 (step4, 제작자. 2026-12-31에 적용함)

[workflows.patch](workflows.patch)는 워크플로 다섯 개(`check.yml`, `gates.yml`, `judge-claude.yml`, `judge-codex.yml`, `review-trigger.yml`)만 바꾼다. 봇 토큰에는 `workflow` 권한이 없어 제작자가 올린다. 절차는 [SECURITY.md](../../docs/SECURITY.md)의 "워크플로 변경 절차"다.

바뀌는 것:

- `check.yml`: 준비 완료 이벤트를 받는다. 리포 변수 `REVIEW_MODE`가 `local`이면 초안에서 `check`를 건너뛴다. main에서는 작은 job `same-tree`가 먼저 돌아, PR에서 이미 통과한 트리면 `check`를 건너뛴다.
- `gates.yml`, `review-trigger.yml`: 변수가 `local`이면 초안에서 돌지 않는다.
- `judge-claude.yml`, `judge-codex.yml`: 변수가 `local`이면 돌지 않는다. 판정에 쓸 모델과 추론 강도를 CLI에 넘긴다. Claude는 실행 기록의 모델이 요청과 다르면 판정을 내지 않는다.

이 커밋만으로는 초안 생략이 켜지지 않는다. 변수 `REVIEW_MODE`가 없으면 지금처럼 돈다. 변수는 step5가 병합된 뒤 따로 요청한다. main의 같은 트리 생략과 모델 지정은 병합하면 바로 적용된다.

되돌릴 때는 `judge-claude.yml`만 옛 내용으로 바꾸지 않는다. `claude-scan`이 요청한 모델(`--model`)을 꼭 받으므로, 옛 워크플로와 새 스크립트가 만나면 `review/claude`가 모두 `error`가 된다(통과로 새지는 않는다). PR 전체를 되돌린다.
