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
- 켜는 순서를 `lab/local-first/README.md`, SECURITY.md, ADR-0010에 똑같이 적는다: 설정 `ci.reviewMode`를 `local`로 바꾼 PR이 main에 병합된 것을 확인한 뒤에 변수 `REVIEW_MODE=local`을 넣는다. 거꾸로 하면 판정 워크플로는 돌지 않고 `gates`는 로컬 증거를 보지 않아, 필수 리뷰 상태가 생기지 않고 설정을 바꾸는 PR까지 모든 병합이 막힌다(step2 4절의 표). 그때는 변수를 지우고, 설정을 바꾸는 PR을 아래 표의 셋째 줄대로 한다.
- 끄는 순서는 켜는 순서의 반대다. 같은 세 문서에 똑같이 적는다: 제작자가 변수 `REVIEW_MODE`를 먼저 지우고, 그 뒤에 설정을 `ci`로 되돌리는 PR을 새로 열어 로컬 증거로 병합한다. 설정을 먼저 되돌리면 변수를 지울 때까지 새 head에 필수 리뷰 상태가 생기지 않고, 건너뛴 판정은 변수를 지워도 다시 돌지 않는다.
- **바꾸기 전에 열린 PR을 비운다.** 켤 때도 끌 때도 같고, SECURITY.md에 첫 단계로 적는다: 설정을 바꾸는 PR 말고는 초안까지 모두 병합하거나 닫고, 바꾸는 일이 끝날 때까지 새 PR을 열지 않는다. 이유: 이미 있는 head의 실행은 다시 돌지 않고, 원장의 지적과 계획 승인(G1)은 두 방식 사이에 이어지지 않는다.
- 고장처럼 급해서 비울 수 없을 때만 아래 표대로 한다. 표도 SECURITY.md에 적는다.

  | 바꾼 것                          | 열려 있던 PR | 할 일                                                                                                                                                                               |
  | -------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | 설정과 변수를 `local`로          | 초안         | 로컬 판정을 받고 `pr-ready`를 한다(`check-ready`와 `gates`가 돈다)                                                                                                                  |
  | 설정과 변수를 `local`로          | 준비됨       | `pr-ready --undo`로 초안으로 되돌리고 로컬 판정을 받은 뒤 `pr-ready`를 한다                                                                                                         |
  | 변수를 지움                      | 초안, 준비됨 | PR을 닫았다가 다시 연다(`reopened`로 `check.yml`과 `gates`가 돈다). 초안을 준비 완료로 바꾸는 것만으로는 필수 `check`가 생기지 않는다. 새 커밋을 올릴 일이 있으면 그것으로 대신한다 |
  | 설정을 `ci`로 되돌린 PR이 병합됨 | 초안, 준비됨 | 위와 같이 다시 열거나 새 커밋을 올린다. `check`가 끝나면 CI 판정이 돈다                                                                                                             |

  닫았던 PR을 바꾼 뒤에 다시 열 때도 같은 표를 따른다. 표대로 한 뒤 두 가지를 더 한다.

  - **계획 승인(G1)**: 계획이 아직 main에 없거나 계획의 해시를 바꾼 PR은, 앞 방식에서 받은 계획 승인이 새 방식에서 인정되지 않아 `plan-gate`가 막는다. 다시 열기로는 풀리지 않는다. 절차서 2절 "계획 검증"대로 되돌리는 커밋으로 계획만 남기고, 새 방식으로 계획 승인을 받은 뒤 구현을 다시 올린다.
  - **열린 지적**: 앞 원장에 열린 P0·P1이 있으면 번호와 제목을 PR 본문에 옮겨 적고, 새 방식의 첫 판정 뒤에 하나씩 해소됐는지 적는다. 새 원장은 빈 채로 시작해 그 지적을 알리지 않는다.

  어느 줄이든 필수 `check`가 새로 성공한 것을 보고 병합한다. PR을 닫으면 자동 병합 예약이 풀리므로 다시 연 뒤 새로 건다. 그 head에서 `check-ready`가 실패했으면 다시 열기로 풀리지 않으므로(2절) 고친 새 커밋을 올린다.

- 표의 이벤트를 `scripts/test/ci.test.ts`가 본다: 변수가 없을 때 초안의 `opened`·`reopened`·`synchronize`에는 이름이 `check`인 job이 돌고 `ready_for_review`에는 두 워크플로 모두 돌지 않는다. 변수가 `local`일 때 초안의 `opened`에는 돌지 않고 `ready_for_review`에는 `check-ready`만 돈다.
- 계획 승인이 이어지지 않는 것을 `scripts/test/gates.test.ts`가 본다: 설정이 `ci`이고 증거 댓글에만 계획 승인이 있는 구현 head는 `plan-gate`가 막고, CI 원장에 같은 해시의 승인이 있으면 통과한다. 설정이 `local`이고 CI 원장에만 승인이 있는 구현 head도 막는다.
- 지금 어긋나게 적힌 안내를 고친다.
  - 끄는 순서가 거꾸로인 곳: ADR-0010의 "되돌리는 법"(설정을 먼저 되돌린다), PR #342 브랜치의 SECURITY.md "로컬 판정 방식의 변수"의 끄는 순서.
  - 켜는 때가 이른 곳: `lab/local-first/README.md`의 "변수는 step5가 병합된 뒤 따로 요청한다".
  - `local` 경로가 고장 났을 때의 비상 절차(1절)도 변수를 먼저 지운다.
- 절차서 5절, SECURITY.md, `lab/local-first/README.md`, ADR-0010에 아래 문장을 그대로 한 줄 안에 넣는다. 주어는 `local` 방식이다.
  - `실제 PR로 시험하지 않았으므로 Issue #345의 시험이 끝나기 전에는 켜지 않는다`
  - 예외는 하나다: Issue #345의 시험을 위해 이 리포를 위 순서로 바꾸는 것. 이것도 네 문서에 함께 적는다. 다른 리포에는 예외가 없다.
  - 시험 결과나 금액의 실측이 있는 것처럼 적지 않는다.
- ADR-0010의 상태 줄에서 "구현 전이다"를 고친다: 구현됐고, 테스트로만 확인했다.
- 네 문서에 위 문장과 어긋나는 안내(지금 켜도 된다, 시험했다)나 켜고 끄는 순서가 다른 안내가 없는지 읽어 보고, 문서마다 본 줄 번호를 진행 로그에 적는다. 글의 뜻은 명령으로 볼 수 없기 때문이다.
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
test -e .github/workflows/check-ready.yml
test ! -e lab/local-first/pilot.ts
node -e "import('./scripts/lib/config.ts').then((m) => { if (m.loadConfig('.').ci.reviewMode !== 'ci') throw new Error('reviewMode가 ci가 아니다'); })"
grep -n 'check-ready' scripts/test/metrics-steady.test.ts
node --test scripts/test/metrics-steady.test.ts
node --test scripts/test/ci.test.ts
node --test scripts/test/gates.test.ts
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
