---
status: active
related_code: [scripts/lib/exec.ts, scripts/hooks/shell.ts, .gitattributes]
review_cycle: on-change
---

# ADR-0005: macOS와 Windows 네이티브를 함께 쓴다

- 날짜: 2026-11-11
- 상태: 채택 (제작자 대화 결정). Windows 실기 검증은 TD-14
- 관련: 설계서 0절 지원 범위, E5, 4.5절, 6절, 13.1~13.2절, 14.2절, Q4, R14, R20, [ADR-0001](ADR-0001-script-language.md), [ADR-0002](ADR-0002-codex-hooks-sandbox.md)

## 맥락

- 설계서는 Windows를 스크립트 언어 선택(ADR-0001)에서만 고려했고, 운영·보안 규칙은 "에이전트가 실행되는 Mac" 하나를 전제했다.
- 제작자는 Mac과 Windows를 함께 쓰고, Windows에서는 **WSL이 아니라 Windows 네이티브**로 작업하기로 했다(대화, 2026-11-11). 게임 개발(Q1)은 Windows에서 할 가능성이 크다.
- 그대로 두면 Windows에서 다음이 깨진다.
  - step AC는 ```bash 블록인데 runner가 `cmd.exe`로 실행한다.
  - Windows Git 기본값(`core.autocrlf=true`)으로 받으면 작업 트리가 CRLF가 되어 Prettier(LF) `fmt --check`가 전부 실패하고, patch-id 결속(10.3절)과 캐시 키가 OS마다 달라진다.
  - L1 훅이 POSIX 셸 문법만 해석해 PowerShell·cmd 명령(`Remove-Item -Recurse`, `rd /s`, `$env:GH_TOKEN=…`)을 못 막는다. Claude Code는 Git Bash가 없으면 `PowerShell` 도구를 쓰는데 훅 matcher에 이 도구가 없다.
  - R20의 자격증명 차단이 macOS 키체인만 다룬다.
  - npm으로 설치한 에이전트 CLI(`claude.cmd`, `codex.cmd`)는 셸 없이 실행할 수 없다.
  - 개발용 `.env` 심볼릭 링크는 개발자 모드·관리자 권한 없이 실패한다.
  - 여러 머신이 같은 작업자 이름(`runner-1`, `session`)을 쓰면 서로의 계획을 자기 것으로 본다.

## 결정

- **지원 OS**: 에이전트가 실행되는 머신은 macOS와 Windows 네이티브다. CI 러너는 Linux다.
- **Windows 전제 조건**: Git for Windows(Git Bash 포함), Node 22.18 이상. 에이전트 CLI는 셸 없이 실행할 수 있는 네이티브 실행 파일(`.exe`)로 설치하거나, 머신별 환경 변수 `HARNESS_CLAUDE_CMD`·`HARNESS_CODEX_CMD`에 `.exe` 경로를 지정한다(runner가 설정값보다 먼저 쓴다). `harness.config.json`의 `agents.<도구>.cmd`는 모든 머신이 함께 쓰므로, 한 머신의 Windows 경로를 적으면 다른 머신이 깨진다(Issue #284).
- **명령 문자열의 셸**: step AC와 프로파일 표준 명령은 POSIX `sh` 문법 하나로 쓴다. macOS·Linux는 `/bin/sh`, Windows는 Git Bash로 실행한다. Git Bash를 찾지 못하면 실행하지 않는다(cmd.exe로 대신 실행하지 않는다). WSL의 `bash.exe`는 Windows 네이티브가 아니므로 쓰지 않는다.
- **줄바꿈**: 텍스트 파일은 LF로 고정한다(`.gitattributes`의 `* text=auto eol=lf`). `.gitattributes`는 보호 경로다.
- **L1 훅의 셸 방언**: 훅은 POSIX, PowerShell, cmd 방언을 해석한다. `powershell -Command`, `pwsh -c`, `-EncodedCommand`, `cmd /c` 안의 명령도 재귀로 본다. 명령 이름은 대소문자와 `.exe` 등 확장자를 무시하고 비교한다. Claude Code `PowerShell` 도구는 PowerShell로, Windows에서 그 밖의 셸 도구(Codex)는 형식을 실측하기 전이므로 POSIX와 PowerShell 두 방식으로 모두 판정해 하나라도 걸리면 막는다. runner의 Claude 세션은 Windows에서도 `Bash` 도구(Git Bash)만 쓴다.
- **자격증명 위생(E5·R20)**: "에이전트가 실행되는 Mac"을 "에이전트가 실행되는 모든 머신"으로 넓힌다. Windows에서는 `gh auth logout`에 더해 자격 증명 관리자의 `git:https://github.com` 항목(Git Credential Manager)에 제작자 토큰이 없어야 한다. L1은 OS 자격증명 저장소(macOS 키체인, Windows 자격 증명 관리자, git 자격증명 도우미) 조회와 토큰 환경 변수 변경(PowerShell `$env:`, cmd `set`·`setx` 포함)을 막는다.
- **작업자 이름**: runner `--worker`와 대화 세션 `HARNESS_WORKER`는 머신마다 고유하게 정한다(예: `mac-session`, `win-runner-1`).
- **개발용 `.env` 연결**: 심볼릭 링크 → 실패하면 하드 링크. 복사하지 않는다(키를 교체해도 복사본이 남는다).

## 버린 대안

| 대안                                      | 버린 이유                                                                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| WSL2에서 작업                             | POSIX 전제가 대부분 유지되지만, 제작자가 Windows 네이티브를 택했다(게임 엔진·도구가 Windows 쪽) |
| AC를 cmd.exe로 실행(현행 유지)            | Mac에서 쓴 AC(`VAR=x cmd`, 작은따옴표, `\` 줄 잇기)가 다른 뜻이 되어 실패 횟수만 쌓인다         |
| PowerShell을 표준 셸로                    | macOS·Linux CI와 문법이 갈린다. Mac에서 PowerShell 설치를 강제하게 된다                         |
| OS별 AC 두 벌                             | 계획 검증 해시(10.3절)와 작성·검토 비용이 두 배가 되고, 두 벌이 어긋나도 알 수 없다             |
| 에이전트 CLI `.cmd`를 cmd.exe로 감싸 실행 | 프롬프트·JSON 인자의 인용 규칙을 실측 없이 맞출 수 없다                                         |

## 남은 위험과 확인 항목

- 이 결정을 만든 세션은 macOS에서만 검증했다. Windows 분기는 플랫폼·환경을 주입한 단위 테스트로만 확인했다. Windows 머신에서 처음 작업하기 전에 실측한다(TD-14): 훅이 실제로 실행되고 종료 코드 2로 막는지(`PowerShell` 도구 matcher, `$CLAUDE_PROJECT_DIR` 확장), runner가 Git Bash로 AC를 실행하는지, 하드 링크 대체, `.gitattributes` 아래 `fmt --check`.
  - 2026-11-30 제작자 Windows PC에서 실측했다(Issue #283, 결과는 TD-14): 훅 프로세스의 PowerShell·cmd·POSIX 방언 차단, Claude Code의 Bash·Write 도구 차단(`$CLAUDE_PROJECT_DIR` 확장), Git Bash 실행, 하드 링크 대체, `fmt --check`가 통과했다. npm으로 설치한 Codex(codex-cli 0.167.2, `%APPDATA%\npm`)는 PATH에서 래퍼 `codex.cmd`가 먼저 걸려 runner의 `resolveAgentCommand('codex')`가 거부했다(Issue #284. PR #285부터 `HARNESS_CODEX_CMD`에 패키지 안 `codex.exe`를 지정한다).
  - 같은 날 제작자가 남은 두 항목을 확인했다(Issue #290, 결과는 TD-14): `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`로 켠 `PowerShell` 도구도 훅이 R14로 막았다. 그 도구를 켜면 `Bash(...)` deny 규칙은 걸리지 않고 L1 훅만 남는다(Issue #291에서 도구를 거부했다. 아래 "검토 기록"). Codex 훅은 막지 못했다(아래 줄, Issue #289).
- **Windows에서 훅 자체가 실행되지 못하면 막지 못한다.** 예를 들어 훅 명령의 셸이 `node`를 못 찾으면 종료 코드가 2가 아니라서 Claude Code는 경고만 하고 도구를 실행한다. 이 경우 R20은 E5로만 지켜진다.
- **제작자 Windows PC의 Codex 세션에서 L1 훅이 막지 못했다**(2026-11-30 실측, Issue #289). 관측 조건: main 체크아웃, 프로젝트 훅(`.codex/hooks.json`) 신뢰가 저장된 대화형 Codex(TUI 0.172.0), Windows PowerShell 5.1. 훅 신뢰가 저장된 상태에서도 훅은 불렸고 `guard.ts`가 R14 메시지를 냈지만, 종료 코드 2가 PowerShell 5.1의 `-Command`를 거치며 1로 바뀌어 명령이 실행됐다. 원인 재현(`powershell -Command`만 2를 1로 바꾸고 `node` 직접·`cmd /c`는 2)으로 보면 Codex가 훅을 PowerShell 5.1로 실행하는 다른 Windows 세션(무인 `codex exec` 포함)도 같을 것으로 보이나 확인하지 않았다. 고칠 때까지 Windows의 Codex는 R20을 E5에 기댄다. 셸 도구 페이로드 형식의 나머지는 TD-8과 함께 본다.
  - 고친 방법(Issue #289): `.codex/hooks.json`의 Windows 전용 명령 `commandWindows`가 훅의 실패를 PowerShell과 cmd에서 모두 종료 코드 2로 낸다. 근거 소스는 ADR-0002의 "Windows의 Codex 훅" 절에 있다.
  - Windows runner(소스로 판단, 실행하지 않음): runner의 `codex exec` 세션도 같은 셸로 훅을 실행하므로 `commandWindows`가 적용된다.
  - 실제 세션(관측, Windows): 2026-12-11, 제작자 Windows PC(Windows 11 Home 10.0.26300, Windows PowerShell 5.1.26100.9818, codex-cli 0.172.0)의 대화형 Codex에서 `git clean -f -- td14-nonexistent-probe`가 R14로 막혔고 명령은 실행되지 않았다.
- L0(샌드박스)의 Windows 지원은 4단계 전에 확인한다(Q4).
- CI는 Linux 러너만 쓴다. 하네스 스크립트의 Windows·macOS 회귀는 CI가 잡지 못한다(TD-15, 비용 Q16).

## 검토 기록

- 2026-11-12 (Issue #37): R8 검토. Git Bash 실행·WSL bash 거부(`lib/exec.ts`), `.cmd` 래퍼 거부(`runner/agents.ts`), PowerShell·cmd 방언과 Windows 규칙(`hooks/`), `.env` 하드 링크 대체(`commands/task.ts`), runner 권한 프로필의 `PowerShell` 거부가 그대로다. ADR 뒤 변경(#14~#34)은 Windows 결정과 무관하다. 결정 유효, 본문 수정 없음. Windows 실측은 여전히 TD-14.
- 2026-11-30 (Issue #284): "Windows 전제 조건"에 머신별 환경 변수 `HARNESS_CLAUDE_CMD`·`HARNESS_CODEX_CMD`를 더했다(`runner/agents.ts`의 `resolveAgentCommand`, `lib/exec.ts`의 `envGet` 내보내기). 제작자 Windows PC에서 npm으로 설치한 Codex의 `codex.cmd`가 PATH에서 먼저 걸려 runner가 `--tool codex`로 시작하지 못했다(Issue #283 실측). `.cmd` 래퍼 거부는 그대로다.
- 2026-12-07 (Issue #291): 대화 세션에서도 Claude Code의 `PowerShell` 도구를 통째로 거부한다(`.claude/settings.json`의 `permissions.deny`에 `PowerShell`). runner 프로필은 전부터 그렇다. 하네스는 Windows에서 Git Bash가 필요하고 `Bash` 도구로 일하므로 잃는 것은 `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`로 이 도구를 켜는 길이다.
  - 근거([Claude Code 문서](https://code.claude.com/docs/en/tools-reference) "Bash deny rules also turn off the PowerShell tool", 2026-12-07 확인): `Bash(...)` deny 규칙은 `PowerShell` 도구를 막지 않는다. 그래서 Git Bash가 있는 Windows에서 Bash deny 규칙이 있으면 Claude Code가 이 도구를 끈다. 이 변수를 1로 두거나 범위를 좁힌 `PowerShell(...)` 규칙을 설정에 두면 도로 켜진다. 도구 이름만 적은 deny 규칙은 그 도구를 세션에서 없앤다([권한 문서](https://code.claude.com/docs/en/permissions)).
  - 버린 대안: `Bash(...)` deny 4개를 `PowerShell(git push --force *)` 꼴로 옮겨 적는다(Issue #291의 첫 제안). 평소 꺼져 있던 도구를 모든 Windows 세션에서 켜게 된다.
