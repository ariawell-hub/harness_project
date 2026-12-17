---
id: 20261129-highrisk-carry
issue: 277 # GitHub Issue 번호
type: feat # 브랜치 접두어
status: completed # draft | active | blocked | completed | abandoned
size: small
risk: high # low | normal | high
author: claude-code
owner: mac-session
claimed_at: 2026-11-29T18:44:43+09:00
---

# ADR-0008 F4: 위험도 높음 PR도 main 병합만 더한 갱신에서 이어받기 조건을 만족하면 판정을 이어받는다

- 목표: 위험도 높음 PR도 main 병합으로 갱신한 head가 지금의 이어받기 조건을 모두 만족하면 판정을 이어받게 한다(Issue #277). 제작자가 2026-11-29에 고른 ADR-0008 F4다. B2 기간(2026-11-25~28)에 main 병합 갱신 head 43개가 모두 LLM 판정을 다시 돌았고, 그 가운데 21개가 조건을 만족했다.
  - 조건: patch-id가 같다, 그사이 main에서 바뀐 파일이 PR 파일과 겹치지 않는다, PR 파일이 바이트 단위로 같다.
- 변경:
  - `scripts/ci/binding.ts`: `carryOver`에서 위험도 높음을 막는 줄을 빼고, `CarryOptions`에서 쓰지 않게 된 `risk`를 뺀다. `planCarry`는 위험도 높음에서도 앞선 head를 조회한다. `risk`는 그대로 받아, 위험도 높음에서 이어받으면 로그 줄(`review-plan:`)에 그렇다고 적는 데 쓴다.
  - `scripts/test/binding.test.ts`: 위험도 높음 PR이 조건을 모두 만족하면 두 검증자 모두 이어받고 로그 줄에 적는 것, 위험도 높음이어도 조건을 어기면(PR 파일과 겹치는 main 변경) 다시 검증하는 것을 단언한다. `carryOver`의 위험도 단언은 뺀다.
  - `docs/harness/design.md` 10.3절 결속 기준 표, `docs/harness/workflow.md` 5절의 두 문장(위험도 높음 PR의 판정, "승인 이어받기")을 고친다.
  - 변경 조각 `docs/harness/changes/20261129-highrisk-carry.md`(CHANGELOG 한 줄, 설계서 변경 이력 한 줄). 설계서 머리말·변경 이력과 CHANGELOG는 고치지 않는다(절차서 5절).
- 검증: `node --test scripts/test/binding.test.ts`. 변형 확인: `planCarry`의 조회 조건에 위험도 높음 조건을 되살리면 새 테스트가 실패한다. `grep -n "위험도 높음은 patch" scripts docs/harness`로 남은 자리가 없는지 본다. `node scripts/harness.ts check`.

## 관련 파일·문서

- `scripts/ci/binding.ts`
- `scripts/test/binding.test.ts`
- `docs/harness/design.md`
- `docs/harness/workflow.md`
- `docs/harness/changes/20261129-highrisk-carry.md`
- `docs/exec-plans/active/20261129-highrisk-carry.md`
- 읽기만: `scripts/harness.ts`, `docs/decisions/ADR-0008-actions-cost.md`, `scripts/cross-review/ledger.md`

## 진행 로그

- 2026-11-29 접수: 제작자가 Issue #273 조사 결과를 보고 F4를 골랐고 봇이 Issue #277을 등록했다. 위험도 높음을 다시 검증하게 한 이유는 설계서와 계획(20261115-cross-review)에 적혀 있지 않았다(조건으로만 적혀 있다).
- 2026-11-29 구현: `node --test scripts/test/binding.test.ts` 통과(20개). 변형 확인: `planCarry`의 조회 조건에 `o.risk !== 'high'`를 되살리면 "위험도 높음도 조건을 모두 만족하면 이어받고 로그 줄에 적는다"가 실패했다(20개 가운데 1개). 되돌렸다.
- 2026-11-29 구현 판정 1라운드(head `d1f7b14`): `review/claude` 승인(지적 없음), `review/codex` 수정 요청(P1 1, P2 1). 모두 받아들였다.
  - F1(P1, 위험도 높음의 겹침 테스트가 patch 불일치로 먼저 걸러져 겹침 검사를 지워도 통과한다): 앞선 승인의 patch를 지금 patch로 두는 조회 응답을 넣어, 두 검증자 모두 "겹친다"로 다시 검증하는지 단언했다. 겹침 검사를 지운 변형에서 이 테스트가 실패했다(20개 가운데 2개 실패). 되돌렸다.
  - F2(P2, `scripts/ci/binding.ts` 머리말에 위험도 제한이 남았다): 머리말을 지금 조건(patch-id, 겹침, 바이트 같음, 위험도는 보지 않음)으로 고쳤다.
- 병합 시점: B1의 넣은 뒤 값(2026-11-30~12-03)에 섞이지 않게, 판정까지 받은 뒤 초안으로 두고 2026-12-04 00:00Z 뒤 B1 값을 기록한 다음에 `pr-ready`로 승인을 요청한다(ADR-0008 "묶음에 더한 수단").
- 2026-12-04 B1 넣은 뒤 값이 기록됐다(Issue #306, PR #307 병합 `91b4430`). `origin/main`을 병합해 갱신했다(충돌 없음). 그사이 main에서 `docs/harness/design.md`·`docs/harness/workflow.md`가 바뀌어 PR 파일과 겹치므로 승인 이어받기 없이 다시 판정받는다.

## 의사결정 로그

- 결정: `planCarry`는 `risk`를 그대로 받고 로그 줄에 쓴다. `carryOver`에서는 뺀다. / 이유: `carryOver`는 위험도를 더 보지 않는다. `planCarry`에서도 빼면 새 테스트가 위험도를 넘길 수 없어, main 코드에 대고 돌려도 통과한다(테스트 실효성, R5). 로그 줄은 위험도 높음 PR이 판정 없이 이어받은 것을 plan job 로그에서 알아보게 한다. / 버린 대안: 두 곳 모두 `risk`를 뺀다(테스트가 바뀐 동작을 잡지 못한다). 두 곳 모두 남긴다(`carryOver`에 쓰지 않는 인자가 남는다).
- 결정: 규모를 small로 둔다. / 이유: 바뀌는 동작은 조건 하나를 빼는 것이고, 나머지는 그 조건을 적은 문서다. 위험도는 high다(`scripts/ci/`, 판정 결속 규칙).
- 결정: ADR-0008의 F4 행은 이 PR에서 고치지 않는다. / 이유: 같은 파일을 고치는 PR #279가 열려 있다. F4가 들어간 것은 넣은 뒤 값을 잰 기록과 함께 적는다.
- 결정: 묶음에 더한 세 수단(F3 #281, F4 이 PR, A2 #282) 가운데 F4를 먼저 넣고, 나머지 둘은 F4를 넣은 뒤 값을 잰 다음에 승인을 요청한다(2026-12-04). / 이유: ADR-0008은 세 수단을 하나씩 넣어 재고 순서는 B1 값을 기록한 뒤 정한다고 적는다. F4는 step이 하나라 병합만으로 효과를 온전히 잴 수 있고, F3·A2는 step1까지 들어가야 효과가 다 나타난다. 봇이 이 순서를 추천했고 제작자가 다른 순서를 지시하지 않아 추천안으로 진행한다(대화 2026-12-04). / 버린 대안: 셋을 함께 넣는다(효과를 가를 수 없다). F3를 먼저 넣는다(step0만으로는 효과가 일부만 나타난다).

## 발견 사항

없음.
