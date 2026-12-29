---
id: 20261228-local-first-review
issue: 333 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: active # draft | active | blocked | completed | abandoned
size: large # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: win-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-28T16:21:39+09:00 # new-task가 채운다
---

# 반복 검증은 로컬에서 하고 GitHub 검증은 준비된 head에서 한 번만 한다 (Actions 추가 요금 없애기)

## 목표와 수용 기준

비공개 리포에서 하네스를 써도 GitHub Actions 요금이 Pro의 포함 사용량(월 $18)을 넘지 않게 한다. 반복 검증은 작업 PC에서 하고, GitHub에서는 준비된 head를 한 번만 검증한다. 리뷰 모델은 작성 모델과 같거나 높은 등급을 쓴다(Issue #333, 결정은 `docs/decisions/ADR-0010-local-first-review.md`).

1. 설정 `ci.reviewMode`가 `local`이고 리포 변수 `REVIEW_MODE`도 `local`이면(목표 상태) 초안 PR의 push로 GitHub Actions의 과금되는 job이 하나도 돌지 않는다. 둘 중 하나만 `local`인 상태는 요금이 아니라 병합의 안전만 보장한다(step2 4절의 표).
2. `local`에서 준비된 head마다 `check`가 한 번, `gates`가 한 번 돌고(`origin/main` 병합 갱신은 새 head로 센다. 같은 head의 재검증인 제작자 승인 뒤의 `gates`, 다시 열기, 본문 수정, `--undo` 뒤 재해제는 따로 세고 금액에는 넣는다), 검증 App이 `review/claude`·`review/codex`·`review-ledger`를 로컬 증거로 기록해 PR이 병합된다. 필수 체크의 이름과 출처는 바뀌지 않는다.
3. 필요한 검증자마다 따로 보아, 증거가 없거나, 다른 변경의 것이거나, 열린 P0·P1이 있거나, 정한 등급보다 낮은 모델의 것이면 병합되지 않는다.
4. 리뷰 모델과 추론 강도가 등급표대로 정해지고, 커밋에는 작성 모델이, 판정 결과에는 리뷰 모델이 남는다. 작성 모델을 모르면 `top` 등급이다.
5. `ci.reviewMode`가 `ci`(기본값)인 리포는 CI 판정, 원장, 필수 체크가 지금과 같다. 달라지는 것은 리뷰 모델, 자체 테스트의 범위, main의 같은 트리 생략뿐이다.
6. 이 리포에서 `local`로 PR 3개를 병합해, 비공개 리포였다면 청구됐을 PR당 금액이 $0.07 이하인지 잰 값이 있다.

## 범위 / 비범위

- 범위: 결정 기록, 작성 모델 기록과 리뷰 모델 등급, 로컬 원장과 증거, `gates`의 증거 검사, `pr-ready`와 L1 훅, 자체 테스트 범위, main의 같은 트리 생략, 워크플로 패치, 절차서·설계서, 이 리포의 시험
- 비범위
  - runner의 `local` 지원. `local`이면 `run`이 거부한다. 지금 runner가 맡은 PR이 없다.
  - 자체 러너, 다른 CI로 옮기기, 판정 프롬프트와 지적 등급의 변경
  - 다른 리포로 옮기는 동기화와 그 프로젝트의 `check` 시간 줄이기. 그 리포의 Issue로 한다.
  - GitHub 지출 한도 같은 계정 설정. 제작자가 한다(R20).

## 관련 파일·문서

- `docs/decisions/ADR-0010-local-first-review.md`, `docs/decisions/index.md`, `docs/decisions/ADR-0008-actions-cost.md`
- `harness.config.json`, `scripts/lib/config.ts`, `scripts/harness.ts`
- `scripts/lib/review-level.ts`, `scripts/lib/author-model.ts`, `.githooks/**`, `scripts/hooks/**`
- `scripts/commands/**`, `scripts/runner/**`
- `scripts/ci/**`, `scripts/gates/**`, `scripts/lib/approval.ts`
- `scripts/test/**`, `scripts/selftest/scenarios/**`
- `.github/workflows/check.yml`, `.github/workflows/gates.yml`, `.github/workflows/judge-claude.yml`, `.github/workflows/judge-codex.yml`, `.github/workflows/review-trigger.yml`
- `lab/local-first/**`, `lab/actions-cost/**`
- `docs/harness/**`, `docs/SECURITY.md`, `AGENTS.md`
- 읽기만: `scripts/cross-review/**`, `docs/core-beliefs.md`

## step 목록

- step0 adr: 결정 기록 ADR-0010
- step1 review-level: 작성 모델 기록, 리뷰 모델 등급표, 모델 고정, 등급에 따른 지적 차이 측정
- step2 local-evidence: 로컬 원장과 증거, `gates`의 증거 검사, 설정 `ci.reviewMode`
- step3 ready-once: `pr-ready`가 증거와 `check`를 확인하고 올린다. 증거를 손으로 쓰는 길을 훅으로 막는다
- step4 ci-once: 초안 생략, main의 같은 트리 생략, 자체 테스트 범위, 워크플로 패치
- step5 rollout: 절차서·설계서 갱신, 시험을 재는 스크립트, 이 리포의 설정을 `local`로 바꾼다
- step6 pilot: `local`로 병합한 PR 3개와 거부 시험을 재서 남기고, 이 리포의 방식을 정한다

## 진행 로그

- 2026-12-28 접수: 제작자가 대화에서 Pro 요금제 밖의 비용이 없는 방식을 요청했고, 리뷰를 모두 로컬에서 하는 방안으로 ADR과 계획을 쓰라고 했다. 봇이 Issue #333을 등록했다.
- 2026-12-28 작성 중 제작자가 리뷰 모델의 기준을 더했다: 작성 모델과 같거나 높은 수준이어야 하고, 작성 모델에 따라 리뷰 모델을 고른다.
- 2026-12-28 사전 리뷰 1회차(Claude, `claude-opus-5-6`): P1 4건, P2 5건을 모두 반영했다. 검증자마다 판정한 head를 증거에 두고, 설정과 변수의 네 조합을 정하고, 등급표를 step0에 옮기고, 시험 기록을 step6으로 나눴다. Codex는 이 PC에서 판정하지 못했다(리뷰 전용 폴더 로그인이 필요하다).
- 2026-12-28 사전 리뷰 2회차(Claude): P1 2건, P2 5건을 모두 반영했다. `check`의 실행 조건을 이벤트와 변수의 표로 정하고, `local`의 제작자 승인을 지문으로 묶고, 초안 생략의 실측을 step6의 첫 시험 PR로 옮겼다.
- 2026-12-28 사전 리뷰 3회차(Claude): P1 1건, P2 3건을 모두 반영했다. 건너뛴 `check`가 진행 중인 판정을 취소하지 않게 concurrency 그룹을 나눴다. 세 번을 채워 다시 돌리지 않고 CI의 계획 검증을 받는다.
- 2026-12-28 CI 계획 검증 1라운드(head `ee0c096`): Claude(`claude-sonnet-5-5`) 승인(P2 1건), Codex 수정 요청(P1 6건). 모두 맞는 지적이라 반영했다. G1용 계획 승인은 head가 아니라 해시로 묶고, 제작자 승인 뒤에는 재판정을 거치고, 거부 시험은 막힌 이유까지 재고, 시험이 실패했을 때의 되돌리기를 step6의 완료와 나눴다.
- 2026-12-28 두 번째 push 전 사전 리뷰(Claude): 승인, P2 2건을 반영했다(계획만 담은 head의 `review/*`를 묶는 조건, 지문의 재료).
- 2026-12-28 CI 계획 검증 2라운드(head `0ec37c0`): Claude 승인(지적 없음), Codex 수정 요청(P1 2건: F6, F8). 증거 판정의 실패에 사유 코드를 두고, 시험을 거부 단계와 병합 단계로 나눠 따로 재고 확인하게 했다.
- 2026-12-28 세 번째 push 전 사전 리뷰(Claude): 승인, P2 1건을 반영했다(남이 단 증거 표식 댓글은 건너뛴다).
- 2026-12-28 CI 계획 검증 3라운드(head `ab910a5`): Claude와 Codex가 모두 승인했다(지적 없음, 해시 `09ab65c73a7a`).
- 2026-12-28 step0: ADR-0010을 썼다. AC와 `check` 통과, 사전 리뷰 승인(P2 2건 반영: 두 방식에 적용되는 항목, R12의 보장 수준).
- 2026-12-28 step0 PR #334를 제작자가 승인해 병합했다(`1f4cc5a`). 등급표의 `max`와 `base` 줄은 추천안대로 채택됐다.
- 2026-12-29 step1: 등급표, 작성 모델 기록, `pre-review`의 모델 고정, `review-plan` 출력을 넣었다. 지적 차이를 쟀다(`lab/local-first/README.md`): Opus 5.6 xhigh는 Sonnet 5.5보다 지적이 많지만 Codex의 차단 19건 가운데 같은 차단은 0건, P2로 짚은 것은 4건이다.
- 2026-12-29 step1 사전 리뷰 1회차(Claude, `claude-opus-5-6`): P1 1건, P2 2건을 모두 반영했다. `Risk` 타입을 `lib/plan.ts`로 옮겨 lib이 gates를 import하지 않게 하고, 같은 등급이면 표에 없는 모델을 남기고, 메시지를 새로 준 amend도 옛 작성자를 이어받게 했다.
- 2026-12-29 step1 사전 리뷰 2회차(Claude): P1 1건, P2 1건을 모두 반영했다. `git commit -v`로 연 메시지를 비워 취소하면 훅도 아무것도 넣지 않는다. 직전 커밋의 시각은 HEAD가 아니라 이 worktree의 reflog에서 읽어, 커밋하지 않은 변경을 둔 채 병합해도 그 전에 쓴 모델을 센다.
- 2026-12-29 step1 사전 리뷰 3회차(Claude): 승인, P2 1건은 ADR-0010의 "잃는 보장"에 적었다(커밋하지 않은 변경을 다른 세션이 이어받으면 앞 세션의 모델이 남지 않는다).
- 2026-12-29 step1 CI 판정 1라운드(PR #335, head `2428a16`): Claude 승인(P2 1건: F1), Codex 수정 요청(P1 2건: F2, F3). 모두 반영했다. 트레일러를 읽고 바꾸는 일을 `git interpret-trailers`에 맡겨 본문의 예시를 건드리지 않고, PR 커밋은 NUL로 나눠 읽어 값의 일부만 맞는 트레일러를 `unknown`으로 본다.
- 2026-12-29 step1 두 번째 push 전 사전 리뷰(Claude): 승인, P2 1건을 반영했다(키의 앞부분이 같은 남의 트레일러를 지우지 않게 있던 줄은 그대로 두고 더하기만 한다).
- 2026-12-29 step1 확인: CI에 고정한 Codex CLI 0.167.2의 내장 모델 목록에는 `gpt-6.3-astra`와 `gpt-6.2-sol`이 없다. 0.178.0(2026-12-15 게시)에는 둘 다 있다. 처음에는 step4에서 0.178.0 이상으로 올려야 한다고 보았다.
- 2026-12-29 step1 확인: 제작자가 리뷰 전용 Codex 폴더에 로그인한 뒤 0.167.2로 두 모델을 추론 강도 high로 한 번씩 불렀고 둘 다 응답했다(실행 머리에 요청한 모델 이름이 나온다. Windows에서 확인). 등급표 때문에 step4에서 CLI 버전을 올릴 필요는 없다.
- 2026-12-29 step1 두 번째 push 전 사전 리뷰 2·3회차(head `66ba33b`): Claude와 Codex가 모두 승인했다(지적 없음). 이 PC에서 처음으로 Codex 판정까지 받았다. `check` 통과(테스트 2095초).
- 2026-12-28 확인: Claude Code 세션 기록에 응답마다 모델과 추론 강도가 남는다. `claude-opus-5-6`/xhigh와 `claude-fable-5-2`/high를 CI 판정과 같은 격리 인자로 부를 수 있다. Codex 모델 목록에 `gpt-6.3-astra`와 `gpt-6.2-sol`이 있고 둘 다 xhigh를 지원한다.
- 2026-12-29 step1 PR #335를 제작자가 승인해 병합했다(`f56d19a`).
- 2026-12-29 step2: 설정 `ci.reviewMode`, 로컬 원장, 증거의 형식과 검사, `gates`와 기록 명령의 연결을 넣었다. 이 리포의 설정은 `ci` 그대로다. 규칙을 한 줄씩 망가뜨린 사본 47개를 테스트가 모두 잡는 것을 확인했다. 설정을 `local`로 바꾼 상태에서 설정에 기대는 테스트 22개 파일과 자체 테스트를 돌려, 판정 워크플로를 보는 테스트와 `flow-full` 시나리오를 `ci`로 고정했다(step5에서 설정을 바꿀 때 깨지지 않게).
- 2026-12-29 step2 사전 리뷰 1회차(head `6d727e7`): Claude(`claude-opus-5-6`/xhigh)는 P1·P2·P3을 1건씩, Codex(`gpt-6.3-astra`/high)는 P0 1건과 P1 5건을 냈다. 서로 겹치는 지적은 없었다. P3을 뺀 모두를 반영했다: 나란히 돈 두 판정이 원장을 덮어쓰지 않게 잠그고, 승인된 지적에 새 P0이 묻히지 않게 하고, 계획 승인은 계획 head의 위험도로 정하고, 원장이 없으면 게시한 증거에서 이어받고, 기록 명령이 `--config-root` 없이도 설정을 보고, 결과 파일이 상한을 넘지 않게 하고, `reviewMode: null`을 설정 오류로 보고, `gates`가 main을 origin에서 읽는다.
- 2026-12-29 step2 사전 리뷰 2회차(head `d759368`): Claude는 P1 1건과 P2 2건, Codex는 P0 2건·P1 5건·P2 1건을 냈다. 두 검증자가 같은 것을 짚은 지적이 2건이다(`test-effect` 예외 줄, 다른 PC에서 이어받은 원장의 앞선 head). 모두 반영했다: 계획 승인에 필요한 검증자를 위험도가 내려간 때에도 계획 head로 정하고, `local`의 기록은 막는 상태를 먼저 쓰고, 이어받은 증거의 프롬프트 버전과 앞선 head를 확인하고, 결과의 설명까지 상한 안으로 줄이고, 토큰처럼 보이는 판정은 화면에도 남기지 않는다. `test-effect`를 돌려 네 파일이 걸리는 것을 확인하고 예외 줄을 적었다.
- 2026-12-29 step2 사전 리뷰 3회차(head `3f80ace`): Claude는 P1 1건과 P2 1건을 냈고 모두 반영했다. P1은 2회차를 고치며 생긴 틈이다: 앞선 head를 몰라도 판정을 잇게 했는데 로컬 원장은 그때의 새 P1을 동결해, 고치지 않아도 다음 판정에서 사라졌다. 이제 바뀐 파일을 모르면 원장도 동결하지 않는다. P2는 계획 승인이 필요 없는 PR의 `plan-gate` 실패에 계획 증거의 안내가 붙던 것이다. Codex는 계정의 사용 한도로 판정하지 못했다.
- 2026-12-29 step2 사전 리뷰 3회차의 Codex(head `33794d8`, 한도가 풀린 뒤): P1 6건을 냈고 모두 반영했다. 원장이 만들 수 없는 P0 상태(미룸, 한쪽만 동의한 기각)의 증거를 거부하고, P0의 근거가 바뀌면 옛 기각 동의를 지우고, 게시한 증거가 로컬 원장보다 앞서면 이어받고(갈라졌으면 멈춤), 위험도가 내려가 필요 없어진 검증자도 자기 지적이 열려 있으면 부르고, 계획 폴더가 보호 경로인 리포에서 등급이 어긋나지 않게 하고, 판정 방식을 모르면 기록 명령이 쓰지 않는다. 세 번을 채워 다시 돌리지 않고 CI 판정을 받는다.
- 2026-12-29 step2: 설정을 `local`로 바꾼 사본에서 설정에 기대는 테스트 29개 파일과 자체 테스트의 시나리오 10개를 돌렸다. `usage-limit-cli.test.ts`가 떨어져 `ci`로 고정했고, 그 뒤 모두 통과했다.

## 의사결정 로그

- 결정: 마지막 Codex 판정도 CI에 두지 않는다 / 이유: CI에서 새 지적이 나오면 반복이 다시 유료가 된다. 대가는 ADR의 "잃는 보장"에 적었다 / 버린 대안: 마지막 판정만 CI(월 $20 안팎, 두 번이면 더)
- 결정: 필수 체크의 이름과 출처를 그대로 쓴다 / 이유: 제작자가 보호 설정을 바꾸지 않아도 되고, `ci`로 되돌릴 때도 바꿀 것이 없다 / 버린 대안: 새 체크 `local-review` 등록
- 결정: 증거는 PR 댓글 하나에 둔다 / 이유: 커밋에 넣으면 head가 바뀌고, 커밋 상태 설명은 140자라 해시와 모델을 담지 못한다. `gates`는 이미 읽기 권한으로 PR 댓글을 읽는다
- 결정: 방식은 main의 설정이 정하고, 리포 변수는 과금되는 job을 끄는 데만 쓴다 / 이유: `review/*`를 쓰는 주체가 설정 하나로 정해진다. 설정이 `ci`면 판정 워크플로만, `local`이면 `gates`만 쓴다. 설정이 `ci`인데 변수가 `local`이면 판정이 돌지 않아 병합이 막히고(fail-closed), 설정이 `local`인데 변수가 없으면 판정 워크플로는 LLM을 부르지 않고 끝나 짧은 job의 요금만 더 든다(step2 4절의 표)
- 결정: 작성 모델을 모르면 `top`으로 본다 / 이유: 낮게 잡으면 제작자의 기준을 어긴다
- 결정: step0~5의 PR은 `ci` 방식으로 검증받는다 / 이유: 만드는 중인 방식으로 자기 자신을 통과시키지 않는다. 이 리포는 공개라 Actions 요금이 없다. step6의 PR은 설정이 바뀐 뒤라 `local`로 검증받는다. 거부 시험이 먼저 끝난 뒤에 연다
- 결정: `local`의 제작자 승인은 게시 시각이 아니라 지적 내용의 지문으로 묶는다(`/harness accept F3 <지문>`) / 이유: 로컬 원장에는 GitHub이 정한 게시 시각이 없고, 로컬 시계는 작성자가 쓰는 값이다. 지문은 지적을 본 뒤에만 적을 수 있고 번호가 다른 지적으로 바뀌면 맞지 않는다 / 버린 대안: `local`에서 승인을 없애기(제작자가 남은 위험을 받아들일 길이 사라진다, B11)
- 결정(step1): 커밋 훅은 `harness.ts start`가 공유 훅 폴더(`.git/hooks`)에 둔다. `.githooks/`와 `core.hooksPath`는 쓰지 않는다 / 이유: 훅 경로 설정을 바꾸는 것은 L1 훅이 막는 일이고(R4), 세션은 늘 `start`로 시작한다. 두지 못한 곳의 커밋은 모르는 모델(`top`)이 되어 등급이 내려가지 않는다 / 버린 대안: `setup`이나 `new-task`에서 두기(테스트 리포의 커밋마다 훅이 돌아 느려진다)
- 결정(step1): 추론 강도는 요청한 값으로 남긴다 / 이유: Claude Code와 Codex의 비대화 실행 기록에 강도가 없다. 모델은 Claude만 실행 기록으로 확인한다
- 결정(step1): 고쳐 쓰는(amend) 커밋에 더 높은 값을 남길 때 낮은 옛 값을 지우지 않는다 / 이유: git의 `--if-exists replace`는 키의 앞부분만 같은 남의 트레일러(`Harness:`)를 지운다. 리뷰 등급은 가장 높은 값으로 정하므로 결과가 같다 / 버린 대안: 줄을 직접 찾아 지운다(본문의 예시를 지웠던 F2의 원인이다)
- 결정(step2): 로컬 원장 파일은 증거와 같은 형식(판정과 원장)으로 둔다 / 이유: 게시할 때 바꿀 것이 없고 검사 함수가 하나다. 깨진 파일은 새로 시작하지 않고 멈춘다(열린 지적이 조용히 사라지지 않게)
- 결정(step2): 판정한 head가 지금 head면 증거에 적힌 patch-id와 견주지 않는다 / 이유: SHA가 같으면 같은 변경이다. patch-id는 git 설정에 따라 달라질 수 있어 견주면 맞는 증거가 거부된다. 다른 head면 두 값 모두 `gates`가 다시 잰다
- 결정(step2): 검증자가 하나도 필요 없는 PR(오타 기준, 확인된 revert)은 증거가 없어도 통과한다 / 이유: 판정이 없으므로 증거도 없다. 읽지 못했거나 깨졌으면 열린 지적이 있는지 알 수 없어 막는다
- 결정(step2): 계획 판정의 등급은 그 판정이 본 head까지의 작성 모델로 계산한다 / 이유: 계획 승인은 구현이 더해져도 유지된다. 뒤에 더 높은 모델이 구현했다고 앞선 계획 승인이 무효가 되면 안 된다. 구현 판정의 등급은 지금 head로 계산한다
- 결정(step2): 설정을 `ci`로 되돌리면 로컬 승인을 이어받지 않는다 / 이유: 같은 봇이 쓴 `patch:<id>`라 그대로 두면 로컬 판정이 CI 판정으로 바뀐다
- 결정(step2): 한 번의 `pre-review`에서 두 검증자는 시작할 때의 같은 원장을 받는다 / 이유: 서로의 새 지적을 보지 않고 독립으로 판정한다(CI에서 나란히 도는 것과 같다)
- 결정(step2): 계획 승인에 필요한 검증자와 등급은 계획만 담은 head의 위험도로 정한다 / 이유: 뒤의 구현이 위험도를 올리거나 계획의 `risk`를 내려도 계획은 그대로다. CI의 원장도 그 head에서 "해당 없음"이던 검증자를 승인으로 센다. 위험도를 계산하지 못하면 높음으로 본다. `harness-guard`의 신호는 커밋으로 잴 수 없어 보지 않는다(계획 폴더만 바꾼 커밋에서는 계획 폴더가 보호 경로인 리포에서만 날 수 있다)
- 결정(step2): 로컬 원장에서는 위치와 제목이 같아도 등급이 올랐거나, 제작자가 승인한 지적과 등급·근거가 다르면 새 지적으로 등록한다 / 이유: 승인은 등급과 근거까지 묶는다(지문). 묻히면 새 P0이 옛 승인으로 통과한다. `ci`의 원장 규칙은 바꾸지 않는다
- 결정(step2): 원장 파일은 잠그고 고친다. 남은 잠금은 지우지 않고 멈춘다 / 이유: 두 검증자를 따로 띄워 나란히 돌리면 나중에 끝난 쪽이 앞 판정을 덮어쓴다. 잠금을 자동으로 지우면 도는 중인 다른 실행의 것을 지울 수 있다
- 결정(step2): 로컬 원장이 없거나 열린 PR의 증거가 더 앞섰으면 그 증거의 원장에서 잇는다. 두 원장이 갈라졌거나 증거가 깨졌으면 멈춘다 / 이유: worktree를 새로 만들거나 두 작업 PC에서 판정했을 때 열린 지적이 조용히 사라지지 않게 한다. 어느 쪽을 버릴지는 사람이 정한다
- 결정(step2): 위험도가 내려가 필요 없어진 검증자도 자기가 낸 차단 지적이 열려 있으면 부른다 / 이유: 그 지적은 낸 검증자만 닫을 수 있어, 부르지 않으면 고친 뒤에도 병합되지 않는다
- 결정(step2): 기록 명령(`record-review`, `ledger-ci-failure`)은 main의 설정을 읽지 못하면 쓰지 않고 실패한다 / 이유: `local`에서 `gates`가 막은 상태를 판정 워크플로가 덮어쓸 수 있다. `ci`에서 달라지는 것은 설정이 없거나 깨진 때뿐이고, 그때도 병합은 막힌다
- 결정(step2): 이어받은 증거의 값으로 로컬 저장소를 읽을 때는 범위를 좁힌다. 프롬프트 버전은 main의 커밋일 때만, 앞선 판정 head는 이 worktree의 HEAD가 거친 커밋일 때만 쓴다 / 이유: 증거는 PR 작성자가 쓰는 댓글이다. 다른 로컬 작업의 커밋이나 작성자가 고친 프롬프트가 검증자에게 가지 않게 한다. 앞선 head가 없으면 멈추지 않고 새 지적을 동결하지 않는 쪽으로 판정한다
- 결정(step2): `local`의 기록 job은 막는 상태를 성공보다 먼저 쓴다 / 이유: 필수 상태를 한 job이 모두 쓰므로, 같은 head를 다시 판정할 때 새 성공이 앞 판정의 성공과 합쳐져 병합될 틈이 생긴다. `ci`의 순서는 바꾸지 않는다
- test-effect 예외: `scripts/test/accept-cli.test.ts` @ `c8f95dbeb74244b12d737ba41b9d4d17ba310155` — 사유: 설정 폴더만 `ci`로 고정한 리팩터다(step5에서 이 리포의 설정을 `local`로 바꿔도 `ci`의 동작을 시험하게). 단언은 그대로다
- test-effect 예외: `scripts/test/record.test.ts` @ `f06b1874472e37b3415980294577978836bf50a7` — 사유: 설정 폴더만 `ci`로 고정한 리팩터다(step5에서 이 리포의 설정을 `local`로 바꿔도 `ci`의 동작을 시험하게). 단언은 그대로다
- test-effect 예외: `scripts/test/status-poster.test.ts` @ `bc75a2e067c915f872165e7e25c14de9521e073e` — 사유: 설정 폴더만 `ci`로 고정한 리팩터다(step5에서 이 리포의 설정을 `local`로 바꿔도 `ci`의 동작을 시험하게). 단언은 그대로다
- test-effect 예외: `scripts/test/usage-limit-cli.test.ts` @ `b81cc2b8390d186c37ced13a78c16a5bebb6e48f` — 사유: 설정 폴더만 `ci`로 고정한 리팩터다(step5에서 이 리포의 설정을 `local`로 바꿔도 `ci`의 동작을 시험하게). 단언은 그대로다
- test-effect 예외: `scripts/test/harness-guard.test.ts` @ `5d47955b51a5c5b42fde11a2b933c1e463498c0b` — 사유: 있던 신호(`ci` 키 변경)가 새 설정 `ci.reviewMode`에도 걸리는지 확인한다. `harness-guard`의 코드는 바꾸지 않았다

## 발견 사항

- 사전 리뷰의 Claude 모델(`claude-opus-5-6`)과 CI의 Claude 모델(`claude-sonnet-5-5`)이 다르다. "CI와 같은 판정"이라는 절차서의 설명과 어긋난다. → 처리: #333(step1에서 모델을 고정한다)
- 이 Windows PC에서 전체 `check`의 `test`가 1714~1972초 걸렸다(2026-12-28, 6번). TD-40에 적힌 860~950초의 두 배다. `local`에서는 준비 전 `check`를 로컬에서 돌리므로 이 시간이 PR마다 든다. 임시 폴더에 쌓인 테스트 폴더(6만여 개)는 원인이 아니었다(빈 폴더와 견줘 차이 없음). → 처리: TD-40
- 6번 가운데 1번은 `task.test.ts`의 테스트 하나가 `git worktree add`의 오류 메시지 없는 실패로 떨어졌다. 따로 다섯 번 돌리면 통과했다. 원인은 확인하지 못했다. → 처리: TD-40
- Codex CLI 0.178.0은 셸 명령을 `exec`·`wait` 묶음으로 부르고 `tool_call` 항목을 남긴다. `pre-review`는 이 묶음을 빼고 보지만(`withoutCodeMode`), CI의 유출 검사(`scripts/ci/codex-scan.ts`)는 그대로 거부한다. CI의 버전을 올릴 때 함께 고쳐야 한다. 등급표의 모델은 지금 버전(0.167.2)으로도 부를 수 있어 이 계획에서는 올리지 않는다. → 처리: TD-82
- `runner`의 충돌 해결 경로가 갱신 차례를 잡지 않는 틈을 모델 비교에서 Opus가 찾았다(PR #314의 head, 지금 main에도 있다). → 처리: TD-85
- runner가 직접 만드는 커밋(계획·완료 처리 등)은 Claude 세션 밖에서 만들어져 작성 모델이 `unknown`이다. 그 PR은 늘 `top` 등급으로 리뷰된다. 등급이 낮아지지는 않는다. → 처리: 해당 없음
- `pre-review.test.ts`가 이 PC에서 가장 오래 걸리는 테스트 파일이 됐다(6조각으로 나눠 256초). 테스트마다 리포를 새로 만들고 가짜 검증자를 여러 번 띄운다. → 처리: TD-40
- 지적 원장 형식 문서(`scripts/cross-review/ledger.md`)에 로컬 원장에만 있는 `evidenceHash`가 없다(사전 리뷰의 P3). 이 계획에서 그 폴더는 읽기만 한다. → 처리: #333(step5에서 설계서 10.2절의 로컬 원장 설명에 적는다)
- 증거를 게시하는 명령도 게시된 증거가 로컬 원장보다 앞섰거나 갈라졌으면 덮어쓰지 않아야 한다(`local-review.ts`의 `continues`). → 처리: #333(step3의 증거 게시에서 쓴다)

## 열린 질문

- 없음

## 검증 방법과 결과

- step마다 AC 명령과 `node scripts/harness.ts check`
- 수용 기준 1·2·6과, 3 가운데 "증거 없음"과 "열린 P0·P1"은 step6에서 실제 PR로 확인한다. 3의 나머지 둘("다른 변경의 증거", "낮은 등급의 모델")은 step2의 `local-review.test.ts`로 확인한다. 잰 값은 `lab/local-first/pilot-reject.json`과 `lab/local-first/pilot-merged.json`에 두고 실행 번호와 요약을 여기에 적는다.

## 다음 할 일

- step2 PR을 병합한 뒤 `node scripts/harness.ts new-task --plan 20261228-local-first-review --step 3`으로 이어 간다.
- 로컬 Codex 판정은 `CODEX_HOME=~/.codex-review`로 돌린다(제작자가 2026-12-29에 로그인했다).
