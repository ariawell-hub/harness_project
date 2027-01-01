# 변경 조각: 20261228-local-first-review-s5

## CHANGELOG

- 준비 완료로 바꾼 때의 `check`를 별도 워크플로 `check-ready.yml`로 나눈다(Issue #333 step5, ADR-0010). `check.yml`은 `ready_for_review`를 받지 않는다. 앞 구성에서는 `ci` 방식의 PR을 준비 완료로 바꾸면 건너뛴 실행이 같은 head의 앞선 통과를 가려, 제작자가 승인해도 병합되지 않았다(PR #341). GitHub은 필수 체크를 볼 때 워크플로마다 가장 최근 실행만 센다. `check-ready.yml`은 리포 변수 `REVIEW_MODE`가 `local`일 때만 돌고, 검사 단계는 `check.yml`과 같다
- 이 리포의 판정 방식을 로컬(`ci.reviewMode: local`)로 바꾼다. 코드의 기본값은 `ci` 그대로다. `adopt`와 `init`은 템플릿 리포의 판정 방식을 옮기지 않아, 새 리포는 언제나 `ci`로 시작한다
- 절차서 5절에 "로컬 판정 방식"을 더했다: 순서, 라운드 상한(수정 요청 3번이면 방법을 바꾸고 5번이면 묻는다), 마지막 판정 뒤에는 기록도 커밋하지 않는 것, 계획 검증, 제작자 승인 뒤에 도는 것. SECURITY.md에는 변수 `REVIEW_MODE`를 켜고 끄는 법, 준비할 것, 제작자만 하는 비상 절차를 적었다
- 시험을 재고 확인하는 스크립트 `lab/local-first/pilot.ts`를 더했다(GitHub은 읽기만 한다). 테스트가 불러 쓰는 파일이라 보호 경로(`protectedPaths`)에 더해, 이 파일만 바꾼 변경에서도 `check`가 `test`를 건너뛰지 않게 한다
- 상시 지표의 "CI 첫 통과율"이 `check`와 `check-ready`의 실행을 함께 본다

## 설계서 변경 이력

- 판정 방식 `ci`와 `local`을 나눠 적는다(ADR-0010): E3와 R12의 보장 수준, 10.1절 "판정 방식"과 리뷰 모델 등급, 10.2절 로컬 원장, 10.3절 필수 체크를 정하는 것과 증거의 결속, 준비 완료 때의 `check` 워크플로를 나눈 이유, main의 같은 트리 생략, 10.4절 경계 표와 변수 `REVIEW_MODE`, 러너 스위치 job 14개, 12.4절 시나리오 `r12-evidence`와 설명 문서만 바꾼 PR의 예외
