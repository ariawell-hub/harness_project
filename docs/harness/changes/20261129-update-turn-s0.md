# 변경 조각: 20261129-update-turn-s0

## CHANGELOG

- 위험도 높음 PR은 제작자 승인 뒤에만 뒤처짐을 갱신한다(Issue #276 step0, ADR-0008 F3). `classifyPr`(`scripts/runner/pr-state.ts`)는 `risk-gate`가 failure면 뒤처졌어도 `approval`을 낸다. 그래서 runner와 `start`는 승인을 기다리는 PR을 갱신 할 일로 고르지 않는다. `pr-ready`는 main 최신을 요구하지 않고, PR이 main과 충돌하면(`mergeStateStatus` DIRTY) 거부한다. Stop 훅 알림은 뒤처졌어도 `risk-gate`만 실패면 승인 대기로 알리고 "(뒤처짐은 승인 뒤에 갱신한다)"를 붙인다. 충돌 없이 main 병합만 더한 갱신은 승인이 유지되므로(#250) 승인 전 갱신은 얻는 것이 없다. B2 기간(2026-11-25~28) main 병합 갱신 head 43개 가운데 29개가 첫 승인 전에 있었다. "main 최신이어야 병합"은 그대로다

## 설계서 변경 이력

- 4.5절 뒤처진 PR 갱신 조건과 10.3절 PR 갱신 절차 4에 "위험도 높음 PR은 제작자 승인 뒤에 갱신한다"를 더했다(Issue #276 step0, ADR-0008 F3)
