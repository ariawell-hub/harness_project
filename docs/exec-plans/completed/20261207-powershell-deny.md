---
id: 20261207-powershell-deny
issue: 291 # GitHub Issue 번호
type: feat # 브랜치 접두어
status: completed # draft | active | blocked | completed | abandoned
size: small
risk: high # low | normal | high
author: claude-code
owner: mac-session
claimed_at: 2026-12-07T10:23:02+09:00
---

# PowerShell 도구를 켠 Claude Code 세션에 Bash(...) deny 규칙이 걸리지 않는다 (CLAUDE_CODE_USE_POWERSHELL_TOOL=1)

- 목표: `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`로 연 Windows의 Claude Code 세션이 `Bash(...)` deny 규칙(force push, PR 승인, 토큰 출력)을 `PowerShell` 도구로 돌아가지 못하게 한다(Issue #291). 설정값 하나(`PowerShell` 거부)를 더한다.
- 변경:
  - `.claude/settings.json`의 `permissions.deny`에 `PowerShell`을 더한다.
  - `scripts/test/guard.test.ts`: 두 권한 설정이 `PowerShell`을 통째로 거부하고 범위를 좁힌 `PowerShell(...)` 규칙이 없음을 확인한다.
  - `scripts/test/session-hook.test.ts`: 권한 목록을 고정한 기대값에 `PowerShell`을 더한다.
  - 설계서 13.1절, ADR-0005, TD-14, 변경 조각.
- 검증: `node --test scripts/test/guard.test.ts scripts/test/session-hook.test.ts`, `node scripts/harness.ts doc-lint`. 전체 `check`는 push 직전 로컬(`&&`)과 PR의 필수 체크(CI)가 본다.

## 수용 기준

1. `.claude/settings.json`과 `.claude/runner-settings.json`의 `permissions.deny`에 `PowerShell`이 있고, 두 파일의 권한 규칙에 `PowerShell(`로 시작하는 것이 없다(테스트).
2. 결정과 근거가 ADR-0005, 설계서 13.1절, TD-14에 있다. `doc-lint`가 통과한다.

## 관련 파일·문서

<!-- 바꿀 파일·폴더 경로를 백틱으로 감싸 적는다(glob 가능, 폴더는 그 아래 전부). 읽기만 할 파일은 "읽기만"으로 시작하는 항목에 따로 적는다. 범위 밖 변경 검사(scope, R18)의 기준 -->

- `.claude/settings.json`
- `scripts/test/guard.test.ts`
- `scripts/test/session-hook.test.ts`
- `docs/harness/design.md`
- `docs/decisions/ADR-0005-windows-native.md`
- `docs/exec-plans/tech-debt-tracker.md`
- `docs/harness/changes/20261207-powershell-deny.md`
- 읽기만: `.claude/runner-settings.json`, `scripts/runner/agents.ts`

## 진행 로그

- 2026-12-07 접수: 제작자가 대화에서 열린 Issue부터 해결하라고 지시했다.
- 2026-12-07 조사: Claude Code 문서(tools-reference, permissions)를 읽었다. `Bash(...)` deny 규칙은 `PowerShell` 도구를 막지 않고, 범위를 좁힌 `PowerShell(...)` 규칙을 두면 꺼져 있던 도구가 켜진다.
- 2026-12-07 구현: 테스트를 먼저 썼다. 고치기 전 설정에서 새 테스트가 `.claude/settings.json: PowerShell 도구를 쓰지 않는다`로 실패했고, 설정에 `PowerShell`을 더한 뒤 통과했다.
- 2026-12-07 첫 `check`가 실패했다: `scripts/test/session-hook.test.ts`가 `.claude/settings.json`의 권한 목록을 글자 그대로 고정해 두었다. 거부 규칙을 일부러 더한 것이므로 기대값에 `PowerShell`을 더했다.

## 의사결정 로그

- 결정: `PowerShell` 도구를 통째로 거부한다. / 이유: 하네스는 Windows에서 Git Bash(`Bash` 도구)로 일하고(ADR-0005) runner는 이미 이 도구를 거부한다. 평소 대화 세션에도 이 도구는 꺼져 있어, 바뀌는 것은 변수로 켜는 길뿐이다. / 버린 대안: (1) Issue의 첫 제안인 `PowerShell(git push --force *)` 꼴의 규칙 4개. 문서에 따르면 그런 규칙이 있으면 이 도구가 켜진다. 막으려던 도구를 모든 Windows 세션에서 켜게 되고, 켜지면 Claude가 이 도구를 기본 셸로 쓴다. (2) 그대로 두고 문서에만 적는다. 훅이 실행되지 못할 때의 두 번째 방어선이 없다.
- 결정: 훅 matcher의 `PowerShell`과 훅의 PowerShell 해석은 그대로 둔다. / 이유: 거부 규칙이 듣지 않거나 다른 설정이 덮을 때의 방어선이고, `powershell -Command` 같은 명령의 해석에도 쓴다.
- 결정: 실제 Windows 세션 확인은 병합 조건이 아니다. Issue #289의 Windows 확인을 요청할 때 함께 부탁한다. / 이유: 막는 쪽으로만 바꾸는 설정이라, 거부가 듣지 않아도 지금보다 나빠지지 않는다.

## 발견 사항

- 없음

## 검증 결과

- 수용 기준 1: `node --test scripts/test/guard.test.ts scripts/test/session-hook.test.ts` 통과.
- 수용 기준 2: `node scripts/harness.ts doc-lint` 통과.
