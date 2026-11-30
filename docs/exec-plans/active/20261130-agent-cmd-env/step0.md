# Step 0: agent-cmd-env

## 읽어야 할 파일

- `ARCHITECTURE.md`, `docs/harness/architecture.md`
- 계획 `docs/exec-plans/active/20261130-agent-cmd-env/plan.md`의 수용 기준·비범위·의사결정 로그
- `scripts/runner/agents.ts`의 `resolveAgentCommand`, `agentPath`, `realProbe`
- `scripts/lib/exec.ts`의 `resolveExecutable`, `ExecutableProbe`, `envGet`, `findGitBash`(`HARNESS_BASH`를 읽는 꼴)
- `scripts/runner/run.ts`에서 runner 시작 때 `resolveAgentCommand`를 부르는 자리(읽기만)
- `scripts/test/exec.test.ts`의 `resolveExecutable`·`resolveAgentCommand` 테스트와 `existsIn`
- `docs/decisions/ADR-0005-windows-native.md` "결정"의 "Windows 전제 조건", `README.md`의 에이전트 CLI 줄
- `docs/harness/workflow.md` 5절 "변경 조각"

## 작업

테스트를 먼저 쓰고, 구현 전에 실패하는 것을 확인해 계획의 진행 로그에 적는다(R5).

1. **테스트**: `scripts/test/exec.test.ts`에 계획 수용 기준 1~6을 단언하는 테스트를 더한다. 플랫폼·환경·파일 존재는 `ExecutableProbe`로 주입한다. 실제 `process.env`를 읽거나 바꾸지 않는다.
   - Windows: `HARNESS_CODEX_CMD`가 `.exe` 절대 경로면 그 경로, 이름이 소문자(`harness_codex_cmd`)여도 같다, 양끝에 공백을 붙인 `.exe` 절대 경로(`'  C:\\tools\\codex.exe  '`)면 공백 없는 경로(`'C:\\tools\\codex.exe'`)와 정확히 같다(`deepEqual`), `.cmd` 경로면 오류이고 오류 글에 `HARNESS_CODEX_CMD`가 있다, 이름만 주었고 PATH에서 `.cmd`가 먼저 걸리면 오류, 공백뿐이면 설정값(`agents.codex.cmd`)을 쓴다.
   - `HARNESS_CLAUDE_CMD`는 claude에만, `HARNESS_CODEX_CMD`는 codex에만 쓰인다.
   - 설정값이 셸 래퍼일 때의 오류 글에 `agents.codex.cmd`와 `HARNESS_CODEX_CMD`가 모두 있다.
   - `fake`는 환경 변수가 있어도 `process.execPath`, `agents.codex`가 없으면 환경 변수가 있어도 오류.
   - POSIX: `platform`이 `'darwin'`일 때와 `'linux'`일 때 각각 `HARNESS_CODEX_CMD=/opt/x/codex`면 `{ path: '/opt/x/codex' }`(설정값 `codex`가 아니다). `'darwin'`에서 이름이 소문자(`harness_codex_cmd`)면 쓰이지 않고 `{ path: 'codex' }`다.
   - 기존 `resolveAgentCommand` 테스트는 그대로 통과해야 한다.
2. **구현**: `scripts/runner/agents.ts`의 `resolveAgentCommand(tool, cfg, probe)`
   - 시그니처는 그대로 둔다. 환경 변수 이름은 도구에서 만든다(`HARNESS_${tool.toUpperCase()}_CMD`). claude와 codex만 본다.
   - 값은 `probe.env`에서 읽는다. `probe.platform`이 `win32`면 `scripts/lib/exec.ts`의 `envGet`(대소문자 무시)을 내보내 쓰고(같은 규칙을 두 벌 두지 않는다), 그 밖이면 `probe.env[이름]`만 읽는다. `envGet`을 내보낼 때 이름과 동작은 바꾸지 않는다.
   - 앞뒤 공백을 뗀 값이 비어 있지 않으면 **뗀 값**을 쓴다. 쓸 값(환경 변수 또는 `agents.<tool>.cmd`)을 `resolveExecutable`에 넘긴다. 오류면 어느 값에서 왔는지에 맞춰 고치는 법을 적는다: 환경 변수에서 왔으면 그 변수에 `.exe` 경로를 지정하라, 설정값에서 왔으면 `HARNESS_<TOOL>_CMD`에 `.exe` 경로를 지정하라(머신별) 또는 `harness.config.json agents.<tool>.cmd`. 둘 다 ADR-0005를 가리킨다.
   - 함수 위 주석에 환경 변수가 설정값보다 먼저라는 것과 그 이유(설정은 모든 머신이 함께 쓴다)를 적는다.
3. **문서**
   - `docs/decisions/ADR-0005-windows-native.md` "결정"의 "Windows 전제 조건": 에이전트 CLI를 `.exe`로 두는 방법의 첫 길을 머신별 환경 변수 `HARNESS_CLAUDE_CMD`·`HARNESS_CODEX_CMD`로 적는다. `harness.config.json`에 Windows 경로를 적으면 다른 머신이 깨진다는 것을 한 문장으로 적는다. "검토 기록"에 이 변경(날짜, Issue #284)을 한 줄 더한다.
   - `README.md`의 에이전트 CLI 줄: npm 설치본뿐이면 환경 변수에 `.exe` 경로를 지정한다로 바꾼다.
   - 변경 조각 `docs/harness/changes/20261130-agent-cmd-env-s0.md`(`## CHANGELOG`에 한 줄. 설계서는 고치지 않으므로 `## 설계서 변경 이력`을 두지 않는다).
4. **확인**: AC와 `node scripts/harness.ts check`. 제작자 PC면 계획의 "검증 방법과 결과"의 손 확인을 하고 결과를 적는다.

## Acceptance Criteria

```bash
node --test scripts/test/exec.test.ts
# 수용 기준 7(명령은 줄마다 따로 실행된다): 그 줄이 있고, 두 환경 변수가 모두 있고, 뒤에 나오는 것까지 agents. 설정 키보다 앞선다
awk 'index($0, "- 에이전트 CLI:") == 1 { a = index($0, "HARNESS_CLAUDE_CMD"); b = index($0, "HARNESS_CODEX_CMD"); c = index($0, "agents."); m = (a > b) ? a : b; ok = (a > 0 && b > 0 && (c == 0 || m < c)); found = 1; exit } END { exit !(found && ok) }' README.md
awk 'index($0, "- **Windows 전제 조건**") == 1 { a = index($0, "HARNESS_CLAUDE_CMD"); b = index($0, "HARNESS_CODEX_CMD"); c = index($0, "agents."); m = (a > b) ? a : b; ok = (a > 0 && b > 0 && (c == 0 || m < c)); found = 1; exit } END { exit !(found && ok) }' docs/decisions/ADR-0005-windows-native.md
grep -qE '^- .*HARNESS_(CLAUDE|CODEX)_CMD' docs/harness/changes/20261130-agent-cmd-env-s0.md
node scripts/harness.ts doc-lint
```

## 금지사항

- `harness.config.json`을 바꾸지 마라. 이유: 머신별 값을 리포 밖에 두는 것이 이 계획의 목적이고, 보호 경로다.
- 지정한 값이 셸 래퍼(`.cmd`·`.bat`)일 때 cmd.exe나 셸로 감싸 실행하지 마라. 이유: ADR-0005의 버린 대안(프롬프트·JSON 인자의 인용 규칙을 실측 없이 맞출 수 없다).
- npm 패키지 안의 `codex.exe`를 찾아 고르는 코드를 넣지 마라. 이유: 계획의 비범위(패키지 구조에 묶이고 업데이트 중 임시 폴더를 고를 수 있다).
- 테스트에서 실제 `process.env`를 바꾸지 마라. 이유: 테스트 파일이 동시에 돌아(`--test-concurrency`) 다른 테스트에 새어 나간다.
- `scripts/selftest/`를 바꾸지 마라. 이유: 계획의 비범위이고, 기존 자체 테스트 파일을 고치면 `harness-guard`가 위험도를 높음으로 올린다.
- 계획 검증 승인 전에 구현하지 마라. 이유: 절차서 2절.
