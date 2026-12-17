# 변경 조각: 20261201-harness-adopt-s1

## CHANGELOG

- 기존 프로젝트에 하네스를 들일 때 분석 결과로 대상 리포의 `harness.config.json` 내용을 만드는 모듈 `scripts/adopt/config.ts`를 더했다(Issue #295, 계획 `20261201-harness-adopt` step1). 템플릿 설정 위에 웹 프로파일을 덮고 `stage: build`로 두며, Node 프로젝트의 표준 명령을 패키지 관리자(pnpm·npm·yarn)와 감지한 scripts·도구로 채운다(못 찾은 명령은 `null`, 엄격 옵션을 덧붙이지 않는다). `riskPaths`는 소스 폴더·lockfile·높은 위험 경로로 맞추고 같은 glob은 가장 높은 등급 하나로 합친다. `protectedPaths`에는 검사 도구 설정 파일을 더하기만 한다. `testEffect`는 Vitest와 테스트 파일이 있을 때만 켜고, `deps.lockfiles`는 pnpm lockfile일 때만 채운다. 템플릿 리포에만 맞는 값(`github.dismissStaleSince`, `ci.repro`, `github.collaborators`)은 빼거나 비운다. 파일을 읽거나 쓰지 않는 순수 함수이고 아직 부르는 명령은 없다(`adopt` 명령은 step2)
