---
status: draft
related_code: [.codex/, scripts/runner/agents.ts, scripts/hooks/guard.ts]
review_cycle: on-change
---

# ADR-0002: Codex 훅·샌드박스 지원 범위와 runner 사용 방식

- 날짜: 2026-11-11
- 상태: 일부 확인 (실제 세션 검증은 TD-8)
- 관련: 설계서 Q4, 13.1~13.2절, R20

## 확인한 것 (codex-cli 0.167.0, 이 Mac)

- `codex features list`에서 `hooks`가 stable·켜짐이다.
- 훅 정의 형식은 Claude Code와 같다: `hooks.json`의 `PreToolUse`/`PostToolUse`, `matcher`, `type: command` (번들 플러그인 예시로 확인).
- 훅은 **신뢰(trust)를 저장해야** 실행된다. 자동화용으로 `codex exec --dangerously-bypass-hook-trust`가 있다("훅 출처를 이미 검증한 자동화용").
- 샌드박스: `codex exec --sandbox read-only|workspace-write|danger-full-access`. 메모리는 `features.memories`로 끌 수 있다.

## Windows의 Codex 훅 (Issue #289)

- 셸 선택(소스로 확인): Codex는 훅 명령을 세션 셸로 실행한다(태그 `rust-v0.172.0`, `core/src/session/mod.rs`의 `build_hooks_config`). Windows의 세션 셸은 PowerShell이고 없으면 cmd다(`shell-command/src/shell_detect.rs`의 `default_user_shell_from_path`). PowerShell이면 `<PowerShell> -NoProfile -Command <명령>`으로(`core/src/shell.rs`의 `derive_exec_args`), cmd이거나 세션 셸을 모르면 `cmd.exe /c "<명령>"`으로 실행한다(`hooks/src/engine/command_runner.rs`의 `build_command`).
- 막는 조건(소스로 확인): PreToolUse는 종료 코드가 2이고 stderr가 비어 있지 않을 때, 또는 종료 코드가 0이고 stdout이 거부 JSON일 때만 막는다(`hooks/src/events/pre_tool_use.rs`의 `parse_completed`). PowerShell의 `-Command`는 훅의 종료 코드 2를 1로 바꾸고, 종료 코드 1은 막지 않는다.
- 고친 방법: `.codex/hooks.json`에 Windows 전용 명령 `commandWindows`(`node scripts/hooks/guard.ts ; if (-not $?) { exit 2 } # || exit 2`)를 둔다. 훅이 막거나 시작하지 못하면 PowerShell은 `if (-not $?) { exit 2 }`로, cmd는 `|| exit 2`로 종료 코드 2를 낸다. 훅 신뢰 해시는 그 OS의 명령으로만 계산하므로(`hooks/src/engine/discovery.rs`) macOS·Linux의 신뢰는 유지되고 Windows는 한 번 다시 저장한다.
- Windows runner(소스로 판단, 실행하지 않음): runner의 `codex exec` 세션도 같은 코드로 훅을 실행하므로 셸 선택과 막는 조건이 대화형 세션과 같고 `commandWindows`가 적용된다. runner에서 훅이 로드되고 신뢰되는지는 TD-8에 남아 있다.
- 실제 세션(관측, macOS): 2026-12-07, codex-cli 0.172.0의 `codex exec`(읽기 전용 샌드박스)에서 `git clean -f -- td14-nonexistent-probe`가 R14로 막혔고 명령은 실행되지 않았다. `commandWindows`를 더한 뒤에도 훅 신뢰를 다시 저장하지 않았다.
- 실제 세션(관측, Windows): 2026-12-11, 제작자 Windows PC(Windows 11 Home 10.0.26300, Windows PowerShell 5.1.26100.9818, codex-cli 0.172.0)의 대화형 Codex에서 `git clean -f -- td14-nonexistent-probe`가 R14로 막혔고 명령은 실행되지 않았다. 셸 도구 호출이 `Command blocked by PreToolUse hook`으로 끝났고, 이어 부른 `git status`는 실행됐다. 같은 PC에서 `scripts/test/codex-hook.test.ts`의 PowerShell(`powershell.exe`)·cmd 테스트 8건도 통과했다.

## 결정

- 코어 훅은 하나(`scripts/hooks/guard.ts`)이고, Claude Code와 Codex가 같은 stdin JSON 규약과 종료 코드 2 차단을 쓴다(13.1절). 가드는 Codex의 셸 도구 형식(`command` 배열, `apply_patch` 패치)도 정규화한다.
- 대화형 Codex 세션은 `.codex/hooks.json`을 쓴다. 제작자가 리포를 처음 열 때 훅 신뢰를 한 번 승인한다.
- runner의 Codex 세션은 `--sandbox workspace-write`와 `approval_policy="never"`로 띄우고, 공유 git-dir를 쓰기 허용 경로에 넣는다(worktree 커밋용). `danger-full-access`와 `--dangerously-bypass-approvals-and-sandbox`는 쓰지 않는다.
- 대화형 Codex 세션의 승인 요청(샌드박스 밖 명령 등)은 사람 대신 Codex 자동 검토자(guardian, codex-cli 0.167.2의 `guardian_approval` stable)가 판단한다: `.codex/config.toml`의 `approvals_reviewer = "auto_review"`(제작자 결정, 2026-11-12, Issue #25). 샌드박스(`workspace-write`, 네트워크 꺼짐)와 L1 훅은 그대로다. runner는 `approval_policy="never"`로 띄우므로 영향이 없다.

## 남은 확인 (TD-8)

1. 실제 `codex exec` 세션에서 프로젝트 `.codex/hooks.json`이 로드되고 종료 코드 2가 도구 실행을 막는가. macOS에서는 확인했다(2026-12-07, 위 "Windows의 Codex 훅" 절).
2. Codex PreToolUse 페이로드의 실제 필드 이름(`tool_name`, `tool_input.command` 배열 여부)이 가드의 정규화와 맞는가.
3. workspace-write 샌드박스에서 worktree 커밋이 되는가(`writable_roots`에 공유 git-dir).
4. 훅 신뢰를 runner에서 어떻게 줄 것인가: (A) 제작자가 한 번 신뢰를 저장, (B) runner가 main 체크아웃의 훅만 가리키게 하고 `--dangerously-bypass-hook-trust`. 확인 전까지 Codex 세션의 R20은 E5로만 지켜진다(Q4 추천안).
5. `approvals_reviewer = "auto_review"`에서 자동 검토자가 어떤 요청을 승인·거절하는지, 거절된 요청이 사람에게 넘어오는지(Issue #25).
