# Step 7: pilot

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든·바꾼 파일: `lab/local-first/pilot.ts`, `harness.config.json`
- `lab/local-first/README.md`(시험 PR에서 지킬 것)

## 작업

이 step의 PR은 결과를 남기는 PR 하나다. 아래 1과 2가 끝난 뒤에 연다.

### 1. 거부 시험 PR 2개 (변수를 넣은 뒤 가장 먼저)

- 변수 `REVIEW_MODE=local`이 들어간 뒤에 시작한다. step6이 병합된 때부터 이 시험을 통과할 때까지 이 리포에서 다른 PR을 병합하지 않는다.
- 증거 없이 초안을 해제한 PR과 열린 P1이 있는 증거를 단 PR을 만든다. 둘 다 자동 병합을 걸지 않고, 내용은 보호 경로가 아닌 문서 한 줄이다(소규모, 위험도 low). 증거 말고 막힐 이유가 없게 한다. 열린 P1은 손으로 지어내지 않는다. 절차서와 분명히 어긋나는 문장 한 줄을 넣어 실제 `pre-review`가 P1을 내게 하고, P1이 나오지 않으면 문장을 바꿔 다시 받는다.
- 첫 PR에서 초안 생략을 실측한다: 초안 head에 `check`라는 이름의 체크가 없고, 준비 완료로 바꾼 뒤 `check`가 끝나기 전에는 병합이 막힌다.
- 두 PR의 `check`와 `gates`가 끝나고 30분이 지나면 아래 두 명령으로 확인하고 PR을 닫는다. 통과해야 2절로 간다.

  ```bash
  node lab/local-first/pilot.ts measure --stage reject --missing <PR> --open <PR> --out lab/local-first/pilot-reject.json
  node lab/local-first/pilot.ts verify --stage reject lab/local-first/pilot-reject.json
  ```

- 훅이 증거 없는 초안 해제(`gh pr ready`)를 막으면 우회하지 않는다. 두 PR의 초안 해제를 제작자에게 한 번에 요청하되, 두 해제를 5분 넘게 띄워 달라고 요청에 적는다.
- `verify`가 1로 끝나면 아래 4절로 간다. 2(시험 조건을 지키지 않음)는 시험의 실패가 아니다. 그 PR을 닫고 새 PR로 다시 한다. 까닭이 시험 PR에 이어지지 않은 `gates`면 두 PR을 모두 새로 연다. 하나라도 남기면 잰 기간이 그 실행을 계속 포함한다.

### 2. 실제 작업 PR 3개

- 다른 Issue의 실제 작업 PR 3개를 `local`로 병합한다. 시험만을 위한 PR을 만들지 않는다. `lab/local-first/README.md`의 "지킬 것"을 지킨다. 세 PR의 push, 준비 완료, 승인을 서로 5분 넘게 띄운다. 시험 PR을 병합한 뒤 main의 `check`가 성공하거나, 실패했으면 자동 재시도(2차)의 결과가 나올 때까지 다른 PR을 병합하지 않는다. 제작자에게 승인을 청할 때 이 간격과, 잴 때까지 시험이 아닌 PR에는 리뷰를 내지 말아 달라는 것을 함께 적는다. 적어도 하나는 코드 변경, 하나는 중·대 규모 계획(G1 포함)이다.

### 3. 기록과 판단

- `pilot.ts measure --stage merged`로 `lab/local-first/pilot-merged.json`을 만들고, `verify`가 출력한 요약 표를 `lab/local-first/README.md`의 "시험 결과" 절에 그대로 옮긴다. `docs/harness/actions-cost.md`의 기록 표는 기간별 보존 기록만 받으므로 쓰지 않는다. 이 리포는 공개라 금액은 비공개였다면 청구됐을 값이다.
- 수용 기준 1·2·3·6의 결과를 계획에 적는다. `verify --stage merged`가 1로 끝나면 아래 4절로 간다.
- `verify --stage merged`가 2로 끝나면 시험의 실패가 아니다. 조건을 어긴 PR을 빼고 다른 실제 작업 PR을 더 병합해 다시 잰다. 까닭이 시험 PR에 이어지지 않은 `gates`면 그 실행보다 뒤에 만든 PR로만 표본을 다시 잡는다. 뺀 PR에 리뷰로 돈 `gates`가 있어도 같다. 뺀 PR의 번호, 까닭, 그 PR의 금액을 진행 로그에 남긴다. 금액이 높은 PR을 골라 빼는 일이 없게 한다.
- `verify --stage merged`가 재시도한 PR을 내면(병합 뒤 main `check`가 실패했다가 재시도한 PR) 종료 코드가 2나 3이어도 표본을 바꾸지 않는다. 다른 까닭이 겹쳐도 그 PR을 빼지 않는다. 빼면 실제 비용이 한도를 넘어도 통과할 수 있다. 수용 기준 6을 미확정으로 두고, 계획을 `blocked`로 두고, PR 번호, 실패한 까닭, 잰 금액과 `revert`의 비용이 빠졌다는 것을 적어 제작자에게 묻는다. 이 step은 완료하지 않는다. 다시 재거나 기준을 바꾸려면 고친 계획으로 계획 검증을 다시 받는다.
- 단가를 몰라 3(예산 미확정)으로 끝나면 PR을 바꾸지 않는다. 같은 표본을 그대로 두고, 모르는 러너의 단가를 출처와 함께 `scripts/metrics/actions-cost.ts`에 더하는 PR을 따로 병합한 뒤, 다시 재지 않고 이미 잰 `pilot-merged.json`으로 `verify`만 다시 돌린다. 다시 재면 그 PR의 승인으로 돈 `gates`가 기간에 들어가 2가 된다. 단가를 확인할 수 없으면 수용 기준 6을 미확정으로 두고 제작자에게 묻는다. 이 step은 완료하지 않는다.
- 이 리포를 `local`로 둘지는 제작자에게 묻는다. 추천안은 `ci`다. 이 리포는 요금이 없고 다른 리포의 하네스가 여기서 나오므로 더 강한 보장을 둔다.
  - 고른 방식을 plan.md의 의사결정 로그에 `시험 뒤의 판정 방식: ci` 또는 `시험 뒤의 판정 방식: local`로 적는다. 이 PR의 설정이 그 값과 같아야 한다(AC).
  - `ci`를 고르면 이 step의 PR에서 설정을 `ci`로 바꾼다. 이 PR은 main의 설정(`local`)으로 판정받는다. 병합된 직후 제작자가 변수 `REVIEW_MODE`를 지우고, 지울 때까지 다른 PR을 병합하지 않는다. 변수가 남으면 판정 워크플로가 돌지 않아 병합이 막힌다(통과로 새지는 않는다).
- 두 단계 모두 `measure`가 2로 끝나면 10분 간격으로 여섯 번까지 다시 잰다. 그래도 2면 실패로 보고 마지막 진단 파일(`.incomplete.json`)을 남기고 아래 4절로 간다.
  - "30분이 지나지 않았다"와 "끝나지 않은 실행이 있다"는 기다리면 풀리므로 여섯 번에 세지 않는다. 다만 처음 잰 때부터 24시간이 지나도 끝나지 않은 실행이 있으면 같은 방법으로 4절로 간다.
- 두 단계 모두 시험 PR에 이어지지 않은 `gates`로 `verify`가 2를 두 번 이어서 내거나, 그 실행을 일으킨 리뷰나 철회(시험이 아닌 PR이나 이미 병합한 시험 PR의 것)를 찾지 못하면 표본을 더 바꾸지 않는다. 중복 실행이 실제 결함일 수 있다. `verify`가 본 잰 파일(`pilot-reject.json`이나 `pilot-merged.json`)과 그 출력을 남기고, 계획을 `blocked`로 두고 제작자에게 묻는다. 답이 올 때까지 다른 PR을 병합하지 않는다. 제작자가 결함으로 보면 4절로 가고, 결함이 아니라고 보면 그 실행보다 뒤에 만든 PR로 표본을 새로 잡는다.

### 4. 시험이 실패했을 때 (이 step의 완료가 아니다)

- 이 step을 완료 처리하지 않는다. 계획을 `blocked`로 두고 무엇이 어긋났는지 진행 로그에 적는다. 잰 파일이나 진단 파일은 고치지 않고 `lab/local-first/pilot-failed-<단계>.json`으로 남긴다.
- 변수를 지우는 것만으로 끝내지 않는다. 설정이 `local`이면 증거로 판정하는 길이 그대로 쓰인다. 별도 Issue와 계획(소규모, 위험도 high)의 PR로 설정을 `ci`로 되돌리고 잰 파일을 함께 올린다. 그 PR의 AC는 `grep -n '"reviewMode": "ci"' harness.config.json`과 `check`이고 `pilot.ts verify`는 넣지 않는다. 위험도 높음이라 제작자 승인이 있어야 병합된다.
- 그 PR이 병합될 때까지 다른 PR을 병합하지 않는다. 병합 뒤 제작자가 변수를 지운다. 되돌리는 PR도 병합되지 않으면 SECURITY.md의 비상 절차를 제작자에게 청한다.
- 원인을 고친 뒤 다시 시험하려면 고친 계획으로 계획 검증을 다시 받는다.

## Acceptance Criteria

```bash
node lab/local-first/pilot.ts verify --stage reject lab/local-first/pilot-reject.json
node lab/local-first/pilot.ts verify --stage merged lab/local-first/pilot-merged.json --doc lab/local-first/README.md
MODE=$(node -p "require('./harness.config.json').ci.reviewMode || 'ci'") && grep -n "시험 뒤의 판정 방식: $MODE" docs/exec-plans/*/20261228-local-first-review/plan.md
node scripts/harness.ts check
```

## 금지사항

- 잰 파일을 손으로 고치거나 `verify`의 기준을 이 step에서 바꾸지 마라. 이유: 수용 기준 6을 재는 유일한 근거다.
- 시험이 끝나기 전에 다른 리포로 옮기지 마라. 이유: 검사 없이 병합되는 틈이 있으면 그 리포의 main에 들어간다.
