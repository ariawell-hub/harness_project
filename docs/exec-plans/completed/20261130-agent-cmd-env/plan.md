---
id: 20261130-agent-cmd-env
issue: 284 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: normal # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-11-30T10:31:42+09:00 # new-task가 채운다
---

# runner가 머신별 에이전트 CLI 경로를 쓴다(Windows의 npm codex.cmd)

## 목표와 수용 기준

제작자 Windows PC에서 Codex CLI가 npm으로 설치돼 PATH에서 `codex.cmd`(npm 래퍼)가 먼저 걸리고, runner가 `--tool codex`로 시작하지 못한다(2026-11-30 실측, Issue #283). `harness.config.json`은 모든 머신이 함께 쓰므로 Windows 경로를 적으면 macOS가 깨진다. 제작자가 고른 길(2026-11-30 대화): 리포 설정을 바꾸지 않고 머신마다 실행 파일을 지정하는 수단을 하네스에 더한다.

수용 기준(1~6은 `scripts/test/exec.test.ts`의 단위 테스트로 확인한다. 플랫폼·환경·파일 존재는 주입한다. 7은 step0 AC의 문서 확인 명령으로 본다):

1. `resolveAgentCommand(tool, cfg, probe)`는 `tool`이 `claude`면 `HARNESS_CLAUDE_CMD`, `codex`면 `HARNESS_CODEX_CMD`를 `probe.env`에서 읽는다. 값의 앞뒤 공백을 뗀 것이 비어 있지 않으면 `agents.<tool>.cmd` 대신 **앞뒤 공백을 뗀 그 값**을 `resolveExecutable`에 넘긴다(양끝에 공백을 붙인 `.exe` 경로를 주면 공백 없는 경로가 나온다). 환경 변수 이름은 `probe.platform`이 `win32`일 때만 대소문자를 가리지 않고(PATH 읽기와 같다), 그 밖에서는 이름 그대로만 읽는다(macOS에서 `harness_codex_cmd`는 쓰이지 않는다).
2. 지정한 값이 `.cmd`·`.bat`이면(확장자로, 또는 이름만 주어 PATH에서 먼저 걸린 것이) 지금처럼 오류를 돌려준다. 오류 글에 그 환경 변수 이름이 있다.
3. 지정하지 않았거나 공백뿐이면 결과가 지금과 같다. `agents.<tool>.cmd`가 셸 래퍼라 나는 오류의 고치는 법에 `HARNESS_<TOOL>_CMD`를 함께 적는다(`agents.<tool>.cmd`도 그대로 적는다).
4. `fake` 도구는 환경 변수를 보지 않는다(지금처럼 `process.execPath`).
5. `agents.<tool>`이 설정에 없으면 환경 변수가 있어도 오류다(인자 `args`가 설정에만 있다).
6. macOS·Linux에서도 같은 환경 변수가 쓰인다(`platform`이 `darwin`일 때와 `linux`일 때 각각 `/opt/x/codex` 같은 경로를 그대로 돌려준다).
7. 문서: ADR-0005 "Windows 전제 조건" 줄과 `README.md`의 `- 에이전트 CLI:` 줄이 `HARNESS_CLAUDE_CMD`·`HARNESS_CODEX_CMD`를 모두 적고, 그 줄에서 두 환경 변수가 모두 `agents.` 설정 키보다 먼저 나온다(설정 키를 적지 않아도 된다). 변경 조각 `docs/harness/changes/20261130-agent-cmd-env-s0.md`에 환경 변수 이름이 든 항목이 한 줄 이상 있고 `doc-lint`가 통과한다. 이 기준은 단위 테스트가 아니라 step0 AC의 `grep`·`awk`·`doc-lint` 명령으로 확인한다.

제작자 PC에서 손으로 확인한다(AC 밖, "검증 방법과 결과"에 적는다): `HARNESS_CODEX_CMD`에 npm 패키지 안의 `codex.exe` 경로를 주면 `resolveAgentCommand('codex', …)`가 그 경로를 돌려준다.

## 범위 / 비범위

- 범위: `scripts/runner/agents.ts`의 `resolveAgentCommand`와 그 오류 글, `scripts/lib/exec.ts`의 환경 변수 읽기 함수 내보내기, 테스트, ADR-0005, `README.md`, 변경 조각.
- 비범위:
  - `harness.config.json` 변경. 이유: 머신별 값은 리포 밖에 둔다(이 계획의 목적).
  - 제작자 PC의 환경 변수 설정. 이유: 제작자 PC 설정이다. 넣을 값은 PR 본문에 적는다.
  - `self-test --live`의 실행 파일 해석(`scripts/selftest/live.ts`). 이유: 대상 하네스 설정의 `agents.claude`로 샘플 리포에서 돈다. 따로 필요하면 별도 Issue.
  - npm 패키지 안의 `codex.exe`를 자동으로 찾기. 이유: 패키지 구조에 묶이고, 업데이트 중에는 임시 폴더(`@openai/.codex-XXXX`)에도 같은 파일이 있어 잘못 고를 수 있다.
  - 지정한 경로가 실제로 있는지 확인하기. 이유: 지금도 절대 경로는 확인하지 않고 실행 때 ENOENT로 알린다(`resolveExecutable`). 동작을 하나로 둔다.

## 관련 파일·문서

- `scripts/runner/agents.ts`
- `scripts/lib/exec.ts`
- `scripts/test/exec.test.ts`
- `docs/decisions/ADR-0005-windows-native.md`
- `README.md`
- `docs/harness/changes/20261130-agent-cmd-env-s0.md`
- `docs/exec-plans/active/20261130-agent-cmd-env/`
- 읽기만: `scripts/runner/run.ts`(runner 시작 확인 `resolveAgentCommand`), `docs/harness/workflow.md`, `docs/exec-plans/tech-debt-tracker.md`(TD-14)

## step 목록

- step0 agent-cmd-env: `HARNESS_<TOOL>_CMD`로 머신마다 에이전트 CLI 실행 파일을 정하고 문서에 적는다

## 진행 로그

- 2026-11-30 접수: 제작자 Windows PC 실측(Issue #283)에서 npm 설치 Codex의 `codex.cmd` 때문에 `resolveAgentCommand('codex')`가 오류였다. 제작자에게 물었고(환경 결정) "하네스에 머신별 경로 수단 추가"를 골랐다. 봇이 Issue #284를 등록했다.
- 2026-11-30 계획 검증 1라운드(head `d2a87fc`): `review/claude` 승인(P2 1), `review/codex` 수정 요청(P1 2). 모두 받아들였다.
  - F1(P2, `envGet`은 Windows 밖에서도 대소문자를 가리지 않는다): 수용 기준 1을 "`win32`에서만 대소문자 무시, 그 밖은 이름 그대로"로 고치고 step0에 macOS 소문자 이름 테스트를 더했다.
  - F2(P1, step0 AC가 문서 변경을 확인하지 않는다): 수용 기준 7을 줄 단위로 정하고(README `- 에이전트 CLI:` 줄, ADR-0005 `**Windows 전제 조건**` 줄, 변경 조각) step0 AC에 `grep`·`awk`·`doc-lint`를 더했다. 지금 문서에서 실패하고, 기준을 만족하는 임시 문서에서 통과하고, 설정 키가 앞에 오면 실패하는 것을 봤다.
  - F3(P1, 공백 제거와 Linux 동작을 잡는 입력이 없다): 양끝 공백을 붙인 `.exe` 경로가 공백 없는 경로로 나오는 테스트와, `darwin`·`linux` 각각의 환경 변수 경로 테스트를 step0에 적었다.
- 2026-11-30 계획 검증 2라운드(head `fb01c30`): `review/claude` 승인, `review/codex` 수정 요청(F3 해결, F2 남음). F2의 남은 근거를 받아들였다: AC 블록은 줄마다 따로 실행되어(`scripts/lib/plan.ts`의 `extractCommands`) 여러 줄 루프는 맞는 문서에서도 구문 오류로 실패하고, `awk`가 두 변수 중 앞선 것만 견줘 설정 키가 두 변수 사이에 있어도 통과했다. 파일마다 한 줄짜리 `awk`로 바꾸고 뒤에 나오는 변수까지 견주게 했다. 임시 사본에서 지금 문서(실패), 기준을 만족하는 문서(통과), 설정 키가 두 변수 사이(실패), 변수 하나만(실패), 줄 없음(실패)을 확인했고, `extractCommands`가 AC 블록을 명령 5개로 나누는 것을 봤다.
- 2026-11-30 계획 검증 3라운드(head `5abab36`): 두 검증자 승인(G1 해시 `1fee2279cd3f`). F1(P2)은 수용 기준 1에 반영해 두었다.
- 2026-11-30 step0 구현(Windows PC). 테스트 2개(`resolveAgentCommand(Issue #284)` 두 건)를 먼저 써서 구현 전에 둘 다 실패하는 것을 봤다(`# pass 5 # fail 2`, 지정한 `.exe` 대신 `codex.cmd` 오류가 나왔다). `envGet`을 내보내고 `resolveAgentCommand`를 고친 뒤 7개 모두 통과했다. ADR-0005·README·변경 조각을 고쳤다. step0 AC 5줄을 `extractCommands`로 뽑아 줄마다 실행해 모두 종료 코드 0이었다.
- 2026-11-30 전체 `check`는 이 PC에서 test 단계가 main에 이미 있는 Windows 전용 실패(`record.test.ts`의 `spawn ENAMETOOLONG`, `selftest.test.ts`의 `ERR_UNSUPPORTED_ESM_URL_SCHEME` 등. 이 변경과 무관)로 통과하지 못한다(Issue #283에 기록). push는 그 실패가 풀린 뒤 `check`를 다시 통과시키고 한다.
- 2026-11-30 그 실패를 고친 PR #287(Issue #286)이 병합되어(`d015d14`) `origin/main`을 병합했다(`b01cb87`). 충돌 없음. step0 AC 5줄을 다시 줄마다 실행해 모두 종료 코드 0이었다.
- 2026-11-30 완료 처리(`bc78a7d`) 뒤 이 PC에서 `check` 통과, push. 구현 판정 1라운드(head `bc78a7d`): `review/claude` 승인, `review/codex` 수정 요청(P1 1), `risk-gate`는 보호 경로 변경이라 위험도 높음(제작자 head 승인 필요).
  - F4(P1, codex. 환경 변수로 준 셸 래퍼의 거부를 충분히 검증하지 못한다: 설정값과 환경 변수가 모두 `codex`라 환경 변수를 무시하고 설정값으로 돌아가는 회귀도 같은 `codex.cmd` 오류로 통과하고, `.bat`가 없다): 받아들였다. 설정값은 정상 `.exe`로 두고, 환경 변수에 경로로 준 `.cmd`·`.bat`와 이름만 주어 PATH에서 걸리는 `.cmd`·`.bat`를 넣어, 오류가 그 래퍼 경로로 시작하고 환경 변수 전용 고치는 법이 있으며 `agents.codex.cmd`가 없는지 단언하게 고쳤다. 구현을 잠시 바꿔 환경 변수를 통째로 무시하는 회귀와 이름만 준 값을 무시하는 회귀에서 이 테스트가 실패하는 것을 보고 되돌렸다. 계획의 수용 기준·step은 바꾸지 않았다(테스트 입력만 바뀜).

## 의사결정 로그

- 결정: 머신별 값은 환경 변수 `HARNESS_CLAUDE_CMD`·`HARNESS_CODEX_CMD`로 받는다. / 이유: Git Bash 경로를 머신마다 정하는 `HARNESS_BASH`(`scripts/lib/exec.ts`의 `findGitBash`)와 같은 꼴이라 새 파일 형식이 없다. 실행 파일을 정하는 자리가 `resolveAgentCommand` 하나라 runner 시작 확인과 세션 실행이 함께 바뀐다. / 버린 대안: 머신 로컬 설정 파일(`~/.config/harness/<repo>/…`. 새 형식과 읽기 코드가 필요하다), npm 패키지 안 `codex.exe` 자동 탐색(비범위의 이유).
- 결정: 위험도 normal. / 이유: 보안·인증·마이그레이션·데이터 스크립트가 아니고 검사·권한을 바꾸지 않는다. runner 프로세스의 환경은 그 머신의 사용자가 정하고, runner가 띄운 세션은 실행 중인 runner의 환경을 바꾸지 못한다. 세션이 사용자 환경 변수를 영구로 바꿔 다음 runner에 영향을 주는 길은 지금도 PATH로 열려 있어 이 변경이 새로 여는 길이 아니다.
- 결정: step 하나. / 이유: 함수 하나와 그 테스트, 문서 두 곳이라 PR 하나에 든다.

## 발견 사항

## 열린 질문

## 검증 방법과 결과

- AC: step0의 AC 블록. `node --test scripts/test/exec.test.ts`(수용 기준 1~6), README·ADR-0005 줄의 `grep`·`awk`와 변경 조각의 `grep`, `node scripts/harness.ts doc-lint`(수용 기준 7).
- `node scripts/harness.ts check`.
- 제작자 PC 손 확인: `HARNESS_CODEX_CMD`에 npm 패키지 안 `codex.exe`를 주고 `resolveAgentCommand('codex', loadConfig(<리포>))`의 결과를 본다. 결과는 이 절에 적는다.
  - 결과(2026-11-30, 제작자 Windows PC): 지정하지 않으면 `…\npm\codex.cmd는 셸 래퍼…` 오류, `HARNESS_CODEX_CMD=%APPDATA%\npm\node_modules\@openai\codex\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe`를 주면 `{ path: <그 경로> }`. 그 파일의 `--version`은 `codex-cli 0.167.2`.

## 다음 할 일

- F4 대응을 `check` 뒤 push한다. 판정이 통과하면 `pr-ready`로 초안을 풀고 제작자 head 승인을 요청한다.
