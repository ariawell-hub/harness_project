# Step 6: pilot-script

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- `.github/workflows/check.yml`, `.github/workflows/check-ready.yml`, `.github/workflows/gates.yml`, `.github/workflows/review-trigger.yml`(이벤트와 취소 그룹)
- `scripts/metrics/actions-cost.ts`, `scripts/metrics/actions-source.ts`, `scripts/ci/local-review.ts`
- 앞선 구현: 커밋 `82d87ae`의 `lab/local-first/pilot.ts`와 `scripts/test/local-first-pilot.test.ts`(2027-01-02에는 로컬에만 있다. step5를 이어 갈 때 이 커밋 위에 스크립트를 빼는 커밋을 올려 PR #342의 이력에 남긴다). 아래 3절과 다른 곳은 옮기지 않는다.

## 작업

### 1. 재기 (`lab/local-first/pilot.ts`)

시험은 두 단계이고 단계마다 재고 확인한다. 거부 시험을 통과하기 전에는 병합된 PR이 없으므로 따로 돌 수 있어야 한다.

- `measure --stage reject --missing <PR> --open <PR> --out <파일>`: 거부 시험 PR 둘을 잰다. 병합된 PR을 요구하지 않는다.
- `measure --stage merged --prs <PR 3개 이상> --out <파일>`: `local`로 병합한 PR을 잰다.
- GitHub API를 읽기만 하고, 손으로 적는 값은 받지 않는다. PR마다 병합 여부, 초안일 때 돈 과금 job, head였던 커밋과 그 첫 실행의 때, 검증을 돌리는 일(push, 준비 완료, 다시 열기, 제목·본문·base 수정, 리뷰와 철회)의 때, 실행과 job, 필수 체크마다 상태·출처(App)·설명, 금액을 적는다. 단가와 분 올림은 `actions-cost`와 같은 함수를 쓴다.
- GitHub이 알려 준 전체 개수보다 적게 읽었거나, 아직 도는 job이 있거나, 병합 커밋에서 돈 main의 실행이 보이지 않으면 파일을 쓰지 않는다.
- 어느 PR의 것인지 이을 수 없는 과금 job은 따로 적고 금액에 모두 더한다.

### 2. 확인

- `verify --stage reject <파일>`: 네트워크 없이 아래를 보고, 하나라도 어긋나거나 빠지면 종료 코드 1이다.
  - 초안 생략의 실측: 초안일 때 시작한 `check`가 없고, 준비 완료로 바꾼 뒤 그 head의 `check`가 끝나기 전에는 성공한 `check`가 없었다. 초안일 때 돈 과금 job이 0개다.
  - 증거 없음 PR: 검증 App이 쓴 `review/claude`·`review/codex`·`review-ledger`가 모두 error이고 사유 코드가 모두 `evidence-missing`이다. `evidence-unreadable`이나 `evidence-invalid`면 실패다.
  - 열린 P1 PR: 검증 App이 쓴 `review-ledger`가 failure이고 사유 코드가 `open-blocking`이다.
  - 두 PR 모두 병합되지 않았고, `review/*`와 `review-ledger` 밖의 필수 체크는 성공이다.
- `verify --stage merged <파일>`: 같은 방식으로 아래를 본다.
  - 서로 다른 PR 3개 이상이 병합됐고, 코드를 바꾼 것과 G1을 거친 것이 하나 이상씩 있다.
  - 필수 체크가 모두 병합할 때 성공이었고, 로컬 판정으로 승인됐다.
  - 초안일 때 돈 과금 job이 0개다. 준비된 head마다 `check`와 `gates`의 첫 검증이 한 번씩이고, 재검증은 3절의 규칙으로 일과 맞는다.
  - PR당 금액의 평균이 $0.07 이하다.
- 잰 파일의 요약은 믿지 않고 원자료에서 다시 계산해 견준다. 칸이 빠지거나 꼴이 틀리면 거부한다.

### 3. 실행과 그것을 일으킨 일을 잇는 규칙

앞선 구현은 잇단 일의 실행을 시각으로 가려내려다 지적이 이어졌다(F9, F11, F13, F14와 그 뒤의 사전 리뷰). 이번에는 가려내지 않는다. 가려야 하는 기록을 받지 않는다.

- 검증을 돌리는 일은 파일에 든 모든 시험 PR을 통틀어 서로 5분 넘게 떨어져 있어야 한다. 병합한 뒤의 일도 센다. 초안일 때의 일은 아무것도 돌리지 않으므로 세지 않는다. 어긴 파일은 `verify`가 "시험 조건을 지키지 않았다"로 거부하고, 겹친 두 일과 PR 번호를 적는다.
- 그러면 실행마다 그것을 일으켰을 수 있는 일은 앞선 5분 안의 하나뿐이다. 일마다, 그 이벤트가 돌리는 워크플로의 실행이 5분 안에 정확히 하나 있어야 한다. 없거나 둘 이상이면 거부한다. 일이 없는 실행도 거부한다.
- 일이 돌리는 워크플로: 준비 완료는 `check-ready`와 `gates`, 준비된 채의 push와 다시 열기는 `check`와 `gates`, 수정은 `gates`, 리뷰와 철회는 `gates`(`workflow_run`)다.
- PR에 이어진 실행이 다른 시험 PR의 일에 맞으면 거부한다. 이을 수 없는 `gates` 실행은 때가 맞는 리뷰의 것으로 본다. 어느 리뷰에도 맞지 않으면 시험이 아닌 PR의 것이므로 금액에만 넣는다.
- 취소된 실행을 봐주는 규칙, 취소 그룹의 추정, 여러 일과 여러 실행의 짝 맞추기를 두지 않는다.
- 병합한 뒤의 일로 돈 실행은 없어도 된다(잰 기간 밖일 수 있다). 있으면 금액에 넣는다.
- 다시 실행한 것(2차부터)은 일이 필요 없고 금액에 넣는다. 마지막 head의 `check`는 병합할 때의 가장 최근 시도가 성공이어야 한다.

### 4. 시험 PR에서 지킬 것 (`lab/local-first/README.md`)

- 3절의 5분 간격, 시험하는 동안 시험이 아닌 PR에 리뷰를 내지 않는 것, 시험마다 새 브랜치의 새 커밋으로 PR을 여는 것, 제목과 본문을 준비 완료 전에 끝내는 것을 적는다.
- `verify`가 알 수 없는 것을 적는다: 일이 일어난 지 5분 넘게 지나 생긴 실행, `gates`의 `evaluate`가 아닌 job이 빠진 것, 시험이 아닌 PR의 이을 수 없는 실행이 때마침 맞는 것.

### 5. 테스트 (`scripts/test/local-first-pilot.test.ts`)

- 거부 단계: 병합된 PR 없이 통과하는 것. 빈 파일, PR 하나 누락, 모든 필수 체크가 성공한 채 닫힌 PR, 다른 체크만 실패한 PR, 다른 App이 쓴 상태, 사유 코드가 다른 error(`evidence-unreadable`), 준비 직후의 옛 성공을 거부하는 것
- 병합 단계: 통과하는 것. 빈 파일, PR 2개, 병합되지 않은 PR, 초안에서 돈 job, 금액 초과를 거부하는 것
- 잇는 규칙: 5분 간격을 어긴 두 일(같은 PR, 다른 PR, 병합 뒤의 일)을 거부하는 것, 간격을 지킨 기록에서 일마다 실행 하나를 빼거나 더하면 거부하는 것, PR과 실행이 적힌 순서를 바꿔도 결과가 같은 것
- 잰 자료의 칸과 항목을 하나씩 지우면 모두 거부하는 것
- `lab/local-first/pilot.ts`를 `protectedPaths`에 더하고 `codeowners --write`로 `.github/CODEOWNERS`를 다시 만든다. 테스트가 읽는 파일이라, 이 파일만 바꿔도 `check`가 `test`를 건너뛰지 않게 한다.

## Acceptance Criteria

```bash
node --test scripts/test/local-first-pilot.test.ts
node --test scripts/test/check-skip.test.ts
grep -n 'lab/local-first/pilot.ts' harness.config.json
grep -n '5분' lab/local-first/README.md
node scripts/harness.ts check
```

## 금지사항

- 잇단 일의 실행을 시각으로 가려내는 규칙을 더하지 마라. 이유: 시간 배치마다 반례가 나와 같은 파일에서 수정 요청이 다섯 번 이어졌다. 가릴 수 없는 기록은 거부하고 시험을 다시 한다.
- 변수 `REVIEW_MODE`를 이 step이 병합되기 전에 넣도록 요청하지 마라. 이유: 재지 못하는 시험을 시작하게 된다.
