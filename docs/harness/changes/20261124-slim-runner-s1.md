# 변경 조각: 20261124-slim-runner-s1

## CHANGELOG

- B2 첫 단계(`check` job만 arm64) 뒤이자 B1을 넣기 전의 Actions 비용(2026-11-25~2026-11-28)을 재서 보존 기록(`lab/actions-cost/2026-11-25_2026-11-28.jsonl`)과 `docs/harness/actions-cost.md`의 기록 표에 더했다(Issue #240, ADR-0008 B1). 판단 값 둘(PR head 하나당 청구 분, PR 하나당 금액)은 A6 행보다 줄지 않았다. 그러나 `check` job 하나당 금액이 23% 줄어, 제작자 결정으로 B2를 유지한다. 금액 기준을 판단에 넣는 일은 Issue #269에서 한다. 제작자가 이 측정 뒤(2026-11-29 02:24 UTC)에 리포 변수 `SHORT_JOB_RUNNER`를 `ubuntu-slim`으로 켰다. 켠 뒤 승인한 최종 head의 실행에서 반드시 도는 8개(`gates`의 `evaluate`·`record`, `judge-claude`의 `plan`·`record`, `judge-codex`의 `plan`·`pubkey`·`store`·`record`)가 `ubuntu-slim`에서 성공했다. 조건이 있을 때만 도는 5개(`judge-claude`의 `failed`·`ci-failure`·`repro`, `judge-codex`의 `repro`, `review-trigger`)는 승인 전까지 돌지 않아, 병합 뒤 Issue #240에서 이어 본다. 실행 링크와 라벨은 PR #270 본문에 있다.
