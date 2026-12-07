# 변경 조각: 20261207-actions-event-policy

## CHANGELOG

- 공개 리포에서 `pull_request_target`을 허용하는 Actions 이벤트 정책을 0단계 절차에 넣었다(Issue #304). GitHub이 공개 리포의 이 이벤트를 기본으로 막아 `gates`가 `startup_failure`로 끝나고 게이트 상태가 기록되지 않았다. `docs/SECURITY.md`에 "Actions 이벤트 정책" 절(설정 단계, 허용할 이벤트 표, 확인 방법)을 더하고 README, 설계서 0.2절, "테스트 리포 준비" 4번, "워크플로 변경 절차"에서 가리킨다

## 설계서 변경 이력

- 0.2절 "Actions"에 공개 리포는 Actions 정책으로 하네스 워크플로의 이벤트(`pull_request_target` 포함)를 허용한다는 항목을 더했다(Issue #304)
