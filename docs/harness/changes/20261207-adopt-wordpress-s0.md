# 변경 조각: 20261207-adopt-wordpress-s0

## CHANGELOG

- `adopt`가 PHP·WordPress를 알아보고, 서드파티로 보이는 폴더(`vendor`·`node_modules`, WordPress의 코어와 플러그인)의 문서를 대상의 doc-lint에서 뺀다(Issue #305). 그 아래의 높은 위험 경로는 `high`로 두고 사람 할 일로 확인하게 한다. 적용 직후 점검은 doc-lint에서 뺀 문서가 링크여도 doc-lint를 건너뛰지 않는다. git 리포가 아닌 대상에는 첫 커밋 전에 비밀·로그·백업 파일을 `.gitignore`에 적으라고 안내한다

## 설계서 변경 이력

- 16절 "기존 프로젝트"에 서드파티로 보이는 폴더의 처리(doc-lint에서 빼고, 위험 등급은 낮추지 않는다)를 적었다(Issue #305)
