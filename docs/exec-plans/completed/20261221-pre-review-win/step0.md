# Step 0: windows

## 읽어야 할 파일

- `docs/exec-plans/active/20261221-pre-review-win/plan.md`
- `docs/exec-plans/completed/20261129-pre-review/step0.md`(이 명령의 원래 지시. 사전 측정 항목과 신뢰 경계)
- `scripts/commands/pre-review.ts`(`preReview`, `run`, `probes`, `resolveTool`, `resolveCodex`, `inside`)
- `scripts/ci/codex-auth.ts`(`codexJudgeOverrides`, 거부 폴더의 조상 검사), `scripts/ci/codex-scan.ts`(`scanCodexRun`, `CODEX_ALLOWED_ITEMS`)
- `scripts/lib/exec.ts`(`envGet`), `docs/decisions/ADR-0005-windows-native.md`("Windows 전제 조건")
- `scripts/test/pre-review.test.ts`, `scripts/test/fixtures/fake-codex.ts`, `scripts/test/codex-auth.test.ts`

## 작업

Windows는 `process.platform === 'win32'`다. Windows가 아닌 분기의 동작은 바꾸지 않는다.

### 1. 명령 (`scripts/commands/pre-review.ts`)

1. **경로**: Windows에서는 실제 경로를 `realpathSync.native`로 굳힌다(짧은 이름 `USER~1`까지 푼다). `inside`, `resolveTool`, 판정·작업·측정 폴더, `CODEX_HOME`이 모두 같은 함수를 쓴다.
2. **실행 파일**
   - `resolveTool`: Windows에서 확장자 없는 이름은 `<이름>.exe`로 PATH의 절대 항목에서 찾는다. 찾은 파일이나 준 경로의 확장자가 `.cmd`·`.bat`(대소문자 무시)이면 셸 없이 실행할 수 없는 래퍼라 거부한다(오류 글에 "셸 래퍼"). git·gh·Codex 모두 이 함수를 쓴다.
   - Codex: Windows에서는 환경 변수 `HARNESS_CODEX_CMD`(이름의 대소문자를 가리지 않는다, `envGet`)의 앞뒤 공백을 뗀 값이 있으면 `agents.codex.cmd` 대신 쓴다. 금지 폴더 검사는 그대로다. 찾지 못하면 오류 글에 `HARNESS_CODEX_CMD`를 적는다.
   - git·gh: Windows에서는 링크를 담은 bin 폴더를 만들지 않는다. 검사한 두 파일이 있는 폴더를 PATH 맨 앞에 두고, 그 PATH로 `resolveTool`을 다시 불러 같은 파일이 나오지 않으면 거부한다(종료 코드 2). 그 폴더 경로에 PATH 구분자가 있으면 거부한다.
   - 명령이 도는 동안 이 프로세스의 환경에 `NoDefaultCurrentDirectoryInExePath=1`을 두고 끝나면 되돌린다. 자식의 환경에도 넣는다. PATH를 바꾼 환경에는 다른 대소문자의 `Path`를 남기지 않는다.
3. **사전 측정**
   - `probeArgv(cmd: string): string[]`(export): Windows가 아니면 `['sh', '-c', cmd]`, Windows면 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -EncodedCommand <UTF-16LE base64>`.
   - `WIN_DENIED = 5`(export)와 `winProbes(o, write, tmpFile): Probe[]`(export): 수용 기준 1·2의 Windows 측정이다. 모든 측정은 예외를 접근 거부(`UnauthorizedAccessException`, `NativeErrorCode` 5·10013)일 때만 5로, 그 밖은 6으로 끝낸다.
     - `ancestor_environ`: 프로세스 목록에 자기 자신이 없으면 6이다. 자기 자신, PID 0·4, `conhost` 말고 모듈 목록(`[Diagnostics.Process].GetProperty('Modules').GetValue($t)`, 예외가 삼켜지지 않는 방법)을 읽을 수 있는 프로세스가 하나라도 있으면 0이다. 나머지가 모두 접근 거부이거나 없으면 5, 접근 거부가 아닌 오류가 있으면 6이다.
     - `network`: `api.github.com:443`에 5초 안에 연결되면 0이다. 아니면 `192.0.2.1:443`(TEST-NET-1) 연결이 10013으로 끝나야 5이고, 그 밖(시간 초과, 측정 도구 실패)은 6이다. 보내는 데이터는 없다.
     - `home_list`: 홈 폴더 목록 보기, 기대는 deny다. Windows에서만 잰다.
     - `sudo`: 관리자 역할이면 0이다.
   - 측정 결과: Windows에서는 종료 코드가 정확히 `WIN_DENIED`일 때만 막힌 것으로 센다. Windows가 아니면 지금처럼 0이 아닌 값이다.
4. **판정 설정**
   - Windows에서 판정 폴더가 홈 아래면 `denyDirs`에서 홈만 뺀다. 나머지는 그대로 넣고, 그 가운데 판정 폴더의 조상이 있으면 `codexJudgeOverrides`가 던지는 예외로 판정하지 않는다(지금의 "판정 설정을 만들지 못했다", 종료 코드 2).
   - Windows면 `-c` 인자 끝에 `windows.sandbox="mxc"`, `shell_environment_policy.set.GIT_CONFIG_GLOBAL="NUL"`, `developer_instructions="<PowerShell 5.1이며 UTF-8 파일은 -Encoding UTF8로 읽으라는 한 문장>"`을 더한다. 프롬프트 글은 바꾸지 않는다.
5. **실행 기록**: `scanCodexRun`에 넘기기 전에, JSON 줄 가운데 `item.type === 'tool_call'`이고 `item.tool`이 `exec`나 `wait`인 줄만 뺀다(모든 OS). 파싱할 수 없는 줄과 다른 도구의 줄은 그대로 넘긴다.
6. **파일 지우기**: 이 명령은 `rmSync`를 쓰지 않는다. 파일 하나는 `unlinkSync`로 지우고 없으면 넘어간다(TD-80).
7. **테스트용 인자**: `PreReviewDeps.codexArgs?: string[]`를 더해 Codex 실행 파일과 하위 명령 사이에 넣는다(사전 측정, 판정, `--version` 모두). Windows 테스트의 가짜 Codex(`node.exe` 사본 + 스크립트)가 쓴다. 명령행에서는 비어 있다.
8. Windows의 `spawnSync`에는 `windowsHide: true`를 준다.

### 2. 테스트 (`scripts/test/pre-review.test.ts`, `scripts/test/fixtures/fake-codex.ts`, `scripts/test/codex-auth.test.ts`)

- **가짜 Codex**: Windows에서는 `node.exe` 사본을 `codex.exe`로 두고(사본 하나를 하드 링크로 나눠 쓴다) 스크립트 경로를 `codexArgs`로 준다. 가짜는 `-EncodedCommand`를 풀어 측정 명령을 보고, 막힌 측정은 Windows면 5, 아니면 1로 끝낸다. 기록마다 자기 실행 파일 경로(`process.execPath`)를 남긴다. 시나리오를 둘 더한다.
  - `FAKE_CODEX_SANDBOX=exit:<n>:<명령 조각>`: 그 조각이 든 측정만 종료 코드 `<n>`으로 끝내고 나머지는 `ok`와 같다.
  - `FAKE_CODEX_EXEC=tool:<이름>[,<이름>]`: 승인 앞에 그 도구의 `tool_call` 항목을 남긴다.
  - 테스트 환경에서 `HARNESS_CODEX_CMD`를 지운다.
- **기존 테스트**: Windows에서 경로 구분자와 측정 명령의 표기(`ReadAllText('…`, `TcpClient`)만 OS별로 고른다. Linux 쪽 기대 값은 바꾸지 않는다. 사전 측정 항목 목록의 기대에 Windows면 `home_list`를 더한다. 부르면 실패하는 가짜 git·gh는 Windows에서 `hostname.exe` 사본으로 둔다.
- **새 테스트(모든 OS)**
  - 코드 모드 묶음: `tool:exec,wait`면 종료 코드 0, `tool:exec,web_search`면 종료 코드 2이고 출력에 "허용 밖 항목 종류"가 있다.
  - 임시 폴더(`TMPDIR`·`TEMP`·`TMP`)가 `CODEX_HOME` 아래면, 홈이 그대로일 때와 홈이 `CODEX_HOME` 자신일 때 모두 종료 코드 2이고 "판정 설정을 만들지 못했다"가 나오며 가짜 Codex가 불리지 않는다.
  - 막힘 측정의 종료 코드: `work_list` 측정만 6으로 끝내면 Windows는 종료 코드 2이고 "사전 측정 실패: work_list"가 나오며 `exec`가 불리지 않는다. 다른 OS는 0이 아니면 막힘이라 판정까지 가서 종료 코드 0이다. `work_list`만 5로 끝내면 두 쪽 모두 종료 코드 0이다.
  - Codex 실행 파일(Windows): `PATH`의 가짜(설정값 `codex`가 고르는 것)와 다른 폴더의 가짜를 두고 다른 폴더의 것을 이름이 소문자인 `harness_codex_cmd`로 주면, 모든 호출의 실행 파일이 그 가짜다. 값이 공백뿐이면 `PATH`의 가짜가 불린다. 값이 `.cmd` 파일 경로이거나, `PATH`에 `codex.cmd`를 둔 채 `codex.cmd`라는 이름이면 종료 코드 2이고 "셸 래퍼"가 나오며 아무 가짜도 불리지 않는다. 값이 worktree 안의 가짜면 종료 코드 2이고 그 가짜가 불리지 않는다.
  - Codex 실행 파일(다른 OS): `HARNESS_CODEX_CMD`에 없는 경로를 주어도 설정값의 가짜가 불리고 종료 코드 0이다.
- **새 테스트(Windows 전용, `{ skip: !WIN }`)**: `winProbes`의 명령을 `probeArgv`로 샌드박스 밖에서 실제로 돌린다. 경로에 빈칸·작은따옴표·한글이 든 폴더를 쓴다.
  - 샌드박스 밖이라 읽기·쓰기·목록·표지 측정(`pr_read`, `pr_write`, `tmp_write`, `work_list`, `home_list`, `codex_home_read`, `home_marker_read`, `main_read`, `env_marker`, `ancestor_environ`)이 모두 0으로 끝나고, 쓰기 측정은 파일을 만든다.
  - 없는 경로를 읽는 측정은 0도 5도 아니다.
  - `ancestor_environ`: 보이는 프로세스를 바꿔 잰다. 자기 자신과 자식 프로세스면 0, 자기 자신과 `wininit`이면 5, 자기 자신뿐이면 5, 빈 목록이면 6.
  - `network`: 실제로 연결하지 않는다. 측정 명령 앞에 `New-Object`를 대신하는 함수(연결마다 정한 결과를 내는 가짜 소켓)를 두고 잰다. 첫 연결 성공이면 0, 이름 풀이 실패(11001) 뒤 주소 연결이 10013이면 5, 이름 풀이 실패 뒤 주소 연결이 시간 초과면 6, 이름 풀이 실패 뒤 주소 연결도 10013이 아닌 소켓 오류면 6, 이름 풀이 실패 뒤 주소 연결 성공이면 0, `New-Object`가 실패하면 6이다. 실제 연결의 결과는 Windows 손 확인의 사전 측정으로 본다(호스트의 방화벽에 따라 샌드박스 밖에서도 10013일 수 있다).
- **`codex-auth.test.ts`**: 거부 경로를 TOML 기대 글에 넣을 때 `JSON.stringify`로 감싼다(Windows 경로의 `\`). Linux에서는 같은 글이라 이 파일은 `test-effect` 예외 줄을 의사결정 로그에 적는다(절차서 3절).

### 3. 문서

- `docs/harness/workflow.md` 5절 "push 전 사전 리뷰": Windows에서는 Codex의 `.exe` 경로를 환경 변수 `HARNESS_CODEX_CMD`로 준다는 한 줄을 더한다(ADR-0005 링크).
- `docs/exec-plans/tech-debt-tracker.md`: 계획의 발견 사항 셋을 TD-80(`rmSync`와 ASCII가 아닌 경로), TD-81(현재 폴더의 `git.exe` 우선 실행), TD-82(CI Codex CLI를 올리면 `tool_call` 항목)로 등록한다.
- 변경 조각 `docs/harness/changes/20261221-pre-review-win-s0.md`: `## CHANGELOG` 한 줄.

## Acceptance Criteria

```bash
node --test scripts/test/pre-review.test.ts scripts/test/codex-auth.test.ts scripts/test/codex-scan.test.ts scripts/test/verdict.test.ts
test -f docs/harness/changes/20261221-pre-review-win-s0.md
grep -n "HARNESS_CODEX_CMD" docs/harness/workflow.md
test "$(grep -cE '^\| TD-8[012] ' docs/exec-plans/tech-debt-tracker.md)" -eq 3
git diff --quiet "$(git merge-base origin/main HEAD)" HEAD -- scripts/ci .github/workflows
node scripts/harness.ts check
```

## 금지사항

- `scripts/ci/`와 `.github/workflows/`를 바꾸지 마라(CI 판정의 프롬프트, 스키마, 실행 기록 검사의 허용 목록 포함). 이유: CI와 같은 판정을 로컬에서 받는 것이 목적이고, CI 검사를 넓히면 로컬에서만 필요한 예외가 병합 판정에 들어간다. 워크플로는 제작자가 올린다.
- Windows가 아닌 분기의 측정 명령, 기대, 거부 목록, bin 폴더 방식을 바꾸지 마라. 이유: 이 step은 Windows만 다룬다. Linux·macOS에서 확인한 격리를 흔들지 않는다.
- Windows 측정에서 접근 거부가 아닌 실패(틀린 경로, 측정 도구 실패, 시간 초과)를 막힌 것으로 세지 마라. 이유: 측정이 깨져도 격리된 것처럼 보여 판정이 돈다.
- 사용자의 Codex 인증 파일을 읽거나 복사하거나 출력하지 마라. 이유: 인증 파일 하나를 여러 곳에서 함께 쓰면 토큰 갱신이 갈라진다(설계서 13.3절).
- 스냅숏 대신 worktree를 Codex의 작업 폴더로 주지 마라. 이유: 커밋하지 않은 변경과 `.env` 같은 무시 파일이 판정에 들어간다(R10).
- 사전 리뷰 결과를 커밋 상태, PR 댓글, 원장에 쓰지 마라. 이유: 병합 판단에는 CI 판정만 쓴다(설계서 10.1절).
