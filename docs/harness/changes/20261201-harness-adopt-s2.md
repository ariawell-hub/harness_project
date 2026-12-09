# 변경 조각: 20261201-harness-adopt-s2

## CHANGELOG

- 기존 프로젝트에 하네스를 들이는 명령 `node scripts/harness.ts adopt --repo <대상 폴더> [--owner …] [--bot …] [--dry-run]`을 더했다(Issue #295, 계획 `20261201-harness-adopt` step2). 템플릿 리포 HEAD의 파일을 분류표(`scripts/adopt/manifest.ts`)로 복사·병합·생성·제외로 나누고, 이미 있는 파일은 덮어쓰지 않는다. `.gitignore`는 빠진 줄만, `.prettierignore`는 Prettier를 쓰는 대상에서 새로 만든 하네스 파일을 루트 기준 줄로 덧붙인다. `harness.config.json`과 `.github/CODEOWNERS`를 만든다. 대상이 없거나 리포 최상위가 아니면 거절한다. 템플릿과 같은 리포, 이미 하네스가 있는 리포도 거절한다. 리포 설정에 필터·프로그램 fsmonitor·include가 있거나, 서브모듈이 있거나, 역슬래시·`*`·`?`가 든 경로를 추적해도 거절한다. 작업 트리가 깨끗하지 않거나, 쓸 경로에 심볼릭 링크·하드 링크·`.git`이 있거나, CommonJS 범위에 들어가도 거절한다. 거절하면 아무것도 쓰지 않는다. 쓸 때는 경로를 다시 검사하고, 대상 루트에서 상위 폴더를 한 구간씩 정체를 확인하며 들어가 그 안에서만 파일을 만든다. 병합은 내용이 계획 때와 같을 때 덧붙이기만 한다. 그 사이 경로나 내용이 바뀌었으면 멈춘다. `--dry-run`은 파일과 git 인덱스를 바꾸지 않고 분석 결과와 파일별 할 일을 출력한다. `--dry-run`을 받는 명령이 `init`·`adopt`로 넓어졌다. 문서 골격과 사람 할 일 문서는 step3에서 더한다
