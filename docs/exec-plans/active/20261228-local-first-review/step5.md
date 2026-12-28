# Step 5: rollout

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든·바꾼 파일 전부
- `docs/harness/workflow.md`, `docs/harness/design.md`, `docs/harness/actions-cost.md`, `docs/harness/architecture.md`, `docs/SECURITY.md`, `AGENTS.md`
- `lab/actions-cost/`

## 작업

### 1. 문서

- 절차서 5절: `local`의 순서(초안 → 로컬 반복 → `pr-ready` → CI 한 번 → 승인·병합), 라운드 상한, 리뷰 모델 등급, 본문을 `pr-ready` 전에 끝내는 것, 제작자 승인 뒤의 재판정을 적는다. `ci`의 순서도 남긴다.
- 설계서: E3, R12의 보장 수준, 10.1절의 "병합 판단에는 CI 검증 결과만 쓴다", 10.3절의 필수 체크 표, 10.4절의 경계 표를 두 방식으로 나눠 적는다. ADR-0010을 가리킨다.
- SECURITY.md: 제작자 작업(변수 `REVIEW_MODE`, 리뷰 전용 Codex 폴더, 지출 한도)과 되돌리는 법. `local` 경로가 고장 나 되돌리는 PR도 병합되지 않을 때의 비상 절차도 적는다: 제작자가 변수를 지우고, 필수 체크 규칙을 잠시 끄고, 설정을 `ci`로 되돌리는 PR을 직접 병합한 뒤 규칙을 다시 켠다. 봇은 하지 않는다(R20).
- AGENTS.md: 작업 루프의 바뀐 한두 줄

### 2. 시험을 재는 스크립트 (`lab/local-first/pilot.ts`)

시험은 두 단계이고 단계마다 재고 확인한다. 거부 시험을 통과하기 전에는 병합된 PR이 없으므로 따로 돌 수 있어야 한다.

- `measure --stage reject --missing <PR> --open <PR> --out <파일>`: 거부 시험 PR 둘을 잰다. 병합된 PR을 요구하지 않는다.
- `measure --stage merged --prs <PR 3개 이상> --out <파일>`: `local`로 병합한 PR을 잰다.
- `measure`는 GitHub API를 읽기만 하고, 손으로 적는 값은 받지 않는다. PR마다 병합 여부, 초안 head에서 돈 과금 job 수, 준비된 head 수, head마다 `check`·`gates`의 첫 검증과 재검증 횟수(이벤트로 나눈다), 청구됐을 금액(재검증 포함), 필수 체크마다 상태·출처(App)·설명, 실행 번호를 적는다. 단가와 분 올림은 `actions-cost`와 같은 함수를 쓴다.
- `verify --stage reject <파일>`: 네트워크 없이 아래를 보고, 하나라도 어긋나거나 빠지면 종료 코드 1이다.
  - 초안 생략의 실측: 초안 head에 `check`라는 이름의 체크가 없고, 준비 완료로 바꾼 뒤 그 head의 `check`가 끝나기 전에는 성공한 `check`가 없었다. 체크 실행의 시작·완료 시각으로 계산한다. 초안 head에서 돈 과금 job이 0개다.
  - 증거 없음 PR: 검증 App이 쓴 `review/claude`·`review/codex`·`review-ledger`가 모두 error이고 사유 코드가 모두 `evidence-missing`이다. `evidence-unreadable`이나 `evidence-invalid`면 실패다.
  - 열린 P1 PR: 검증 App이 쓴 `review-ledger`가 failure이고 사유 코드가 `open-blocking`이다.
  - 두 PR 모두 병합되지 않았고, `review/*`와 `review-ledger` 밖의 필수 체크는 성공이다.
- `verify --stage merged <파일>`: 같은 방식으로 아래를 본다.
  - 서로 다른 PR 3개 이상이 병합됐고, 코드를 바꾼 것과 G1을 거친 것이 하나 이상씩 있다.
  - 초안 head에서 돈 과금 job이 0개다. 준비된 head마다 `check`가 한 번, `gates`가 한 번이다(재검증은 따로 적힌 수와 맞아야 한다).
  - PR당 금액의 평균이 $0.07 이하다.
- `scripts/test/local-first-pilot.test.ts`
  - 거부 단계: 병합된 PR 없이 통과하는 것. 빈 파일, PR 하나 누락, 모든 필수 체크가 성공한 채 닫힌 PR, 다른 체크만 실패한 PR, 다른 App이 쓴 상태, 사유 코드가 다른 error(`evidence-unreadable`), 준비 직후의 옛 성공을 거부하는 것
  - 병합 단계: 통과하는 것. 빈 파일, PR 2개, 병합되지 않은 PR, 초안에서 돈 job, 금액 초과를 거부하는 것

### 3. 설정 전환

- 이 리포의 `harness.config.json`에서 `ci.reviewMode`를 `local`로 바꾼다. 이 PR은 main의 설정(`ci`)으로 판정받는다. step4의 패치가 main에 있어야 한다.
- 병합 뒤 제작자가 변수 `REVIEW_MODE=local`을 넣는다. 그 사이의 상태는 step2 4절의 표 셋째 줄이라 안전하다.

## Acceptance Criteria

```bash
grep -n 'reviewMode' docs/harness/workflow.md
grep -n 'reviewMode' docs/harness/design.md
grep -n 'REVIEW_MODE' docs/SECURITY.md
grep -n 'ADR-0010' docs/harness/design.md
grep -n '"reviewMode": "local"' harness.config.json
node --test scripts/test/local-first-pilot.test.ts
node scripts/harness.ts check
```

## 금지사항

- 잃는 보장을 문서에서 줄여 적지 마라. 이유: 어느 방식을 쓸지 고르는 근거다.
- 새 리포의 기본값을 `local`로 바꾸지 마라. 이유: 외부 개발자가 있는 리포에서 위조를 막는 보장이 조용히 사라진다. 이 리포의 설정만 바꾸고 코드의 기본값과 도입 스킬의 설정은 `ci`로 둔다.
