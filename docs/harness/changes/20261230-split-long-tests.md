# 변경 조각: 20261230-split-long-tests

## CHANGELOG

- 긴 테스트 파일 네 개(`pre-review`, `runner`, `runner-pr`, `runner-review`)를 구획대로 11개로 나눠 나란히 돌게 했다(Issue #338, 테스트 코드만). 테스트의 이름과 수는 그대로고, 함께 쓰는 준비 코드는 `scripts/test/*-fixture.ts`로 옮겼다. 정리 테스트 하나는 전용 임시 폴더를 쓰고, `pre-review` 테스트는 `node.exe` 사본을 끝나고 지운다
