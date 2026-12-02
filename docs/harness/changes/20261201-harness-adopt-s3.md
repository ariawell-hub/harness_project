# 변경 조각: 20261201-harness-adopt-s3

## CHANGELOG

- `adopt`가 문서 골격과 사람 할 일 문서를 만들고 적용 뒤 대상을 점검한다(Issue #295, 계획 `20261201-harness-adopt` step3). `AGENTS.md`(소개만 이 프로젝트의 것으로 바꾼 템플릿), `CLAUDE.md`, `ARCHITECTURE.md`(소스 폴더·테스트·높은 위험 경로의 골격), `docs/index.md`(doc-lint 색인 규칙에 맞춘 링크), 빈 기술 부채 표, PRD·ADR 템플릿을 만든다. 이미 있는 `AGENTS.md`·`CLAUDE.md`는 하네스 내용 뒤에 원래 바이트를 그대로 두고, 이미 있는 `docs/index.md`에는 `## 하네스` 절을 덧붙인다. `docs/harness-setup.md`에 자동으로 한 것과 사람 할 일(도입 내용 확인, 프로젝트 도구, GitHub 준비, 도입 PR과 운영 전환)을 체크리스트로 적고, 쓴 뒤 대상에서 설정·doc-lint·CODEOWNERS 검사를 함수로 불러 그 결과를 끝에 덧붙인다(검사가 예외를 던져도 문서를 끝까지 쓰고 종료 코드는 0이다). 그 문서가 이미 있으면 바꾸지 않고 같은 내용을 출력으로만 낸다. 출력에 섹션별 사람 할 일과 점검 요약이 더해졌다. `doc-lint`의 `NO_FRONTMATTER`를 내보낸다(색인 대상을 같은 기준으로 고른다)
