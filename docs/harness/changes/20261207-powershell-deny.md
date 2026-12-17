# 변경 조각: 20261207-powershell-deny

## CHANGELOG

- Claude Code 대화 세션에서 `PowerShell` 도구를 통째로 거부한다(Issue #291, `.claude/settings.json`의 `permissions.deny`). `Bash(...)` deny 규칙은 이 도구에 걸리지 않아, Windows에서 `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`로 이 도구를 켜면 L1 훅만 남았다. 범위를 좁힌 `PowerShell(...)` 규칙은 꺼져 있던 도구를 켜므로 쓰지 않는다

## 설계서 변경 이력

- 13.1절 "훅의 셸 방언"에 Claude Code의 `PowerShell` 도구를 대화 세션과 runner 모두 거부한다는 것과 범위를 좁힌 `PowerShell(...)` 규칙을 두지 않는 이유를 적었다(Issue #291)
