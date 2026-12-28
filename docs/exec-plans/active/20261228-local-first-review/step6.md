# Step 6: pilot

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든·바꾼 파일: `lab/local-first/pilot.ts`, `harness.config.json`
- `docs/harness/actions-cost.md`

## 작업

이 step의 PR은 결과를 남기는 PR 하나다. 아래 1과 2가 끝난 뒤에 연다.

### 1. 거부 시험 PR 2개 (변수를 넣은 뒤 가장 먼저)

- step5가 병합되고 변수 `REVIEW_MODE=local`이 들어간 뒤, 이 시험이 끝날 때까지 이 리포에서 다른 PR을 병합하지 않는다.
- 증거 없이 초안을 해제한 PR과 열린 P1이 있는 증거를 단 PR을 만든다. 둘 다 자동 병합을 걸지 않고, 내용은 문서 한 줄이다.
- 첫 PR에서 초안 생략을 실측한다: 초안 head에 `check`라는 이름의 체크가 없고, 준비 완료로 바꾼 뒤 `check`가 끝나기 전에는 병합이 막힌다.
- 병합이 막힌 것을 확인하고 닫는다. 훅이 시험 명령을 막으면 우회하지 않는다. 제작자에게 두 명령을 실행해 달라고 한 번에 요청한다.
- 하나라도 기대와 다르면 제작자에게 변수를 지워 달라고 하고(step2 4절의 표 셋째 줄이라 안전하다) 계획을 멈춘다. 수용 기준 1을 채우지 못한 것이다.

### 2. 실제 작업 PR 3개

- 다른 Issue의 실제 작업 PR 3개를 `local`로 병합한다. 시험만을 위한 PR을 만들지 않는다. 적어도 하나는 코드 변경, 하나는 중·대 규모 계획(G1 포함)이다.

### 3. 기록과 판단

- `pilot.ts measure`로 `lab/local-first/pilot.json`을 만들고, `docs/harness/actions-cost.md`의 기록 표에 PR당 금액과 PR당 `check` 횟수를 적는다. 이 리포는 공개라 금액은 비공개였다면 청구됐을 값이다.
- 수용 기준 1·2·3·6의 결과를 계획에 적는다. `verify`가 실패하면 이 PR에서 설정을 `ci`로 되돌리고 원인을 적은 뒤 계획을 멈춘다.
- 이 리포를 `local`로 둘지는 제작자에게 묻는다. 추천안은 `ci`다. 이 리포는 요금이 없고 다른 리포의 하네스가 여기서 나오므로 더 강한 보장을 둔다.

## Acceptance Criteria

```bash
node lab/local-first/pilot.ts verify lab/local-first/pilot.json
grep -n 'ADR-0010' docs/harness/actions-cost.md
node scripts/harness.ts check
```

## 금지사항

- `pilot.json`을 손으로 고치거나 `verify`의 기준을 이 step에서 바꾸지 마라. 이유: 수용 기준 6을 재는 유일한 근거다.
- 시험이 끝나기 전에 다른 리포로 옮기지 마라. 이유: 검사 없이 병합되는 틈이 있으면 그 리포의 main에 들어간다.
