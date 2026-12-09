---
id: 20261129-update-turn
issue: 276 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: mac-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-11-29T19:00:47+09:00 # new-task가 채운다
---

# ADR-0008 F3: 뒤처진 PR의 갱신을 승인 뒤로 미루고, 갱신과 병합을 한 번에 한 PR씩 해 경합 갱신을 줄인다

## 목표와 수용 기준

main 병합 갱신 head가 B2 기간(2026-11-25~28) PR head 금액의 34%($5.41, head 43개)였다. 그 가운데 PR마다 병합 직전 한 번을 뺀 24개는 다시 뒤처져 생긴 갱신이었다(Issue #273). 제작자가 2026-11-29에 이를 줄이는 수단(ADR-0008 F3)을 골랐다(Issue #276).

설계 전에 갱신 시각을 첫 제작자 승인 시각과 견줬다. B2 기간 갱신 43개 가운데 29개가 승인 전에 있었다. 위험도 높음 PR이 승인을 기다리는 동안 뒤처질 때마다 갱신했기 때문이다.

- `classifyPr`(`scripts/runner/pr-state.ts`)는 뒤처짐을 승인 대기보다 먼저 본다.
- `pr-ready`는 승인 요청 전에 main 최신을 요구한다.
- #250 뒤로는 main 병합만 더한 갱신에서 제작자 승인이 유지된다. 그래서 승인 전에 갱신할 까닭이 없다.

잠금만으로는 이 갱신이 줄지 않는다. 그래서 두 가지를 함께 넣는다.

수용 기준:

1. 위험도 높음 PR이 제작자 승인을 기다리는 동안(`risk-gate`가 failure)에는 뒤처져도 갱신하지 않는다.
   - `classifyPr`는 `approval`을 낸다. `risk-gate`가 success인 PR이 뒤처지면 `behind`를 낸다.
   - 충돌(DIRTY)은 지금처럼 `conflict`로 바로 푼다.
2. `pr-ready`는 PR이 main에 뒤처진 것을 막지 않는다. PR이 main과 충돌하면(`mergeStateStatus`가 DIRTY) 거부한다.
   - 다른 조건(완료 처리, 깨끗한 worktree, push 완료)은 그대로다.
3. 갱신 차례 잠금: 원격 브랜치 `update-turn` 하나가 갱신 차례다. 브랜치는 지우지 않고 커밋을 이어 쌓는다.
   - 끝 커밋의 메시지가 `turn #<PR> by <작업자> at <ISO 시각>`이면 그 PR이 차례를 쥐었고, `free by <작업자> at <ISO 시각>`이면 비었다. 브랜치가 없어도 비었다.
   - 잡기, 풀기, 낡은 차례 넘겨받기는 모두 "읽은 끝 커밋의 자식 커밋을 force 없이 push"다. 그 사이 다른 작업자가 끝을 바꿨으면 fast-forward가 아니라 거부된다. 그래서 읽은 끝이 그대로일 때만 바뀐다(비교 후 교체). 브랜치가 없을 때의 잡기는 부모 없는 커밋을 새로 만드는 push이고, 둘이 함께 만들면 하나만 성공한다.
   - 뒤처진 PR(충돌이 아닌 것)은 차례를 잡은 뒤에만 갱신한다.
   - 다른 열린 PR이 낡지 않은 차례를 쥐고 있으면, runner와 `start`는 그 PR을 갱신 할 일로 고르지 않는다.
4. 차례 풀기와 낡은 차례
   - 풀기는 끝 커밋이 자기 PR의 `turn`일 때만 `free` 커밋을 이어 붙인다. 거부되면(그 사이 바뀌었다) 아무것도 하지 않는다.
   - 차례를 쥔 PR이 병합되거나 닫히면 푼다(`start`와 runner의 정리).
   - 차례를 쥔 PR이 더 갱신할 상태가 아니면 푼다. 갱신할 상태는 `behind`, `wait-ci`, `ready`다. 그 밖은 `fix`, `review`, `conflict`, `approval`, `infra-error`, `closed`다. runner는 할 일을 고르기 전에 자기 PR을 이렇게 정리한다. 할 일을 만들지 않는 상태(승인 요청 표시가 있는 `approval`, 기다리는 `infra-error`)도 정리한다.
   - 낡은 차례: 쥔 지 `limits.updateTurnMin`(기본 90분)이 지났거나, 쥔 PR이 열려 있지 않거나, 메시지를 읽지 못한다. 낡은 차례는 누구든 그 끝의 자식 `turn` 커밋으로 넘겨받는다.
   - force push, `--force-with-lease`, 브랜치 지우기는 쓰지 않는다.
5. 대화 세션의 길: worktree 안에서 `node scripts/harness.ts update-turn`을 실행한다.
   - 그 PR의 분류(`classifyPr`)가 `behind`일 때만 차례를 잡는다. 그 밖(승인 대기 포함)이면 이유를 알리고 원격을 바꾸지 않은 채 종료 코드 1이다.
   - 잡았거나 이미 쥐었으면 종료 코드 0이다. 다른 PR이 쥐고 있으면 그 PR, 쥔 시각, 낡은 차례가 되는 시각을 알리고 종료 코드 1이다.
   - `--release`는 자기 차례를 풀고, `--status`는 원격을 바꾸지 않고 읽기만 한다.
   - `pr-state`는 지금 차례(비었음 또는 PR 번호·작업자·시각, 낡음)를 한 줄로 낸다. 이 PR이 차례를 쥐었는데 갱신할 상태가 아니면 `update-turn --release`를 안내한다.
6. 문서
   - 설계서 4.5절의 갱신 조건과 10.3절의 갱신 절차를 고친다.
   - 절차서 5절의 "언제 갱신하나", "승인 요청 전 조건", 갱신 명령 순서를 고친다.
   - `AGENTS.md` 작업 루프의 `pr-ready` 조건("main 병합")을 고친다.
   - 변경 조각을 step마다 남긴다.
7. 효과를 보는 값: head 수를 줄이는 수단이라 "PR 하나당 금액"이다(기준선 문서의 판단 시점 1). main 병합 갱신 head 수와 PR마다의 갱신 수도 함께 본다. 넣기 전 값은 B1의 넣은 뒤 값(2026-11-30~12-03)이다.

## 범위 / 비범위

- 범위: 위 수용 기준. step0은 승인 뒤 갱신과 `pr-ready` 조건, step1은 갱신 차례 잠금이다.
- 비범위
  - "main 최신이어야 병합"을 끄는 것(ADR-0008 F5, 고르지 않았다).
  - 병합 큐(개인 계정의 비공개 리포에서 쓸 수 있는지 확인하지 못했다).
  - 충돌한 PR의 갱신 시점. 지금처럼 바로 푼다.
  - 자동 병합 켜기, 승인 결속 규칙(F4, Issue #277).
  - 대화 세션이 차례 없이 main을 병합해 push하는 것을 훅으로 막는 것. 절차와 `start`의 안내로 다룬다.
  - ADR-0008 F3 행의 기록. 넣고 잰 값과 함께 따로 적는다.
- 병합 시점: B1의 넣은 뒤 값(2026-11-30~12-03)에 섞이지 않게, 판정까지 받은 뒤 초안으로 둔다. 2026-12-04 00:00Z 뒤 B1 값을 기록한 다음에 승인을 요청한다.

## 관련 파일·문서

- `scripts/runner/pr-state.ts`
- `scripts/runner/next.ts`
- `scripts/runner/run.ts`
- `scripts/commands/pr-ready.ts`
- `scripts/commands/pr-state.ts`
- `scripts/commands/start.ts`
- `scripts/hooks/session.ts`
- `scripts/lib/update-turn.ts`
- `scripts/commands/update-turn.ts`
- `scripts/lib/config.ts`
- `scripts/harness.ts`
- `scripts/test/pr-state.test.ts`
- `scripts/test/pr-ready.test.ts`
- `scripts/test/session-hook.test.ts`
- `scripts/test/next.test.ts`
- `scripts/test/update-turn.test.ts`
- `scripts/test/update-turn-cli.test.ts`
- `scripts/test/start.test.ts`
- `scripts/test/runner-pr.test.ts`
- `docs/harness/design.md`
- `docs/harness/workflow.md`
- `AGENTS.md`
- `docs/harness/changes/20261129-update-turn-s0.md`
- `docs/harness/changes/20261129-update-turn-s1.md`
- `docs/exec-plans/active/20261129-update-turn/`
- 읽기만: `scripts/commands/task.ts`(선점 브랜치의 잡기·풀기), `scripts/lib/git.ts`, `scripts/lib/github.ts`, `docs/decisions/ADR-0008-actions-cost.md`, `docs/decisions/ADR-0006-pr-update-merge.md`

## step 목록

- step0 approval-first: 위험도 높음 PR은 승인 뒤에만 뒤처짐을 갱신하고, `pr-ready`는 main 최신 대신 충돌 없음을 요구한다
- step1 update-turn: 원격 브랜치 `update-turn`으로 갱신 차례를 잡아, 뒤처진 PR의 갱신과 병합을 한 번에 한 PR씩 한다

## 진행 로그

- 2026-12-09 step1 구현 판정 4라운드(head `c032b49`): `review/claude` 승인. `review/codex`는 F4를 `fixed`로 닫고 새 P1 하나(F5, 재현됨)를 냈다. 수렴한 라운드다(해소 1, 새 지적 1, 위치 다름).
  - F5(PR을 조회한 직후 그 PR이 닫히면 닫힌 PR에 차례를 주고 성공을 돌려준다): 받아들였다. F2·F4와 같은 자리(명령의 조회와 잡기 사이)라 순서를 또 바꾸지 않고, 차례를 잡는 `acquireTurn`이 잡기 직전에 그 PR이 그대로인지(열려 있고 head가 같은지) 확인하게 했다. runner의 갱신도 같은 확인을 거친다.
- 2026-12-09 step1 구현 판정 3라운드(head `43c70b1`): `review/claude` 승인. `review/codex`는 F2를 `fixed`로 닫고 새 P1 하나(F4)를 냈다. 수렴한 라운드다(해소 1, 새 지적 1, 위치 다름).
  - F4(두 PR 조회 사이에 같은 브랜치의 PR이 새 PR로 바뀌면 이전 번호로 차례를 잡는다): 받아들였다. 2라운드 대응에서 PR을 두 번 조회하게 만든 탓이다. 잡기·풀기·상태 보기를 함수로 나눠 경로마다 PR을 한 번만 조회하고 그 번호만 쓴다.
- 2026-12-09 step1 구현 판정 2라운드(head `d8acde5`): `review/claude` 승인. `review/codex`는 F1·F3을 `fixed`로 닫고 F2를 열어 뒀다(새 지적 없음).
  - F2 남은 부분(설정된 refspec이 main만 받는 클론에는 작업 브랜치의 추적 ref가 없어 PR head 비교를 건너뛴다): 받아들였다. 기준 브랜치와 작업 브랜치를 이름으로 받고, 원격 브랜치와 PR head가 같을 때만 잡는다. 추적 ref를 지운 클론의 테스트가 고치기 전 코드에서 실패하는 것을 먼저 봤다.
- 2026-12-09 step1 구현 판정 1라운드(head `d3246df`): `review/claude` 승인, `review/codex` 수정 요청(P1 3). 모두 받아들였다. 고치기 전 코드에서 F1·F2의 새 테스트가 실패하는 것을 먼저 봤다.
  - F1(정리를 판단한 뒤 같은 PR이 새로 잡은 차례까지 풀 수 있다): 풀기에 판단할 때 본 끝을 넘겨 그 끝의 자식만 push한다. 판단의 근거인 PR 상태도 차례보다 늦게 읽도록 순서를 바꿨다(`readAndSettle`: 차례 → PR 상태 → 풀기). 끝만 넘기면 옛 PR 상태로 새 차례를 푸는 틈이 남는다.
  - F2(`update-turn`이 fetch 뒤에도 옛 PR head의 체크로 차례를 잡는다): fetch를 PR 조회보다 먼저 하고, PR head가 원격 브랜치와 다르면 잡지 않고 1이다(runner의 "PR head 반영" 대기와 같은 조건).
  - F3(승인 전에 필요한 무충돌 갱신의 절차가 새 차례 규칙과 모순된다): 차례 없이 갱신하는 경우 둘(충돌, 승인 전의 파일 겹침 갱신)을 절차서 5절의 두 곳과 설계서 4.5절, `update-turn`의 승인 대기 안내에 같은 말로 적었다.
- 2026-12-09 step1 구현
  - 테스트를 먼저 썼다. 차례 모듈만 넣고 연결하지 않은 상태에서 `pr-state` 2건, runner 순환 3건, `start` 3건, 명령 진입점 9건과 `next.test.ts`(없는 `settleTurn`)가 실패하는 것을 본 뒤 연결했다.
  - runner의 경합 테스트는 원격의 `update` 훅이 차례 push를 받는 순간 다른 PR의 차례를 먼저 넣게 해, "고른 뒤 빼앗김"을 실제 순환으로 돈다.
- 2026-12-09 step0 병합(#281). B1의 넣은 뒤 값(2026-11-30~12-03)을 기록한 뒤다.
- 2026-11-29 계획 검증 3라운드(head `9bc7799`): F4·F5는 `fixed`, 두 검증자 승인. 원장에 계획 승인(해시 `7cb9e702f0f4`)이 남았다.
- 2026-11-29 step0 구현 판정 2라운드(head `c21f424`): `review/claude` 승인, `review/codex` 수정 요청(새 지적 없음, F6 열림).
  - F6 남은 부분(훅은 두 merge-base 사이의 main 변경을 보므로, 뒤처진 채 승인을 요청했으면 요청 전에 main에 들어온 변경도 갱신을 막는다): 받아들였다. 기준을 "승인 요청 head의 merge-base부터 갱신할 main 끝까지"로 고치고, 그 사이 main이 PR 파일을 바꿨으면 승인 요청 전에 main을 병합해 두라고 적었다. F6은 1라운드에 나와 2라운드에 다시 판정됐다.
- 2026-11-29 step0 구현 판정 1라운드(head `00b527f`): `review/claude` 승인, `review/codex` 수정 요청(P1 2).
  - F6(승인 뒤 갱신을 일반 단계로 안내했지만, 승인 요청 뒤 main이 PR 파일을 바꿨으면 L1 훅이 그 push를 막는다): 받아들였다. 절차서 5절 "승인 요청 전 조건"에 일반 push가 되는 조건과, 막힐 때 `pr-ready --undo` → 갱신 → `pr-ready`로 잇는 길을 적었다.
  - F7(step0 AC의 테스트 명령에 `runner-pr.test.ts`가 없다): 원장에서 `deferred`(동결: 직전 라운드 이후 바뀌지 않은 파일의 새 지적)라 막지 않는다. AC 마지막 줄 `node scripts/harness.ts check`가 `scripts/test/*.test.ts`를 모두 돌려 그 회귀 테스트도 AC에서 돈다. step 파일의 AC는 계획 승인에 묶인 섹션이라 고치지 않았다.
- 2026-11-29 step0 구현
  - 테스트를 먼저 바꿔 넷(`pr-state`, `pr-ready`, `session-hook`, `runner-pr`)이 실패하는 것을 본 뒤 코드를 고쳤다.
  - `pickNext`의 승인 대기·승인 뒤 갱신 테스트는 step 지시서가 적은 `next.test.ts`가 아니라 `runner-pr.test.ts`에 넣었다. push한 PR head와 필수 체크 상태로 `classifyPr` 경로를 도는 틀이 그 파일에만 있다. `next.test.ts`의 PR 틀은 head 없는 가짜 PR이라 `mergeState`만 보는 다른 경로를 돈다.
- 2026-11-29 계획 검증 2라운드(head `d6383ad`): F1~F3은 `fixed`. `review/claude` 승인, `review/codex` 수정 요청(F4 열림, 새 F5). 둘 다 받아들였다.
  - F4(runner 테스트가 실제 순환에서 차례 정리를 부르는지 보지 않는다): runner 순환 테스트에 "쥔 PR이 할 일을 만들지 않는 승인 대기면 한 순환 뒤 원격 끝이 `free`", "`wait-ci`면 그대로"를 넣었다.
  - F5(처음에 브랜치가 없을 때 이름으로 fetch하면 실패해 부재와 조회 장애를 가르지 못한다): `ls-remote`로 먼저 보고(0이고 비면 부재, 0이 아니면 장애), 있을 때만 fetch해 SHA를 확인한다고 정했다. 첫 잡기 성공과 조회 장애의 대기를 각각 테스트에 넣었다.
- 2026-11-29 계획 검증 1라운드(head `ed3ec89`): `review/claude` 승인, `review/codex` 수정 요청(P1 4, 모두 step1). 모두 받아들였다.
  - F1(읽고 나서 이름으로 지우면 경합 중 새 차례를 지운다): 차례 브랜치를 지우지 않고, 잡기·풀기·넘겨받기를 읽은 끝 커밋의 자식 커밋 push(비교 후 교체)로 바꿨다. 두 클론이 같은 낡은 차례를 읽은 뒤 한 쪽이 넘겨받고 다른 쪽이 늦게 넘겨받거나 풀려는 순서를 AC 테스트에 넣었다.
  - F2(`update-turn`이 승인 대기 PR에도 차례를 잡아 갱신을 안내한다): 그 PR의 분류가 `behind`일 때만 잡고, 그 밖이면 원격을 바꾸지 않고 종료 코드 1이라고 정했다.
  - F3(할 일을 만들지 않는 `approval`·`infra-error`에서 차례를 쥔 채 남는다): runner가 할 일을 고르기 전에 자기 PR의 차례를 정리한다고 정했다(갱신할 상태가 아니면 푼다).
  - F4(실제 CLI와 정리 경로를 검증하지 않는다): CLI 진입점 테스트(종료 코드, 출력, `--status`의 원격 불변, `--release`의 소유권)와 `start`·runner 정리 테스트를 작업과 AC에 넣었다.
- 2026-11-29 접수: 제작자가 Issue #273 조사 결과를 보고 F3을 골랐고 봇이 Issue #276을 등록했다. 갱신 시각을 첫 승인 시각과 견준 결과를 Issue #276에 댓글로 남겼다(B2 기간 갱신 43개 가운데 승인 전 29개, 승인 뒤 14개. A6 기간 36개 가운데 승인 전 35개).
- 2026-12-09T10:41:55+09:00 step1 재작업: 구현 판정 1라운드(head d3246df)의 지적 F1~F3을 고친다
- 2026-12-09T11:01:38+09:00 step1 재작업: 구현 판정 2라운드(head d8acde5)의 열린 지적 F2를 고친다
- 2026-12-09T11:21:55+09:00 step1 재작업: 구현 판정 3라운드(head 43c70b1)의 열린 지적 F4를 고친다
- 2026-12-09T11:39:46+09:00 step1 재작업: 구현 판정 4라운드(head c032b49)의 열린 지적 F5를 고친다

## 의사결정 로그

- 결정: 잠금 말고도 "위험도 높음은 승인 뒤에만 갱신"과 "`pr-ready`는 충돌 없음만 요구"를 넣는다. / 이유: 갱신의 2/3가 승인을 기다리는 동안 생겼고, 잠금은 그 갱신을 줄이지 못한다. #250 뒤로 main 병합만 더한 갱신은 승인을 유지하므로, 승인 전에 갱신해도 얻는 것이 없다. "main 최신이어야 병합"은 그대로라 병합되는 트리의 검증은 바뀌지 않는다. / 버린 대안: 잠금만 넣는다(승인 대기 중 갱신이 남는다). `pr-ready`의 main 최신 조건을 남긴다(PR마다 승인 전에 갱신이 하나 더 생긴다).
- 결정: 갱신 차례는 원격 브랜치 하나(`update-turn`)로 잡는다. / 이유: 대화 세션과 runner 작업자가 다른 기기에 있어도 같은 원격을 본다. 없는 브랜치를 새로 만드는 push는 한 쪽만 성공한다(선점 `claim/<N>`이 이미 쓰는 방식). 새 서비스나 권한이 필요 없다. / 버린 대안: PR 라벨(두 작업자가 함께 붙이면 둘 다 잡은 것으로 보인다), 로컬 파일 잠금(다른 기기의 세션을 막지 못한다), 병합 큐(쓸 수 있는지 확인하지 못했다).
- 결정: 차례 브랜치는 지우지 않고, 잡기·풀기·넘겨받기를 모두 "읽은 끝 커밋의 자식 커밋을 force 없이 push"로 한다(계획 검증 1라운드 F1). / 이유: 읽고 나서 지우면, 두 작업자가 같은 낡은 차례를 읽은 뒤 한 쪽이 새로 잡은 차례를 다른 쪽의 늦은 지우기가 지운다. 자식 커밋 push는 원격 끝이 읽은 그대로일 때만 fast-forward로 받아들여져 비교 후 교체가 된다. force와 브랜치 지우기가 필요 없다. 커밋은 빈 트리를 쓰므로 쌓여도 작다. / 버린 대안: 이름만 주고 지우기(경합에서 새 차례를 지운다), `--force-with-lease`로 지우기(R2).
- 결정: 낡은 차례는 시간(기본 90분)과 쥔 PR의 상태로 정한다. / 이유: 세션이 끊기면 차례가 남는다. 갱신 → `check` → 판정 → 자동 병합은 보통 한 시간 안에 끝난다. / 버린 대안: 생존 신호(heartbeat)(갱신 한 번은 짧아 시간으로 충분하다).
- 결정: 시간 한도는 `scripts/lib/config.ts`의 기본값(`limits.updateTurnMin`, 90분)으로 둔다. `harness.config.json`은 바꾸지 않는다. / 이유: 프로젝트마다 바꿀 일이 드물다. 기본값만 두면 설정 파일(보호 경로)을 고치지 않는다.
- 결정: 이미 차례를 쥔 PR이 다시 잡을 때 그 차례가 시간으로 낡았으면 시각을 새로 쓴다(step1). / 이유: 그대로 두면 갱신하는 사이 다른 PR이 낡은 차례로 보고 바로 넘겨받아 둘이 함께 갱신한다. / 버린 대안: 쥔 PR이면 언제나 원격을 바꾸지 않는다.
- 결정: 커밋 신원 도우미(`identityEnv`)를 `scripts/commands/task.ts`에서 `scripts/lib/git.ts`로 옮겼다(step1, 동작 그대로). / 이유: `lib/`은 `commands/`를 가져오지 않는다(`docs/harness/architecture.md` 레이어). / 버린 대안: 같은 함수를 한 번 더 쓴다.
- 결정: `update-turn`은 분류하기 전에 `git fetch`를 한다(step1). / 이유: 뒤처짐을 로컬의 원격 추적 브랜치로 보므로, 받지 않으면 뒤처진 PR을 `ready`로 본다. 원격은 바꾸지 않는다.
- 결정: main이 PR 파일을 바꿔 승인 전에 해 두는 갱신은 갱신 차례를 잡지 않는다(step1 판정 F3). / 이유: 그 PR의 분류는 뒤처짐이 아니라 승인 대기다. 갱신 뒤 판정과 승인을 다시 거쳐야 병합되므로, 차례를 쥐면 제작자가 승인할 때까지 다른 PR이 막힌다. / 버린 대안: 승인 대기에서도 차례를 잡게 한다(수용 기준 5와 어긋난다).
- 결정: step을 둘로 나눈다. / 이유: step0은 판단 순서와 조건만 바꾸는 작은 변경이고 절감의 대부분(승인 전 갱신)을 낸다. step1(잠금)은 새 모듈과 명령, runner 연결이라 PR 크기 상한(400줄)을 함께 넘을 수 있다.

## 발견 사항

없음.

## 열린 질문

없음.

## 검증 방법과 결과

- step마다 AC 블록과 `node scripts/harness.ts check`.
- 넣은 뒤: 기준선 문서의 기록 표에 한 줄. "PR 하나당 금액"과 main 병합 갱신 head 수를 넣기 전 값과 견준다.

## 다음 할 일

- step1이 병합된 뒤 첫 UTC 자정부터 나흘을 재서 기준선 문서에 "PR 하나당 금액"과 main 병합 갱신 head 수를 기록한다. 그 다음이 ADR-0008 A2(Issue #278)다.
