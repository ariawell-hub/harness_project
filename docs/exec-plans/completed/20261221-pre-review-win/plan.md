---
id: 20261221-pre-review-win
issue: 319 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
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
- 2026-12-21 계획 검증 2라운드(head `d1946be`): 두 검증자 승인(원장 `계획 검증(G1): 해시 4bf05f9911d7 · 승인: claude, codex`). Codex의 P2 F4(래퍼 거부 테스트에 `.bat`과 대소문자 섞인 확장자)는 구현에서 넣었다.
- 2026-12-21 구현(`f9c5384`, `43a20e7`, 이후 사전 리뷰 대응 커밋): `keep/20261129-pre-review-win`의 변경을 테스트부터 옮겼다.
  - 테스트만 옮긴 상태에서 `pre-review.test.ts`는 새 함수가 없어 실패했다. `codex-auth.test.ts`는 main 판이 Windows에서 실패하고(기대 TOML의 경로 `\`) 바꾼 판이 통과한다. 코드는 그대로라 test-effect 예외 줄을 의사결정 로그에 적었다.
  - 계획 검증 대응으로 더한 테스트 가운데 F3의 셸 래퍼 사례는 옮긴 코드로 실패했고(거부하지 않고 띄우다 "사전 측정 실패: pr_read"), `resolveTool`에 거부를 넣어 통과했다. F1·F2는 옮긴 코드가 이미 그렇게 해서 처음부터 통과했다.
  - 변이 확인: Windows 판정식을 "0이 아니면 막힘"으로, `HARNESS_CODEX_CMD`를 무시하게, 네트워크가 10013이 아닌 소켓 오류도 막힘으로 세게 바꾸면 각각 해당 테스트가 실패했다(네트워크는 `43a20e7`의 코드로 다시 확인했다).
  - 옮기며 고친 것: 사전 측정 항목 설명 주석이 다른 상수 위로 밀려 있던 것.
  - 실제 Codex CLI 0.178.0 사전 측정(빈 `CODEX_HOME`, 이 worktree의 코드, LLM 없음): 12개 항목 모두 기대대로, 종료 코드 0(16초. 네트워크 수정 뒤 다시 22초).
  - 참고 판정: main의 `pre-review`가 돌지 않아, 같은 판정 폴더·프롬프트·스키마·설정으로 실제 Codex를 직접 불렀다(이 PC의 `~/.codex/AGENTS.md`가 섞일 수 있어 참고만 한다).
    - 1회(`f9c5384`, 76초, 실행 기록 검사 통과): P1 3. 네트워크 측정이 소켓 10013이 아닌 접근 거부도 막힘으로 센다 → 받아들였다. 네트워크만 따로 처리해 주소 연결의 `SocketException` 10013일 때만 5로 세고 회귀 테스트를 더했다(`43a20e7`). Windows 테스트 결과와 test-effect 예외가 계획에 없다 → 이 기록과 의사결정 로그에 적었다.
    - 2회(`5d63d9e`, 70초, 실행 기록 검사 통과): P1 2. 받아들였다.
      - 소켓을 만들다 난 10013도 막힘으로 센다: 실제 mxc 샌드박스를 따로 재 보니 소켓 생성은 되고 주소 연결에서 10013이었다. 소켓 생성 실패는 무슨 오류든 6으로 하고 회귀 테스트를 더했다.
      - 테스트가 Windows의 임시 폴더는 늘 홈 아래라고 가정한다: 판정 폴더가 홈 아래인지에 따라 기대하고, 홈을 판정 폴더 밖에 둔 실행(어느 OS든 홈을 거부한다)을 더했다.
      - 고친 코드로 실제 사전 측정 12개 항목이 다시 기대대로였다(23초).
    - 3회(`f940b1c`, 65초, 실행 기록 검사 통과): P1 2. 받아들였다. 3회에 닿아 더 돌리지 않았다(사전 리뷰 3회: 차단 지적 7개 고침).
      - 이름은 `.exe`여도 실제 파일이 래퍼인 링크를 거부하지 않는다: 입력 경로와 실제 경로를 모두 검사한다. 테스트는 파일 링크를 만들 수 있는 PC에서만 잰다. 이 PC는 권한이 없어(EPERM) 그 사례를 확인하지 못했다.
      - PowerShell은 U+2018~U+201B도 작은따옴표로 읽어, 그 글자가 든 경로면 측정 명령이 깨진다: 표지 폴더를 만들기 전에 이유를 알리고 멈춘다(종료 코드 2, 의사결정 로그).
      - 고친 코드로 실제 사전 측정 12개 항목이 다시 기대대로였다.
  - AC 테스트(Windows 11, Node 24.12.0, head `43a20e7`): `node --test` 네 파일 66개 모두 통과, 건너뜀 0(Windows 전용 `winProbes` 포함), 478초.
- 2026-12-21T16:24:22+09:00 step0 재작업: CI 판정 1라운드(head b9e7ae0) review/codex F5(P1) 대응: Windows 네트워크 측정의 첫 번째 소켓 생성 실패를 따로 6으로 끝낸다
  - CI 판정 1라운드(head `b9e7ae0`): `check`·`plan-gate`·`harness-guard` 성공, `review/claude` 승인(지적 없음), `review/codex` 수정 요청(P1 1, F5). 받아들였다.
  - F5(첫 소켓을 만들지 못해도 이름 연결 실패처럼 넘기고 주소 연결로 간다. 그 연결이 10013이면 막힘으로 센다): 첫 소켓만 만들지 못하고 주소 연결은 10013인 회귀 테스트를 더해 고치기 전 코드에서 5로 실패하는 것을 확인했다. 첫 소켓 생성도 따로 감싸 실패하면 6으로 끝내게 해 통과했다.
  - 실제 사전 측정: 처음 고친 글은 network 항목이 매번(네 번 중 네 번) 실행기 오류(`MXC launcher: backend_error: CreateProcessW failed with error code 5`, 종료 코드 1)로 끝나 "사전 측정 실패"였다(발견 사항). 같은 논리에 변수 이름만 바꾼 글로 12개 항목이 모두 기대대로였다(두 번).
  - 사전 리뷰: main의 `pre-review`는 여전히 Windows에서 돌지 않아(종료 코드 2, git을 찾지 못함) 참고 판정으로 대신했다. `27e781a`, 53초, 실행 기록 검사 통과, 승인(지적 없음, F1·F2·F3·F5 해소 확인).

## 의사결정 로그

- 결정: Windows에서 판정 폴더가 홈 아래면 거부 목록에서 홈만 빼고, 사전 측정 `home_list`로 홈이 막혔는지 확인한다(2026-12-16). / 이유: Windows의 임시 폴더는 홈 아래라 홈을 거부하면 판정 폴더도 읽지 못한다(`writeCodexConfig`의 조상 검사도 거절한다). 권한 프로필은 적은 곳만 읽게 하므로 홈은 목록에 없어도 막힌다. 나머지 거부 폴더는 그대로 넣고, 그 가운데 판정 폴더의 조상이 있으면 판정하지 않는다. / 버린 대안: 판정 폴더를 홈 밖에 둔다(만들 수 있는 위치가 PC마다 다르다), 홈의 하위 폴더를 하나씩 거부한다(새 폴더를 놓친다).
- 결정: Windows의 샌드박스는 `mxc`로 정한다(2026-12-16). / 이유: 이 설정에서 관리자 권한 없이 읽기 거부가 지켜지는 것을 확인했다. 쓸 수 없는 PC면 `pr_read`가 실패해 판정하지 않는다. / 버린 대안: `unelevated`(읽기 거부를 지원하지 않는다), `elevated`(관리자 설정이 필요하다).
- 결정: Windows는 Codex 실행 파일로 환경 변수 `HARNESS_CODEX_CMD`를 먼저 쓴다(2026-12-16). / 이유: npm이 까는 `codex`는 `.cmd` 래퍼라 셸 없이 실행할 수 없고, runner도 같은 변수를 쓴다(ADR-0005). 값은 사용자의 환경에서 오고, worktree·판정 폴더·main 체크아웃 안이면 똑같이 거부한다.
- 결정: 코드 모드 묶음(`tool_call`의 `exec`, `wait`)은 로컬에서만 실행 기록 검사 앞에서 뺀다(2026-12-16). / 이유: 묶음 안의 명령은 `command_execution`으로 따로 남아 검사된다. 다른 도구는 그대로 거부한다. / 버린 대안: CI와 함께 쓰는 `CODEX_ALLOWED_ITEMS`에 더한다(CI 검사를 넓힌다. CI의 0.167.2에는 이 항목이 없다), 코드 모드를 끈다(`features.code_mode_host=false`면 셸 명령까지 막힌다).
- 결정: Windows 판정의 UTF-8 안내는 프롬프트가 아니라 `developer_instructions` 설정으로 준다(2026-12-16). / 이유: 프롬프트는 CI와 같은 글이어야 한다(`pinnedPrompt`). Windows PowerShell 5.1은 BOM 없는 UTF-8 파일을 ANSI로 읽어 한글 검색이 틀린다. / 버린 대안: 프롬프트에 덧붙인다(CI와 글이 달라진다), PowerShell 7을 요구한다(설치가 늘고 Codex가 고르는 셸을 정할 수 없다).
- 결정: Windows의 git·gh는 링크를 담은 bin 폴더 대신, 검사한 파일이 있는 폴더를 PATH 맨 앞에 두고 다시 골라 같은지 확인한다(2026-12-16). / 이유: Windows의 파일 심볼릭 링크는 권한이 필요하고, `git.exe`는 제자리에서만 돈다(같은 폴더의 다른 파일을 찾는다). / 버린 대안: 하드 링크·복사(`git.exe`가 돌지 않는다).
- 결정: Windows에서 `.cmd`·`.bat`은 이름으로 주든 경로로 주든 `resolveTool`이 거부한다(2026-12-21, 계획 검증 F3). / 이유: Node는 셸 없이 래퍼를 실행하지 않아, 거부하지 않으면 띄우다 실패해 이유가 "사전 측정 실패: pr_read"로 보인다. 확장자의 대소문자는 가리지 않는다. / 버린 대안: 셸로 실행한다(인자 해석이 달라지고 셸이 끼어든다).
- 결정: Windows 네트워크 측정은 공통 예외 처리를 쓰지 않고, 주소 연결의 `SocketException` 10013일 때만 막힘(5)으로 센다. 소켓을 만들지 못하면 무슨 오류든 6이다(2026-12-21, 참고 판정 1·2회). / 이유: 공통 처리는 파일의 접근 거부(`UnauthorizedAccessException`, Win32 5)도 막힘으로 세서, 소켓을 만들지 못한 것도 네트워크가 막힌 것으로 보였다. / 버린 대안: 공통 처리에서 접근 거부의 종류를 줄인다(파일 측정의 판정까지 바뀐다).
- 결정: Windows에서 측정 경로(판정·작업 폴더, 홈, main 체크아웃, worktree의 git 폴더, `CODEX_HOME`, 임시 폴더)에 U+2018~U+201B가 있으면 측정 전에 멈춘다(2026-12-21, 참고 판정 3회). / 이유: 그런 경로면 지금도 측정이 실패해 판정하지 않는다. 멈추면 결과는 같고 이유가 분명하다. 겹쳐 인용했을 때 PowerShell이 원래 글자를 남기는지는 확인하지 못했다. / 버린 대안: 모든 작은따옴표 글자를 겹쳐 인용한다(동작을 확인하지 못했다), 경로를 base64로 넘겨 PowerShell 안에서 푼다(명령에 경로가 보이지 않아, 가짜 Codex와 테스트가 경로로 측정을 가리는 방식을 모두 바꿔야 한다).
- test-effect 예외: `scripts/test/codex-auth.test.ts` @ `a317736adaa98b6bdc202a529f18d7be467a9fde` — 사유: 기대 TOML에 Windows 경로의 `\`를 이스케이프해 넣는 테스트 보정이다. 코드는 바꾸지 않았고 Linux에서는 기대 글이 같다(Windows에서는 main 판이 실패하고 이 판이 통과한다).

## 발견 사항

- Windows의 Node 24.12.0에서 `fs.rmSync`는 ASCII가 아닌 글자가 든 경로를 받으면 예외 없이 프로세스째 끝난다(종료 코드 127). 이 명령은 `unlinkSync`를 쓴다. 하네스의 다른 파일에도 `rmSync`가 있다. → 처리: TD-80
- Windows에서 worktree를 현재 폴더로 git을 부르는 다른 하네스 명령도 그 안의 `git.exe`를 먼저 실행할 수 있다. → 처리: TD-81
- 같은 `codex exec`라도 CLI 버전이 다르면 실행 기록의 항목이 다르다. CI의 Codex CLI(0.167.2)를 0.178.0 이상으로 올리면 `codex-scan`이 `tool_call` 항목 때문에 판정을 거부할 수 있다. → 처리: TD-82
- 2026-12-16 Windows의 전체 `check`(옛 브랜치 head `baaf294`)에서 그 PR이 바꾸지 않은 `next.test.ts`의 테스트 1개가 실패했다(1,693개 중). 테스트 준비의 `git add -A`가 오류 문구 없이 끝났고 리포에 0바이트 `index.lock`이 남았다. 시간 초과나 실행 실패면 `runSync`가 문구를 남기므로 git이 밖에서 끝난 것으로 본다. 그 파일만 다시 돌리면 64개가 모두 통과했다. `killTree`(`scripts/lib/exec.ts`)가 이미 끝난 pid에 부르는 `taskkill`이나 그때의 메모리 부족이 원인일 수 있으나 확인하지 못했다. 같은 위험은 TD-71의 (1)에 적혀 있다. → 처리: TD-71
- Windows의 Codex CLI 0.178.0 mxc 샌드박스는 사전 측정 명령 가운데 한 글만 매번 `CreateProcessW failed with error code 5`로 실행하지 않았다. 변수 이름·세미콜론·공백 한 글자만 바꿔도 돌았고, 길이나 base64 패딩(`==`)과는 관계가 없었다. 원인(CLI 결함, 백신의 명령 줄 검사 등)은 확인하지 못했다. 경로가 든 측정 명령은 PC마다 글이 달라 같은 일이 생길 수 있다. 그때는 "사전 측정 실패"로 판정하지 않는다(틀린 통과는 없다). → 처리: TD-83

## 열린 질문

- 없음

## 검증 방법과 결과

- step0 AC: 테스트 네 파일, 변경 조각, 절차서 줄, `check`.
- Windows 손 확인(AC 밖, 제작자 PC)
  - AC의 테스트를 Windows에서 돌린 결과를 진행 로그에 적는다.
  - 실제 Codex CLI로 `--probe-only`와 같은 실행(빈 `CODEX_HOME`)을 해서 항목 12개가 기대대로인지 적는다.
  - 판정까지 도는지는 이 PC에서 명령으로 확인할 수 없다(`~/.codex/AGENTS.md`가 있어 판정하지 않는다. 비범위). 같은 판정 폴더·프롬프트·스키마·설정으로 `codex exec`를 직접 불러 확인하고, 그 방법과 결과를 진행 로그에 적는다.
- 결과(2026-12-21, head `43a20e7`): AC 테스트 66개 통과(Windows), 실제 사전 측정 12개 항목 기대대로, 참고 판정은 실행 기록 검사를 통과했다(진행 로그). Linux는 CI의 `check`로 본다.

## 다음 할 일

- F5 재작업: 참고 판정 → `check` → `complete-step` → push → CI 판정 2라운드 → `pr-ready`로 제작자 승인 요청.
- 병합 뒤 로컬 보관 브랜치 `keep/20261129-pre-review-win`과 옛 worktree(`feat/20261129-pre-review-s0`)는 제작자에게 정리를 묻는다.
