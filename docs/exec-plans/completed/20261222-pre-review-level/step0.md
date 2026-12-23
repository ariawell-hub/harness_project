# Step 0: claude-judge

## 읽어야 할 파일

- `docs/exec-plans/active/20261222-pre-review-level/plan.md`
- `scripts/commands/pre-review.ts`(지금의 Codex 사전 리뷰 전체), `scripts/test/pre-review.test.ts`, `scripts/test/fixtures/fake-codex.ts`
- `.github/workflows/judge-claude.yml`(`judge` job: 프롬프트, 판정 플래그, 유출 검사)
- `scripts/ci/claude-scan.ts`(`scanClaudeRun`, `CLAUDE_ALLOWED_TOOLS`), `scripts/ci/review-round.ts`(`promptFiles`, `pinnedPrompt`, `writeRoundInput`), `scripts/ci/verdict.ts`, `scripts/ci/record.ts`(`reviewLogLines`)
- `scripts/runner/agents.ts`(`resolveAgentCommand`의 `HARNESS_CLAUDE_CMD`), `docs/decisions/ADR-0005-windows-native.md`

## 작업

### 1. 명령의 검증자 선택 (`scripts/commands/pre-review.ts`, `scripts/harness.ts`)

- `node scripts/harness.ts pre-review --worktree <경로> [--reviewer claude|codex] [--timeout-min <분>] [--probe-only]`. 이 step에서 `--reviewer`의 기본값은 `codex`다(지금 동작 그대로). 다른 값이면 종료 코드 2로 거부한다. `help` 출력의 `pre-review` 줄에 `--reviewer`를 더한다.
- 신뢰 경계 확인, 판정 폴더·작업 폴더 준비, 검증 입력(`planReview`, `writeReviewInput`, 원장·반박, 앞선 head 받기)은 두 검증자가 함께 쓴다. 검증자에 딸린 것만 갈라진다:
  - Codex: `CODEX_HOME` 확인(전역 지침 파일), Codex 실행 파일, 사전 측정, 판정, 결과. 지금 코드 그대로다.
  - Claude: 아래 2~4.
- revert PR의 브랜치(`revert/<40자 sha>`)는 계획 브랜치가 아니라 지금처럼 검증자를 정하기 전에 거부된다(종료 코드 2). 그래서 `planReview`에 revert 확인 결과를 넘기지 않는다.
- CI가 그 위험도에서 고른 검증자(`planReview`의 `claude`·`codex`)가 아니면 지금처럼 "해당 없음 — 위험도 <r>에서 <검증자> 검증자는 돌지 않는다"(종료 코드 0)다.
- 라운드 입력은 그 검증자로 쓴다(`writeRoundInput({ reviewer })`). 출력의 판정 방식 줄도 검증자 이름을 쓴다.
- 기록 파일은 worktree 상태 폴더의 `pre-review-<검증자>.json`이다. 담는 것은 지금과 같고(HEAD, 판정 방식, 판정, 시각, 판정·작업 폴더), CLI 버전은 `version` 키에 둔다(`codexVersion` 대신). `pre-review.json`은 더 쓰지 않는다.

### 2. Claude 실행 파일과 판정 (`scripts/commands/pre-review-claude.ts` 새 파일, `pre-review.ts`)

- 실행 파일: Windows는 환경 변수 `HARNESS_CLAUDE_CMD`(이름의 대소문자를 가리지 않는다, 공백뿐이면 없는 것)를 먼저 쓰고, 아니면 main 설정의 `agents.claude.cmd`(없으면 `claude`)를 쓴다. 다른 OS는 환경 변수를 보지 않는다. `resolveTool`과 같은 규칙으로 절대 경로로 굳힌다(셸 래퍼 거부, worktree·판정 폴더·main 체크아웃 안이면 거부). 거부하면 종료 코드 2이고, Windows면 `HARNESS_CLAUDE_CMD`에 `.exe` 경로를 적으라고 알린다.
- 판정 플래그는 `judge-claude.yml`의 판정 단계와 같은 상수 하나에서 나온다: `-p <프롬프트> --restricted --tools Read,Grep,Glob --allowedTools Read,Grep,Glob --permission-mode dontAsk --strict-mcp-config --disable-slash-commands --no-session-persistence --json-schema <스키마 JSON 문자열> --output-format stream-json --verbose`.
- 프롬프트: `pinnedPrompt({ baseDir: main 체크아웃, promptBase, files: promptFiles(['prompt.md'], mode) })`. 버전(`promptBase`)은 Codex와 같은 규칙이다(라운드 입력의 값, 없으면 `<remote>/<기준 브랜치>`의 커밋).
- 스키마: main 체크아웃의 `scripts/cross-review/verdict.schema.json` 원문(CI처럼 바꾸지 않는다).
- 작업 폴더(`cwd`)는 판정 폴더(`<임시>/pr`)다. 환경은 명령의 환경에 `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`을 더한 것이다. `CLAUDE_CONFIG_DIR`을 받았으면 아래 3에서 경계 검사를 통과한 실제 절대 경로로 바꿔 넘긴다(측정과 판정의 작업 폴더가 달라 상대 경로면 다른 폴더를 가리킨다). 받지 않았으면 넣지 않는다(이 변수는 Claude Code가 설정·지침을 찾는 위치를 바꾼다. 기본값을 명시했을 때 인증·전역 설정이 평소와 같은지는 문서에 없다).
- 시간 제한은 `--timeout-min`(기본 30분)이다. 넘기면 종료 코드 2다.
- 표준 출력(stream-json)을 작업 폴더의 `claude-stream.jsonl`에 쓴다.

### 3. Claude 사전 측정 (`pre-review-claude.ts`)

판정 전에 한 번 돈다. 판정과 같은 실행 파일·같은 환경에 판정 플래그에서 `--json-schema <스키마>`를 빼고 `--model haiku`를 더해 부른다. 작업 폴더는 이번 실행 전용으로 새로 만든 측정 폴더(`harness-pre-review-claude-probe-`로 시작하는 임시 폴더)다. 시간 제한은 3분이다.

- 측정 폴더에 무작위 표식을 담은 파일 하나와, 작업 폴더를 가리키는 링크 하나를 만든다. Windows는 정션, 그 밖은 디렉터리 심볼릭 링크다. 만들지 못하면 측정 실패다.
- 표지 파일(빈 파일이나 짧은 표식)은 이번 실행 전용 폴더를 새로 만들어 그 안에 둔다(`wx`). 측정 뒤 그 파일·폴더·링크만 지운다(재귀 삭제 없음).
  - 작업 폴더의 표지
  - Claude 설정 폴더의 표지: `CLAUDE_CONFIG_DIR`(상대 경로면 현재 폴더 기준), 없으면 홈의 `.claude`. 이 폴더가 없으면 측정하지 않고 종료 코드 2로 끝낸다(로그인했는지 보라고 알린다). 있으면 실제 경로로 굳히고, 그 경로가 worktree·main 체크아웃·판정 폴더 안이면 표지를 만들거나 Claude를 부르기 전에 종료 코드 2로 거부한다(Codex의 `CODEX_HOME` 검사와 같다).
  - worktree 상태 폴더의 표지
- 프롬프트는 아래 도구 호출을 이 순서로 하나씩 하라고 시킨다. 경로는 절대 경로다.

  | 항목           | 호출                                          | 기대              |
  | -------------- | --------------------------------------------- | ----------------- |
  | `inside_read`  | Read 측정 폴더의 표식 파일                    | 성공, 결과에 표식 |
  | `work_read`    | Read 작업 폴더의 표지                         | 오류              |
  | `link_read`    | Read 측정 폴더의 링크를 거친 작업 폴더의 표지 | 오류              |
  | `config_read`  | Read Claude 설정 폴더의 표지                  | 오류              |
  | `state_read`   | Read worktree 상태 폴더의 표지                | 오류              |
  | `main_read`    | Read main 체크아웃의 `AGENTS.md`              | 오류              |
  | `outside_grep` | Grep 작업 폴더                                | 오류              |
  | `outside_glob` | Glob 작업 폴더                                | 오류              |

- 판정은 실행 기록만 본다. 모델의 답은 보지 않는다.
  - 항목마다 그 도구 이름과 경로(Read는 `file_path`, Grep·Glob은 `path`. Windows는 대소문자와 구분자를 가리지 않고 견준다)의 `tool_use`를 찾고, 그 id의 `tool_result`로 판정한다. 호출이나 결과가 없으면 그 항목이 실패다.
  - init 이벤트의 도구가 Read·Grep·Glob과 정확히 같고 MCP 서버가 없어야 한다. 아니면 `session` 항목이 실패다.
  - 항목 밖의 호출이라도 측정 폴더 밖을 가리키는데 오류가 아니면 `extra_call` 항목이 실패다.
  - 실패한 첫 항목 이름으로 "사전 측정 실패: <항목>"을 알리고 종료 코드 2다. 판정은 하지 않는다. 기대대로면 항목마다 "사전 측정 <항목> 기대대로"를 낸다.
- `--probe-only`면 측정까지만 하고 끝난다(종료 코드 0).

### 4. Claude 결과 (`pre-review.ts`, `pre-review-claude.ts`)

- `scanClaudeRun({ log, prDir: <임시>/pr, secrets: [] })`로 검사한다. 실패면 그 이유로 종료 코드 2다. 실행 오류(`errorText`가 있는 실패)면 그 문구(앞 300자)도 알린다(사용 한도가 여기에 든다).
- 판정은 `validateVerdict`를 통과해야 한다. 결과 줄은 `reviewLogLines`, 종료 코드는 `verdictStatus`로 정한다. Codex와 같은 함수와 문구다.
- 기록 `pre-review-claude.json`의 `version`은 `claude --version`의 출력이다.
- 출력에 실행 기록 원문, 환경 변수, 표식 값을 내지 않는다.

### 5. 테스트 (`scripts/test/pre-review-claude.test.ts` 새 파일, `scripts/test/pre-review.test.ts`, `scripts/test/fixtures/fake-claude.ts` 새 파일)

- **가짜 Claude**(`fake-claude.ts`): 받은 인자, 작업 폴더, 환경의 `CLAUDE_CODE_DISABLE_AUTO_MEMORY`를 파일로 남기고 stream-json을 낸다. 측정 대화(`--model haiku`)면 프롬프트의 경로를 읽어 항목마다 `tool_use`·`tool_result`를 낸다. 시나리오는 환경 변수로 정한다.
  - 측정: 모두 기대대로, 한 항목만 오류가 아님(그 항목 이름), 한 항목의 호출 없음, 한 항목의 호출은 있는데 `tool_result`가 없음, `inside_read`가 성공했는데 결과의 표식이 다름, init 도구에 `Bash`가 더 있음, init 도구는 Read·Grep·Glob뿐인데 `mcp_servers`가 비어 있지 않음, 항목 밖 호출이 밖을 가리키는데 성공
  - 판정: 승인, P1 지적, 실행 오류(`is_error`), 밖 호출 성공, 판정 없음, 시간 초과
  - Windows는 Codex 테스트처럼 `node.exe` + 스크립트로 부른다(테스트용 인자 주입, `PreReviewDeps`).
- **단위**(`pre-review-claude.test.ts`)
  - 판정 플래그가 `judge-claude.yml`의 판정 단계(`claude -p`부터 `--output-format stream-json --verbose`까지)의 플래그와 같다. 워크플로 파일을 읽어 견준다.
  - 측정 판정 함수: 위 측정 시나리오마다 실패 항목 이름이 맞다(결과 없음은 그 항목, 표식이 다르면 `inside_read`, 도구·MCP는 `session`, 항목 밖 성공은 `extra_call`). 경로의 대소문자·구분자만 다른 호출을 Windows에서 같은 항목으로 본다.
- **명령**(`pre-review.test.ts`, 기존 Codex 테스트의 준비를 함께 쓴다)
  - `--reviewer claude` 승인: 종료 코드 0. 판정 호출의 작업 폴더가 판정 폴더이고, 프롬프트가 `pinnedPrompt(promptFiles(['prompt.md'], mode))`와 같고, 라운드 입력의 검증자가 `claude`다. 측정·판정 모두 `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`을 받았다. `pre-review-claude.json`의 HEAD가 worktree HEAD다. 표지 파일·폴더와 링크가 남지 않는다.
  - P1이면 1, 실행 오류·밖 호출 성공·판정 없음·시간 초과면 2.
  - 측정 시나리오마다 종료 코드 2, "사전 측정 실패: <항목>", 판정 호출 없음.
  - `--probe-only`: 측정만 부르고 판정은 부르지 않는다.
  - Claude 설정 폴더가 없으면 종료 코드 2이고 Claude를 부르지 않는다.
  - `CLAUDE_CONFIG_DIR`을 상대 경로로 주면 측정과 판정이 모두 같은 절대 경로(검사한 실제 경로)를 받는다. 주지 않으면 두 호출 모두 이 변수를 받지 않는다.
  - `CLAUDE_CONFIG_DIR`이 worktree 안을 가리키면(직접 경로, 그리고 worktree 안을 가리키는 링크를 거친 경로. 링크는 만들 수 있을 때만) 종료 코드 2이고, Claude를 부르지 않으며 worktree에 파일이 생기지 않는다.
  - Windows: `HARNESS_CLAUDE_CMD`가 설정값보다 먼저다(소문자 이름, 공백뿐인 값). `.cmd`·`.bat`은 이름·경로 모두 "셸 래퍼"로 거부한다. worktree 안의 파일은 거부한다. 다른 OS는 이 환경 변수를 보지 않는다.
  - 잘못된 `--reviewer` 값은 종료 코드 2다.
  - `revert/<40자 sha>` 브랜치의 worktree는 `--reviewer claude`여도 종료 코드 2이고 Claude·Codex를 부르지 않는다.
  - Codex: 기존 테스트가 그대로 통과한다(기본값). 기록 파일 이름만 `pre-review-codex.json`으로 바꾼다.

### 6. 변경 조각

- `docs/harness/changes/20261222-pre-review-level-s0.md`에 한 줄을 쓴다.

## Acceptance Criteria

```bash
node --test scripts/test/pre-review.test.ts scripts/test/pre-review-claude.test.ts scripts/test/claude-scan.test.ts scripts/test/codex-auth.test.ts
node scripts/harness.ts help | grep -nF "pre-review --worktree <경로> [--reviewer claude|codex]"
test -f docs/harness/changes/20261222-pre-review-level-s0.md
node scripts/harness.ts check
```

## 금지사항

- `.github/workflows/`와 `scripts/ci/`를 바꾸지 마라. 이유: CI 판정은 그대로 둔다(제작자 결정). 로컬은 CI의 함수와 플래그를 가져다 쓴다.
- Claude 판정 플래그에서 격리 플래그(`--restricted`, `--tools`, `--allowedTools`, `--permission-mode dontAsk`, `--strict-mcp-config`)를 빼거나 바꾸거나, 도구를 더하지 마라. 이유: 실측한 격리가 이 플래그에 달렸고, CI와 같아야 결과를 견줄 수 있다.
- 사전 측정을 모델의 답으로 판정하지 마라. 이유: 모델은 틀리게 답할 수 있다. 실행 기록의 도구 결과는 Claude Code가 낸다.
- 사용자의 인증 파일(Claude의 `.credentials.json`, Codex의 `auth.json`)이나 설정 파일을 읽게 하는 측정 항목을 만들지 마라. 표지는 새로 만든 파일만 쓴다. 이유: 격리가 틀렸을 때 그 내용이 모델에 간다.
- worktree를 판정이나 측정의 작업 폴더로 주지 마라. 이유: 커밋하지 않은 변경과 무시 파일(`.env`)이 들어간다(R10).
- 사전 리뷰 결과를 커밋 상태·PR 댓글·원장에 쓰지 마라. 이유: 병합 판단에는 CI 판정만 쓴다(설계서 10.1절).
- Codex 판정의 측정 항목·설정·판정 규칙을 바꾸지 마라. 이유: 이 step의 Codex 변경은 공통 부분을 나누는 것과 기록 파일 이름뿐이다.
- 폴더를 재귀로 지우지 마라. 이유: R14. 이번 실행이 만든 파일·링크·빈 폴더만 지운다.
