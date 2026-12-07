# Step 0: windows-exit

## 읽어야 할 파일

- 계획 `docs/exec-plans/active/20261207-codex-win-hook-exit/plan.md`의 수용 기준·비범위·의사결정 로그
- `.codex/hooks.json`, `scripts/hooks/guard.ts`, `scripts/hooks/decide.ts`(훅 입력의 모양)
- `scripts/test/helpers.ts`(`HARNESS_ROOT`, `tmp`), `scripts/test/command-position.test.ts`의 `compareWithShell`(셸이 없을 때의 처리)
- `docs/decisions/ADR-0002-codex-hooks-sandbox.md`, `docs/decisions/ADR-0005-windows-native.md`의 Issue #289 줄, `docs/exec-plans/tech-debt-tracker.md`의 TD-14

## 작업

테스트를 먼저 쓰고, 구현 전에 실패하는 것을 확인해 계획의 진행 로그에 적는다(R5).

1. **테스트** `scripts/test/codex-hook.test.ts`(새 파일). 명령 글은 `.codex/hooks.json`에서 읽는다. 훅 입력은 `{ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd }`를 stdin으로 넘긴다. 실행 폴더는 따로 적지 않으면 리포 루트다.
   - 수용 기준 1: `hooks.PreToolUse`가 항목 하나, 그 안의 훅도 하나이고 `matcher`·`type`·`command`·`commandWindows`가 정한 글과 같다.
   - 수용 기준 2: PowerShell. Windows는 `powershell.exe`(없으면 실패), 그 밖의 OS는 `pwsh`(없으면 그 테스트를 건너뛴다고 알린다). 막을 입력, 허용 입력, `guard.ts`가 없는 `tmp()` 폴더의 세 경우.
   - 수용 기준 3: Windows에서만 cmd. 인자는 Codex처럼 `/c "<commandWindows>"`를 그대로 넘긴다(`windowsVerbatimArguments`).
   - 수용 기준 4: Windows가 아닐 때 `sh -c <command>`.
2. **구현** `.codex/hooks.json`의 훅에 수용 기준 1의 `commandWindows`를 더한다.
3. **문서**
   - ADR-0002: "확인한 것"에 Codex가 훅을 세션 셸로 실행한다는 것과 근거 소스(태그, 파일), 막는 조건(종료 코드 2와 stderr), `commandWindows`와 훅 신뢰의 관계를 적는다. `codex exec`(runner)도 같은 코드라 Windows runner의 Codex 세션도 같은 경로라고 적는다(소스로 판단했고 실제로 돌려 보지는 않았다).
   - ADR-0005: Issue #289 줄에 고친 방법과 실제 세션의 결과(수용 기준 5)를 적는다.
   - TD-14: 같은 내용으로 고친다. 남은 것이 없으면 해결로, 있으면 남은 것만 적는다.
   - 하위 폴더에서 연 Codex의 상대 경로 문제를 새 TD로 등록한다.
   - 변경 조각 `docs/harness/changes/20261207-codex-win-hook-exit-s0.md`(`## CHANGELOG` 한 줄. 설계서는 고치지 않는다).
4. **확인**: AC와 `node scripts/harness.ts check`. 실제 세션의 결과(수용 기준 5·6)를 계획의 "검증 방법과 결과"에 적는다.

## Acceptance Criteria

```bash
node --test scripts/test/codex-hook.test.ts
node --test scripts/test/guard.test.ts
grep -qF 'commandWindows' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qF 'rust-v0.172.0' docs/decisions/ADR-0002-codex-hooks-sandbox.md
grep -qF 'commandWindows' docs/decisions/ADR-0005-windows-native.md
grep -E '^\| TD-14 ' docs/exec-plans/tech-debt-tracker.md | grep -qF 'commandWindows'
grep -qE '^- .*commandWindows' docs/harness/changes/20261207-codex-win-hook-exit-s0.md
git diff --quiet origin/main...HEAD -- .claude/settings.json
node scripts/harness.ts doc-lint
```

## 금지사항

- `.codex/hooks.json`의 `command`와 `matcher`를 바꾸지 마라. 이유: macOS·Linux에서 막고 있고, 바꾸면 그 머신들의 훅 신뢰가 풀려 다시 저장할 때까지 훅이 돌지 않는다.
- `scripts/hooks/`와 `.claude/settings.json`을 바꾸지 마라. 이유: Claude Code 훅의 동작을 바꾸지 않는다(Issue #289 수용 기준).
- 시험에서 `git clean`을 실제로 실행하지 마라(훅 입력으로만 넘긴다). 실제 세션 확인에서는 없는 경로만 쓴다. 이유: R14.
- Windows에서 PowerShell 테스트를 건너뛰지 마라. 이유: 이 결함은 Windows의 PowerShell에서만 드러난다.
- 계획 검증 승인 전에 구현하지 마라. 이유: 절차서 2절.
