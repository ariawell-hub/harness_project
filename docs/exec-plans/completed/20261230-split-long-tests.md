---
id: 20261230-split-long-tests
issue: 338 # GitHub Issue 번호
type: refactor # 브랜치 접두어
status: completed # draft | active | blocked | completed | abandoned
size: small
risk: normal # low | normal | high
author: claude-code
owner: win-session
claimed_at: 2026-12-30T15:09:05+09:00
---

# 긴 테스트 파일을 나눠 PC의 check 시간을 줄인다 (TD-40)

- 목표: Windows PC의 전체 `check`에서 `test` 단계를 줄인다. 평소 약 2800초이고 PC가 바쁘면 시간 제한 3600초를 넘긴다(2026-12-30에 같은 커밋으로 두 번 넘겼고 세 번째는 3591초로 통과했다, PR #337). 한 파일 안의 테스트는 차례로만 돌고 파일은 이름순으로 시작해서, 긴 파일 네 개가 끝에 남는다.
- 변경: 네 파일을 원래의 구획을 따라 나눈다. 테스트의 이름·내용·개수는 그대로다(나란히 돌면 서로 걸리는 정리 테스트 하나만 전용 임시 폴더를 쓰게 고친다). 둘 이상의 파일이 쓰는 준비 코드는 fixture 모듈로 옮기고 `export`만 붙인다.
  - `pre-review.test.ts`(Codex 판정) → `pre-review-reviewers.test.ts`(Claude 판정과 리뷰어 고르기), `pre-review-local.test.ts`(로컬 판정 방식)
  - `runner.test.ts` → `runner-questions.test.ts`(열린 질문), `runner-unposted.test.ts`(올리지 못한 질문, Issue #211)
  - `runner-review.test.ts` → `runner-review-rebuttal.test.ts`(반박·교착·근거 읽기), `runner-review-divergence.test.ts`(발산, 오래 열린 지적, 구현 대기)
  - `runner-pr.test.ts` → `runner-pr-turn.test.ts`(갱신 차례)
- 검증: 나누기 전과 뒤의 테스트 문장이 글자까지 같고 개수가 같은지 스크립트로 비교한다. 전체 `check`를 통과시키고 `test` 시간을 재서 진행 로그에 적는다.

## 비범위

- 시간 제한과 동시 실행 수 바꾸기
- 테스트의 준비 과정(`makeFixture`)이나 하네스 코드의 속도 개선

## 관련 파일·문서

- `scripts/test/pre-review*.ts`
- `scripts/test/runner*.ts`
- `docs/harness/changes/20261230-split-long-tests.md`

## 의사결정 로그

- 결정: 테스트 파일을 구획대로 나눈다 / 이유: 저장된 실행 기록(파일별 시간)으로 계산하면 `test`가 약 25% 줄고, 더 잘게 나눠도 더 줄지 않는다 / 버린 대안: 동시 실행을 8개에서 12개로 늘리기(테스트와 비슷한 일을 재 보니 처리량이 7%만 늘었다), 시간 제한 늘리기(느린 것은 그대로다), 한 파일을 번호로 나눠 여러 번 부르기(테스트 본문이 `*.test.ts` 밖으로 나가 `test-effect`가 그 변경을 보지 못한다. 지금 방식에서는 준비 코드만 나간다)
- 결정: 규모는 small로 둔다 / 이유: 하네스의 동작이 바뀌지 않고, 옮긴 것이 같은지 글자까지 비교할 수 있다 / 버린 대안: medium(계획 검증 PR을 한 번 더 거친다)

## 발견 사항

- `tech-debt-tracker.md`의 TD-40 줄은 이 PR에서 고치지 않는다. 표의 빈칸 때문에 한 줄만 고쳐도 diff가 약 47KB 늘어 검증자에게 주는 diff의 상한(400KB, `scripts/ci/review-input.ts`)을 넘긴다. → 처리: TD-40 (표의 줄은 계획 20261228-local-first-review step4의 PR에서 고친다)
- `makeFixture`가 테스트마다 `scripts/` 전체(파일 246개, 그중 `scripts/test/`가 108개)를 복사해 커밋하고 push한다. 한가할 때 약 3초이고 `scripts/test/`를 빼면 약 2.2초다. → 처리: TD-40 (비범위, 남은 후보)
- 준비 코드가 `*.test.ts` 밖으로 나가, 뒤의 PR이 fixture 모듈만 고치면 `test-effect`가 아무 테스트도 돌리지 않는다. 함께 고치면 변경 전 fixture로 돌아 동작과 관계없는 이유로 실패할 수 있다. 앞서 만든 `local-fixture.ts`도 같다. 설정 `testEffect.support`에 `scripts/test/*-fixture.ts`를 더하면 되지만, 검사 설정이라 이 PR에 섞지 않는다. → 처리: #339

## 진행 로그

- 2026-12-30 계획을 썼다.
- 2026-12-30 네 파일을 11개로 나누고 공용 모듈 4개를 만들었다. 최상위 문장을 나누기 전과 비교했다: 테스트 146개(60·38·19·29)가 모두 글자까지 같다. 다른 것은 `finding` 선언 하나로, `export`가 붙어 포매터가 줄을 바꿨다. 파일 머리말은 나눈 내용에 맞게 새로 썼다. 새 파일마다 짧은 테스트를 하나 이상 돌려 통과를 확인했다.
- 2026-12-30 `test-effect`: 옮기기만 한 테스트라 변경 전 코드에서 실패할 단언이 없다. 새 공용 모듈이 변경 전 코드에 없어 "모듈 없음"으로 통과하므로, 이 PR에서 그 결과는 테스트가 동작을 확인한다는 근거가 아니다. 근거는 위의 비교다.
- 2026-12-30 사전 리뷰 1회차(head `cce12ae`): Claude는 P1 3건(발견 사항의 처리 형식, 변경 조각 없음, `check` 결과와 `test` 시간 기록 없음)과 P2 2건·P3 1건을, Codex는 P1 2건(정리 테스트가 시스템 임시 폴더를 훑어 나란히 도는 다른 파일의 폴더를 셀 수 있음, `check` 기록 없음)과 P2 1건(`node.exe` 사본이 테스트 파일마다 남음)을 냈다. 돌던 전체 `check`는 멈추고 고쳤다. 정리 테스트는 전용 임시 폴더를 쓰고, 사본은 테스트 파일이 끝나면 지운다. 시스템 임시 폴더를 훑는 테스트는 이것 하나뿐이다. 이 경우는 Linux에서만 나타나고 이 PC에는 Linux가 없어 CI에서 확인한다.
- 2026-12-30 전체 `check` 통과(커밋 `bd7af9c`, Windows PC). `test`는 2301초다. 나누기 전에는 평소 2702~2800초였고, 같은 날 PC가 느릴 때 3591초였다(그 전 두 번은 3600초를 넘겨 중단). 평소보다 약 18% 줄었다. 계산한 25%보다 적지만 시간 제한까지 약 1300초가 남는다. 한 번 잰 값이고, 처음 몇 분은 사전 리뷰가 함께 돌았다. `test-effect`는 11초다(앞선 PR에서는 긴 파일이 변경 전 코드에서 시간을 넘길 때까지 돌아 1000초를 넘었다). `self-test`는 시나리오 11개가 통과했다.
- 2026-12-30 사전 리뷰 2회차(head `bd7af9c`): 두 검증자 모두 코드에는 차단 지적이 없고, `check` 결과와 `test` 시간이 아직 없다는 P1 1건씩을 냈다. 위 줄로 채웠다. 공용 준비 코드가 `test-effect` 밖에 있다는 P2는 Issue #339로 넘겼다.
