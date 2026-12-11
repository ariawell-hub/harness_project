# Step 0: windows-exit

## 읽어야 할 파일

- 계획 `docs/exec-plans/active/20261207-codex-win-hook-exit/plan.md`의 수용 기준·비범위·의사결정 로그
- `.codex/hooks.json`, `scripts/hooks/guard.ts`, `scripts/hooks/decide.ts`(훅 입력의 모양)
- `scripts/test/helpers.ts`(`HARNESS_ROOT`, `tmp`), `scripts/test/command-position.test.ts`의 `compareWithShell`(셸이 없을 때의 처리)
- `docs/decisions/ADR-0002-codex-hooks-sandbox.md`, `docs/decisions/ADR-0005-windows-native.md`의 Issue #289 줄, `docs/exec-plans/tech-debt-tracker.md`의 TD-14

## 작업

테스트를 먼저 쓰고, 구현 전에 실패하는 것을 확인해 계획의 진행 로그에 적는다(R5).

1. **테스트** `scripts/test/codex-hook.test.ts`(새 파일). 명령 글은 `.codex/hooks.json`에서 읽는다. 훅 입력은 `{ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd }`를 stdin으로 넘긴다. 실행 폴더는 따로 적지 않으면 리포 루트다. 경우마다 최상위 `test()` 하나이고, 그 OS에서 돌지 않는 테스트는 건너뛰지 말고 등록하지 않는다(Windows의 결과가 `tests 9, pass 9, fail 0, skipped 0`이 된다).
   - 수용 기준 1(모든 OS, 1건): `hooks.PreToolUse`가 항목 하나, 그 안의 훅도 하나이고 `matcher`·`type`·`command`·`commandWindows`가 정한 글과 같다.
   - 수용 기준 2(4건): PowerShell. 막을 입력, 허용 입력, `guard.ts`가 없는 `tmp()` 폴더, `node`가 `PATH`에 없음. Windows는 `powershell.exe`(없으면 실패), 그 밖의 OS는 `pwsh`(없으면 그 테스트만 건너뛴다고 알린다).
   - 수용 기준 3(Windows만, 4건): cmd로 같은 네 경우. 인자는 Codex처럼 `/c "<commandWindows>"`를 그대로 넘긴다(`windowsVerbatimArguments`).
   - 수용 기준 4(Windows가 아닐 때, 2건): `sh -c <command>`.
2. **구현** `.codex/hooks.json`의 훅에 수용 기준 1의 `commandWindows`를 더한다.
3. **실제 세션**: 이 Mac의 Codex(수용 기준 6)는 봇이 확인한다. Windows(수용 기준 5)는 구현을 push한 뒤 제작자에게 한 번에 요청한다. 결과를 계획의 "검증 방법과 결과"에 적는다.
   - `- Windows 테스트: <날짜>, <PowerShell 버전>, tests 9, pass 9, fail 0, skipped 0`
   - `- Windows Codex 세션: <날짜>, <Codex 버전>, R14로 막힘`과 `- macOS Codex 세션: <날짜>, <Codex 버전>, R14로 막힘`
   - 결과가 다르면 이 줄을 적지 말고 원인을 고친다.
4. **문서**: ADR의 글은 AC가 한 줄 전체를 글자 그대로 확인한다. AC에 적힌 줄을 그대로 옮긴다.
   - ADR-0002에 `## Windows의 Codex 훅 (Issue #289)` 절: `셸 선택`(어느 셸로 실행하는지와 소스 위치), `막는 조건`(종료 코드 2와 stderr, 소스 위치), `고친 방법`, `Windows runner`(같은 경로라는 결론)의 네 줄과, 3의 결과를 적은 `실제 세션(관측, macOS)`·`실제 세션(관측, Windows)`의 두 줄
   - ADR-0005의 Issue #289 줄 아래에 `고친 방법`, `Windows runner`, `실제 세션(관측, Windows)`의 세 줄
   - TD-14: 고친 방법을 적는다. 남은 것이 없으면 해결로, 있으면 남은 것만 적는다.
   - 하위 폴더에서 연 Codex의 상대 경로 문제를 새 TD로 등록한다.
   - 변경 조각 `docs/harness/changes/20261207-codex-win-hook-exit-s0.md`(`## CHANGELOG` 한 줄. 설계서는 고치지 않는다).
5. **확인**: AC와 `node scripts/harness.ts check`.

## Acceptance Criteria

```bash
node --test scripts/test/codex-hook.test.ts
node --test scripts/test/guard.test.ts
p=$(ls -d docs/exec-plans/active/20261207-codex-win-hook-exit docs/exec-plans/completed/20261207-codex-win-hook-exit 2>/dev/null | head -n 1) && test -f "$p/plan.md" && grep -qE '^- Windows 테스트: 20[0-9]{2}-[0-9]{2}-[0-9]{2}, .*tests 9, pass 9, fail 0, skipped 0' "$p/plan.md"
p=$(ls -d docs/exec-plans/active/20261207-codex-win-hook-exit docs/exec-plans/completed/20261207-codex-win-hook-exit 2>/dev/null | head -n 1) && test -f "$p/plan.md" && grep -qE '^- Windows Codex 세션: 20[0-9]{2}-[0-9]{2}-[0-9]{2}, .*R14로 막힘' "$p/plan.md"
p=$(ls -d docs/exec-plans/active/20261207-codex-win-hook-exit docs/exec-plans/completed/20261207-codex-win-hook-exit 2>/dev/null | head -n 1) && test -f "$p/plan.md" && grep -qE '^- macOS Codex 세션: 20[0-9]{2}-[0-9]{2}-[0-9]{2}, .*R14로 막힘' "$p/plan.md"
grep -qxF -- '## Windows의 Codex 훅 (Issue #289)' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qxF -- '- 셸 선택(소스로 확인): Codex는 훅 명령을 세션 셸로 실행한다(태그 `rust-v0.172.0`, `core/src/session/mod.rs`의 `build_hooks_config`). Windows의 세션 셸은 PowerShell이고 없으면 cmd다(`shell-command/src/shell_detect.rs`의 `default_user_shell_from_path`). PowerShell이면 `<PowerShell> -NoProfile -Command <명령>`으로(`core/src/shell.rs`의 `derive_exec_args`), cmd이거나 세션 셸을 모르면 `cmd.exe /c "<명령>"`으로 실행한다(`hooks/src/engine/command_runner.rs`의 `build_command`).' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qxF -- '- 막는 조건(소스로 확인): PreToolUse는 종료 코드가 2이고 stderr가 비어 있지 않을 때, 또는 종료 코드가 0이고 stdout이 거부 JSON일 때만 막는다(`hooks/src/events/pre_tool_use.rs`의 `parse_completed`). PowerShell의 `-Command`는 훅의 종료 코드 2를 1로 바꾸고, 종료 코드 1은 막지 않는다.' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qxF -- '- 고친 방법: `.codex/hooks.json`에 Windows 전용 명령 `commandWindows`(`node scripts/hooks/guard.ts ; if (-not $?) { exit 2 } # || exit 2`)를 둔다. 훅이 막거나 시작하지 못하면 PowerShell은 `if (-not $?) { exit 2 }`로, cmd는 `|| exit 2`로 종료 코드 2를 낸다. 훅 신뢰 해시는 그 OS의 명령으로만 계산하므로(`hooks/src/engine/discovery.rs`) macOS·Linux의 신뢰는 유지되고 Windows는 한 번 다시 저장한다.' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qxF -- '- Windows runner(소스로 판단, 실행하지 않음): runner의 `codex exec` 세션도 같은 코드로 훅을 실행하므로 셸 선택과 막는 조건이 대화형 세션과 같고 `commandWindows`가 적용된다. runner에서 훅이 로드되고 신뢰되는지는 TD-8에 남아 있다.' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qE '^- 실제 세션\(관측, macOS\): 20[0-9]{2}-[0-9]{2}-[0-9]{2}, .*R14로 막혔고 명령은 실행되지 않았다' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qE '^- 실제 세션\(관측, Windows\): 20[0-9]{2}-[0-9]{2}-[0-9]{2}, .*R14로 막혔고 명령은 실행되지 않았다' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qxF -- '  - 고친 방법(Issue #289): `.codex/hooks.json`의 Windows 전용 명령 `commandWindows`가 훅의 실패를 PowerShell과 cmd에서 모두 종료 코드 2로 낸다. 근거 소스는 ADR-0002의 "Windows의 Codex 훅" 절에 있다.' docs/decisions/ADR-0005-windows-native.md
grep -qxF -- '  - Windows runner(소스로 판단, 실행하지 않음): runner의 `codex exec` 세션도 같은 셸로 훅을 실행하므로 `commandWindows`가 적용된다.' docs/decisions/ADR-0005-windows-native.md
grep -qE '^  - 실제 세션\(관측, Windows\): 20[0-9]{2}-[0-9]{2}-[0-9]{2}, .*R14로 막혔고 명령은 실행되지 않았다' docs/decisions/ADR-0005-windows-native.md
grep -E '^\| TD-14 ' docs/exec-plans/tech-debt-tracker.md | grep -qF 'commandWindows'
grep -qE '^- .*commandWindows' docs/harness/changes/20261207-codex-win-hook-exit-s0.md
git diff --quiet origin/main...HEAD -- .claude/settings.json
node scripts/harness.ts doc-lint
```

## 금지사항

- `.codex/hooks.json`의 `command`와 `matcher`를 바꾸지 마라. 이유: macOS·Linux에서 막고 있고, 바꾸면 그 머신들의 훅 신뢰가 풀려 다시 저장할 때까지 훅이 돌지 않는다.
- `scripts/hooks/`와 `.claude/settings.json`을 바꾸지 마라. 이유: Claude Code 훅의 동작을 바꾸지 않는다(Issue #289 수용 기준).
- 시험에서 `git clean`을 실제로 실행하지 마라(훅 입력으로만 넘긴다). 실제 세션 확인에서는 없는 경로만 쓴다. 이유: R14.
- Windows에서 PowerShell·cmd 테스트를 건너뛰지 마라. 이유: 이 결함은 Windows의 셸에서만 드러나고 CI는 Linux다.
- 실제로 돌리지 않은 Windows 테스트·세션의 결과를 적지 마라. 이유: 완료 기준이 그 줄을 본다. 제작자가 알려 준 결과만 적는다.
- 계획 검증 승인 전에 구현하지 마라. 이유: 절차서 2절.
