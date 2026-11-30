---
id: 20261130-agent-cmd-env
issue: 284 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: active # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: normal # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-11-30T10:31:42+09:00 # new-task가 채운다
---

# runner가 머신별 에이전트 CLI 경로를 쓴다(Windows의 npm codex.cmd)

## 목표와 수용 기준

제작자 Windows PC에서 Codex CLI가 npm으로 설치돼 PATH에서 `codex.cmd`(npm 래퍼)가 먼저 걸리고, runner가 `--tool codex`로 시작하지 못한다(2026-11-30 실측, Issue #283). `harness.config.json`은 모든 머신이 함께 쓰므로 Windows 경로를 적으면 macOS가 깨진다. 제작자가 고른 길(2026-11-30 대화): 리포 설정을 바꾸지 않고 머신마다 실행 파일을 지정하는 수단을 하네스에 더한다.

수용 기준(모두 `scripts/test/exec.test.ts`의 단위 테스트로 확인한다. 플랫폼·환경·파일 존재는 주입한다):

1. `resolveAgentCommand(tool, cfg, probe)`는 `tool`이 `claude`면 `HARNESS_CLAUDE_CMD`, `codex`면 `HARNESS_CODEX_CMD`를 `probe.env`에서 읽는다. 값의 앞뒤 공백을 뗀 것이 비어 있지 않으면 `agents.<tool>.cmd` 대신 그 값을 `resolveExecutable`에 넘긴다. Windows에서는 환경 변수 이름의 대소문자를 가리지 않는다(PATH 읽기와 같다).
2. 지정한 값이 `.cmd`·`.bat`이면(확장자로, 또는 이름만 주어 PATH에서 먼저 걸린 것이) 지금처럼 오류를 돌려준다. 오류 글에 그 환경 변수 이름이 있다.
3. 지정하지 않았거나 공백뿐이면 결과가 지금과 같다. `agents.<tool>.cmd`가 셸 래퍼라 나는 오류의 고치는 법에 `HARNESS_<TOOL>_CMD`를 함께 적는다(`agents.<tool>.cmd`도 그대로 적는다).
4. `fake` 도구는 환경 변수를 보지 않는다(지금처럼 `process.execPath`).
5. `agents.<tool>`이 설정에 없으면 환경 변수가 있어도 오류다(인자 `args`가 설정에만 있다).
6. macOS·Linux에서도 같은 환경 변수가 쓰인다(`/opt/x/codex` 같은 경로를 그대로 돌려준다).
7. 문서: ADR-0005 "Windows 전제 조건"과 `README.md`의 에이전트 CLI 줄이 환경 변수를 첫 길로 적는다. 변경 조각에 한 줄.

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

## 의사결정 로그

- 결정: 머신별 값은 환경 변수 `HARNESS_CLAUDE_CMD`·`HARNESS_CODEX_CMD`로 받는다. / 이유: Git Bash 경로를 머신마다 정하는 `HARNESS_BASH`(`scripts/lib/exec.ts`의 `findGitBash`)와 같은 꼴이라 새 파일 형식이 없다. 실행 파일을 정하는 자리가 `resolveAgentCommand` 하나라 runner 시작 확인과 세션 실행이 함께 바뀐다. / 버린 대안: 머신 로컬 설정 파일(`~/.config/harness/<repo>/…`. 새 형식과 읽기 코드가 필요하다), npm 패키지 안 `codex.exe` 자동 탐색(비범위의 이유).
- 결정: 위험도 normal. / 이유: 보안·인증·마이그레이션·데이터 스크립트가 아니고 검사·권한을 바꾸지 않는다. runner 프로세스의 환경은 그 머신의 사용자가 정하고, runner가 띄운 세션은 실행 중인 runner의 환경을 바꾸지 못한다. 세션이 사용자 환경 변수를 영구로 바꿔 다음 runner에 영향을 주는 길은 지금도 PATH로 열려 있어 이 변경이 새로 여는 길이 아니다.
- 결정: step 하나. / 이유: 함수 하나와 그 테스트, 문서 두 곳이라 PR 하나에 든다.

## 발견 사항

## 열린 질문

## 검증 방법과 결과

- AC: `node --test scripts/test/exec.test.ts`(수용 기준 1~6).
- `node scripts/harness.ts check`.
- 제작자 PC 손 확인: `HARNESS_CODEX_CMD`에 npm 패키지 안 `codex.exe`를 주고 `resolveAgentCommand('codex', loadConfig(<리포>))`의 결과를 본다. 결과는 이 절에 적는다.

## 다음 할 일

- 계획만 담은 커밋을 push하고 초안 PR을 열어 계획 검증(G1)을 받는다. 승인 뒤 step0을 구현한다.
