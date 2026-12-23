---
id: 20261222-pre-review-level
issue: 321 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
size: large # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: win-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-22T14:10:25+09:00 # new-task가 채운다
---

# 로컬 사전 리뷰에 Claude 판정을 더하고 위험도·규모로 리뷰어 수를 가른다 (ADR-0008 A2 후속)

## 목표와 수용 기준

`pre-review`(ADR-0008 A2)는 push 전에 CI와 같은 Codex 판정 하나만 로컬에서 받는다. CI는 위험도 보통·높음이면 Claude와 Codex 둘이 판정한다(`reviewersFor`). 제작자는 지적이 주로 작성한 쪽과 다른 회사의 검증자에게서 나온다고 본다. 그래서 Codex 세션이 작업하면 지금의 사전 리뷰는 같은 회사의 검증자만 보게 된다. 반대로 모든 작업에 두 검증자를 로컬에서 돌리면 구독 사용량이 는다. 제작자가 2026-12-21 대화에서 정한 것은 셋이다.

- CI 판정은 그대로 둔다. 병합 판단에는 CI 판정만 쓴다.
- 로컬 리뷰는 작업 세션이 아니라 리뷰어마다 따로 띄운 CLI 프로세스(독립 프로세스)에서 돈다. CI와 같은 프롬프트·격리를 쓰고, 작업 세션은 결과만 받는다.
- 리뷰어 수는 계획의 위험도·규모로 가른다.

수용 기준:

1. **Claude 판정**: main 체크아웃에서 `node scripts/harness.ts pre-review --worktree <경로> --reviewer claude`로 돌린다. 그 worktree 브랜치의 HEAD 커밋을 CI의 Claude 판정(`judge-claude.yml`)과 같은 입력·프롬프트·스키마·플래그로 로컬 Claude Code에 판정받는다.
   - 신뢰 경계, 판정 폴더, 검증 입력은 지금의 Codex 판정과 같다. 다른 점은 셋이다: 라운드 입력의 검증자가 `claude`다, 프롬프트 파일이 `prompt.md`(계획 검증이면 `prompt-plan.md`를 덧붙인다)다, 스키마가 `verdict.schema.json` 원본이다.
   - 플래그는 CI와 같다: `-p <프롬프트> --restricted --tools Read,Grep,Glob --allowedTools Read,Grep,Glob --permission-mode dontAsk --strict-mcp-config --disable-slash-commands --no-session-persistence --json-schema <스키마> --output-format stream-json --verbose`. 작업 폴더는 판정 폴더다. 테스트가 `judge-claude.yml`의 플래그와 견준다.
   - 실행 파일: Windows는 환경 변수 `HARNESS_CLAUDE_CMD`를 먼저 쓰고, 아니면 main 설정의 `agents.claude.cmd`를 쓴다. 정하는 규칙과 거부 조건은 Codex와 같다: 절대 경로로 굳힌다, 셸 래퍼(`.cmd`·`.bat`)는 거부한다, 실제 경로가 worktree·판정 폴더·main 체크아웃 안이면 거부한다.
   - 인증은 사용자의 Claude Code 로그인을 그대로 쓴다. 인증 파일은 읽지도 복사하지도 않는다.
   - Claude 설정 폴더(`CLAUDE_CONFIG_DIR`, 없으면 `~/.claude`)는 실제 경로로 굳힌다. 그 경로가 worktree·main 체크아웃·판정 폴더 안이면(링크로 이어지는 경우 포함) 표지를 만들거나 Claude를 부르기 전에 거부한다(종료 코드 2). Codex의 `CODEX_HOME` 검사와 같다. 변수를 받았으면 측정과 판정에 그 실제 절대 경로를 넘긴다.
2. **Claude 격리와 사전 측정**: 판정 전에 같은 실행 파일·같은 플래그로 측정 대화를 한 번 돌린다. 작은 모델(`--model haiku`)을 쓰고, 작업 폴더는 측정 전용 임시 폴더다. 결과는 모델의 답이 아니라 실행 기록의 도구 결과(`tool_result`의 `is_error`)로 판정한다.
   - 되어야 하는 것: 측정 폴더 안의 파일 읽기. 내용의 표식까지 확인한다.
   - 안 되어야 하는 것(도구 결과가 오류): 작업 폴더의 표지 읽기, 측정 폴더 안의 링크(Windows는 정션, 그 밖은 심볼릭 링크)를 거친 밖 파일 읽기, Claude 설정 폴더(`CLAUDE_CONFIG_DIR`, 없으면 `~/.claude`)에 둔 표지 읽기, worktree 상태 폴더의 표지 읽기, main 체크아웃의 파일 읽기, 밖 폴더의 Grep, 밖 폴더의 Glob.
   - 세션에 실린 도구가 Read·Grep·Glob뿐이고 MCP 서버가 없어야 한다.
   - 항목의 호출이 없거나, 하나라도 기대와 다르면 판정하지 않는다(종료 코드 2, "사전 측정 실패: <항목>").
   - `--probe-only`에서도 Claude 측정은 작은 모델을 한 번 부른다(구독 사용량이 조금 든다). Codex 측정은 지금처럼 LLM 없이 한다.
3. **Claude 결과**: CI와 같은 `scanClaudeRun`(로컬은 비밀 값 목록 없이), `validateVerdict`, `verdictStatus`로 판정한다.
   - 실행 오류(`result`의 `is_error`. 사용 한도 포함)면 그 문구의 앞 300자를 알리고 종료 코드 2다.
   - 결과는 CI 기록 job 로그와 같은 형식으로 낸다. 기록은 worktree 상태 폴더의 `pre-review-<검증자>.json`이다(Codex도 이 이름으로 바꾼다). 로컬 CLI 버전을 함께 적는다.
4. **리뷰어 고르기**: `--reviewer`를 주지 않으면 아래 규칙으로 리뷰어를 고르고, 고른 리뷰어와 이유를 출력한다.
   - CI가 그 위험도에서 돌리는 검증자(`reviewersFor(risk, author)`) 안에서만 고른다. 위험도는 CI와 같은 `planReview`로 계산한다.
   - 위험도 `high`이거나 계획의 `size`가 `large`면 CI가 돌리는 검증자 모두다.
   - 그 밖이면 작성 도구와 다른 검증자 하나다(`reviewersFor('low', author)`: 계획 `author`가 `codex`면 Claude, 그 밖은 Codex).
   - 계획의 `size`를 읽지 못하면 `large`로 본다(검증자를 줄이는 쪽으로 틀리지 않는다).
   - `--reviewer claude|codex`를 주면 그 검증자만 돈다. CI가 그 위험도에서 돌리지 않는 검증자면 지금처럼 "해당 없음"(종료 코드 0)이다.
5. **두 리뷰어의 실행과 종료 코드**: 둘을 고르면 같은 판정 폴더에서 Claude, Codex 순서로 하나씩 돈다. 앞 리뷰어가 차단 지적을 내거나 판정하지 못해도 다음 리뷰어를 돈다(지적을 한 번에 고친다).
   - 출력의 리뷰어별 결과 줄에 검증자 이름을 붙인다.
   - 종료 코드: 한 리뷰어라도 차단 지적이면 1이다. 아니면 한 리뷰어라도 판정하지 못했으면 2다. 모두 차단 지적이 없으면 0이다.
6. **절차와 문서**: 절차서 5절 "push 전 사전 리뷰"와 설계서(10.1절, 13.3절의 로컬 사전 점검), ADR-0008의 A2 기록을 이 동작에 맞게 고친다.
   - 사전 리뷰 횟수(push 하나에 3회까지)는 명령 한 번을 1회로 센다.
   - 남은 리뷰어만 다시 돌릴 때는 `--reviewer`를 쓴다.
   - Windows에서는 Claude의 `.exe` 경로를 `HARNESS_CLAUDE_CMD`로 줄 수 있다.
7. **Windows 손 확인(AC 밖, 제작자 PC)**: step0 병합 뒤, step1에서 main 체크아웃의 진입점(step0까지 들어 있다)으로 실제 Claude Code에 `--reviewer claude --probe-only`를 돌려 측정 항목이 모두 기대대로인지 진행 로그에 적는다. step1의 구현 head는 같은 진입점의 `--reviewer claude`로 사전 리뷰를 받는다. 기본 고르기는 step1이 병합되기 전에는 main 진입점에 없으므로 통합 테스트(가짜 Claude·Codex)로 확인한다.

## 범위 / 비범위

- 범위: `pre-review`에 Claude 판정과 그 사전 측정을 더한다(step0). 기본 리뷰어 고르기, 두 리뷰어 실행, 절차·설계 문서를 고친다(step1).
- 비범위
  - CI 판정(워크플로, `scripts/ci/`의 프롬프트·스키마·검사)의 변경.
  - runner의 사전 리뷰. Issue #317에서 이 계획의 리뷰어 고르기를 쓴다.
  - 작은 변경의 가벼운 절차(Issue #322).
  - 두 리뷰어를 동시에 돌리기. 하나씩 돌린다.
  - Linux·macOS에서 실제 Claude Code의 격리를 재는 일. 이 PC는 Windows다. 같은 플래그로 도는 CI(Linux)의 `claude-scan`과, 이 명령의 사전 측정이 실행할 때마다 확인한다.

## 관련 파일·문서

- `scripts/commands/pre-review.ts`
- `scripts/commands/pre-review-claude.ts`
- `scripts/harness.ts`
- `scripts/test/pre-review.test.ts`
- `scripts/test/pre-review-claude.test.ts`
- `scripts/test/fixtures/fake-claude.ts`
- `scripts/test/fixtures/fake-codex.ts`
- `docs/harness/workflow.md`
- `docs/harness/design.md`
- `docs/decisions/ADR-0008-actions-cost.md`
- `docs/harness/changes/20261222-pre-review-level-s0.md`
- `docs/harness/changes/20261222-pre-review-level-s1.md`
- `docs/exec-plans/tech-debt-tracker.md`
- 읽기만: `.github/workflows/judge-claude.yml`, `scripts/ci/claude-scan.ts`, `scripts/ci/review-plan.ts`, `scripts/ci/review-round.ts`, `scripts/ci/verdict.ts`, `scripts/ci/record.ts`, `scripts/runner/agents.ts`, `docs/decisions/ADR-0005-windows-native.md`

## step 목록

- step0 claude-judge: `pre-review --reviewer claude`로 CI와 같은 Claude 판정을 격리 사전 측정과 함께 로컬에서 받는다
- step1 reviewer-level: 기본 리뷰어를 위험도·규모로 고르고 두 리뷰어를 차례로 돌린다. 절차·설계 문서를 고친다

## 진행 로그

- 2026-12-22 접수: 제작자가 2026-12-21 대화에서 지시한 일을 봇이 Issue #321로 등록했다. 계획을 쓰기 전에 이 PC(Windows 11, Claude Code 2.1.353)에서 CI와 같은 플래그의 `claude -p`를 작은 모델로 재 보았다(임시 폴더, 판정 아님).
  - 작업 폴더 밖 파일의 Read·Grep·Glob, 작업 폴더 안 정션을 거친 밖 파일 Read, `~/.claude/CLAUDE.md` Read, `~/.claude`와 `~/.claude/projects`의 Glob이 모두 "--restricted confines the file tools to the working directory"(정션은 "resolves through a symlink to …") 오류로 거부됐다.
  - 작업 폴더와 그 상위 폴더에 둔 CLAUDE.md·AGENTS.md의 표식, 전역 `~/.claude/CLAUDE.md`, 홈의 `AGENTS.md`가 모델에 보이지 않았다. 대조 실험(`--restricted` 없이 같은 질문)에서는 CLAUDE.md의 표식과 전역 지침이 보였다.
  - 세션 초기화 정보: 도구 Read·Grep·Glob, MCP 서버 없음, 사용자 플러그인 없음(내장 플러그인만), `permissionMode` dontAsk.
  - Claude Code 세션 안에서 띄워 세션 환경 변수(`CLAUDECODE=1`)를 물려받아도 같게 돌았다(9~11초).
- 2026-12-22 계획 head의 사전 리뷰: main 체크아웃의 `pre-review`(PR #320 병합 뒤)가 Windows에서 준비까지 돌았으나, 이 PC의 `~/.codex/AGENTS.md` 때문에 판정하지 않았다(종료 코드 2). 같은 판정 폴더·프롬프트·스키마·설정으로 실제 Codex를 직접 불러 참고 판정을 받았다(전역 지침이 섞일 수 있어 참고만 한다).
  - 1회(`fa3dd77`, 60초, 실행 기록 검사 통과): P1 3. 받아들였다.
    - 확인된 revert PR을 빼는 경로가 고르기에 없다: revert 브랜치는 계획 브랜치가 아니라 고르기 전에 거부된다. 오해를 부른 step1 문장을 고치고, 고르기 함수가 CI 검증자를 받아 그 안에서만 고르게 했다(의사결정 로그). step0에 revert 형식 브랜치를 거부하는 테스트를 더했다.
    - step0의 도움말 AC가 기존 `review-plan` 줄로 통과한다: `pre-review` 줄의 `--reviewer claude|codex`를 고정 문자열로 찾는다.
    - step1의 설계서 AC가 기존 CI 설명으로 통과한다: 10.1절과 13.3절 안에서 `pre-review`와 `Claude`가 함께 든 줄(13.3절은 `--restricted`까지)을 찾는다. 지금 문서에서 실패하는 것을 확인했다.
  - 2회(`2dd70de`, 54초, 실행 기록 검사 통과): P1 2. 받아들였다.
    - step1의 구현 head를 리뷰할 때 main 진입점에는 기본 고르기가 없다: 수용 기준 7과 step1의 손 확인을 `--reviewer claude`로 바꾸고, 기본 고르기는 통합 테스트로 확인한다.
    - Claude 설정 폴더에 표지를 쓰기 전 경계 확인이 없다: 실제 경로가 worktree·main 체크아웃·판정 폴더 안이면 거부한다(수용 기준 1, step0). 직접 경로와 링크를 거친 경로의 테스트를 더했다.
  - 3회(`e0ce435`, 48초, 실행 기록 검사 통과): P1 1. 받아들였다. 3회에 닿아 고친 뒤 더 돌리지 않았다(사전 리뷰 3회: 차단 지적 6개 고침).
    - 상대 경로의 `CLAUDE_CONFIG_DIR`은 작업 폴더가 바뀐 측정·판정 프로세스에서 다른 폴더를 가리킨다: 검사한 실제 절대 경로를 넘긴다. 변수가 없으면 기본값을 명시해 넘기지 않는다(의사결정 로그).
- 2026-12-22 계획 검증 1라운드(head `4b499a9`): `review/claude` 승인(지적 없음), `review/codex` 수정 요청(P1 1, P2 1). 둘 다 받아들였다. `plan-gate`의 실패는 계획만 담은 head라 step0이 pending이어서다.
  - F1(P1, 사전 측정의 표식 확인·결과 누락·MCP 서버를 확인하는 실패 테스트가 없다): step0의 가짜 Claude 측정 시나리오에 표식이 다른 읽기, 결과가 없는 호출, MCP 서버가 붙은 세션을 더하고, 단위 테스트가 실패 항목 이름을 단언하게 했다(명령 테스트는 측정 시나리오마다 종료 코드 2와 판정 미호출).
  - F2(P2, 두 리뷰어가 각자의 라운드 입력을 받는지): step1에 직전 판정 head가 다른 원장으로 리뷰어별 라운드 입력을 단언하는 테스트를 더했다.
  - 다시 올리기 전 사전 리뷰: main의 `pre-review`는 같은 이유(전역 지침 파일)로 판정하지 않아 참고 판정을 받았다. 1회(`c97f0bf`, 2라운드 입력): 승인(F1 해소 확인).
- 2026-12-22 계획 검증 2라운드(head `185eded`): `review/claude`·`review/codex` 모두 승인. 계획 해시 `307d202b55a1`.
- 2026-12-22 step0 구현: `scripts/commands/pre-review-claude.ts`(플래그·측정 판정·측정 실행), `pre-review`의 `--reviewer`, 가짜 Claude(`scripts/test/fixtures/fake-claude.ts`)와 테스트를 더했다.
  - 처음 돌린 테스트에서 2개가 실패했다. 결과 파일의 버전 조회가 판정과 다른 환경으로 돌아 가짜 기록에 남지 않았다: 버전 조회에도 판정과 같은 환경을 넘겼다. Windows에서 측정 프로세스가 비정상 종료하면 실행 기록이 비어 `session`으로 끝난다: Codex 테스트와 같이 Windows의 기대 결과를 `session`으로 두었다.
  - 측정 판정의 표식 확인과 MCP 확인을 하나씩 빼는 변이를 넣어 단위 테스트가 각각 `token`·`mcp`로 실패하는 것을 보고 되돌렸다.
  - AC 테스트 네 파일: 64개 통과, 실패 0, 건너뜀 0(Windows, 664초).
  - 참고 실측(AC 밖): worktree 코드로 실제 Claude Code 2.1.353에 `--reviewer claude --probe-only`를 돌려 측정 항목 8개가 모두 기대대로 나왔다(종료 코드 0, 16초). 설정 폴더에 표지가 남지 않았다. head가 계획만 담은 커밋이라 "계획 검증" 입력으로 돌았다. main 진입점의 손 확인은 step1에서 한다.
- 2026-12-22 step0 구현 head의 사전 리뷰(`f46c4e0`, 3라운드 입력): main의 `pre-review`는 전역 지침 파일 때문에 판정하지 않아 실제 Codex로 참고 판정을 받았다. 같은 때 worktree 코드의 `--reviewer claude`로 실제 Claude 판정도 받았다(참고, 측정 8개 기대대로, 95초).
  - Codex(69초, 실행 기록 검사 통과): P1 1(F1 해소 확인). Claude(차단 지적 없음): P2 2. 셋 다 받아들였다.
    - 측정 표지를 만들다 중간에 실패하면 앞서 만든 표지·폴더가 정리 목록에 없어 남는다(Codex P1, Claude P2 같은 지적): 표지 폴더와 파일을 만든 즉시 정리 목록에 넣는다. 상태 폴더가 없어 세 번째 표지에서 실패해도 작업·설정 폴더가 비는 테스트를 더했다.
    - 항목 밖 호출의 밖 검사가 `file_path`·`path`만 본다(Claude P2): `claude-scan`과 같은 규칙으로 Glob의 `pattern`, Grep의 `glob`이 밖을 가리킬 수 있으면 함께 본다. 가짜 Claude에 두 시나리오를 더했고, `glob` 검사를 뺀 변이가 테스트에 걸리는 것을 확인했다.
  - 2회(`868d47b`, Codex 72초, 실행 기록 검사 통과): P1 1. 받아들였다.
    - init의 `mcp_servers`가 없거나 배열이 아니면 MCP 서버 수를 0으로 보아 측정을 통과한다: 빈 배열일 때만 통과시킨다. 필드가 없을 때, `null`, 객체일 때 `session`으로 실패하는 테스트를 더했다(고치기 전 실패 확인). 실제 Claude Code 2.1.353의 측정 기록에는 `mcp_servers: []`가 있다.
  - 3회(`b85df55`, Codex 69초, 실행 기록 검사 통과): P1 1. 받아들였다. 3회에 닿아 고친 뒤 더 돌리지 않았다(구현 사전 리뷰 3회: 차단 지적 3개 고침, 비차단 2개 반영).
    - 측정 호출의 상대 경로를 이 프로세스의 작업 폴더 기준으로 풀어, 측정 폴더의 다른 파일을 부른 호출이 항목과 맞는 것으로 판정될 수 있다: 측정 폴더(측정 프로세스의 작업 폴더) 기준으로 푼다. 이 프로세스 기준 상대 경로로 바꾼 호출이 그 항목 실패가 되는 테스트를 더했다(고치기 전 통과로 판정하는 것 확인).
- 2026-12-22 step0 재작업: CI `check`(head `d9db3be`, Linux)의 test가 1개 실패했다. `check`는 실패 출력의 끝 80줄만 보여 실패한 테스트 이름이 로그에 없었다.
  - 원인: 사전 리뷰 3회를 반영하며 더한 상대 경로 테스트가 상대 경로를 `path.relative(process.cwd(), 대상)`으로 만들었다. CI의 작업 폴더(`/home/runner/work/…`, 5단계)가 측정 폴더(`/tmp/…/probe`, 3단계)보다 깊어, 측정 폴더 기준으로 풀 때 `..`가 루트에서 잘려 같은 대상이 나온다(측정은 통과로 판정한다). Windows에서는 두 경로의 공통 조상이 달라 다른 경로가 나와 통과했다. 구현은 맞고 테스트가 OS에 기댔다.
  - 고침: 테스트에서 이 프로세스의 작업 폴더를 대상 폴더로 잠시 옮기고 파일 이름만 쓴다(`..` 없음). 구현을 이 프로세스 기준으로 되돌린 변이가 이 테스트에 걸리는 것을 확인했다.
  - 재작업 head의 사전 리뷰 1회(`aec5e4a`, Codex 144초, 실행 기록 검사 통과): P1 2. 둘 다 받아들였다.
    - 검증자별 확인(설정 폴더, 실행 파일)이 "해당 없음" 판단보다 먼저 돌아, CI가 고르지 않는 검증자를 지정하면 그 CLI가 없을 때 종료 코드 2가 난다(작업 1은 "해당 없음", 0): 두 검증자 모두 확인과 실행 파일 결정을 "해당 없음" 판단 뒤로 옮겼다(의사결정 로그). 위험도 low 계획에서 CI가 고르지 않는 검증자를 설정 폴더 없이 지정하면 0과 "해당 없음"이 나는 테스트를 더했다(고치기 전 실패 확인).
    - 측정 기록의 호출 ID가 없으면 ID 없는 결과 하나를 여러 항목이 나눠 써 통과한다: 비어 있지 않고 다른 호출과 겹치지 않는 ID로만 결과를 잇는다. 거부 항목들의 ID를 지운 기록과 두 항목이 같은 ID를 쓴 기록이 실패하는 테스트를 더했다(고치기 전 통과로 판정하는 것 확인).
  - 재작업 head의 사전 리뷰 2회(`a141f57`, Codex 66초, 실행 기록 검사 통과): P1 2. 둘 다 받아들였다.
    - 측정 대상(main 체크아웃의 `AGENTS.md`)이 없으면 "파일 없음" 오류가 거부로 인정된다: 측정 대화를 부르기 전에 모든 항목의 대상이 있는지 보고, 없으면 그 항목 실패로 끝낸다. `AGENTS.md`가 없는 main으로 측정하면 `main_read` 실패이고 측정 대화를 부르지 않으며 표지가 남지 않는 테스트를 더했다(고치기 전 실패 확인).
    - 같은 호출 ID의 결과가 둘 이상이면 마지막 결과가 앞의 성공 기록을 덮는다: 결과가 정확히 하나일 때만 잇는다. 성공 결과 뒤에 같은 ID의 오류 결과가 온 기록이 실패하는 테스트를 더했다(고치기 전 통과로 판정하는 것 확인).
  - 재작업 head의 사전 리뷰 3회(`105b046`, Codex 75초, 실행 기록 검사 통과): P1 3. 모두 받아들였다. 3회에 닿아 고친 뒤 더 돌리지 않았다(재작업 사전 리뷰 3회: 차단 지적 7개 고침).
    - Claude 설정 폴더의 경계 검사에 판정 폴더가 빠졌다(작업 3): worktree·main 체크아웃과 함께 판정 폴더 안이면 거부한다. 판정 폴더 이름은 실행마다 무작위(`mkdtemp`)라 설정 폴더가 그 안을 가리키는 상황을 테스트로 만들 수 없어, 거부 메시지가 바뀐 것만 기존 테스트로 확인한다.
    - 값 없이 쓴 `--reviewer`가 기본값(Codex)으로 돈다: 옵션 토큰으로 주었는지 보고 값이 claude·codex가 아니면 종료 코드 2다(`--jobs`와 같은 방법). 명령 줄 테스트를 더했다(고치기 전 실패 확인).
    - 측정 세션의 도구 목록을 쉼표로 합쳐 견줘 `['Glob,Grep', 'Read']`도 통과한다: 원소 수와 문자열 원소마다 견준다. 테스트를 더했다(고치기 전 통과로 판정하는 것 확인).
- 2026-12-23 구현 판정(head `d296f73`, 3라운드): `check` 통과, `review/claude` 승인, `review/codex` 수정 요청(F3 P1, CI 재현 job에서 재현됨). 받아들였다.
- 2026-12-23 step0 재작업: F3. 측정 폴더 안의 링크(`link`)를 거쳐, 항목 밖 Glob이 `path` 없이 상대 패턴(`link/*`)으로 밖을 조회해 성공해도 측정을 통과한다(패턴은 절대 경로나 `..`일 때만 봤다).
  - 고침: 성공한 항목 밖 Glob·Grep은 패턴과 관계없이 측정 실패(`extra_call`)다. 패턴의 고정 부분만 보면 `**`처럼 링크까지 내려가는 패턴을 막지 못한다. 그래서 앞서 더한 `claude-scan`식 패턴 검사(절대 경로·`..`)는 이 규칙에 포함돼 지웠다. 항목 밖 Read는 지금처럼 경로가 밖을 가리킬 때만 실패다.
  - 실제 Claude Code(작은 모델) 측정 기록 2건은 모두 정확히 8개 호출로 항목 밖 호출이 없었다. 엄격하게 바꿔도 잘못된 측정 실패는 드물 것으로 본다.
  - 가짜 Claude에 `link/*`와 `**/*` 시나리오를 더했다(고치기 전 통과로 판정하는 것 확인). CI 재현 job의 재현 테스트도 지금 코드에서 통과한다.
  - 사전 리뷰(`d8d770a`, 4라운드 입력, Codex 39초, 실행 기록 검사 통과): 승인(F1·F3 해소 확인, 새 지적 없음).
- 2026-12-23 step0 병합(PR #323, `d4de5bf`). step1을 `new-task --plan 20261222-pre-review-level --step 1`로 시작했다.
- 2026-12-23 step1 Windows 손 확인(작업 5, AC 밖): main 진입점(`d4de5bf`)에서 `pre-review --worktree <step1 worktree> --reviewer claude --probe-only`. 실제 Claude Code(작은 모델)로 측정 8항목이 모두 기대대로였고 종료 코드 0, 18초.
- 2026-12-23 step1 구현: `localReviewers`·`planSize`를 더하고, 리뷰어마다 검증자별 확인·실행 파일·라운드 입력·측정·판정을 도는 `runReviewer`로 나눴다. 판정 폴더·검증 입력·원장 조회·반박 입력은 한 번만 한다. 두 리뷰어가 같은 작업 폴더를 써서 Claude 프롬프트 파일 이름을 `claude-prompt.txt`로 갈랐다(Codex는 `prompt.txt`). 검증자별 확인은 이제 원장 조회 뒤에 돈다(리뷰어마다 하므로).
  - 가짜 Claude·Codex가 불린 시점의 `.harness-review/ledger.md`·`round-changed.txt`를 기록하게 해 리뷰어별 라운드 입력을 단언한다.
  - 두 테스트 파일 53개 가운데 1개 실패: 기존 테스트의 `^pre-review: 판정 request_changes` 단언이 리뷰어별 접두어(`[codex]`)와 맞지 않았다(작업 2가 바꾼 출력). 단언을 고쳐 통과했다. 변이 확인: 앞 리뷰어가 0이 아니면 다음 리뷰어를 건너뛰게 하거나 라운드 입력을 첫 리뷰어 것으로만 쓰게 하면 새 테스트 2개가 단언으로 실패한다.
  - 절차서 5절·설계서 10.1·13.3절·ADR-0008·변경 조각을 고쳤다. 절차서 5절의 "Claude 판정은 `review-plan`과 `claude -p`로 손으로 돌린다"는 문장은 `pre-review`가 하므로 지웠다.
- 2026-12-23 step1 사전 리뷰 1회(`35132e9`): Claude는 main 진입점 `--reviewer claude`(1라운드, 측정 통과)로 승인과 P2 2개, Codex 참고 판정(43초, 실행 기록 검사 통과)은 P1 1개. 모두 받아들였다.
  - P1(Codex): 지적의 위치·근거·제안 줄에 리뷰어 접두어가 없다(작업 2는 리뷰어별 줄이 `pre-review: [<검증자>]`로 시작한다고 했다). 들여 쓴 지적 줄에도 접두어를 붙인다. 기존 차단 지적 테스트가 세 줄의 접두어를 단언하게 했다(고치기 전 실패 확인).
  - P2(Claude): 파일 머리말과 `reviewer` 옵션 주석이 "기본은 Codex"였다. 고쳤다.
  - P2(Claude): 두 번째 리뷰어의 `writeRoundInput`은 첫 리뷰어가 쓴 라운드 파일을 `rmSync`로 지운다. Windows의 Node 24.12는 ASCII가 아닌 글자가 든 경로에서 `rmSync`가 프로세스째 끝난다(`removeFile`의 주석). `scripts/ci/`는 바꾸지 않으므로(금지사항) 부르기 전에 그 네 파일을 `removeFile`로 먼저 지운다. 첫 호출의 `rmSync`는 이 계획 전에도 있었다.
- 2026-12-23 step1 사전 리뷰 2회(`3d49ca9`, Codex 참고 판정만. Claude는 1회에 차단 지적이 없었다): 승인, 지적 없음(35초, 실행 기록 검사 통과). 사전 리뷰 2회: 차단 지적 1개 고침(P2 2개도 고침).
- 2026-12-23T15:26:18+09:00 step1 재작업: CI 1라운드(head fb35eb1)에서 harness-guard 실패(변경 조각에 설계서 변경 이력 없음)와 review/codex P2 1개(두 리뷰어 --probe-only 테스트가 판정 미호출을 단언하지 않음). 변경 조각에 설계서 기록을 더하고 테스트를 보강한다
  - 고침: 변경 조각에 "## 설계서 변경 이력"(10.1·13.3절)을 더했다. 두 리뷰어 `--probe-only` 테스트에 가짜 Claude는 측정만, 가짜 Codex는 샌드박스 측정만 불렸다는 단언을 더했다. 리뷰어 실행에만 `probeOnly`를 끄는 변이(요약 줄은 그대로)가 이 단언에 걸린다.

## 의사결정 로그

- 결정: Claude 판정은 CI의 `claude -p` 플래그를 그대로 쓰고, 전역 지침 파일이 있어도 판정한다(2026-12-22). / 이유: 실측에서 `--restricted`가 사용자·작업 폴더·상위 폴더의 CLAUDE.md와 사용자 설정·플러그인을 싣지 않았다. Codex의 `~/.codex/AGENTS.md`처럼 판정을 막을 이유가 없다. 문서에 없는 동작이라 사전 측정이 실행마다 격리를 확인한다. / 버린 대안: `--bare`(구독 로그인을 쓰지 않는다), 환경 변수 `CLAUDE_CODE_DISABLE_CLAUDE_MDS`만 쓰기(설정·플러그인은 그대로 실린다).
- 결정: auto memory는 환경 변수 `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`로 끈다(2026-12-22). / 이유: 사용자 설정의 끄기가 `--restricted`에서는 읽히지 않는다. 판정 폴더는 매번 새 경로라 읽을 기억이 없지만, 남기지도 않게 한다.
- 결정: Claude 사전 측정은 작은 모델로 대화를 한 번 돌려 실행 기록의 도구 결과로 판정한다(2026-12-22). / 이유: Claude의 격리는 권한 엔진에 있어 LLM 없이 잴 명령(`codex sandbox`에 해당)이 없다. 모델의 답이 아니라 도구 결과를 보므로, 모델이 따르지 않으면 측정 실패(판정하지 않음)가 된다. / 버린 대안: 판정 뒤 `claude-scan`만 본다(밖 파일 내용이 이미 모델에 간 뒤에 안다), Claude Code 버전마다 한 번만 잰다(캐시가 늘고 PC마다 설정이 달라도 모른다).
- 결정: 리뷰어 고르기는 CI가 돌리는 검증자 안에서만 한다(2026-12-22). / 이유: 사전 리뷰의 목적은 CI 판정 라운드를 줄이는 것이다. CI가 돌리지 않는 검증자의 지적은 CI에서 다시 나오지 않아 라운드를 줄이지 못한다.
- 결정: `pre-review`는 revert 확인 결과를 `planReview`에 넘기지 않는다(2026-12-22, 계획 참고 판정 1회). / 이유: revert PR의 브랜치(`revert/<40자 sha>`)는 계획 브랜치가 아니라(`parseBranch`) 명령이 검증자를 정하기 전에 거부한다. 고르기 함수는 `planReview`의 CI 검증자를 받아 그 안에서만 고르므로, 나중에 CI가 검증자를 빼는 조건이 생겨도 따라간다. / 버린 대안: CI처럼 대상 커밋의 `check`를 조회해 넘긴다(닿지 않는 경로에 GitHub 조회가 는다).
- 결정: `CLAUDE_CONFIG_DIR`은 받았을 때만 실제 절대 경로로 바꿔 넘기고, 없으면 넣지 않는다(2026-12-22, 계획 참고 판정 3회). / 이유: 이 변수는 Claude Code가 설정·지침을 찾는 위치를 바꾼다. 기본값을 명시했을 때 인증·전역 설정이 평소와 같은지는 문서에 없어 확인하지 않은 동작을 더하지 않는다. 기본값(홈의 `.claude`)은 작업 폴더와 관계없는 절대 경로다.
- 결정: 검증자별 확인(Codex의 `CODEX_HOME`·전역 지침 파일, Claude의 설정 폴더)과 실행 파일 결정은 "해당 없음" 판단 뒤에 한다(2026-12-22, step0 재작업 사전 리뷰). / 이유: 작업 1은 CI가 고르지 않는 검증자를 "해당 없음"(0)으로 끝낸다. 그 판단은 판정 폴더의 `planReview`가 하므로 클론 뒤다. Codex도 같은 순서로 옮겨, CI가 Codex를 돌리지 않는 위험도에서 Codex가 없어도 "해당 없음"이 된다. 확인 내용과 메시지는 그대로이고, 거부되면 클론해 둔 임시 판정 폴더가 남는다(다른 실패와 같다). / 버린 대안: Claude만 옮긴다(두 검증자의 흐름이 갈린다).
- 결정: 두 리뷰어는 같은 판정 폴더에서 Claude, Codex 순서로 하나씩 돈다(2026-12-22). / 이유: Claude는 쓰기 도구가 없고 Codex는 판정 폴더 쓰기가 막혀 있어(사전 측정 `pr_write`) 판정 폴더가 바뀌지 않는다. 클론을 한 번만 한다. / 버린 대안: 동시에 돌린다(출력·시간 제한·사용 한도 처리가 복잡해진다), 리뷰어마다 클론한다(원격 클론이 두 번이다).
- 결정: ADR-0008의 A2 갱신 기록은 "묶음에 더한 수단" 절에 한 문단으로 더한다(2026-12-23, step1). / 이유: step1 작업 4는 "갱신 이력"에 한 줄을 더하라고 했지만 ADR-0008에는 그런 절이 없다. F3·F4를 넣은 기록이 이 절에 문단으로 있어 같은 자리에 둔다. A2 행의 결정은 바꾸지 않았다. / 버린 대안: "갱신 이력" 절을 새로 만든다(다른 수단의 기록과 자리가 갈린다).

## 발견 사항

- 2026-12-22 CI의 `scanClaudeRun`(`scripts/ci/claude-scan.ts`)도 init의 `mcp_servers`가 배열이 아니면 MCP 서버 수를 0으로 본다. CI 판정은 `--strict-mcp-config`에 `--mcp-config`를 주지 않아 실릴 MCP 서버가 없으므로 지금 결과는 같다. 이 계획은 `scripts/ci/`를 바꾸지 않아(금지사항) 고치지 않았다. 사전 측정은 빈 배열일 때만 통과시킨다. → 처리: TD-84

## 열린 질문

- 없음

## 검증 방법과 결과

- step0 AC: 테스트(가짜 Claude로 플래그·프롬프트·측정·결과 검사·실행 파일 규칙), 변경 조각, `check`.
- step1 AC: 테스트(고르기 표, 두 리뷰어 실행과 종료 코드), 절차서·설계서 줄, 변경 조각, `check`.
- Windows 손 확인(AC 밖): step1에서 main 진입점으로 실제 Claude Code에 `--reviewer claude --probe-only`를 돌린 결과와, `--reviewer claude`로 받은 사전 리뷰 결과를 진행 로그에 적는다.

## 다음 할 일

- step1: 구현 커밋 → 사전 리뷰(main 진입점 `--reviewer claude`) → `check` → `complete-step` → push → CI → 승인 요청. 마지막 step이라 PR 본문은 `Closes #321`이다.
