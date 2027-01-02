# Step 5: rollout

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든·바꾼 파일 전부
- `docs/harness/workflow.md`, `docs/harness/design.md`, `docs/harness/actions-cost.md`, `docs/harness/architecture.md`, `docs/SECURITY.md`, `AGENTS.md`

## 작업

### 1. 문서

- 절차서 5절: `local`의 순서(초안 → 로컬 반복 → `pr-ready` → CI 한 번 → 승인·병합), 라운드 상한, 리뷰 모델 등급, 본문을 `pr-ready` 전에 끝내는 것, 제작자 승인 뒤의 재판정을 적는다. `ci`의 순서도 남긴다.
- 설계서: E3, R12의 보장 수준, 10.1절의 "병합 판단에는 CI 검증 결과만 쓴다", 10.3절의 필수 체크 표, 10.4절의 경계 표를 두 방식으로 나눠 적는다. ADR-0010을 가리킨다.
- SECURITY.md: 제작자 작업(변수 `REVIEW_MODE`, 리뷰 전용 Codex 폴더, 지출 한도)과 되돌리는 법. `local` 경로가 고장 나 되돌리는 PR도 병합되지 않을 때의 비상 절차도 적는다: 제작자가 변수를 지우고, 필수 체크 규칙을 잠시 끄고, 설정을 `ci`로 되돌리는 PR을 직접 병합한 뒤 규칙을 다시 켠다. 봇은 하지 않는다(R20).
- AGENTS.md: 작업 루프의 바뀐 한두 줄

### 2. 준비 완료 때의 `check` (`.github/workflows/check-ready.yml`)

- 준비 완료로 바꾼 때(`ready_for_review`)의 `check`를 `check.yml`에서 빼고 새 워크플로 `check-ready.yml`이 돌린다. 변수 `REVIEW_MODE`가 `local`일 때만 돈다. 검사 단계는 `check.yml`과 같고 취소 그룹은 나눈다.
- 이유: GitHub은 필수 체크를 볼 때 워크플로마다 가장 최근 실행만 센다. step4의 구성에서는 `ci` 방식의 PR을 준비 완료로 바꾸면 `check`를 건너뛴 실행이 같은 head의 앞선 통과를 가려, 승인 뒤에도 병합되지 않았다(PR #341).
- 워크플로 변경은 `lab/local-first/check-ready.patch`에 두고 제작자가 SECURITY.md의 절차로 올린다.
- 두 워크플로의 이벤트, 건너뛰는 조건과 이름, 취소 그룹, 검사 단계가 같은지를 `scripts/test/ci.test.ts`가 본다.
- 상시 지표의 "CI 첫 통과율"은 두 워크플로의 `check`를 함께 본다.

### 3. 설정 전환

- 이 리포의 `harness.config.json`에서 `ci.reviewMode`를 `local`로 바꾼다. 이 PR은 main의 설정(`ci`)으로 판정받는다. step4의 패치가 main에 있어야 한다.
- `adopt`와 `init`은 템플릿 리포의 `ci.reviewMode`를 새 리포로 옮기지 않는다.
- 제작자는 step6이 병합된 뒤에 변수 `REVIEW_MODE=local`을 넣는다. 시험을 재는 스크립트가 있어야 시험을 시작할 수 있다. 그 사이의 상태는 step2 4절의 표 셋째 줄이라 안전하다.

## Acceptance Criteria

```bash
grep -n 'reviewMode' docs/harness/workflow.md
grep -n 'reviewMode' docs/harness/design.md
grep -n 'REVIEW_MODE' docs/SECURITY.md
grep -n 'ADR-0010' docs/harness/design.md
grep -n '"reviewMode": "local"' harness.config.json
node --test scripts/test/ci.test.ts
node scripts/harness.ts check
```

## 금지사항

- 잃는 보장을 문서에서 줄여 적지 마라. 이유: 어느 방식을 쓸지 고르는 근거다.
- 새 리포의 기본값을 `local`로 바꾸지 마라. 이유: 외부 개발자가 있는 리포에서 위조를 막는 보장이 조용히 사라진다. 이 리포의 설정만 바꾸고 코드의 기본값과 도입 스킬의 설정은 `ci`로 둔다.
- 시험을 재는 스크립트를 이 step의 PR에 넣지 마라. 이유: step6의 일이다. 그 스크립트의 지적이 다섯 번 이어져 방식 전환까지 막혔다(Issue #333의 중단 보고).
