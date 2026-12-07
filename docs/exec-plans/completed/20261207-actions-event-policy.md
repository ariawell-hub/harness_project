---
id: 20261207-actions-event-policy
issue: 304 # GitHub Issue 번호
type: feat # 브랜치 접두어
status: completed # draft | active | blocked | completed | abandoned
size: small
risk: high # low | normal | high
author: claude-code
owner: mac-session
claimed_at: 2026-12-07T10:14:24+09:00
---

# 공개 리포에서 pull_request_target을 허용하는 Actions 정책을 0단계 절차에 넣는다 (2026-12-02부터 GitHub 기본 차단)

- 목표: 공개 리포에 하네스를 들이는 제작자가 0단계에서 `pull_request_target`을 허용하는 Actions 이벤트 정책을 만든다(Issue #304). 빠뜨리면 `gates`가 `startup_failure`로 끝나 게이트 상태가 기록되지 않는다. 동작은 바뀌지 않는다(문서만).
- 변경:
  - `docs/SECURITY.md`: 새 절 "Actions 이벤트 정책 (제작자, 공개 리포)"에 이유, 설정 단계, 허용할 이벤트 표, 확인 방법을 적는다. "테스트 리포 준비" 4번(`adopt`의 사람 할 일이 가리킨다)과 "워크플로 변경 절차"가 그 절을 가리킨다.
  - `README.md` "새 프로젝트에 적용하기" 2번과 `docs/harness/design.md` 0.2절 "Actions"가 그 절을 가리킨다.
  - `docs/harness/changes/20261207-actions-event-policy.md`: 변경 조각.
- 검증: `grep -n '^## Actions 이벤트 정책' docs/SECURITY.md`, `grep -n 'Actions 이벤트 정책' README.md docs/harness/design.md docs/SECURITY.md`(README 1곳, 설계서 1곳, SECURITY.md의 절 제목·4번·워크플로 변경 절차), 이벤트 표와 `.github/workflows/*.yml`의 `on:` 비교, `node scripts/harness.ts fmt --check`, `node scripts/harness.ts doc-lint`. 전체 `check`는 push 직전 로컬(`&&`)과 PR의 필수 체크(CI)가 본다.

## 수용 기준

1. 정책을 만든 뒤의 PR에서 `gates`(`pull_request_target`)가 `startup_failure` 없이 돈다. 실행 번호를 적는다.
2. `README.md`, `docs/harness/design.md`, `docs/SECURITY.md`에 정책 설정 단계(또는 그 절로 가는 안내)가 있고, 허용할 이벤트 목록이 워크플로의 트리거와 같다. `doc-lint`가 통과한다.
3. 공개 리포 대상에 `adopt`를 적용하면 사람 할 일(`docs/SECURITY.md` "테스트 리포 준비" 3~5번)에서 이 단계에 닿는다.

## 관련 파일·문서

<!-- 바꿀 파일·폴더 경로를 백틱으로 감싸 적는다(glob 가능, 폴더는 그 아래 전부). 읽기만 할 파일은 "읽기만"으로 시작하는 항목에 따로 적는다. 범위 밖 변경 검사(scope, R18)의 기준 -->

- `docs/SECURITY.md`
- `README.md`
- `docs/harness/design.md`
- `docs/harness/changes/20261207-actions-event-policy.md`
- 읽기만: `.github/workflows/`, `scripts/adopt/todo.ts`, `scripts/adopt/manifest.ts`

## 진행 로그

- 2026-12-07 접수: 제작자가 대화에서 열린 Issue부터 해결하라고 지시했다. 가장 작은 #304부터 시작했다.
- 2026-12-07 조사: GitHub 문서(securely-using-pull_request_target, about-actions-policies, control-workflow-execution, REST actions/policies)를 읽었다. 기본 차단은 공개 리포에만 있다. "Restrict events"는 허용 목록(allowlist)이라고 적혀 있다. 정책 조회 API는 봇 토큰에 404였다(문서에 필요한 권한이 적혀 있지 않다).
- 2026-12-07 구현: 문서 네 곳을 고치고 변경 조각을 더했다.
- 2026-12-07 판정 1라운드: Claude 승인, Codex 수정 요청(F1 P1). 확인 절차가 `startup_failure`만 봐서 job이 모두 건너뛰어진 실행(포크 PR)도 통과했다. 같은 리포의 PR에서 `evaluate`·`record`의 성공과 게이트 상태의 기록까지 보도록 고쳤다. 새 절차의 명령은 실행 47317367969·47328749987·47728656245에서 확인했다.

## 의사결정 로그

- 결정: 절차 본문은 `docs/SECURITY.md`의 새 절 한 곳에 두고 나머지 문서는 가리키기만 한다. / 이유: `adopt`가 이 파일을 대상 리포에 그대로 복사하고 사람 할 일이 이 문서를 가리킨다. 이벤트 표가 여러 곳에 있으면 어긋난다. / 버린 대안: README에 표를 넣는다(대상 리포에 복사되지 않는다).
- 결정: `scripts/adopt/todo.ts`는 고치지 않는다. / 이유: 사람 할 일이 이미 "테스트 리포 준비" 3~5번을 가리키고, 그 4번에서 새 절에 닿는다.
- 결정: `ops-check`에 정책 점검을 넣지 않는다. / 이유: 봇 토큰(Write)으로 `GET repos/<리포>/actions/policies`가 404다. 대신 `gates` 실행의 `startup_failure`를 확인 방법으로 적었다.
- 결정: 목록 밖 이벤트가 실제로 막히는지 시험하지 않는다. / 이유: 정책은 제작자만 바꿀 수 있고(R20), 시험하려면 이 리포의 워크플로를 일부러 막아야 한다. 문서에 "직접 시험하지 않았다"고 적었다.

## 발견 사항

- 없음

## 검증 결과

- 수용 기준 1: 정책을 만든 뒤 `gates`(`pull_request_target`)가 성공했다: 실행 47317367969(PR #307), 47328749987(PR #280). 만들기 전의 실행 47250894439는 `startup_failure`였다. 이 PR의 실행도 같은 이벤트로 돈다.
- 수용 기준 2: 이벤트 표를 `.github/workflows/*.yml` 7개의 `on:`과 견줘 같음을 확인했다(이벤트 6개). `doc-lint` 통과(경고 5건은 main에 원래 있던 것이다).
- 수용 기준 3: `scripts/adopt/todo.ts`의 "테스트 리포 준비" 3~5번 → `docs/SECURITY.md` 4번 → "Actions 이벤트 정책". `scripts/adopt/manifest.ts`에서 `docs/SECURITY.md`는 복사, `q10-trial.yml`은 제외다.
