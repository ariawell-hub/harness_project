# 변경 조각: 20261129-update-turn-s1

## CHANGELOG

- 뒤처진 PR의 main 병합 갱신을 한 번에 한 PR씩 한다(Issue #276 step1, ADR-0008 F3). 원격 브랜치 `update-turn`이 갱신 차례다(`scripts/lib/update-turn.ts`). 잡기·풀기·넘겨받기는 읽은 끝 커밋의 자식 커밋을 force 없이 push하는 비교 후 교체다. runner는 갱신 전에 차례를 잡고, 다른 열린 PR이 쥐었으면 CI 대기처럼 기다린다(실패로 세지 않는다). runner와 `start`는 쥔 내 PR이 더 갱신할 상태가 아니면 차례를 풀고, `start`는 낡은 차례(`limits.updateTurnMin` 기본 90분, 닫힌 PR)를 비운다. 대화 세션은 새 명령 `node scripts/harness.ts update-turn [--release | --status]`을 쓰고 `pr-state`가 지금 차례를 보여 준다. 충돌한 PR은 차례 없이 바로 푼다

## 설계서 변경 이력

- 4.5절에 갱신 차례(원격 브랜치 `update-turn`의 잡기·풀기·대기·낡은 차례)를 더하고 10.3절 PR 갱신 절차 4를 맞췄다. 10.3절 PR 분류의 순서를 코드대로 "승인 대기 → 뒤처짐"으로 고쳤다(Issue #276 step1, ADR-0008 F3)
