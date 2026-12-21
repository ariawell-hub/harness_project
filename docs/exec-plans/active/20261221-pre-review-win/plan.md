---
id: 20261221-pre-review-win
issue: 319 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: active # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: win-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-21T14:22:05+09:00 # new-task가 채운다
---

# pre-review를 Windows 네이티브에서도 돌게 한다 (ADR-0008 A2 후속)

## 목표와 수용 기준

push 전 사전 리뷰 명령 `pre-review`(계획 `20261129-pre-review`, PR #282)는 Linux·macOS에서만 확인됐다. 제작자의 Windows PC(Windows 11, Node 24.12.0, Codex CLI 0.178.0)에서는 이 명령의 테스트 36개 가운데 23개가 실패했다(2026-12-16, Issue #278 댓글). CI는 Linux에서만 돌아 드러나지 않았다. 고친 커밋은 PR #282 브랜치에 있었지만 push 전에 PR이 병합되어 main에 들어가지 않았다. 그 변경을 이 계획으로 다시 올린다. 격리 수준은 Linux·macOS와 같게 둔다.

수용 기준(Windows는 `process.platform === 'win32'`):

1. **사전 측정**: Windows에서는 각 측정을 Windows PowerShell(`-NoProfile -NonInteractive -EncodedCommand`)로 `codex sandbox` 안에서 돌린다. 막힌 것은 종료 코드 5(접근 거부: `UnauthorizedAccessException`, Win32 오류 5, 소켓 오류 10013)일 때만 센다. 경로가 틀렸거나 측정 도구가 실패한 것처럼 다른 이유면 막힌 것이 아니라 사전 측정 실패(종료 코드 2)다.
2. **측정 항목**: Linux·macOS의 항목(`pr_read`, `pr_write`, `tmp_write`, `work_list`, `codex_home_read`, `home_marker_read`, `main_read`, `env_marker`, `ancestor_environ`, `network`, `sudo`)을 모두 Windows 방법으로 재고, `home_list`(홈 폴더 목록 보기, 막혀야 한다)를 더 잰다. `network`는 주소 접속이 10013으로 끝나야 막힌 것이다(이름 풀이 실패는 오프라인과 가릴 수 없다). `ancestor_environ`은 자기 자신과 콘솔(`conhost`) 말고 메모리를 읽을 수 있는 프로세스가 하나라도 있으면 열린 것이다.
3. **판정 설정**: Windows에서는 `-c` 인자에 `windows.sandbox="mxc"`와, 샌드박스 안 git이 홈의 설정을 읽지 않게 하는 `shell_environment_policy.set.GIT_CONFIG_GLOBAL="NUL"`, UTF-8 파일 읽기 안내(`developer_instructions`)를 더한다. 판정 폴더가 홈 아래면 거부 목록에서 홈만 뺀다. 나머지 거부 폴더(`CODEX_HOME`, main 체크아웃, worktree, 작업 폴더, 측정용 빈 `CODEX_HOME`) 가운데 판정 폴더의 조상이 있으면 판정하지 않는다(종료 코드 2).
4. **실행 파일**: Windows에서는 Codex 실행 파일로 환경 변수 `HARNESS_CODEX_CMD`를 설정값보다 먼저 쓰고, 확장자 없는 이름에는 `.exe`를 붙여 찾는다. `.cmd`·`.bat` 래퍼는 이름으로 주든 경로로 주든 거부하고 부르지 않는다(종료 코드 2). 찾은 파일이 worktree·판정 폴더·main 체크아웃 안이면 지금처럼 거부한다. git·gh는 검사한 파일이 있는 폴더를 PATH 맨 앞에 두고, 그 PATH로 다시 골라도 같은 파일이 나오는지 확인한다. 명령이 도는 동안 `NoDefaultCurrentDirectoryInExePath`를 두어 현재 폴더의 실행 파일이 먼저 골라지지 않게 한다.
5. **실행 기록**: 모든 OS에서 `tool_call` 항목 가운데 도구가 `exec`·`wait`인 것(코드 모드 묶음)만 빼고 `scanCodexRun`에 넘긴다. 다른 도구의 `tool_call`은 지금처럼 거부한다(종료 코드 2). CI의 검사 함수와 허용 목록은 바꾸지 않는다.
6. **Linux·macOS 동작은 그대로다**: 측정 명령, 기대, 거부 목록, bin 폴더 방식이 바뀌지 않는다. 기존 테스트의 단언은 Windows 분기를 더할 뿐 Linux 쪽 값을 바꾸지 않는다.
7. `scripts/test/pre-review.test.ts`, `scripts/test/codex-auth.test.ts`가 Windows와 Linux에서 모두 통과한다(Linux는 CI의 `check`, Windows는 제작자 PC에서 돌린 결과를 진행 로그에 적는다).

## 범위 / 비범위

- 범위: `pre-review`의 Windows 분기와 그 테스트, 코드 모드 묶음 처리, 절차서 5절 "push 전 사전 리뷰"에 Windows 준비 한 줄, Windows에서 찾은 기술 부채 셋(TD-80~82) 등록, 변경 조각.
- 비범위
  - CI 판정의 프롬프트·스키마·워크플로와 실행 기록 검사(`scripts/ci/codex-scan.ts`의 `CODEX_ALLOWED_ITEMS`). 이유: CI와 같은 판정을 로컬에서 받는 것이 목적이다.
  - 전역 지침 파일(`~/.codex/AGENTS.md`)이 있는 PC의 처리, 로컬 리뷰를 서브에이전트로 돌리기, 작업 범위에 따른 리뷰어 수 구분(제작자 결정 2026-12-16). 따로 다룬다.
  - runner의 사전 리뷰(#317), `killTree`의 pid 재사용 위험(TD-71).

## 관련 파일·문서

- `scripts/commands/pre-review.ts`
- `scripts/test/pre-review.test.ts`
- `scripts/test/codex-auth.test.ts`
- `scripts/test/fixtures/fake-codex.ts`
- `docs/harness/workflow.md`
- `docs/exec-plans/tech-debt-tracker.md`
- `docs/harness/changes/20261221-pre-review-win-s0.md`
- 읽기만: `scripts/ci/codex-auth.ts`, `scripts/ci/codex-scan.ts`, `scripts/lib/exec.ts`, `docs/exec-plans/completed/20261129-pre-review/`, `docs/decisions/ADR-0005-windows-native.md`

## step 목록

- step0 windows: `pre-review`의 사전 측정과 판정을 Windows 네이티브에서 돌게 하고 테스트를 Windows와 Linux에서 통과시킨다

## 진행 로그

- 2026-12-21 접수: PR #282가 2026-12-17에 이 PC의 Windows 수정 없이 병합됐다(병합된 head `51cae72`). 수정 커밋은 로컬 브랜치 `keep/20261129-pre-review-win`(`30bbc91`)에 있다. 제작자가 새 Issue와 PR로 올리라고 지시해 봇이 Issue #319를 등록했다. 계획은 그 브랜치에서 한 일(실제 Codex로 찾은 문제, 로컬 사전 리뷰 3회의 지적과 고친 방법)을 바탕으로 쓴다.
  - 계획 head의 사전 리뷰: main 체크아웃의 `pre-review`가 종료 코드 2로 끝났다("git 실행 파일(git)을 찾지 못했다". Windows에서 `.exe`를 붙여 찾지 않는다, 이 계획이 고치는 문제). 사전 리뷰 없이 올린다(절차서 5절).
- 2026-12-21 계획 검증 1라운드(head `85cedf7`): `review/claude` 승인(지적 없음), `review/codex` 수정 요청(P1 3). 모두 받아들여 step0의 테스트를 더했다.
  - F1(접근 거부와 측정 실패를 가르는 판정의 회귀 테스트가 없다): 가짜 Codex가 한 측정만 정한 종료 코드로 끝내는 시나리오를 더하고, Windows에서 막힘 측정이 6이면 종료 코드 2·항목 이름·`exec` 미호출, 5면 판정까지 가는 것을 단언한다(다른 OS는 지금처럼 0이 아니면 막힘).
  - F2(네트워크 측정 테스트가 호스트의 방화벽에 달렸다): 실제 연결을 하지 않고 `New-Object`를 대신하는 테스트 대역으로 연결 성공, 이름 풀이 실패 뒤 10013, 시간 초과, 다른 소켓 오류, 측정 도구 실패를 잰다. 실제 연결 결과는 Windows 손 확인(사전 측정)으로 본다.
  - F3(Codex 실행 파일의 우선순위와 거부 조건을 확인하는 테스트가 없다): 설정값과 환경 변수에 다른 가짜를 두고 실제로 불린 실행 파일을 단언한다(이름의 대소문자, 공백뿐인 값, `.cmd` 경로와 이름, 금지 폴더 안의 파일). 지금 구현은 `.cmd` 경로를 거부하지 않고 띄우다 측정 실패로 끝나므로, `.cmd`·`.bat`을 거부하도록 수용 기준 4와 step0 작업에 더했다.
  - 다시 올리기 전 사전 리뷰도 같은 이유(종료 코드 2, git을 찾지 못함)로 하지 못했다.

## 의사결정 로그

- 결정: Windows에서 판정 폴더가 홈 아래면 거부 목록에서 홈만 빼고, 사전 측정 `home_list`로 홈이 막혔는지 확인한다(2026-12-16). / 이유: Windows의 임시 폴더는 홈 아래라 홈을 거부하면 판정 폴더도 읽지 못한다(`writeCodexConfig`의 조상 검사도 거절한다). 권한 프로필은 적은 곳만 읽게 하므로 홈은 목록에 없어도 막힌다. 나머지 거부 폴더는 그대로 넣고, 그 가운데 판정 폴더의 조상이 있으면 판정하지 않는다. / 버린 대안: 판정 폴더를 홈 밖에 둔다(만들 수 있는 위치가 PC마다 다르다), 홈의 하위 폴더를 하나씩 거부한다(새 폴더를 놓친다).
- 결정: Windows의 샌드박스는 `mxc`로 정한다(2026-12-16). / 이유: 이 설정에서 관리자 권한 없이 읽기 거부가 지켜지는 것을 확인했다. 쓸 수 없는 PC면 `pr_read`가 실패해 판정하지 않는다. / 버린 대안: `unelevated`(읽기 거부를 지원하지 않는다), `elevated`(관리자 설정이 필요하다).
- 결정: Windows는 Codex 실행 파일로 환경 변수 `HARNESS_CODEX_CMD`를 먼저 쓴다(2026-12-16). / 이유: npm이 까는 `codex`는 `.cmd` 래퍼라 셸 없이 실행할 수 없고, runner도 같은 변수를 쓴다(ADR-0005). 값은 사용자의 환경에서 오고, worktree·판정 폴더·main 체크아웃 안이면 똑같이 거부한다.
- 결정: 코드 모드 묶음(`tool_call`의 `exec`, `wait`)은 로컬에서만 실행 기록 검사 앞에서 뺀다(2026-12-16). / 이유: 묶음 안의 명령은 `command_execution`으로 따로 남아 검사된다. 다른 도구는 그대로 거부한다. / 버린 대안: CI와 함께 쓰는 `CODEX_ALLOWED_ITEMS`에 더한다(CI 검사를 넓힌다. CI의 0.167.2에는 이 항목이 없다), 코드 모드를 끈다(`features.code_mode_host=false`면 셸 명령까지 막힌다).
- 결정: Windows 판정의 UTF-8 안내는 프롬프트가 아니라 `developer_instructions` 설정으로 준다(2026-12-16). / 이유: 프롬프트는 CI와 같은 글이어야 한다(`pinnedPrompt`). Windows PowerShell 5.1은 BOM 없는 UTF-8 파일을 ANSI로 읽어 한글 검색이 틀린다. / 버린 대안: 프롬프트에 덧붙인다(CI와 글이 달라진다), PowerShell 7을 요구한다(설치가 늘고 Codex가 고르는 셸을 정할 수 없다).
- 결정: Windows의 git·gh는 링크를 담은 bin 폴더 대신, 검사한 파일이 있는 폴더를 PATH 맨 앞에 두고 다시 골라 같은지 확인한다(2026-12-16). / 이유: Windows의 파일 심볼릭 링크는 권한이 필요하고, `git.exe`는 제자리에서만 돈다(같은 폴더의 다른 파일을 찾는다). / 버린 대안: 하드 링크·복사(`git.exe`가 돌지 않는다).

## 발견 사항

- Windows의 Node 24.12.0에서 `fs.rmSync`는 ASCII가 아닌 글자가 든 경로를 받으면 예외 없이 프로세스째 끝난다(종료 코드 127). 이 명령은 `unlinkSync`를 쓴다. 하네스의 다른 파일에도 `rmSync`가 있다. → 처리: TD-80
- Windows에서 worktree를 현재 폴더로 git을 부르는 다른 하네스 명령도 그 안의 `git.exe`를 먼저 실행할 수 있다. → 처리: TD-81
- 같은 `codex exec`라도 CLI 버전이 다르면 실행 기록의 항목이 다르다. CI의 Codex CLI(0.167.2)를 0.178.0 이상으로 올리면 `codex-scan`이 `tool_call` 항목 때문에 판정을 거부할 수 있다. → 처리: TD-82
- 2026-12-16 Windows의 전체 `check`(옛 브랜치 head `baaf294`)에서 그 PR이 바꾸지 않은 `next.test.ts`의 테스트 1개가 실패했다(1,693개 중). 테스트 준비의 `git add -A`가 오류 문구 없이 끝났고 리포에 0바이트 `index.lock`이 남았다. 시간 초과나 실행 실패면 `runSync`가 문구를 남기므로 git이 밖에서 끝난 것으로 본다. 그 파일만 다시 돌리면 64개가 모두 통과했다. `killTree`(`scripts/lib/exec.ts`)가 이미 끝난 pid에 부르는 `taskkill`이나 그때의 메모리 부족이 원인일 수 있으나 확인하지 못했다. → 처리: 같은 위험을 적은 TD-71 (1)

## 열린 질문

- 없음

## 검증 방법과 결과

- step0 AC: 테스트 네 파일, 변경 조각, 절차서 줄, `check`.
- Windows 손 확인(AC 밖, 제작자 PC)
  - AC의 테스트를 Windows에서 돌린 결과를 진행 로그에 적는다.
  - 실제 Codex CLI로 `--probe-only`와 같은 실행(빈 `CODEX_HOME`)을 해서 항목 12개가 기대대로인지 적는다.
  - 판정까지 도는지는 이 PC에서 명령으로 확인할 수 없다(`~/.codex/AGENTS.md`가 있어 판정하지 않는다. 비범위). 같은 판정 폴더·프롬프트·스키마·설정으로 `codex exec`를 직접 불러 확인하고, 그 방법과 결과를 진행 로그에 적는다.

## 다음 할 일

- 계획만 담은 커밋을 push해 초안 PR을 열고 계획 검증(G1)을 받는다.
- 승인 뒤 `keep/20261129-pre-review-win`의 변경을 테스트 먼저 옮긴다(Windows에서 실패를 본 뒤 구현).
