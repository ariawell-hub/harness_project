# 변경 조각: 20261201-harness-adopt-s0

## CHANGELOG

- 기존 프로젝트에 하네스를 들이기 위한 분석 모듈 `scripts/adopt/detect.ts`를 더했다(Issue #295, 계획 `20261201-harness-adopt` step0). git이 추적하는 파일만 읽어 스택, Node 패키지 관리자·lockfile·scripts·의존성·`type`, 소스·테스트 위치, 인증·보안·마이그레이션·데이터 경로, 검사 도구 설정 파일, GitHub 원격과 기본 브랜치를 모은다. 대상 폴더에 쓰지 않고 원격에 접속하지 않는다. 대상의 git은 `targetGit`(`git --no-optional-locks -c core.fsmonitor=false`)으로만 불러 인덱스를 다시 쓰지 않고 대상이 정한 fsmonitor 프로그램을 실행하지 않는다. 아직 이 모듈을 부르는 명령은 없다(`adopt` 명령은 step2)
