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
- SECURITY.md: 제작자 작업(변수 `REVIEW_MODE`, 리뷰 전용 Codex 폴더, 지출 한도)과 되돌리는 법. `local` 경로가 고장 나 되돌리는 PR도 병합되지 않을 때의 비상 절차도 적는다: 다른 PR을 모두 닫고 자동 병합 예약이 남지 않은 것을 확인한 뒤(3절), 제작자가 변수를 지우고, 설정을 `ci`로 되돌리는 PR 하나만 관리자 권한으로 병합한다.
  - 필수 체크 규칙은 끄지 않는다. main 보호 규칙의 "Do not allow bypassing the above settings"만 잠시 풀고, 그 PR이 설정 한 줄만 바꾸는지 본 뒤 병합하고, 바로 다시 켠다. 이렇게 하면 관리자가 아닌 봇의 PR에는 필수 체크가 그대로 걸린다. 복구 중에 `revert` 워크플로가 만드는 되돌리기 PR과 그 자동 병합도 마찬가지다.
  - 이 설정이 다시 켜진 것을 제작자가 확인하기 전에는 다른 PR을 열지 않는다. 그사이 자동으로 생긴 되돌리기 PR(`revert/<SHA>`)은 3절의 "다른 PR"에 넣지 않고, 이 설정이 다시 켜진 뒤에 처리한다.
    - 복구 PR의 병합 커밋을 되돌리는 것이면 승인하지 않고 닫는다. 병합하면 설정이 고장 난 `local`로 돌아간다. main의 `check`가 실패한 원인은 `ci` 방식의 새 PR로 고친다.
    - 그 밖의 것이면 같은 브랜치에 `origin/main`을 병합한 새 head를 올려 `check`와 판정을 `ci` 방식으로 새로 받는다. 그대로 두면 main에 뒤처져 병합되지 않는다.
  - 변수와 보호 규칙을 바꾸고 이 PR을 병합하는 일을 봇은 하지 않는다(R20).
- AGENTS.md: 작업 루프의 바뀐 한두 줄
- plan.md의 발견 사항 가운데 처리가 step5로 적힌 것을 모두 한다.
  - 설계서: 10.2절에 로컬 원장의 `evidenceHash`와 라운드 `id`, 12.4절의 시나리오 표에 `r12-evidence`, 자체 테스트의 범위(12.4절), main의 같은 트리 생략(10.3절), 러너 스위치를 쓰는 job의 수(10.4절), 건너뛴 `check`의 실제 이름
  - 절차서: `local`의 계획 검증 순서, `--undo` 뒤 옛 실행을 취소하고 push하는 것, Codex는 Claude가 승인한 뒤에 부르는 것
  - 준비 완료로 바꿔도 진행 중인 판정이 취소되지 않는지의 실측은, `check.yml`이 준비 완료를 받지 않게 된 뒤에도 필요한지 보고 필요 없으면 그 까닭을 발견 사항의 처리에 적는다.

### 2. 준비 완료 때의 `check` (`.github/workflows/check-ready.yml`)

- 준비 완료로 바꾼 때(`ready_for_review`)의 `check`를 `check.yml`에서 빼고 새 워크플로 `check-ready.yml`이 돌린다. 변수 `REVIEW_MODE`가 `local`일 때만 돈다. 검사 단계는 `check.yml`과 같고 취소 그룹은 나눈다.
- 이유: GitHub은 필수 체크를 볼 때 워크플로마다 가장 최근 실행만 센다. step4의 구성에서는 `ci` 방식의 PR을 준비 완료로 바꾸면 `check`를 건너뛴 실행이 같은 head의 앞선 통과를 가려, 승인 뒤에도 병합되지 않았다(PR #341).
- 워크플로 변경은 `lab/local-first/check-ready.patch`에 두고 제작자가 SECURITY.md의 절차로 올린다.
- 두 워크플로의 이벤트, 건너뛰는 조건과 이름, 취소 그룹, 검사 단계가 같은지를 `scripts/test/ci.test.ts`가 본다.
- 같은 head에서 `check-ready`가 실패한 뒤 PR을 다시 열어 `check.yml`이 성공해도 앞선 실패가 남아 병합이 막힐 수 있다. 통과로 새지 않으므로 그대로 두고, 푸는 방법을 절차서에 적는다: 실패한 그 실행을 다시 실행하거나, 고친 새 커밋을 올린다. 다시 열기로 풀지 않는다.
- 상시 지표의 "CI 첫 통과율"은 두 워크플로의 `check`를 함께 본다. `metrics-steady.test.ts`가 보는 것: `check-ready`만 돈 PR이 분모에 들어간다. 둘 다 돈 PR은 먼저 돈 것으로 한 번만 센다. 건너뛴 `check-ready`는 세지 않는다.

### 3. 새 리포의 기본값과 전환 안내

- 이 리포의 `harness.config.json`은 이 step에서 `local`로 바꾸지 않는다. 설정 전환과 실제 PR의 시험은 Issue #345가 맡는다. 설정이 `local`이면 변수가 없어도 CI 판정 대신 증거로 판정하므로, 먼저 바꾸면 거부 시험을 거치지 않은 방식으로 병합된다.
- `adopt`와 `init`은 템플릿 리포의 `ci.reviewMode`를 새 리포로 옮기지 않는다.
  - `adopt`: 늘 새 리포이므로 옮기지 않는다.
  - `init`: 새 리포인지 운영 중인 리포인지 파일만으로는 알 수 없으므로 짐작하지 않는다. 대상 설정의 `reviewMode`가 `local`이면 `--review-mode ci`나 `--review-mode local`을 꼭 받는다. 없으면 아무 파일도 쓰지 않고 종료 코드 1로 끝내며, 새 리포면 `ci`, `local`로 운영 중인 리포면 `local`을 주라고 알린다. 설정이 `ci`이거나 없으면 이 옵션 없이 전처럼 돈다. 프로파일의 `config`에 든 `ci.reviewMode`는 쓰지 않는다: 결과의 방식은 명령줄의 값, 그것이 없으면 대상 설정의 값(없으면 기본값)이다. README의 새 리포 절차에는 `--review-mode ci`를 적는다.
  - 이유: 새 리포에 `local`이 남으면 위조를 막는 보장이 조용히 사라지고, 운영 중인 리포의 설정만 `ci`로 바뀌고 변수가 `local`로 남으면 판정이 돌지 않아 병합이 모두 막힌다.
  - `adopt-config.test.ts`가 보는 것: 템플릿이 `local`이어도 결과가 `ci`이고 `ci`의 다른 값은 그대로다.
  - `init.test.ts`가 보는 것: `local`인 설정에서 옵션이 없으면 거부하고 파일이 그대로다(`--owner`를 주어도 같다). `--review-mode ci`면 `ci`가 되고 `ci`의 다른 값은 그대로다. `--review-mode local`이면 `local`이 남는다. 대상이 `ci`이거나 값이 없고 프로파일에 `local`이 있어도 옵션이 없으면 `local`이 되지 않는다.
  - 이 리포의 설정을 복사해 `init`을 부르는 테스트(`init.test.ts`, `profile-web.test.ts`, `profile-web-db.test.ts`)는 복사한 설정의 방식을 `ci`로 고정한다. 나중에 설정을 `local`로 바꿔도 깨지지 않게 한다. `lab/pilot-prep/README.md`와 `profiles/web/README.md`의 `init` 명령에는 `--review-mode ci`를 적는다. 그 밖의 안내는 `init`의 거부 문구가 고칠 법을 알리므로 둔다.
- 켜는 순서를 `lab/local-first/README.md`, SECURITY.md, ADR-0010에 똑같이 적는다: 설정 `ci.reviewMode`를 `local`로 바꾼 PR이 main에 병합된 것을 확인한 뒤에 변수 `REVIEW_MODE=local`을 넣는다. 거꾸로 하면 판정 워크플로는 돌지 않고 `gates`는 로컬 증거를 보지 않아, 필수 리뷰 상태가 생기지 않고 설정을 바꾸는 PR까지 모든 병합이 막힌다(step2 4절의 표). 그때는 변수를 지우고, 설정을 바꾸는 PR도 닫은 뒤 새 커밋을 더한 head로 새로 연다.
- 끄는 순서는 켜는 순서의 반대다. 같은 세 문서에 똑같이 적는다: 제작자가 변수 `REVIEW_MODE`를 먼저 지우고, 그 뒤에 설정을 `ci`로 되돌리는 PR을 새로 열어 로컬 증거로 병합한다. 설정을 먼저 되돌리면 변수를 지울 때까지 새 head에 필수 리뷰 상태가 생기지 않고, 건너뛴 판정은 변수를 지워도 다시 돌지 않는다.
- **바꾸기 전에 다른 PR을 모두 닫는다.** 켤 때, 끌 때, 비상 절차에 모두 같고 예외는 없다. PR은 급할 때도 닫을 수 있다. 이유: 이미 있는 head의 실행은 다시 돌지 않고 그 head에 적힌 상태는 남으며, 원장의 지적과 계획 승인(G1)은 두 방식 사이에 이어지지 않는다. `lab/local-first/README.md`, SECURITY.md, ADR-0010의 켜는 순서와 끄는 순서에 모두 첫 단계로 `바꾸기 전에 다른 PR을 모두 닫는다`를 그대로 적고, 아래 네 항목은 SECURITY.md에 적어 나머지 둘이 가리킨다.
  1. 설정을 바꾸는 PR 말고는 초안까지 모두 병합하거나 닫는다. 열린 PR의 목록에 다른 PR이 없고 자동 병합 예약이 남지 않은 것을 확인한 뒤에 다음 단계로 간다. 설정과 변수가 모두 바뀐 것을(비상 절차면 보호 규칙이 돌아온 것까지) 확인할 때까지 새 PR을 열지 않는다.
  2. 닫은 PR은 다시 열지 않는다. 이어 갈 작업은 새 커밋을 더한 head로 새 PR을 연다. 옛 head를 그대로 쓰면 앞 방식의 승인 상태가 남아 새 판정 전에 병합될 수 있다.
  3. 새 PR은 처음부터 새 방식의 순서를 따른다. 계획이 아직 main에 없거나 계획을 고친 작업은 절차서 2절 "계획 검증"대로 초안에서 계획만 남겨 승인을 받고, 그 뒤에 구현을 다시 올려 판정을 받고 `pr-ready`를 한다.
  4. 닫은 PR의 원장에 `open`이나 `parked`인 P0·P1이 있으면 새 PR의 본문에 `PR #<번호>의 F<번호>`, 제목, 근거의 요약을 옮겨 적는다. 로컬 원장은 worktree를 지우기 전에 옮긴다. 새 원장은 빈 채로 시작해 그 지적을 알리지 않기 때문이다. 항목마다 아래 하나가 본문에 적힐 때까지 초안으로 두고 자동 병합을 걸지 않는다.
     - 해소: 고친 커밋과 그것을 확인한 파일의 줄
     - 제작자가 남은 위험을 받아들임: 제작자가 새 PR에 단 일반 댓글의 링크. 댓글에는 옛 PR 번호, 지적 번호, 제목, 받아들이는 head의 SHA를 적는다. 그 뒤 head가 바뀌면 다시 받는다. `/harness accept`는 쓰지 않는다: 지금 PR의 원장만 보므로 적용되지 않거나 번호가 같은 다른 지적을 닫는다. 새 판정이 같은 문제를 새 번호로 등록하면 그 번호는 절차서 8절대로 한다.
- 변수에 따른 이벤트를 `scripts/test/ci.test.ts`가 본다: 변수가 없을 때 초안의 `opened`·`synchronize`에는 이름이 `check`인 job이 돌고 `ready_for_review`에는 두 워크플로 모두 돌지 않는다. 변수가 `local`일 때 초안의 `opened`에는 돌지 않고 `ready_for_review`에는 `check-ready`만 돈다.
- 지금 어긋나게 적힌 안내를 고친다.
  - 끄는 순서가 거꾸로인 곳: ADR-0010의 "되돌리는 법"(설정을 먼저 되돌린다), PR #342 브랜치의 SECURITY.md "로컬 판정 방식의 변수"의 끄는 순서.
  - 켜는 때가 이른 곳: `lab/local-first/README.md`의 "변수는 step5가 병합된 뒤 따로 요청한다".
  - `local` 경로가 고장 났을 때의 비상 절차(1절)도 순서를 맞춘다: 다른 PR을 닫고, 변수를 지우고, 관리자 우회로 병합한다. PR #342 브랜치의 SECURITY.md는 자동 병합만 끄고 PR을 열어 두며, 필수 체크를 끄고, 되돌린 뒤 열려 있던 PR을 다시 열라고 적혀 있다. ADR-0010의 "되돌리는 법"도 필수 체크 규칙을 끄라고 한다. 모두 고친다.
- 절차서 5절, SECURITY.md, `lab/local-first/README.md`, ADR-0010에 아래 문장을 그대로 한 줄 안에 넣는다. 주어는 `local` 방식이다.
  - `실제 PR로 시험하지 않았으므로 Issue #345의 시험이 끝나기 전에는 켜지 않는다`
  - 예외는 하나다: Issue #345의 시험을 위해 이 리포를 위 순서로 바꾸는 것. 이것도 네 문서에 함께 적는다. 다른 리포에는 예외가 없다.
  - 시험 결과나 금액의 실측이 있는 것처럼 적지 않는다.
- ADR-0010의 상태 줄에서 "구현 전이다"를 고친다: 구현됐고, 테스트로만 확인했다.
- SECURITY.md의 전환 절차와 비상 절차에 아래 문장을 그대로 넣는다. 자세한 내용은 그 옆에 적는다.
  - `닫은 PR은 다시 열지 않고 새 커밋을 더한 새 PR로 잇는다`
  - `필요한 계획 승인은 초안에서 새로 받는다`
  - `앞 PR의 차단 지적이 해소되거나 제작자가 받아들일 때까지 초안으로 둔다`
  - `비상 절차에서도 필수 체크 규칙은 끄지 않는다`
- **문서 확인표**: 문장이 있어도 내용이 빠질 수 있고, 글의 뜻은 명령으로 볼 수 없다. 구현을 마친 뒤 문서를 읽고 아래 항목마다 문서와 줄 번호를 진행 로그에 적는다. 하나라도 적을 줄이 없으면 이 step은 끝난 것이 아니다.
  1. 켜는 순서와 끄는 순서가 세 문서에서 같다(첫 단계, 설정과 변수의 순서, 병합을 확인하는 때).
  2. 열린 PR과 자동 병합 예약이 남지 않은 것을 확인하고, 바꾸는 일이 끝날 때까지 새 PR을 열지 않는다.
  3. 닫은 PR은 새 커밋을 더한 head의 새 PR로 잇고, 그 까닭(옛 승인 상태)이 적혀 있다.
  4. 계획 승인 → 구현 → 판정 → `pr-ready`의 순서가 적혀 있다.
  5. `open`과 `parked`인 P0·P1을 옮겨 적고, 해소의 근거나 그 head에 대한 제작자의 댓글이 있기 전에는 초안으로 두고 자동 병합을 걸지 않는다.
  6. 비상 절차: 푸는 설정은 관리자 우회 하나이고, 병합하는 PR도 하나이며, 다시 켠 것을 확인하고, 자동으로 생긴 되돌리기 PR의 처리가 있다.
  7. 네 문서에 시험 전 금지와 그 예외가 있고, 어긋나는 안내(지금 켜도 된다, 시험했다, 순서가 다르다)가 없다.
- 문서에 이 리포가 이미 `local`이라고 적지 않는다.

### 4. PR #342를 이어 가는 법

- 로컬 커밋 `82d87ae`(브랜치 `feat/20261228-local-first-review-s5`)에서 이어, `lab/local-first/pilot.ts`와 `scripts/test/local-first-pilot.test.ts`, 그 둘을 가리키는 설정·문서를 지우는 커밋을 새로 올린다. 그 브랜치에 남아 있는 설정 전환(`"reviewMode": "local"`)도 되돌린다. 이력을 고쳐 쓰지 않는다. Issue #345가 앞선 구현을 PR의 이력에서 읽는다.

## Acceptance Criteria

```bash
grep -n 'check-ready' docs/harness/workflow.md
grep -n 'REVIEW_MODE' docs/harness/workflow.md
grep -n 'reviewMode' docs/harness/design.md
grep -n 'REVIEW_MODE' docs/SECURITY.md
grep -n 'ADR-0010' docs/harness/design.md
grep -n '실제 PR로 시험하지 않았으므로 Issue #345의 시험이 끝나기 전에는 켜지 않는다' docs/harness/workflow.md
grep -n '실제 PR로 시험하지 않았으므로 Issue #345의 시험이 끝나기 전에는 켜지 않는다' docs/SECURITY.md
grep -n '실제 PR로 시험하지 않았으므로 Issue #345의 시험이 끝나기 전에는 켜지 않는다' lab/local-first/README.md
grep -n '실제 PR로 시험하지 않았으므로 Issue #345의 시험이 끝나기 전에는 켜지 않는다' docs/decisions/ADR-0010-local-first-review.md
test "$(grep -c '바꾸기 전에 다른 PR을 모두 닫는다' docs/SECURITY.md)" -ge 2
test "$(grep -c '바꾸기 전에 다른 PR을 모두 닫는다' lab/local-first/README.md)" -ge 2
test "$(grep -c '바꾸기 전에 다른 PR을 모두 닫는다' docs/decisions/ADR-0010-local-first-review.md)" -ge 2
grep -n '닫은 PR은 다시 열지 않고 새 커밋을 더한 새 PR로 잇는다' docs/SECURITY.md
grep -n '필요한 계획 승인은 초안에서 새로 받는다' docs/SECURITY.md
grep -n '앞 PR의 차단 지적이 해소되거나 제작자가 받아들일 때까지 초안으로 둔다' docs/SECURITY.md
grep -n '비상 절차에서도 필수 체크 규칙은 끄지 않는다' docs/SECURITY.md
! grep -n '필수 체크 규칙을 잠시 끄' docs/decisions/ADR-0010-local-first-review.md
test -e .github/workflows/check-ready.yml
test ! -e lab/local-first/pilot.ts
node -e "import('./scripts/lib/config.ts').then((m) => { if (m.loadConfig('.').ci.reviewMode !== 'ci') throw new Error('reviewMode가 ci가 아니다'); })"
grep -n 'check-ready' scripts/test/metrics-steady.test.ts
node --test scripts/test/metrics-steady.test.ts
node --test scripts/test/ci.test.ts
node --test scripts/test/adopt-config.test.ts
node --test scripts/test/init.test.ts
grep -n -- '--review-mode ci' README.md
grep -n -- '--review-mode ci' lab/pilot-prep/README.md
grep -n -- '--review-mode ci' profiles/web/README.md
node scripts/harness.ts check
```

## 금지사항

- 잃는 보장을 문서에서 줄여 적지 마라. 이유: 어느 방식을 쓸지 고르는 근거다.
- 새 리포의 기본값을 `local`로 바꾸지 마라. 이유: 외부 개발자가 있는 리포에서 위조를 막는 보장이 조용히 사라진다. 코드의 기본값과 도입 스킬의 설정은 `ci`로 둔다.
- 시험을 재는 스크립트를 이 step PR의 최종 트리에 남기지 마라. 이유: Issue #345의 일이다. 그 스크립트의 지적이 다섯 번 이어져 방식 전환까지 막혔다(Issue #333의 중단 보고).
