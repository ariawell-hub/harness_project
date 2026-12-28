# Step 5: pilot

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든·바꾼 파일 전부
- `docs/harness/workflow.md`, `docs/harness/design.md`, `docs/harness/actions-cost.md`, `docs/harness/architecture.md`, `docs/SECURITY.md`, `AGENTS.md`

## 작업

### 1. 문서

- 절차서 5절: `local`의 순서(초안 → 로컬 반복 → `pr-ready` → CI 한 번 → 승인·병합), 라운드 상한, 리뷰 모델 등급을 적는다. `ci`의 순서도 남긴다.
- 설계서: E3, R12의 보장 수준, 10.1절의 "병합 판단에는 CI 검증 결과만 쓴다", 10.3절의 필수 체크 표, 10.4절의 경계 표를 두 방식으로 나눠 적는다. ADR-0010을 가리킨다.
- SECURITY.md: 제작자 작업(변수 `REVIEW_MODE`, 리뷰 전용 Codex 폴더, 지출 한도)과 되돌리는 법
- AGENTS.md: 작업 루프의 바뀐 한두 줄

### 2. 이 리포의 시험

- 설정을 `local`로 바꾸는 PR을 `ci` 방식으로 병합한다. 제작자가 변수 `REVIEW_MODE=local`을 넣는다.
- 그 뒤 실제 작업 PR 3개를 `local`로 병합한다. 시험만을 위한 PR을 만들지 않는다. 적어도 하나는 코드 변경, 하나는 중·대 규모 계획(G1 포함)이다.
- 거부를 확인한다: 증거 없이 초안을 해제한 PR, 열린 P1이 있는 증거. 병합되지 않은 것을 확인하고 닫는다.
- `actions-cost`로 PR당 금액, PR당 `check` 횟수, 초안에서 돈 job 수를 재서 `docs/harness/actions-cost.md`의 기록 표에 남긴다. 이 리포는 공개라 금액은 비공개였다면 청구됐을 값이다.

### 3. 판단

- 수용 기준 1·2·3·6을 확인한 결과를 계획에 적는다. 하나라도 어긋나면 설정을 `ci`로 되돌리고 원인을 적는다.
- 이 리포를 `local`로 둘지는 제작자에게 묻는다. 추천안은 `ci`다. 이 리포는 요금이 없고 다른 리포의 하네스가 여기서 나오므로 더 강한 보장을 둔다.

## Acceptance Criteria

```bash
grep -n 'reviewMode' docs/harness/workflow.md docs/harness/design.md docs/SECURITY.md
grep -n 'ADR-0010' docs/harness/design.md docs/harness/actions-cost.md
node scripts/harness.ts check
```

## 금지사항

- 시험이 끝나기 전에 다른 리포로 옮기지 마라. 이유: 검사 없이 병합되는 틈이 있으면 그 리포의 main에 들어간다.
- 잃는 보장을 문서에서 줄여 적지 마라. 이유: 어느 방식을 쓸지 고르는 근거다.
