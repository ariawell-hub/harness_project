---
id: 20261124-slim-runner
issue: 240 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: mac-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-11-24T23:06:44+09:00 # new-task가 채운다
---

# ADR-0008 B1: 1분 미만 job을 1코어 러너(ubuntu-slim)로 옮긴다

## 목표와 수용 기준

ADR-0008에서 제작자가 묶음 "호스팅 유지"를 골랐다(순서 A6 → B2 → B1 → F2 → A4 → A5 → B3). B2의 첫 단계(`check` job을 arm64로, Issue #206, PR #207)는 2026-11-24 13:07 UTC에 병합됐다. 다음 수단 B1은 1분 미만 job을 1코어 러너(`ubuntu-slim`, 분당 $0.002. 지금의 x64 2코어는 분당 $0.006)로 옮긴다. 기준선에서 이 job들의 청구는 1697분이고, 옮기면 $6.79(28.1%, PR당 $0.170)가 준다(ADR-0008 후보표 B1).

옮길 job은 ADR-0008 B1의 13개다.

- `gates`: `evaluate`, `record`
- `judge-claude`: `plan`, `repro`, `record`, `failed`, `ci-failure`
- `judge-codex`: `plan`, `pubkey`, `store`, `repro`, `record`
- `review-trigger`: `trigger`

`review-trigger`를 뺀 12개는 main의 정의로 돈다(`pull_request_target`, `workflow_run`). 병합 전에 실제 조건으로 돌려 볼 수 없고, `ubuntu-slim`에서 깨지면 고치는 PR의 기록과 판정도 막힌다(B2에서 `selftest`를 뺀 이유와 같다). 그래서 러너를 워크플로에 바로 적지 않고 제작자가 정하는 리포 변수 `SHORT_JOB_RUNNER`로 고른다. 변수가 `ubuntu-slim`이면 `ubuntu-slim`이고, 없거나 다른 값이면 지금의 `ubuntu-latest`다. GitHub 식의 문자열 비교는 대소문자를 가리지 않으므로 `UBUNTU-SLIM`처럼 대소문자만 다른 값도 켜진다. 어느 값이든 고르는 러너 라벨은 식에 적힌 두 값(`ubuntu-slim`, `ubuntu-latest`) 가운데 하나다. 워크플로 변경을 병합해도 러너는 바뀌지 않는다. 제작자가 넣기 전 값의 기간이 끝난 뒤 변수를 켜고, 깨지면 변수를 지워 PR 없이 되돌린다.

수용 기준:

1. 위 13개 job의 `runs-on`이 `${{ vars.SHORT_JOB_RUNNER == 'ubuntu-slim' && 'ubuntu-slim' || 'ubuntu-latest' }}`이고, 다른 job의 러너는 바뀌지 않는다. 워크플로 폴더의 모든 job을 보는 구조 테스트가 단언하고, 그 테스트는 merge-base에서 단언 실패로 실패한다(`test-effect`). 비밀이 없는 job에 `vars.`가 없다는 기존 단언은 그대로 두고, 스위치 식이 든 `runs-on` 한 줄만 예외로 뺀다(빼는 범위가 그 한 줄뿐이라는 것도 테스트한다).
2. 워크플로 변경이 main에 들어간 뒤에도 변수를 켜기 전까지 13개 job은 `ubuntu-latest`에서 돈다. 새 정의로 돈 실행으로 확인한다: step0 병합 시각 뒤에 만들어진 같은 리포 PR의 `gates` 실행(`pull_request_target`은 실행을 만들 때의 main 정의로 돈다)과, `head_sha`가 병합 커밋이거나 그 뒤의 main 커밋인 두 판정 워크플로의 실행(`workflow_run`의 `head_sha`는 그때의 main 커밋이다)에서, `gates`의 `evaluate`·`record`, `judge-claude`의 `plan`·`record`, `judge-codex`의 `plan`·`pubkey`·`store`·`record`가 `ubuntu-latest`에서 성공한 실행 링크를 Issue에 남긴다. 병합 전 PR head에서 돈 실행은 옛 main 정의라 이 확인에 쓰지 않는다. 관찰 대상은 두 검증자가 모두 판정하는 PR의 head이고, 다른 PR로 마치지 못하면 step1 PR의 첫 push로 한다. 이 확인은 step1이 변수를 켜 달라고 요청하기 전에 끝낸다.
3. 설계서 10.4절의 러너 문단과 E3가 1분 미만 job이 1코어 컨테이너 러너에서 돈다는 것(비밀을 가진 기록 job과 Codex 인증 저장 job 포함), 그 범위, 스위치와 되돌리는 법을 적는다. `docs/SECURITY.md`에 제작자가 변수를 켜고 끄는 절차가 있다.
4. 변수를 켜기 전에 넣기 전의 값(B2 첫 단계 뒤, 2026-11-25~2026-11-28)을 재서 보존 기록과 기록 표의 행으로 남긴다. 그 기간의 러너별 표에 `ubuntu-24.04-arm` 행이 있고 `ubuntu-slim` 행이 없다.
5. 변수를 켠 뒤 완료 처리를 올린 최종 head에서, 그 head의 커밋 상태 `plan-gate`·`review/claude`·`review/codex`가 가리키는 세 실행이 끝나고 세 상태가 성공일 때, 그 실행에서 반드시 도는 8개 job(`gates`의 `evaluate`·`record`, `judge-claude`의 `plan`·`record`, `judge-codex`의 `plan`·`pubkey`·`store`·`record`)이 모두 job 라벨 `ubuntu-slim`, 결과 `success`여야 승인을 요청한다. 확인 명령은 step1에 있다. 조건이 있을 때만 도는 5개(`judge-claude`의 `failed`·`ci-failure`·`repro`, `judge-codex`의 `repro`, 리뷰가 제출될 때 도는 `review-trigger`)는 관찰 기간에 `ubuntu-slim`에서 돈 실행이 있으면 링크를 적고, 없으면 이름을 적어 병합 뒤 Issue에서 이어 본다. 결과는 PR 본문과 Issue에 적는다. 러너 탓으로 실패한 job이 있으면 제작자가 변수를 끄고, 승인을 요청하지 않는다. 기록 job이 상태를 쓰기 전에 실패하는 경우를 놓치지 않도록, 커밋 상태에 기대지 않고 켠 뒤에 만들어진 네 워크플로의 실행을 모두 보는 실패 감시를 승인 요청 직전과 상태가 늦을 때 돌린다(step1).

## 범위 / 비범위

범위:

- 13개 job의 `runs-on`을 스위치 식으로 바꾸는 워크플로 패치와 적용 안내(제작자가 커밋한다), 그 구조 테스트.
- 설계서 10.4절·E3와 `docs/SECURITY.md`의 문서.
- 넣기 전 값의 측정과 기록, 변수를 켠 뒤의 관찰.

비범위:

- `selftest`와 판정의 `judge` job을 arm64로 옮기는 것(B2의 나머지). 별도 Issue에서 다룬다.
- `revert` 워크플로의 job. ADR-0008 B1의 목록에 없고, `act` job은 main에 push하는 봇 토큰을 가진다.
- `check` job. B2에서 arm64로 옮겼고 1분 미만 job이 아니다.
- 넣은 뒤의 값을 재는 것. 변수를 켠 뒤 나흘이 지나 다음 수단(F2)을 넣기 전에 잰다.
- `harness-guard`에 러너 검사를 더하는 것. 지금 러너를 단언하는 것은 `check`의 구조 테스트이고, 워크플로는 보호 경로라 바꾸면 제작자 승인이 필요하다.

## 관련 파일·문서

- `lab/actions-cost/b1-slim/` (워크플로 패치와 적용 안내)
- `.github/workflows/gates.yml`, `.github/workflows/judge-claude.yml`, `.github/workflows/judge-codex.yml`, `.github/workflows/review-trigger.yml` (제작자가 커밋한다)
- `scripts/test/ci.test.ts` (러너 구조 테스트)
- `docs/harness/design.md` (10.4절, E3)
- `docs/SECURITY.md` (제작자 설정: 1분 미만 job의 러너 변수)
- `docs/harness/changes/20261124-slim-runner-s0.md`, `docs/harness/changes/20261124-slim-runner-s1.md` (변경 조각)
- `lab/actions-cost/2026-11-25_2026-11-28.jsonl`, `docs/harness/actions-cost.md` (step1: 넣기 전 값)
- 읽기만: `docs/decisions/ADR-0008-actions-cost.md`, `scripts/metrics/actions-cost.ts`, `scripts/hooks/rules.ts`, `lab/actions-cost/check-doc.ts`, `docs/harness/workflow.md`, `docs/exec-plans/completed/20261122-arm64-check/`

## step 목록

- step0 switch: 13개 job의 러너 스위치(변수가 없으면 지금 러너), 구조 테스트, 설계서·보안 문서. 병합해도 러너는 바뀌지 않는다.
- step1 slim-on: 넣기 전 값(2026-11-25~2026-11-28)을 재서 기록하고, 제작자가 변수를 켠 뒤 첫 실행들을 관찰해 기록한다.

## 진행 로그

- 2026-11-24 Issue #240을 등록하고(제작자 대화 지시: B2 첫 단계 병합 뒤 B1을 바로 시작) 계획을 썼다. 계획 검증(G1)을 받는다.
- 2026-11-24 계획을 쓰며 확인한 것:
  - `ubuntu-slim`(GitHub 문서 "GitHub-hosted runners", runner-images의 `ubuntu-slim` 목록, 2026-11-24): x64 1 CPU, 5 GB RAM, 14 GB SSD. 비공개 리포에서 쓸 수 있다. 공유 VM 위의 컨테이너에서 돌고("hypervisor level 2 isolation"), 컨테이너는 비특권 모드다. job 제한은 15분이고 넘으면 실패한다. git 2.56.1, gh 2.104.0, jq 1.7, curl, tar, openssl, coreutils, Node.js 24.22.3, npm이 있다. corepack·pnpm과 gzip은 목록에 없고, `sudo`는 문서에 없다. 다른 Node 버전의 도구 캐시는 적혀 있지 않다. 분당 $0.002(`actions_linux_slim`).
  - 13개 job이 쓰는 것: 액션은 `actions/checkout`, `actions/setup-node`(Node 22.20), `actions/create-github-app-token`이고, 명령은 `git`, `gh`, `jq`, `base64`, `node`다. `pnpm`·`sudo`·`docker`는 쓰지 않는다. `setup-node`는 이 이미지에 22.20의 캐시가 없으면 실행마다 내려받는다(가장 짧은 job도 분 단위로 올려 청구되므로 금액은 같다). 가장 긴 제한은 `repro`의 15분으로 러너의 제한과 같다.
  - `review-trigger`는 `pull_request_review`로 PR 쪽 정의로 돈다(워크플로 첫 줄의 설명). Issue #240 본문에 "13개 모두 main의 정의"라고 적은 것은 틀렸다. Issue에 바로잡는 댓글을 단다.
  - `runs-on`에는 `vars` 문맥을 쓸 수 있다(GitHub 문서 "Contexts reference"의 표: `jobs.<job_id>.runs-on`에 `github, needs, strategy, matrix, vars, inputs`). 정하지 않은 변수는 빈 문자열이다. 개인 계정 리포에서는 협업자면 리포 변수를 만들고 바꿀 수 있다(문서 "Store information in variables"). 이 리포의 L1 훅은 `gh variable set/delete`와 `gh api …/actions/variables`를 R20으로 막는다(`scripts/hooks/rules.ts`).
  - 측정 도구의 단가표에 `ubuntu-slim`(분당 $0.002)이 이미 있다(`scripts/metrics/actions-cost.ts`).
- 2026-11-24 B2 첫 단계(Issue #206)에서 넘어온 기록: PR #207의 마지막 head `42a53ab`의 `check`가 `ubuntu-24.04-arm`에서 통과했다(실행 45397198647). 코드 판정 3라운드의 F6(최종 head의 arm64 통과 근거가 검토 입력에 없다)은 반박(판정 워크플로는 head의 `check`가 성공해야 돈다, `.github/workflows/judge-codex.yml:32`)이 받아들여져 `rejected`가 됐다. 그 PR의 로컬 `check`가 한 번은 머신 부하로 `test`의 시간 제한(3600초)을 넘겨 중단됐고 다시 돌려 통과했다. 병합 뒤 main(실행 45400289877)과 그다음 PR(실행 45402159014)의 `check`도 arm64에서 통과했다. 그 PR에 커밋을 더 올리지 않으려고 B2 계획에 적지 못해 여기에 적는다.
- 2026-11-24 계획 검증 1라운드(PR #241, head `f3fea85`): `review/claude` 승인(지적 없음). `review/codex` 수정 요청(P1 3). 셋 다 받아들여 계획을 고쳤다(의사결정 로그).
  - F1(GitHub 식의 문자열 비교는 대소문자를 가리지 않아 `UBUNTU-SLIM`도 켜진다. "다른 값이면 `ubuntu-latest`"라는 설명과 어긋난다): 대소문자만 다른 값도 켜진다는 것과 값마다의 기대 결과(없음, `ubuntu-slim`, 대소문자 변형, 그 밖)를 계획과 step0(안내, 보안 문서, 설계서)에 적었다.
  - F2(step0의 확인은 병합 전 PR head의 실행이라 옛 main 정의의 고정 러너를 본 것일 수 있다): step0에 병합 뒤 관찰(작업 8)을 더했다. 병합 시각 뒤에 만들어진 `gates` 실행과 `head_sha`가 병합 커밋 이후인 판정 실행에서 8개 job이 `ubuntu-latest`로 성공한 것을 Issue에 남긴다. 판정 실행(`workflow_run`)의 `head_sha`는 그때의 main 커밋이다(PR #241의 판정 실행 45412754341의 `head_sha`가 `a06b7fd`였다).
  - F3(승인 전에 성공을 확인해야 하는 job과 미룰 수 있는 job의 구분과 종료 조건이 없다): 반드시 도는 8개와 조건이 있을 때만 도는 5개를 나누고, 최종 head의 커밋 상태가 가리키는 세 실행에서 8개가 모두 `ubuntu-slim`으로 성공했는지 보는 확인 명령을 step1에 넣었다. 그 명령이 `통과`를 내야 승인을 요청한다.
- 2026-11-24 계획 검증 2라운드(head `88c24db`): `review/claude` 승인(지적 없음). `review/codex` 수정 요청(P1 2). F1~F3은 `fixed`. 둘 다 받아들였다(의사결정 로그).
  - F4(병합 뒤 관찰의 이벤트로 step1 PR의 첫 push를 들면서 step1은 그 관찰이 있어야 시작해 서로를 기다린다. Codex 인증 job까지 도는 대상 조건이 없다): 관찰을 step1의 시작 조건에서 빼 변수 요청(step1 작업 4)의 조건으로 옮겼다. 관찰 대상은 두 검증자가 모두 판정하는 PR의 head이고, 다른 PR로 마치지 못하면 step1 PR의 첫 push로 한다. 확인 명령이 `SHA`와 러너 `L`을 받게 해 같은 명령으로 본다.
  - F5(러너가 깨져 기록 job이 상태를 쓰기 전에 실패하면 `target_url`이 없어 그 실행을 찾을 길이 없다): step1에 실패 감시 명령을 넣었다. 켠 시각 뒤에 만들어진 네 워크플로의 실행을 모두 읽어 실패한 job과 라벨을 낸다. 상태가 30분 넘게 늦을 때, 승인 요청 직전, 병합 뒤 날마다 돌린다. 오늘 14:00Z 뒤의 실행 8개로 돌려 봤고(실패 0), 실패한 실행(45365722411)에서 실패 줄이 나오는 것도 봤다.
- 2026-11-24 계획 검증 3라운드(head `321c9ab`): `review/claude` 승인(P2 1). `review/codex` 수정 요청(P1 2). F1~F5는 `fixed`. 셋 다 받아들여 실패 감시 명령을 고쳤다(step1).
  - F7(워크플로마다 최근 100개 실행만 읽어, 켠 뒤 실행이 많으면 앞의 실패가 빠진다): 켠 시각으로 거른 목록(`created>=`)을 페이지 끝까지 읽고(`--paginate`), 읽은 수가 `total_count`의 합과 같아야 한다.
  - F8(반복문 중간의 API 오류가 감춰져 일부만 센 결과가 실패 0으로 나온다): 목록·job 조회가 하나라도 실패하면 표시 파일이 남아 명령이 실패로 끝난다. 그때는 승인을 요청하지 않고 다시 돌린다. 없는 실행 번호를 섞어 실패로 끝나는 것을 봤다.
  - claude P2(러너를 받지 못해 대기 중인 job은 `conclusion`이 없어 놓친다): 만들어진 지 30분이 지나도 끝나지 않은 job도 낸다. gh의 jq에서 `now`·`fromdateiso8601`이 되는 것을 봤다. 고친 명령을 오늘 14:00Z 뒤 실행 13개로 돌려 수가 `total_count` 합(13)과 같고 실패 0인 것을 봤다.
- 2026-11-24 계획 검증 4라운드(head `acd9abb`): `review/claude` 승인(지적 없음). `review/codex` 수정 요청(P1 1). F1~F8은 `fixed`.
  - F9(페이지를 읽는 사이 새 실행이 생기면 앞 페이지의 실행을 다음 페이지에서 다시 읽고 하나를 빠뜨려도 줄 수가 전체 수와 맞을 수 있다): 받아들였다. 감시를 시작할 때 끝 시각 `END`를 정해 목록과 전체 수를 같은 구간(`created=ON..END`)으로 읽고, 워크플로마다 줄 수·중복을 뺀 수·`total_count`가 모두 같아야 한다. 계획에 적힌 명령을 그대로 뽑아 오늘 14:00Z 뒤 실행 16개로 돌려 통과(실패 0)하는 것과, 중복이 든 목록이 실패로 표시되는 것을 봤다.
- 2026-11-24 계획 검증 5라운드(head `8858976`): `review/claude` 승인(지적 없음). `review/codex` 수정 요청(P1 1). F9는 `fixed`.
  - F10(`created` 조건의 실행 목록은 1000건까지만 읽혀, 감시 구간에 한 워크플로가 1000번 넘게 돌면 잘린 목록과 전체 수가 모두 1000이라 통과할 수 있다. 매번 `ON`부터 읽으면 다시 돌려도 풀리지 않는다): 받아들였다. 구간의 `total_count`가 1000 이상이면 실패로 끝나게 했다(측정 도구 `scripts/metrics/actions-source.ts`의 `RUNS_LIMIT`과 같은 기준). 감시마다 `ON`부터 읽지 않고 앞 감시의 `END`에서 1시간을 뺀 시각부터 이어 읽어 구간을 짧게 두고, 상한에 닿으면 구간을 둘로 나눠 돌린다. 감시한 구간을 PR 본문·Issue에 남겨 `ON`부터 빈틈없이 덮였을 때만 승인을 요청한다. 고친 명령을 오늘 14:00Z 뒤 실행 19개로 돌려 통과했고, 전체 수가 1000일 때와 빈 값일 때 실패로 표시되는 것을 봤다(빈 값의 `test -lt`는 셸마다 결과가 달라 `test -n`을 앞에 뒀다).
- 2026-11-24 계획 검증 6라운드(head `9c49f12`): `review/claude` 승인(지적 없음). `review/codex` 수정 요청(P1 1). F10은 `fixed`.
  - F11(감시 구간을 생성 시각으로 옮기므로, 감시 때 아직 끝나지 않은 실행의 뒤 job이 나중에 실패하면 다시 읽지 않는다. 예: `judge`가 도는 동안 아직 돌지 않은 `repro`): 받아들였다. 실행 목록에서 상태와 생성 시각도 읽고, 끝나지 않은 실행이 있으면 다음 감시의 `FROM`을 그 가운데 가장 이른 생성 시각으로 둔다(1시간 겹침 대신). 승인은 마지막 감시의 `다음 FROM`이 최종 head의 세 실행의 생성 시각보다 뒤일 때만 요청한다. 고친 명령을 실행 22개로 돌려 통과했고, 끝나지 않은 실행이 섞인 목록에서 `다음 FROM`이 그 가운데 가장 이른 생성 시각으로 나오는 것을 봤다.
- 2026-11-24 계획 검증 7라운드(head `6587163`): `review/claude` 승인(지적 없음). `review/codex` 수정 요청(새 지적 없음, F11을 `open`으로 둠. F10은 `fixed`).
  - F11 남은 부분(상한 때문에 구간을 나눠 돌리면 뒤 구간의 `다음 FROM`만으로 넘어가 앞 구간의 끝나지 않은 실행을 다시 읽지 않는다): 받아들였다. 나눠 돌린 감시의 `다음 FROM`은 시간 순으로 끝나지 않은 실행이 있는 첫 구간의 것으로, 없으면 마지막 구간의 `END`로 합치고, 승인 조건도 그 값으로 본다. 단순히 가장 이른 값을 고르면 앞 구간에 끝나지 않은 실행이 없을 때 가운데 시각이 뽑혀 이미 끝난 구간을 다시 읽으므로 그렇게 하지 않는다.
- 2026-11-24 계획 검증 8라운드(head `f60488e`): 두 검증자 승인(지적 없음). F11은 `fixed`, F6(claude P2, 멈춘 job)은 `deferred`(내용은 3라운드에 반영했다). 계획 승인 해시 `6e8162d49f30`.
- 2026-11-25 step0을 시작했다. 구조 테스트(러너 표, 스위치 식 테스트)를 먼저 써서 지금 워크플로에서 `ci.test.ts` 38개 가운데 2개(새 테스트 둘)가 단언 실패로 실패하는 것을 봤다. 로컬에서 네 워크플로의 13줄을 스위치 식으로 바꾸자 같은 파일의 기존 구조 테스트 6개가 실패했다: 비밀이 없는 job(gates `evaluate` 두 테스트, `review-trigger.yml` 전체, `judge-claude`의 `plan`·`failed`, 두 판정의 `repro`)에 `vars.`가 없기를 단언한다. 승인된 step0의 작업에는 이 단언을 고치는 일이 없어, 구현을 멈추고 예외를 두는 방법(스위치 줄 하나만 빼고 본다)을 step0 작업 3에 더해 계획만 담은 head로 다시 계획 검증을 받는다. 테스트와 워크플로의 작업 중 변경은 패치로 빼 두고 작업 트리를 되돌렸다(`git stash`는 쓰지 않는다).
- 2026-11-25 올리기 전에 예외 방법이 되는지 로컬에서 확인했다: 스위치 상수와 도우미(`withoutSwitch`, 스위치 줄 하나만 뺀다)를 gates 불변식 앞에 두고 6곳의 검사 글에만 적용했다(정규식은 그대로). 도우미가 다른 `vars.` 줄(들여쓰기·주석·러너·변수 이름이 다른 줄, 값을 그대로 쓰는 줄, 단계의 환경 변수)을 남기는 테스트를 더했다. 지금 워크플로에서 `ci.test.ts` 39개 가운데 2개(러너 표, 스위치 식)가 단언 실패로 실패하고, 13줄을 바꾼 트리에서 39개가 모두 통과하고 전체 테스트 1338개가 통과했다.
- 2026-11-25 고친 계획으로 다시 받은 계획 검증(head `fddac68`): 두 검증자 승인(지적 없음). 계획 승인 해시 `c46a370665e3`.
- 2026-11-25 step0의 워크플로·구조 테스트 밖의 것을 올렸다: 워크플로 패치(`lab/actions-cost/b1-slim/workflows.patch`, 네 파일 13줄. 위 확인을 한 트리의 diff), 구조 테스트 초안(`lab/actions-cost/b1-slim/tests.patch`, `ci.test.ts`의 diff), 적용 안내(`README.md`), 설계서 10.4절·E3, `docs/SECURITY.md`의 "1분 미만 job의 러너 변수 (제작자)", 변경 조각. 판정을 받은 뒤 이 push의 head를 기준 커밋으로 Issue #240에 워크플로 커밋을 요청한다.
- 2026-11-25 step0 코드 판정(head `559d902`): `review/claude` 승인(지적 없음), `review/codex` 승인(P2 1), `review-ledger` 차단 지적 없음, `harness-guard` 통과(보호 경로 변경 3개, 자체 테스트 10). codex P2 F12(`docs/SECURITY.md`의 새 절에 설계서 10.4절로 가는 링크가 없다)는 받아들여 마지막 push에서 링크를 더했다. Issue #240에 제작자 작업(1/2)을 요청했다.
- 2026-11-25 제작자가 GitHub 웹에서 네 워크플로를 파일마다 한 커밋으로 올렸다(`afd354c`, `8997c74`, `bbf91ad`, `62cfef6`, 01:33~01:34Z). 봇 커밋 전에 받은 트리를 기준 커밋 `559d902`에 `workflows.patch`를 적용한 트리와 견줘 같았다(`b3d751b`). 이어서 `tests.patch`를 `scripts/test/ci.test.ts`에 적용하고 그 파일을 지웠다.
- 2026-11-26 PR #241(step0)이 병합됐다(04:14:37Z, `24a1428`). 병합 뒤 관찰(step0 작업 8, 수용 기준 2): 병합 뒤에 만들어진 실행에서 반드시 도는 8개 job이 모두 `ubuntu-latest`로 성공했다. `gates` 45755477827(04:29:02Z, PR head `2a67e1d`)의 `evaluate`·`record`, `judge-claude` 45755489187(04:29:08Z, `head_sha` `24a1428`)의 `plan`·`record`, `judge-codex` 45755344897(04:27:43Z, `head_sha` `24a1428`)의 `plan`·`pubkey`·`store`·`record`. Issue #240에 남겼다(04:35Z).
- 2026-11-29 step1을 시작했다(00:19Z). 시작 조건을 확인했다: step0 병합, 2026-11-29 00:00Z가 지남, 변수가 없음(측정 기간과 00:19Z까지의 job 라벨에 `ubuntu-slim`이 없다).
- 2026-11-29 넣기 전 값을 쟀다(00:21:45Z~00:35:01Z, 작업 1의 명령). 재기 직전 그 기간에 만들어진 실행 가운데 `in_progress`·`queued`·`waiting`·`requested`·`pending`이 모두 0개였다. 실행 1004건(head 찾기용으로 기간 전에 만들어진 177건 포함), 청구 3036분, 금액 $17.30, PR 22개, PR head 163개. 기록 칸: 3036, 138.0, $0.786, 17.7, $129.74. 러너별: `ubuntu-latest` 2118분, `ubuntu-24.04-arm` 918분, `ubuntu-slim` 없음.
- 2026-11-29 판단 시점 1(A6 행과 견줌): PR head 하나당 청구 분(17.6 → 17.7)과 PR 하나당 금액($0.746 → $0.786)이 모두 줄지 않아, 문서의 "효과가 없을 때"에 해당한다. job 단위로 보면 B2는 효과가 있었다.
  - `check` job 하나당 금액: $0.0331(5.51분, x64) → $0.0255(5.10분, arm64). 23% 줄었다.
  - 금액을 PR head 수로 나눈 값(요약 표의 금액 ÷ PR head): $38.79 ÷ 345 = $0.112 → $17.30 ÷ 163 = $0.106. 5.6% 줄었다. head가 있는 실행만 세면 $0.106 → $0.101(4.8%)이다.
  - 두 판단 값이 오른 까닭: PR 하나당 head 수가 늘었고(6.6 → 7.4), `check` 밖 job의 head 하나당 분이 늘었다(12.7 → 13.0. 다시 실행한 시도의 분이 17 → 50). 청구 분은 러너 단가가 내려간 것을 세지 못한다.
  - 이 기간의 `check` 180개는 모두 arm64에서 돌았다(x64 0분). 단가를 모르는 러너의 분은 없다.
  - 되돌리는 것은 비용·워크플로 결정이라 제작자에게 물었다(반드시 묻는 것: 비용 결정). 답 받음(제작자, 대화 2026-11-29): B2를 유지하고, 판단 기준에 "PR head 하나당 금액"을 더하는 후속 Issue를 연다. → Issue #269를 등록했다.
- 2026-11-29 F2(PR #248)가 측정 기간 안(2026-11-28 13:03:44Z)에 병합됐다. 다른 대화 세션이 그 PR을 갱신하고 승인을 요청해(12:03Z) 제작자가 승인했다(12:35Z). 그 뒤 기간 안의 `selftest` job 6개(실행 46155549215·46163335824·46164739615·46164803105·46167071322·46167963819)는 나란히 도는 실행기로 38~41초 돌아 각 1분이었다. 예전 실행기였다면 대개 2분이라, 섞인 몫은 많아야 6분($0.04)이고 판단을 바꾸지 않는다. 기록 표의 판단 칸에 적었다.
- 2026-11-29 코드 판정 1라운드(head `13bd005`): `review/claude`는 승인(지적 없음), `review/codex`는 수정 요청(P1 1)이었다. F1(문서 검사와 그 테스트의 실행 결과가 검토 입력에 없다)은 받아들여 "검증 방법과 결과"에 AC 결과를 적었다. 2라운드(head `5ad28bd`): 두 검증자 승인(지적 없음), F1 `fixed`, `review-ledger` 차단 지적 없음. `plan-gate`는 완료 처리 전이라 두 번 모두 실패였다(step1이 pending이고 계획이 completed/에 없다).
- 2026-11-29 Issue #240에 변수를 켜 달라고 요청했다(01:43Z). 제작자가 `SHORT_JOB_RUNNER=ubuntu-slim`을 만들었다고 알렸다(02:24Z = 11:24 KST, 댓글은 02:24:45Z).
  - `ON`은 2026-11-29T02:24:00Z로 둔다. 알린 시각이 분까지라, 그 분의 처음으로 잡아 감시 구간이 켠 때를 놓치지 않게 한다.
  - 02:28Z까지 켠 뒤 만들어진 실행은 없었다. 이 완료 처리 push의 head가 최종 head이고, 그 실행이 1코어 러너의 첫 실행이 된다.
  - 넣은 뒤 값의 기간은 그 뒤 첫 UTC 자정부터 나흘(2026-11-30~2026-12-03)이다. 재는 것은 이 계획 밖이다(비범위).
- 2026-11-29 완료 처리 head `269b697`(1코어 러너의 첫 실행): 두 검증자 승인(codex P2 1), `plan-gate` 통과, `review-ledger` 차단 지적 없음.
  - 확인 명령(step1 작업 5, `L=ubuntu-slim`): `통과`.
  - 세 실행: `gates` 46216382864(02:33:51Z, `evaluate` 28초·`record` 22초), `judge-claude` 46216829839(02:39:38Z, `plan` 28초·`record` 44초), `judge-codex` 46216829823(02:39:38Z, `plan` 22초·`pubkey` 8초·`store` 6초·`record` 22초). 필수 8개가 모두 `ubuntu-slim`·`success`였다.
  - 미룰 수 있는 5개: 두 판정의 `repro`와 `judge-claude`의 `failed`·`ci-failure`는 라벨이 `ubuntu-slim`이고 skipped였다. `review-trigger`는 돌지 않았다.
  - 실패 감시: `2026-11-29T02:24:00Z..2026-11-29T02:44:38Z 실행 3개(끝나지 않은 실행 0개), 실패하거나 30분 넘게 끝나지 않은 job 0개, 다음 FROM 2026-11-29T02:44:38Z`.
  - codex P2 F2(변경 조각이 조건이 있을 때만 도는 5개까지 관찰한 것처럼 읽힌다)는 받아들였다. 변경 조각에 관찰 대상과 실제로 본 것을 나눠 적었다. 이 커밋이 새 최종 head라, 확인 명령과 실패 감시를 다시 돌린 뒤 승인을 요청한다.

## 의사결정 로그

- 결정: 러너를 리포 변수 `SHORT_JOB_RUNNER`로 고르는 스위치로 바꾼다. 워크플로 변경을 병합하는 것과 러너를 옮기는 것을 나눈다. / 이유: 12개 job이 main의 정의로 돌아 병합 전에 실제 조건으로 확인할 수 없다. `runs-on`을 바로 바꾸면 깨졌을 때 되돌리는 PR의 기록·판정도 같은 job이라 막히고 제작자가 보호 설정을 손봐야 한다. 스위치면 제작자가 변수를 지워 PR 없이 바로 되돌린다. 옮기는 시각도 측정 기간에 맞춰 고를 수 있다. / 대안: `runs-on`을 바로 바꾼다(되돌리기가 막힐 수 있다). PR 쪽 정의로 도는 임시 시험 워크플로로 도구가 있는지 먼저 본다(비밀·environment 단계는 돌려 볼 수 없고, 제작자의 워크플로 커밋이 두 번 더 든다).
- 결정: 변수의 값을 러너 이름으로 그대로 쓰지 않고, 워크플로 식이 두 GitHub 호스팅 러너(`ubuntu-slim`, `ubuntu-latest`) 가운데 하나만 고르게 한다. / 이유: 개인 계정 리포에서는 협업자면 리포 변수를 바꿀 수 있다. 값을 그대로 쓰면 리뷰를 거치지 않은 변수 하나로 비밀을 가진 job의 러너를 아무 라벨로 바꿀 수 있다(예: `self-hosted`. 설계서 10.4절이 금지한다). 두 값으로 묶으면 변수가 바뀌어도 ADR-0008에서 받아들인 두 격리 수준 사이를 오갈 뿐이다. 봇의 변수 변경은 L1 훅이 R20으로 막는다. / 대안: `runs-on: ${{ vars.SHORT_JOB_RUNNER || 'ubuntu-latest' }}`(값 그대로).
- 결정: 변수가 없거나 다른 값이면 `ubuntu-latest`다. / 이유: 변수를 지우거나 잘못 적어도 지금과 같은 VM 러너로 돈다. 병합만으로는 아무것도 바뀌지 않는다. / 대안: 기본을 `ubuntu-slim`으로(병합이 곧 전환이라 스위치의 뜻이 약하다).
- 결정: 대소문자만 다른 값(`UBUNTU-SLIM` 등)도 켜지는 것을 그대로 두고, 계획·안내·보안 문서·설계서에 기대 결과를 적는다(계획 검증 1라운드 F1). / 이유: GitHub 식의 `==`는 문자열의 대소문자를 가리지 않고, 대소문자를 가리는 비교 함수가 없다(`contains`·`startsWith`도 가리지 않는다). 대소문자가 달라도 고르는 라벨은 식에 적힌 소문자 `ubuntu-slim`이라 두 러너로 묶는다는 목적은 그대로다. / 대안: 정확한 철자만 받는 꼴을 찾는다(식만으로는 없다).
- 결정: 승인 전에 성공을 확인해야 하는 job은 최종 head에서 반드시 도는 8개이고, 조건이 있을 때만 도는 5개는 병합 뒤로 미룰 수 있다(계획 검증 1라운드 F3). / 이유: 8개는 `check`가 성공한 head마다 돈다(`gates`의 두 job, 판정 워크플로의 `plan`·`record`, Codex의 `pubkey`·`store`). 5개 가운데 `failed`는 판정 job이 실패했을 때, `ci-failure`는 `check`가 실패했을 때, `repro`는 재현 테스트가 붙은 지적이 있을 때, `review-trigger`는 리뷰가 제출될 때(봇은 리뷰를 제출하지 않는다, R20) 돈다. 일부러 실패를 만들어 돌리지 않는다. 최종 head의 실행은 그 head의 커밋 상태가 가리키는 실행으로 집는다(판정 워크플로 실행의 `head_sha`는 PR head가 아니라 main 커밋이라 커밋으로 찾을 수 없다). / 대안: 13개 모두 승인 전에 확인한다(5개는 일부러 실패나 지적을 만들어야 돈다).
- 결정: 기본 러너 확인(수용 기준 2)은 step0 병합 뒤 새 정의로 만들어진 실행으로 한다(계획 검증 1라운드 F2). / 이유: 병합 전 PR head에서 도는 `gates`·판정 워크플로는 그때의 main 정의(고정 러너)로 돌아 스위치를 확인하지 못한다. 병합 자체는 `gates`를 돌리지 않으므로 그 뒤 같은 리포 PR의 이벤트를 기다린다. / 대안: 병합 전 PR head의 실행으로 확인한다(옛 정의다).
- 결정: 병합 뒤 관찰은 step1의 시작 조건이 아니라 변수 요청의 조건이고, 다른 PR로 마치지 못하면 step1 PR의 첫 push로 한다(계획 검증 2라운드 F4). / 이유: 관찰에 쓸 이벤트로 step1 PR의 첫 push를 들면서 그 관찰을 step1의 시작 조건으로 두면 다른 PR의 이벤트가 없을 때 서로를 기다린다. Codex의 `pubkey`·`store`까지 돌려면 두 검증자가 모두 판정하는 PR이어야 하고(위험도 높음 또는 보호 경로. 절차서 5절), step1 PR이 그렇다(계획 `risk: high`, `docs/harness/actions-cost.md`). / 대안: 관찰용 PR을 따로 연다(같은 일을 하는 PR이 하나 더 생긴다).
- 결정: 켠 뒤의 실패는 커밋 상태가 아니라 켠 시각 뒤에 만들어진 네 워크플로의 모든 실행에서 찾는다(계획 검증 2라운드 F5). / 이유: 러너가 깨지면 기록 job이 상태를 쓰기 전에 실패해 `target_url`이 생기지 않고, 판정 실행에는 PR을 가리키는 필드가 없다(PR #241의 판정 실행 45412754341: `pull_requests` 비어 있음, `head_branch` `main`). PR head는 `plan` job의 로그에만 나오는데, 러너 문제는 그 앞 단계(Node 내려받기)에서 날 수 있다. 러너 문제는 PR과 무관하게 같이 드러나므로 모든 실행을 본다. / 대안: 이 PR의 `check` 실행이 끝난 시각과 판정 실행이 만들어진 시각을 맞춰 찾는다(동시에 도는 다른 PR과 섞인다).
- 결정: 비밀이 없는 job에 `vars.`가 없다는 기존 구조 테스트(6곳)는 그대로 두고, 스위치 식이 든 `runs-on` 한 줄만 검사할 글에서 뺀다(2026-11-25, step0을 구현하며 찾았다). / 이유: 이 금지는 협업자가 바꿀 수 있는 리포 변수를 판정·재현·트리거 job의 단계가 읽지 못하게 한다. 스위치의 변수는 GitHub이 러너를 고를 때만 읽어(`runs-on`의 문맥) job의 단계·환경 변수로 넘어가지 않고, 식이 두 러너 가운데 하나로만 바꾼다. 한 줄을 글자 그대로 일치시켜 빼고 빼는 범위를 테스트하므로 다른 `vars.` 사용은 계속 막힌다. / 대안: `vars` 없이 스위치를 만든다(리포 파일로 고르면 그 파일을 읽는 job이 같은 러너에서 깨질 때 되돌리기가 막히고, 개인 계정 리포에는 리포 사용자 지정 속성이 없다). 6곳의 정규식에서 `vars.`를 지운다(다른 `vars.` 사용까지 풀린다).
- 결정: 비밀을 가진 job(`recorder`의 기록 job 셋과 `ci-failure`, `codex-auth-store`의 `pubkey`·`store`)도 옮긴다. / 이유: 제작자가 묶음 "호스팅 유지"를 고를 때 잃는 보장에 "1분 미만 job이 VM이 아니라 컨테이너에서 돈다. 비밀을 가진 기록 job 포함"이 있었고, 그 묶음의 금액은 이 job들을 옮긴다고 셌다(옮기지 않으면 예산을 넘는다고 적었다). / 대안: 비밀이 없는 job(795분)만 옮긴다($3.18).
- 결정: `review-trigger`도 같은 스위치로 옮긴다. / 이유: ADR-0008 B1의 목록에 있고, 13개를 한 변수로 켜고 꺼야 효과를 한 번에 잴 수 있다. PR 쪽 정의로 돌지만 비밀·체크아웃이 없는 `echo` 한 줄이다. / 대안: `runs-on: ubuntu-slim`으로 바로 바꾼다(스위치와 따로 움직여 측정이 섞인다).
- 결정: 넣기 전 값은 2026-11-25~2026-11-28이고, 변수는 그 기간이 끝나고 잰 뒤에 켠다(step1). / 이유: B2 첫 단계가 2026-11-24 13:07 UTC에 병합됐고 `actions-cost`는 날짜(UTC) 단위로 읽으므로 그 뒤 첫 UTC 자정부터 나흘이다. 기준선과 A6 행과 길이가 같다. 이 기간이 B2 첫 단계를 넣은 뒤의 값이기도 하다. 그 기간에 `origin/main`을 병합하지 않은 PR의 `check`는 x64로 돈다(PR 쪽 정의). / 대안: B2 뒤의 값을 따로 재는 PR을 둔다(측정이 같은 기간이라 두 번 잴 까닭이 없다).
- 결정: step을 둘로 나눈다. step0은 스위치와 문서(병합해도 바뀌지 않는다), step1은 측정·켜기·관찰이다. / 이유: step0은 2026-11-29를 기다리지 않고 병합할 수 있다. 측정이 끝나야 켤 수 있으므로 측정과 켜기를 한 PR에 둔다. / 대안: 한 PR에 모두 넣는다(2026-11-29까지 열려 있고, 측정 전에는 제작자의 워크플로 커밋을 받을 수 없다).
- 결정: B2(`check` job을 arm64로)를 되돌리지 않는다(제작자 결정, 대화 2026-11-29). 기록 표의 B2 행은 지금 칸 그대로 기록하고, 판단 칸에 금액 기준의 근거를 적는다. / 이유: 두 판단 값이 줄지 않은 것은 PR 하나당 head 수가 늘고 분이 러너 단가를 세지 못해서다. `check` job 하나당 금액이 23%, 금액을 PR head 수로 나눈 값이 5.6% 줄었다. A6 행도 한 값이 올랐을 때 head 하나의 분을 줄인 수단이라 되돌리지 않았다. / 대안: 문서 규칙대로 되돌린다(check를 x64로 되돌리는 워크플로 커밋이 들고, B1 변수는 다시 잰 뒤로 나흘 넘게 미뤄진다).

## 발견 사항

- Issue #240 본문의 "13개 모두 main의 정의로 돈다"는 틀렸다(`review-trigger`는 PR 쪽 정의). → 처리: #240(2026-11-24 바로잡는 댓글)
- `ubuntu-slim` 이미지 목록에 gzip이 없다. `actions/setup-node`는 Node를 `.tar.gz`로 받아 풀 수 있다. 실제로 도는지는 step1에서 변수를 켠 뒤 첫 실행으로 본다. → 처리: [step1](step1.md)(작업 5의 확인 명령과 수용 기준 5의 관찰)
- 판단 값 "PR head 하나당 청구 분"은 분만 세어, 같은 job을 더 싼 러너로 옮기는 수단(B2, B1)의 효과를 잡지 못한다. "PR 하나당 금액"은 PR 하나당 head 수에 따라 오르내린다. B1의 넣은 뒤 값을 잴 때도 같다. → 처리: #269
- F2(PR #248)가 넣기 전 값의 기간 안(2026-11-28 13:03Z)에 병합됐다. 비범위의 "넣은 뒤의 값은 다음 수단(F2)을 넣기 전에 잰다"는 지킬 수 없게 됐다. B1의 넣은 뒤 값에는 F2가 기간 전체에 들어 있으므로, 잴 때 13개 job의 분·금액을 job별 표로 따로 견주고 `selftest`의 차이를 판단 칸에 적는다. → 처리: #240

## 열린 질문

없음. 제작자에게 요청할 것(step0의 워크플로 커밋과 head 승인, step1의 변수 켜기와 head 승인)은 각 step의 순서에 있다.

## 검증 방법과 결과

- step0의 AC: 구조 테스트, 패치와 워크플로 트리의 일치, 패치 밖 변경 없음, 스위치 식이 13줄뿐인지, 설계서·보안 문서, 변경 조각, `check`.
- step0 병합 뒤: 새 정의로 만들어진 실행에서 8개 job이 `ubuntu-latest`로 성공한 것을 보고 Issue에 남긴다(수용 기준 2, step0 작업 8).
- step1의 AC: 보존 기록과 기록 표의 행, 러너별 표, 문서 검사, 변경 조각, `check`.
  - 결과(2026-11-29, 커밋 `13bd005`. `git fetch origin` 뒤 `origin/main`은 `f8055e7`로 이 브랜치의 조상이다): 블록 전체가 종료 코드 0으로 통과했다.
    - 보존 기록 머리 줄의 기간이 2026-11-25~2026-11-28이고, 앞의 보존 기록 둘은 그대로다.
    - 기록 표의 B2 행이 하나이고, 그 여섯 칸이 `--from` 출력의 기록 칸과 같다. 러너별 표에 `ubuntu-24.04-arm`이 있고 `ubuntu-slim`이 없다.
    - `node lab/actions-cost/check-doc.ts`: `check-doc: 통과`. `node --test lab/actions-cost/test/check-doc.test.ts`: tests 89, pass 89, fail 0.
    - 변경 조각에 `#240`이 있고, CHANGELOG는 그대로다.
    - `check`: 통과(fmt, lint, test 240.1초, test-effect, doc-lint, bypass-scan, secret-scan). doc-lint의 R8 경고 7건은 이 PR이 바꾸지 않은 ADR·문서의 것이다.
  - 이 결과를 적은 커밋은 계획의 이 절만 바꾸고, push 직전에 같은 블록을 다시 돌려 통과했다(코드 판정 1라운드 F1).
- step1에서 변수를 켠 뒤: 최종 head의 확인 명령(step1 작업 5)이 `통과`를 내는지, 미룬 5개 job의 관찰을 PR 본문과 Issue에 적는다(수용 기준 5).

## 다음 할 일

- 최종 head(완료 처리 push)의 세 실행이 끝나면 step1 작업 5의 확인 명령과 실패 감시(첫 `FROM`은 `2026-11-29T02:24:00Z`)를 돌린다. `통과`이고 감시가 `ON`부터 빈틈없으면, PR 본문과 Issue #240에 적고 `pr-ready`로 승인을 요청한다.
- 병합 뒤 미룬 5개 job을 Issue #240에서 날마다 이어 본다(step1 작업 5의 "언제 돌리나" (3)).
- 선점은 `claim-heartbeat --issue 240`으로 유지한다(24시간마다 만료).
