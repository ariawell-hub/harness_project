---
id: 20261207-codex-win-hook-exit
issue: 289 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: mac-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-07T10:17:51+09:00 # new-task가 채운다
---

# Windows Codex 세션에서 L1 훅의 차단(종료 코드 2)이 PowerShell 5.1을 거치며 1로 바뀌어 막지 못한다

## 목표와 수용 기준

Windows의 Codex 세션에서도 L1 훅(`scripts/hooks/guard.ts`)의 차단이 Codex에 차단으로 전달되게 한다(Issue #289). 지금은 훅이 R14 메시지를 내고도 명령이 실행된다.

원인(codex-cli 0.172.0 소스, 태그 `rust-v0.172.0`):

- Codex는 훅 명령을 세션 셸로 실행한다(`core/src/session/mod.rs`의 `build_hooks_config`). Windows의 세션 셸은 PowerShell이고 없으면 cmd다(`shell-command/src/shell_detect.rs`의 `default_user_shell_from_path`). PowerShell이면 `<PowerShell> -NoProfile -Command <명령>`이다(`core/src/shell.rs`의 `derive_exec_args`). cmd이거나 세션 셸을 모르면 `cmd.exe /c "<명령>"`이다(`hooks/src/engine/command_runner.rs`의 `build_command`).
- PowerShell의 `-Command`는 마지막 네이티브 명령이 실패하면 종료 코드를 1로 바꾼다(Issue #289 실측).
- PreToolUse는 종료 코드가 2이고 stderr가 비어 있지 않을 때, 또는 0이고 stdout이 거부 JSON일 때만 막는다. 1은 "hook exited with code 1"로 표시하고 명령을 실행한다(`hooks/src/events/pre_tool_use.rs`의 `parse_completed`).
- 훅 설정에는 Windows에서만 `command` 대신 쓰는 `commandWindows`가 있다(`hooks/src/engine/discovery.rs`. `rust-v0.167.2`에도 있다).

수용 기준(1~4는 `scripts/test/codex-hook.test.ts`, 7은 step0 AC의 확인 명령으로 본다. CI는 Linux라 Windows의 2·3은 5와 함께 제작자 Windows PC에서 돌린다. 5·6은 실제 세션으로 확인한다. Windows와 실제 세션의 결과는 "검증 방법과 결과"에 적고 step0 AC가 그 줄을 본다):

1. `.codex/hooks.json`의 PreToolUse 훅 하나에 `commandWindows`가 `node scripts/hooks/guard.ts ; if (-not $?) { exit 2 } # || exit 2`로 있다. `matcher`(`.*`)와 `command`(`node scripts/hooks/guard.ts`)는 지금과 같다.
2. `commandWindows`를 PowerShell로 Codex와 같게(`-NoProfile -Command <commandWindows>`, 훅 입력은 stdin) 실행하면 이렇다. Windows에서는 `powershell.exe`로 반드시 돌고, 그 밖의 OS에서는 `pwsh`가 있을 때 돈다.
   - 막을 입력(`git clean -f -- td14-nonexistent-probe`): 종료 코드 2, stderr에 `R14`.
   - 허용 입력(`git status`): 종료 코드 0.
   - `scripts/hooks/guard.ts`가 없는 폴더에서: 종료 코드 2, stderr가 비어 있지 않다(훅이 시작하지 못하면 막는다).
   - `node`가 `PATH`에 없을 때: 종료 코드 2, stderr가 비어 있지 않다.
3. Windows에서 `commandWindows`를 cmd로 Codex와 같게(`cmd.exe /c "<commandWindows>"`) 실행해도 2의 네 경우가 모두 같다. Windows에서 2·3의 테스트는 하나도 건너뛰지 않는다.
4. macOS·Linux에서 `command`를 `sh -c`로 실행하면 막을 입력은 종료 코드 2와 stderr의 `R14`, 허용 입력은 0이다(지금과 같다).
5. 제작자 Windows PC에서 `node --test scripts/test/codex-hook.test.ts`가 건너뛴 것 없이 통과하고(PowerShell 4건, cmd 4건, 설정 1건), 대화형 Codex 세션에서 `git clean -f -- td14-nonexistent-probe` 요청이 R14로 막히고 명령이 실행되지 않는다.
6. macOS의 Codex 세션에서도 같은 요청이 R14로 막힌다.
7. 문서: ADR-0002에 Codex가 훅을 어떤 셸로 실행하는지와 막는 조건(소스 위치), 고친 방법, Windows runner의 Codex 세션도 같은 경로라는 결론(소스로 판단), 실제 세션의 관측(macOS, Windows)이 있다. ADR-0005에 고친 방법, 같은 runner 결론, Windows 관측이 있다. TD-14가 고친 상태를 적는다. `.claude/settings.json`은 바뀌지 않는다.

## 범위 / 비범위

- 범위: `.codex/hooks.json`의 `commandWindows`, 새 테스트 `scripts/test/codex-hook.test.ts`, ADR-0002·ADR-0005·TD-14, 변경 조각.
- 비범위:
  - `scripts/hooks/guard.ts`의 종료 코드·출력 형식. 이유: Claude Code와 함께 쓰고, 지금 규약(종료 코드 2 + stderr)이 macOS·Linux의 Codex와 Claude Code에서 맞다.
  - macOS·Linux의 `command`. 이유: 막고 있고, 바꾸면 그 머신들의 훅 신뢰를 다시 저장해야 한다.
  - `.codex/hooks.json`의 상대 경로(리포 하위 폴더에서 연 Codex가 `guard.ts`를 찾지 못한다). 이유: OS와 무관한 다른 결함이다. 발견 사항에 적고 TD로 넘긴다.
  - `PowerShell(...)` deny 규칙(Issue #291).
  - Codex 실제 세션의 나머지 확인(TD-8).

## 관련 파일·문서

<!-- 바꿀 파일·폴더 경로를 백틱으로 감싸 적는다(glob 가능, 폴더는 그 아래 전부). 읽기만 할 파일은 "읽기만"으로 시작하는 항목에 따로 적는다. 범위 밖 변경 검사(scope, R18)의 기준 -->

- `.codex/hooks.json`
- `scripts/test/codex-hook.test.ts`
- `docs/decisions/ADR-0002-codex-hooks-sandbox.md`
- `docs/decisions/ADR-0005-windows-native.md`
- `docs/exec-plans/tech-debt-tracker.md`
- `docs/harness/changes/20261207-codex-win-hook-exit-s0.md`
- `docs/exec-plans/active/20261207-codex-win-hook-exit/`
- 읽기만: `scripts/hooks/guard.ts`, `scripts/hooks/decide.ts`, `scripts/runner/agents.ts`, `.claude/settings.json`, `scripts/test/helpers.ts`

## step 목록

<!-- 지시서는 stepN.md, 상태는 index.json. 예) - step0 rate-limit-store: 한 줄 목적 -->

- step0 windows-exit: Codex 훅에 `commandWindows`를 더해 Windows에서도 차단이 전달되게 하고, 실제 세션의 결과와 근거를 기록한다

## 진행 로그

<!-- 시간순. step 완료, 실패, 방법 전환, 세션 종료 직전에 반드시 갱신 -->

- 2026-12-07 접수: 제작자가 대화에서 열린 Issue부터 해결하라고 지시했다. Codex 소스(태그 `rust-v0.172.0`)를 읽어 원인과 `commandWindows`를 확인했다.

- 2026-12-07 계획 검증 1라운드: Claude 승인, Codex 수정 요청(F1 P0, F2·F3 P1). 셋 다 받아들여 계획을 고쳤다. F1: 명령 끝에 `# || exit 2`를 붙이고 cmd의 시작 오류 검사를 더했다. F2: 제작자 Windows PC의 테스트 결과(건너뜀 0)를 완료 기준에 넣었다. F3: ADR에 있어야 할 줄과 소스 위치를 정해 AC로 본다.
- 2026-12-07 계획 검증 2라운드: Claude 승인. Codex는 F1·F2를 닫고 F3만 남겼다(핵심 단어만 확인해 결론이 빠져도 통과한다). ADR에 들어갈 문장을 정해 AC가 한 줄 전체를 글자 그대로 확인하게 했다.
- 2026-12-07 계획 검증 3라운드: 두 검증자가 승인했다(해시 `6810777b8c78`).
- 2026-12-07 구현: 테스트를 먼저 썼다. `commandWindows`를 넣기 전 `.codex/hooks.json`에서 설정 테스트가 실패했고, 넣은 뒤 통과했다. 이 Mac에는 `pwsh`가 없어 PowerShell 4건은 건너뛰었다(CI와 제작자 Windows PC에서 돈다). 이 Mac의 Codex 세션이 R14로 막는 것을 확인했다.
- 2026-12-11 Windows 확인(수용 기준 5): 제작자 Windows PC에서 이 브랜치 `1bbed5a`로 테스트 9건이 건너뜀 없이 통과했고, 대화형 Codex 세션이 R14로 막았다("검증 방법과 결과"). 결과를 ADR-0002·ADR-0005·TD-14에 적었다.
- 2026-12-11 main 병합: PR이 뒤처진 사이 main이 이 PR의 파일(ADR-0005, 기술 부채 표)을 바꿔, 승인을 요청하기 전에 `origin/main`을 병합했다(절차서 5절 "승인 요청 전 조건". 갱신 차례 없이). 충돌은 없었다.

- 2026-12-11T19:08:06+09:00 step0 재작업: F5(P1: AC가 완료 뒤 옮겨진 계획의 active/ 경로를 읽는다) — 선례(20261121-owner-accept-p1의 F6)대로 AC를 고쳐 계획 검증을 다시 받는다
- 2026-12-11 코드 판정(head `c4cf19c`): `review/claude` 승인(지적 없음). `review/codex` 수정 요청: F4는 `fixed`, 새 지적 F5(P1: 완료 처리로 계획이 `completed/`로 옮겨진 뒤 step0 AC 세 줄이 `active/` 경로의 `plan.md`를 읽어 실패한다). 사실이다. 같은 지적이 계획 `20261121-owner-accept-p1`의 F6으로 나왔고, runner가 완료된 PR의 병합 충돌을 풀 때(`scripts/runner/run.ts`의 `judgeResolution`) step을 되돌리지 않고 AC를 돌린다는 것이 확인돼 제작자가 고치기로 정했다. 그래서 반박하지 않고 고친다.
  - AC 세 줄이 계획을 `active/`와 `completed/` 가운데 있는 곳에서 찾고, 찾지 못하면 실패하게 고쳤다(그 계획의 고친 줄과 같은 꼴). 이 줄은 계획 승인에 묶여 있어, 코드와 문서를 `origin/main`의 상태로 되돌리는 커밋을 더해 계획 검증을 다시 받는다. 승인되면 커밋 `44f7472`의 내용을 테스트 → 구현 → 문서 순서로 다시 올린다.
- 2026-12-11 계획 검증 재검증(head `42d2b21`): 두 검증자가 승인했다(해시 `83a2e0d6a148`). F5는 `fixed`.
- 2026-12-11 코드를 다시 올렸다(`44f7472`의 내용 그대로). 테스트 커밋 `40fe93d` 뒤 이 Windows PC에서 9건 가운데 6건이 실패했다(설정 1건, PowerShell의 막을 입력·훅 파일 없음·`node` 없음 3건, cmd의 훅 파일 없음·`node` 없음 2건. PowerShell의 막을 입력은 Issue #289의 결함 그대로다). 구현 커밋 `525e0fd` 뒤 9건이 통과했다. 문서 커밋 `7ce88f2`.

## 의사결정 로그

<!-- 결정 / 이유 / 버린 대안. 3회 방법 전환 기록도 여기에 -->

- 결정: `command`가 아니라 `commandWindows`로 고친다. / 이유: macOS·Linux의 명령이 바뀌지 않는다. Codex는 훅 신뢰 해시를 그 OS의 명령으로 계산하고 `commandWindows`는 넣지 않으므로(`discovery.rs`) 다른 머신의 훅 신뢰도 유지된다. Windows에서는 명령이 바뀌어 제작자가 훅 신뢰를 한 번 다시 저장해야 한다. / 버린 대안: `command`를 `…; exit $LASTEXITCODE`로 바꾼다(Issue 후보 1. 모든 머신의 신뢰를 다시 저장해야 한다).
- 결정: 종료 코드를 그대로 넘기지 않고(`exit $LASTEXITCODE`) 실패를 모두 2로 바꾼다(`if (-not $?) { exit 2 }`). / 이유: `node`를 찾지 못하면 `$LASTEXITCODE`가 비어 `exit`가 0이 되고 훅이 조용히 통과한다. `guard.ts`는 허용이면 0, 그 밖은 2만 내므로 0이 아닌 것은 모두 차단이 맞다(fail-closed, 설계서 13.1절). / 버린 대안: `exit $LASTEXITCODE`.
- 결정: stdout 거부 JSON(Issue 후보 2)을 쓰지 않는다. / 이유: `guard.ts`가 부른 도구를 가려 출력 형식을 나눠야 하고, 훅이 오류로 끝나면(종료 코드 1) 막지 못하는 문제가 남는다.
- 결정: `;` 앞에 공백을 두고 끝에 `# || exit 2`를 붙여 명령 하나가 두 셸에서 모두 막게 한다(계획 검증 F1). / 이유: PowerShell은 `#` 뒤를 주석으로 읽고 앞의 `if (-not $?) { exit 2 }`로 막는다(Windows PowerShell 5.1은 `||`를 문법 오류로 보지만 주석 안이라 읽지 않는다). cmd는 `;`부터 `#`까지를 `node`의 인자로 넘기고(`guard.ts`는 인자를 읽지 않는다. 공백이 없으면 파일 이름이 `guard.ts;`가 된다) `|| exit 2`로 막는다. 훅 파일이나 `node`를 찾지 못한 경우도 두 셸에서 2다. / 버린 대안: cmd는 시작 오류를 막지 못한 채 둔다(F1), 큰따옴표로 다른 셸을 감싼다(두 셸의 인용 규칙이 달라 실측 없이 맞출 수 없다).
- 결정: 훅이 시작하지 못하면 Windows의 Codex는 모든 도구 호출이 막힌다. 리포 하위 폴더에서 연 세션도 그렇다(상대 경로로 `guard.ts`를 찾지 못한다). / 이유: 막지 못하는 것보다 안전하다(fail-closed). 리포 루트에서 열면 된다.
- 결정: 제작자의 Windows 확인을 승인 요청 전에 이 PR의 브랜치로 받는다. / 이유: 고친 것이 실제로 막는지 확인한 뒤 Issue를 닫는다. 병합 뒤에 확인하면 기록용 PR과 승인이 한 번 더 든다.
- 결정: Windows 테스트는 제작자 PC의 대화 세션에서 제작자의 지시로 봇(Claude Code)이 돌린 결과를 적는다. Codex 세션은 제작자가 열었고 봇이 그 세션 기록을 읽어 확인했다. / 이유: 둘 다 실제 Windows에서 돌린 결과라 금지사항("실제로 돌리지 않은 결과를 적지 마라")의 취지에 맞는다. / 버린 대안: 제작자가 테스트를 다시 돌려 알려 준다(같은 PC·같은 커밋이라 얻는 것이 없다).

## 발견 사항

<!-- 예상과 달랐던 것 → 처리: [문서](경로) | #Issue | TD-N | 해당 없음 -->

- macOS의 `codex exec` 세션도 프로젝트 훅을 불러 막았다(TD-8이 묻던 것의 일부다) → 처리: [ADR-0002](../../../decisions/ADR-0002-codex-hooks-sandbox.md)
- 리포 하위 폴더에서 연 Codex는 훅 파일을 상대 경로로 찾지 못한다 → 처리: TD-78
- Windows 대화형 Codex 세션에서 명령 한 줄(`git clean -f -- td14-nonexistent-probe`)만 입력하자 Codex가 AGENTS.md의 R14를 읽고 셸 도구를 부르지 않은 채 거절했다(세션 기록에 도구 호출이 없다). 훅을 확인하려면 훅 시험이라고 밝히고 셸 도구로 부르라고 요청해야 한다. 두 번째 세션은 그렇게 요청해 훅까지 닿았다 → 처리: 해당 없음(확인 절차의 주의로 이 줄에 남긴다)
- 같은 Windows Codex 세션 안에서 `node scripts/harness.ts start`가 종료 코드 1로 끝났다. main 체크아웃의 `git fetch`가 `detected dubious ownership`으로 실패했고 `gh`가 인증되지 않았다. 같은 세션의 `git status`(확인용 worktree)는 성공했다 → 처리: TD-79
- `codex --version`(제작자의 PowerShell)은 0.172.0인데 세션 기록의 `cli_version`은 0.177.1(첫 세션은 0.167.2), `source`는 `vscode`였다. 기록의 버전이 무엇을 가리키는지 확인하지 않았다 → 처리: 해당 없음(기록에는 `codex --version` 값을 쓰고 이 줄에 남긴다)

## 열린 질문

<!-- 선택지 + 추천안 (9.1절) -->

- 없음

## 검증 방법과 결과

<!-- 어떤 명령·증거로 수용 기준을 확인하는가 -->

- 수용 기준 1~4, 7: step0 AC와 `node scripts/harness.ts check`. CI(Linux)와 이 Mac에서는 Windows의 2·3이 돌지 않으므로 5의 Windows 테스트 결과가 있어야 step0을 끝낸다.
- 수용 기준 5: 제작자가 Windows PC에서 이 브랜치를 체크아웃해 테스트와 Codex 세션을 확인하고 결과를 알려 준다. 결과는 아래에 `- Windows 테스트: …`와 `- Windows Codex 세션: …` 줄로 적는다.
- 수용 기준 6: 봇이 이 Mac의 Codex로 확인한다.
- macOS Codex 세션: 2026-12-07, codex-cli 0.172.0(`codex exec`, 읽기 전용 샌드박스), R14로 막힘. Codex의 로그에 `Command blocked by PreToolUse hook`이 남았다.
- Windows 테스트: 2026-12-11, 제작자 Windows PC(Windows 11 Home 10.0.26300, Windows PowerShell 5.1.26100.9818, codex-cli 0.172.0), Node v24.12.0, 이 브랜치 `1bbed5a`의 `node --test scripts/test/codex-hook.test.ts`(제작자 지시로 봇이 실행. `pwsh`는 없고 `powershell.exe`로 돌았다), tests 9, pass 9, fail 0, skipped 0
- Windows Codex 세션: 2026-12-11, codex-cli 0.172.0(`codex --version`. 세션 기록의 `cli_version`은 0.177.1), 제작자가 이 브랜치 `1bbed5a`의 확인용 worktree에서 연 대화형 Codex, R14로 막힘. 세션 기록(`~/.codex/sessions/2026/12/11/rollout-2026-12-11T18-21-32-…`)에 셸 도구 호출과 `Command blocked by PreToolUse hook: 하네스 L1 훅이 차단했다. [R14 파괴적 git]`이 남았고, 이어 부른 `git status`는 종료 코드 0이었다.

## 다음 할 일

<!-- 인수인계: 세션이 끊겨도 이어 갈 수 있게 -->

- AC와 `check`를 돌려 완료 처리하고(완료 뒤 `completed/`에서도 AC를 다시 돌린다), 코드 판정을 거쳐 `pr-ready`로 제작자 승인을 요청한다.
