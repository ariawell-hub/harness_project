---
id: 20270102-local-trial
issue: 345 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: active # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: mac-session # 선점한 runner 작업자 또는 사람
claimed_at: 2027-01-02T23:20:18+09:00 # new-task가 채운다
---

# 로컬 판정 방식(local)을 실제 PR로 시험하고 비용을 잰다

## 목표와 수용 기준

로컬 판정 방식(`ci.reviewMode: local`, ADR-0010)은 테스트로만 확인했다. 이 리포에서 실제 PR로 시험해, 막아야 할 것을 막는지와 PR당 금액을 잰다. 시험이 끝나면 이 리포는 `ci`로 되돌린다.

1. 방식을 바꿀 때 열린 PR의 처리와 비상 복구의 절차가 `docs/SECURITY.md`에 있다. 이 리포의 설정을 바꾸기 전에 병합된다.
2. 거부 시험: 증거 없이 초안을 해제한 head와 열린 P1이 있는 head가 `local`에서 병합되지 않는다(`mergeStateStatus`가 `BLOCKED`이고, 나머지 필수 체크는 성공인데 로컬 증거로 정하는 `review/*`와 `review-ledger`가 막는다).
3. 병합 시험: 실제 작업 PR 3개를 `local`로 병합했고, 초안일 때 돈 job이 0개이며, PR당 금액이 $0.07 이하다.
4. 시험의 통과 여부를 제작자가 정했고, 결과와 관계없이 이 리포의 설정이 `ci`이고 리포 변수가 없다.

기준 2나 3에 미치지 못한 결과도 그대로 기록하고, 기준을 낮추지 않는다.

## 범위 / 비범위

- 범위: 전환과 비상 복구의 절차(문서), 이 리포의 설정 전환, 거부 시험, 병합 시험, 결과 기록, `ci`로 되돌리기
- 비범위
  - 시험 결과를 자동으로 판정하는 스크립트. 앞 계획(`20261228-local-first-review`)에서 계획 검증이 수렴하지 않은 원인이다. 이미 있는 명령(`pr-state`, `actions-cost`, `gh`)의 출력을 기록하고 사람이 판단한다
  - 워크플로 변경, 판정 코드의 변경. 시험에서 결함이 나오면 별도 Issue로 고친다
  - 다른 리포로 옮기는 동기화

## 관련 파일·문서

- `docs/SECURITY.md`
- `docs/harness/workflow.md`
- `docs/harness/design.md`
- `docs/decisions/ADR-0010-local-first-review.md`
- `lab/local-first/`
- `harness.config.json`
- `docs/harness/changes/`
- `docs/exec-plans/tech-debt-tracker.md`
- 읽기만: `.github/workflows/check.yml`, `.github/workflows/check-ready.yml`, `.github/workflows/gates.yml`, `scripts/commands/pr-ready.ts`, `scripts/metrics/actions-cost.ts`

## step 목록

- step0 switch-procedure: 열린 PR의 처리와 비상 복구의 절차를 문서로 정한다
- step1 turn-on: 이 리포의 설정을 `local`로 바꾼다. 병합 뒤 제작자가 변수를 넣는다
- step2 reject-trial: 막아야 할 PR이 막히는지 시험하고 기록한다
- step3 merge-trial: 실제 작업 PR 3개의 결과와 금액을 기록하고, 이 리포를 `ci`로 되돌린다

## 진행 로그

- 2027-01-02: Issue #345를 선점했다. 앞 시험 계획(커밋 `6ffb830`의 step6·7)과 Issue에 남은 지적을 읽고 계획을 새로 썼다.
- 2027-01-02: 계획의 사전 리뷰 1라운드(`6182545`)에서 Claude P1 2건, Codex P0 1건과 P1 9건이 나와 모두 반영했다.
- 2027-01-02: 2라운드(`7231afe`)에서 Claude P1 1건, Codex P0 1건과 P1 7건이 나와 모두 반영했다.
- 2027-01-02: 3라운드(`ab4897b`)에서 Claude는 승인했고 Codex가 P1 8건을 냈다. 덧대지 않고 줄였다(의사결정 로그).
- 2027-01-03: CI 1라운드(`47386e9`)에서 Claude는 승인했고 Codex가 P1 7건(F2~F8)을 냈다. 모두 반영했다.
- 2027-01-03: 사전 리뷰(`9c5bcc6`)에서 Claude는 승인했고 Codex는 6건을 닫고 F5와 새 P1 2건을 남겼다. 모두 반영했다.
- 2027-01-03: Codex 사전 리뷰(`1b15860`)에서 F5와 새 P1 1건이 남아 반영했다.
- 2027-01-03: 3회째 사전 리뷰(`621f108`)에서 Claude는 승인했고, Codex는 F2~F8을 모두 닫고 새 P1 2건을 냈다. 반영하고 올렸다.
- 2027-01-03: CI 2라운드(`d94a9b4`)에서 Claude는 승인했다. Codex는 사용 한도로 한 번 판정하지 못했고, 다시 실행한 판정에서 F2~F8을 닫고 F10·F11(비용과 초안 job을 세는 방법)을 냈다. 반영했다.

## 의사결정 로그

- 2027-01-02: 새 스크립트를 만들지 않는다. 이유: 실행 기록에서 원인을 자동으로 가리려 하면 반례가 이어졌다(앞 계획). 표본이 PR 4개뿐이라 명령의 출력을 표로 옮기는 것으로 충분하다. 버린 대안: 워크플로에 `run-name`을 더하기(제작자가 워크플로를 올려야 하고, 표본이 작아 얻는 것이 적다).
- 2027-01-02: 거부 시험은 PR 하나에서 head 둘로 한다. 이유: 두 경우는 head가 다르면 상태가 섞이지 않고, 제작자가 할 일이 준다. 버린 대안: 경우마다 PR 하나.
- 2027-01-02: 병합 시험의 표본은 Issue #339와 #343의 작업 PR이다. 이유: 시험만을 위한 PR이 아니라 실제로 할 일이다(제작자가 세 Issue를 차례로 하라고 지시했다, 2027-01-02 대화).
- 2027-01-02: 비상 복구는 복구 브랜치를 잠근 뒤 확인하고 병합한다(사전 리뷰 Codex P0). 이유: 확인과 병합 사이에 봇이 같은 브랜치에 push하면 확인하지 않은 커밋이 검사 없이 들어간다. 버린 대안: 제작자가 main에 직접 커밋하기(규칙 세트 `approval-dismiss-stale`가 PR을 요구해 막힌다), SHA를 지정한 명령으로 병합하기(제작자 토큰을 작업 PC에 두지 않는다, E5).
- 2027-01-02: AC를 한 줄 명령과 사람이 확인할 항목으로 나눈다(2라운드). 이유: 기록이 사실과 같은지를 명령으로 보려 하면 앞 계획처럼 검사 스크립트가 커진다. 위험도 높음 PR이라 제작자가 어차피 승인하면서 본다.
- 2027-01-02: 방식을 바꿀 때 기존 worktree를 지우지 않고 새 브랜치로 이어 간다(2라운드 Codex P0). 이유: 추적하지 않는 파일이 함께 사라진다.
- 2027-01-02: 계획을 줄인다(3라운드). 시험을 그만두는 길은 SECURITY.md의 끄는 순서 하나로 모으고, 표본의 종류 조건과 비용을 다시 모으는 절차를 뺀다. 이유: step마다 따로 적은 예외가 새 지적을 불렀다. 표본은 처음 3개 그대로라 고를 여지가 없다.
- 2027-01-03: 시험이 끝나면 결과와 관계없이 `ci`로 되돌린다(CI 1라운드 F8). 이유: 설계서 10.1절은 `local`을 제작자와 봇만 쓰는 비공개 리포에서 요금을 줄일 때 쓰라고 정한다. 이 리포는 공개라 줄일 요금이 없고, 다른 리포의 하네스가 여기서 나오므로 더 강한 보장을 둔다. Issue #345의 "이 리포를 `local`로 둘지의 결정"은 이것으로 정한다. 제작자가 이 계획의 첫 PR(#346)을 승인하면 이 결정도 함께 승인하는 것이다. 그 PR의 본문에 적는다. 달리 정하면 별도 Issue로 한다.
- 2027-01-02: 이 리포는 공개라 Actions 요금이 청구되지 않는다. 금액은 `actions-cost`가 내는 "비공개 리포였다면 청구됐을 값"이다. 그래서 이 시험에는 지출 한도가 필요 없다.

## 발견 사항

## 열린 질문

- 없음. 시험의 통과 여부는 step2와 step3에서 제작자에게 묻는다.

## 검증 방법과 결과

- step마다 AC 명령과 `node scripts/harness.ts check`
- 시험의 근거는 `lab/local-first/README.md`의 "시험 결과"에 PR·실행의 주소와 명령의 출력으로 남긴다

## 다음 할 일

- 계획 검증(G1)을 받고 step0을 쓴다
