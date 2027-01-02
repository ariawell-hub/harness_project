# Step 6: pilot-script

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`(의사결정 로그의 "자동 판정을 줄인다")
- `.github/workflows/check.yml`, `.github/workflows/check-ready.yml`, `.github/workflows/gates.yml`, `.github/workflows/revert.yml`
- `scripts/metrics/actions-cost.ts`, `scripts/metrics/actions-source.ts`
- 앞선 구현: 커밋 `82d87ae`의 `lab/local-first/pilot.ts`(PR #342의 이력에 있다). 자료를 읽는 부분만 참고한다. 통과와 실패를 정하는 부분은 옮기지 않는다.

## 작업

스크립트는 **자료를 모으고 표로 보여 주기만 한다.** 시험의 통과 여부는 제작자가 step7의 확인표를 보고 정한다. 스크립트의 출력과 종료 코드는 통과나 실패를 뜻하지 않는다.

### 1. 모으기 (`lab/local-first/pilot.ts collect`)

- `collect --prs <PR 번호들> --out <파일>`. GitHub API를 읽기만 하고 값을 손으로 받지 않는다. 열린 PR, 병합된 PR, 닫힌 PR을 모두 받는다.
- 기간은 시험 PR의 가장 이른 생성 시각부터 `collect`가 읽기를 시작한 때까지다. 파일에 적는다.
- 기간 안에 생긴 **모든 워크플로의 실행**을 빠짐없이 적는다: 번호, 주소, 워크플로, 이벤트, `head_sha`, 생긴 때, 상태, 결론, 시도 번호, 모든 시도의 job(이름, 결론, 시작과 끝, 러너 라벨).
- 시험 PR마다 적는다: 제목, 바꾼 파일, 만든 때, 초안·준비 완료·병합·닫기의 때, 리뷰와 철회, push와 head(리포의 activity 기록), head마다 커밋 상태의 전체 이력(쓴 App, 설명, 쓴 때, 실행 주소)과 `check`라는 이름의 체크, `mergeStateStatus`, 병합 커밋, 그 커밋을 되돌리는 PR의 조회 결과, head마다 그 커밋을 head로 쓰는 다른 PR의 번호, base와 head의 계획 해시와 증거 댓글(`<!-- harness-local-review:v1 -->`)의 계획 판정(검증자, 판정, 계획 해시).
- main의 필수 체크 등록(이름과 App)을 적는다.
- 목록은 끝까지 읽는다. 실행 목록은 한 번의 조회에 상한이 있으므로 `actions-source.ts`처럼 날짜로 나눠 읽는다. API가 알린 전체 개수보다 적게 읽었거나 조회가 실패하면 파일을 쓰지 않고 종료 코드 1로 끝낸다.

### 2. 보여 주기 (`lab/local-first/pilot.ts report`)

- `report <파일> [--doc <문서>]`: 네트워크 없이 같은 파일에서 늘 같은 표를 낸다. `--doc`을 주면 그 문서에 같은 표가 글자까지 그대로 있는지 확인하고, 다르면 종료 코드 1이다. 표는 prettier가 다시 맞추지 않는 모양으로 낸다.
- **PR별 표**: 시험 PR마다 일(push, 준비 완료, 리뷰, 병합 등)과 실행을 때의 차례로 한 줄씩 낸다. 실행에는 번호, 워크플로, 생긴 때의 초안 여부, 과금 job 수, 결론, 시도 번호를 적는다.
- **상태 표**: head마다 필수 체크의 마지막 상태, 사유, 쓴 App, 쓴 실행, 필수로 등록됐는지와 `mergeStateStatus`를 낸다. 이름이 정확히 `check`인 체크는 마지막 것만이 아니라 이력을 모두(결론, 시작과 끝, 준비 완료의 앞인지 뒤인지, 건너뛴 것 포함) 낸다.
- **G1 표**: 시험 PR마다 base와 head의 계획 해시, 그 해시를 승인한 계획 판정의 검증자를 낸다. 두 해시가 같으면 "G1을 다시 확인하지 않음"으로 적는다.
- **실행을 잇는 기준**은 셋뿐이다: PR 이벤트의 실행은 `head_sha`가 시험 PR의 head(activity 기록)인 것, main push의 실행은 병합 커밋, `workflow_run`의 실행은 커밋 상태에 적힌 실행 주소. 시각으로 짐작해 잇지 않는다. 셋으로 잇지 못한 `workflow_run` 실행과, 어느 PR의 head인지 정하지 못한 PR 이벤트의 실행은 "이어지지 않은 실행" 표에 모두 낸다. 실행 기록의 PR 목록은 PR이 닫히면 비므로 쓰지 않는다.
- **금액**은 둘을 함께 낸다. 단가와 분 올림은 `actions-cost`와 같은 함수를 쓰고, 모든 시도의 job을 넣는다.
  - 이어진 금액: 시험 PR에 이어진 실행의 합.
  - 상한 금액: 이어진 금액에 "이어지지 않은 실행"의 과금 job을 모두 더한 합. `revert`와 재시도의 비용이 여기에 빠짐없이 든다. 시험이 아닌 PR에 이어진 실행, 시험 PR의 병합 커밋이 아닌 main push의 실행, 예약·수동 실행은 넣지 않는다.
  - PR마다의 이어진 금액, 두 금액의 PR당 평균을 낸다. 아래 가운데 하나라도 있으면 까닭과 번호를 적고 두 평균을 "미확정"으로 낸다: 단가를 모르는 러너의 job, 금액에 드는 실행 가운데 `completed`가 아닌 것, 시험 PR을 되돌리는 PR(그 PR의 검사와 병합 뒤 비용을 더하지 않았으므로).
- **살펴볼 것**: 아래에 해당하는 것을 번호와 함께 낸다. 판정이 아니라 제작자가 볼 곳을 알리는 목록이다. 없으면 "없음"이라고 적는다.
  - 아직 `completed`가 아닌 실행, 2차 이상의 시도, 실패하거나 취소된 실행
  - 초안일 때 생겨 과금 job이 돈 실행
  - 한 head에서 준비 완료나 push 하나에 둘 이상 돈 `check`나 `gates`, 하나도 돌지 않은 것
  - 이어지지 않은 실행 가운데 과금 job이 돈 것, 되돌리기 PR, 단가를 모르는 러너
  - 시험 PR의 head를 head로 쓰는 다른 PR(커밋 상태가 섞여 어느 PR의 `gates`인지 알 수 없다)
  - 시험 PR의 마지막 일이나 마지막 실행이 끝난 때부터 모을 때까지 30분이 지나지 않은 것(늦게 생긴 중복 실행이 빠질 수 있다)

### 3. 확인표 (`lab/local-first/README.md`)

- step7의 1절과 2절에 있는 확인표 두 개를 빈 칸으로 옮긴다. 칸은 "볼 것, 기대, 잰 결과(실행 번호와 주소), 제작자의 판단"이다.
- 시험 PR에서 지킬 것을 적는다: 초안으로 연다, 시험마다 새 브랜치의 새 커밋을 쓴다, 제목과 본문을 준비 완료 전에 끝낸다, 시험하는 동안 시험이 아닌 PR에 리뷰를 내지 않는다. 지키지 못하면 시험이 무효가 되는 것은 아니고, 표에 섞인 실행을 제작자가 가려 읽어야 한다.

### 4. 테스트 (`scripts/test/local-first-pilot.test.ts`)

- `collect`(가짜 GitHub 응답): 여러 쪽의 목록을 다 읽는 것, 전체 개수보다 적게 읽거나 조회가 실패하면 파일을 쓰지 않는 것, 병합된 PR이 없어도 도는 것, 끝나지 않은 실행과 모든 시도의 job이 파일에 드는 것
- `report`: 같은 파일에서 같은 표가 나오는 것, prettier로 돌려도 같은 것, `--doc`의 표가 다르면 1로 끝나는 것
- 잇는 기준: 상태의 실행 주소로 이은 `gates`, 이어지지 않아 따로 나오는 `gates`와 `revert`
- 금액: 이어지지 않은 `revert`의 과금 job이 상한 금액에만 드는 것, 재시도한 main `check`의 모든 시도가 이어진 금액에 드는 것, 시험이 아닌 PR의 실행이 어느 금액에도 들지 않는 것, 단가를 모르는 러너, 끝나지 않은 실행, 되돌리기 PR이 있으면 각각 "미확정"인 것. 병합되어 PR 목록이 빈 실행이 `head_sha`로 이어지는 것, 정하지 못한 PR 이벤트의 실행이 상한 금액에 드는 것
- "살펴볼 것"의 항목마다 그것이 나오는 기록과 나오지 않는 기록 하나씩
- `lab/local-first/pilot.ts`를 `protectedPaths`에 더하고 `codeowners --write`로 `.github/CODEOWNERS`를 다시 만든다. 이 파일만 바꿔도 `check`가 `test`를 건너뛰지 않게 한다.

### 5. 설정 전환 (마지막 작업)

- 이 리포의 `harness.config.json`에서 `ci.reviewMode`를 `local`로 바꾼다. 이 PR은 main의 설정(`ci`)으로 판정받는다.
- 병합되면 바로 제작자에게 변수 `REVIEW_MODE=local`을 요청하고 step7의 거부 시험을 시작한다. 이 PR이 병합된 때부터 제작자가 거부 시험을 통과로 정할 때까지 이 리포에서 다른 PR을 병합하지 않는다. 이유: 그 사이의 PR은 시험하지 않은 방식으로 판정받는다.

## Acceptance Criteria

```bash
node --test scripts/test/local-first-pilot.test.ts
node --test scripts/test/check-skip.test.ts
grep -n 'lab/local-first/pilot.ts' harness.config.json
grep -n '제작자의 판단' lab/local-first/README.md
grep -n '"reviewMode": "local"' harness.config.json
node scripts/harness.ts check
```

## 금지사항

- 스크립트가 시험의 통과나 실패를 정하게 하지 마라. 이유: 드문 경우까지 자동으로 가리려다 규칙마다 반례가 나와 수정 요청이 다섯 번 이어졌다(Issue #333의 중단 보고).
- 이어지지 않은 실행을 표에서 빼거나 시각으로 짐작해 잇지 마라. 이유: 제작자가 볼 수 없는 비용과 중복 실행이 생긴다.
- 변수 `REVIEW_MODE`를 이 step이 병합되기 전에 넣도록 요청하지 마라. 이유: 재지 못하는 시험을 시작하게 된다.
