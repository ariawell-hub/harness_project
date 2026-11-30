---
id: 20261130-td14-win-verify
issue: 283 # GitHub Issue 번호
type: docs # 브랜치 접두어
status: completed # draft | active | blocked | completed | abandoned
size: small
risk: low # low | normal | high
author: claude-code
owner: session
claimed_at: 2026-11-30T10:28:00+09:00
---

# TD-14: 제작자 Windows PC의 실기 검증 결과를 기록한다

- 목표: 2026-11-30 제작자 Windows PC에서 실측한 TD-14 항목의 결과를 TD-14와 ADR-0005에 적는다(Issue #283). TD-14만 읽고 확인한 항목, 남은 항목, 발견한 문제를 알 수 있다. 동작은 바뀌지 않는다(문서만).
- 변경:
  - `docs/exec-plans/tech-debt-tracker.md`의 TD-14 행: "내용"을 남은 항목(Claude Code `PowerShell` 도구 matcher, Codex 훅·셸 도구 페이로드)으로 줄이고, "다시 볼 때"를 남은 항목에 맞추고, "상태"에 실측 날짜·환경·항목별 결과를 적는다. #99에서 찾은 2건이 그대로인지도 적는다.
  - `docs/decisions/ADR-0005-windows-native.md`의 "남은 위험과 확인 항목" 첫 줄에 실측 요약과 남은 항목, Issue #284를 적는다.
- 검증: `grep -n '2026-11-30' docs/exec-plans/tech-debt-tracker.md docs/decisions/ADR-0005-windows-native.md && grep -n '^| TD-14 ' docs/exec-plans/tech-debt-tracker.md | grep -F 'PowerShell'`, `node scripts/harness.ts check`.

## 관련 파일·문서

- `docs/exec-plans/tech-debt-tracker.md`
- `docs/decisions/ADR-0005-windows-native.md`
- `docs/exec-plans/active/20261130-td14-win-verify.md`
- 읽기만: `scripts/hooks/guard.ts`, `scripts/hooks/rules.ts`, `scripts/lib/exec.ts`, `scripts/runner/agents.ts`, `scripts/commands/task.ts`, `scripts/commands/check.ts`, `.claude/settings.json`, `.codex/hooks.json`

## 진행 로그

- 2026-11-30 접수: 제작자가 대화에서 "현재 Windows PC에서 테스트해야 할 사항을 확인하고 진행하라"고 했다. 기술 부채와 ADR에서 Windows 실측을 기다리는 항목을 찾았고 TD-14(ADR-0005 "남은 위험과 확인 항목")였다. TD-40·TD-70·TD-71은 Windows에서 느린 원인과 캐시 키 문제라 실측 대기 항목이 아니다. 봇이 Issue #283(이 계획)을 등록했다.
- 2026-11-30 실측(이 PC: Windows 11 Home 10.0.26300, Node 24.12.0, Git for Windows 2.52.0, Claude Code 2.1.332, codex-cli 0.167.2 npm 설치, 개발자 모드 꺼짐, `core.autocrlf=true`). 리포 파일은 고치지 않았다. 임시 스크립트는 `mktemp -d` 폴더에 두었다.
  - 훅 프로세스: `node scripts/hooks/guard.ts`에 PreToolUse 입력 9건을 넣었다. PowerShell 방언 3건(`Remove-Item -Recurse -Force C:\`, `$env:GH_TOKEN = "x"`, `cmd /c "rd /s /q C:\"`), Bash 2건(`git reset --hard`, `gh pr review 1 --approve`), Write(main 체크아웃의 파일), Read(worktree의 `.env`)는 종료 코드 2, `Get-ChildItem`(PowerShell)·`git status`(Bash)는 0이었다.
  - Claude Code 세션: Write 도구로 main 체크아웃에 시험 파일을 쓰려 하자 훅이 R3으로 막았다(파일이 생기지 않았다). Bash 도구의 `git clean -f -- td14-nonexistent-probe`는 R14로 막혔다. `git clean -n -f …`는 훅이 미리 보기라 허용한다(의도한 동작). 훅 명령의 `$CLAUDE_PROJECT_DIR`가 펼쳐졌고 SessionStart 훅도 돌았다.
  - 이 세션에는 `PowerShell` 도구가 없어 그 matcher는 확인하지 못했다. Codex 훅은 대화형 신뢰 저장이 필요해 이 세션에서 확인하지 못했다.
  - Git Bash: `runShell`이 `/usr/bin/bash` 5.2.37(MINGW64)로 실행했고 `X=1 sh -c '…'` 꼴이 통했다. runner의 AC(`scripts/runner/run.ts`)와 표준 명령(`scripts/commands/standard.ts`)이 `runShell`을 쓴다.
  - 에이전트 CLI: `resolveAgentCommand('claude')`는 `claude.exe`, `resolveAgentCommand('codex')`는 PATH에서 먼저 걸린 npm 래퍼 `codex.cmd` 때문에 오류다. 네이티브 `codex.exe`는 npm 패키지 안(`@openai/codex-win32-x64/vendor/…/bin/codex.exe`)에 있다.
  - `.env` 연결: 임시 폴더에서 `linkFile`이 심볼릭 링크에 실패하고 하드 링크로 대신했다(원본 링크 수 2).
  - 줄바꿈: `git ls-files --eol`에 `w/crlf`가 0건이고 `node scripts/harness.ts fmt --check`가 통과했다.
  - #99에서 찾은 2건: `rules.ts`의 `gitWorkDir`는 여전히 `path.resolve`로 풀어 `/c/Users/…`가 `C:\c\Users\…`가 된다(이 PC의 Node로 확인). `check.ts`는 실패한 단계 출력의 끝부분(80줄, 결과 파일은 40줄)만 담는다.
  - 전체 `check`(main 체크아웃, `b6a665b`): fmt·lint·test-effect·doc-lint·bypass-scan·secret-scan은 통과, test는 1285초에 실패했다. `check` 로그에는 실패 2건만 보여 `node --test --test-reporter=tap --test-concurrency=8 "scripts/test/*.test.ts"`를 파일로 따로 받았다: 1507건 중 통과 1444, 실패 4, 건너뜀 59. 실패: `changes-collect.test.ts` 255바이트 조각(시험용 리포의 `git add`가 `Filename too long`), `record.test.ts` Issue #262의 100,000자 테스트 2건(`spawn ENAMETOOLONG`), `selftest.test.ts` 손자 프로세스 테스트(`ERR_UNSUPPORTED_ESM_URL_SCHEME`).
- 2026-11-30 이 실패 때문에 이 PC에서 `check`가 통과하지 않아 이 계획을 push할 수 없다. 제작자에게 물었고 "Issue 등록 후 바로 고친다"를 골랐다. 봇이 Issue #286을 등록했고 PR #287에서 고친다. #287이 병합되면 `origin/main`을 병합하고 `check`를 다시 통과시킨 뒤 push한다.
- 2026-11-30 PR #287이 병합되어(`d015d14`) `origin/main`을 병합했다(`6e74017`, 충돌 없음). 제작자에게 `PowerShell` 도구와 Codex 훅의 확인 절차(같은 시험 명령 `git clean -f -- td14-nonexistent-probe`. 없는 경로라 막히지 않아도 지워지는 것이 없다)를 알렸다. 결과는 받는 대로 TD-14에 따로 적는다(TD-14는 열린 채로 둔다).
- 2026-11-30 완료 처리(`85e94bd`) 뒤 `check` 통과, push, PR #288. 판정 1라운드(head `85e94bd`): `review/claude`는 해당 없음(위험도 low), `review/codex` 수정 요청(P1 2). 모두 받아들였다.
  - F1(TD-14 상태 칸에 실측 환경이 없다): "환경은 그 계획"을 Windows 빌드와 Node·Git·Claude Code·codex 버전으로 바꿨다. 칸 너비를 넘지 않아 표의 diff는 여전히 TD-14 한 줄이다.
  - F2(완료 계획에 PR head의 `check` 결과가 없고 예고만 있다): "검증 결과"에 `check`를 돌린 커밋과 단계별 결과를 적었다.
- 2026-11-30 판정 2라운드(head `5293b53`): `review/codex` 수정 요청(F1 해결, F2 남음: 지금 head의 `check` 결과가 커밋과 이어지지 않는다). 받아들였다. 결과를 적는 커밋은 head를 바꾸므로, `check`가 통과한 커밋(`5293b53`)을 적고 그 뒤에는 이 계획 파일만 바뀌는지 보는 `git diff --quiet` 명령을 "검증 결과"에 함께 적었다(PR #287의 Windows 확인 줄과 같은 방식).
- 2026-11-30 판정 3라운드(head `da9facc`): `review/codex` 수정 요청(F2 남음: 이 계획 파일도 문서 검사 대상이라 계획 파일을 뺀 diff로는 지금 head의 `check` 통과를 알 수 없다). 결과를 적는 커밋이 head를 바꿔 같은 지적이 되풀이되므로 고치지 않고 반박했다(절차서 8절 형식, 근거는 head `da9facc`의 CI `check` 실행). 판정을 다시 돌렸고(4번째 판정) 검증자는 F2를 유지했다(지금 head의 CI 결과는 파일에서 확인할 수 없다). `pr-state`에 오래 열린 지적으로 나와 제작자에게 물었고, 제작자는 "남은 위험을 받아들인다"를 골랐다(PR 댓글로 승인).
- 2026-11-30 PR #285가 병합되어(`b9560d7`) PR #288이 main보다 뒤처졌다. `origin/main`을 병합했다(`f3da027`, ADR-0005는 자동 병합, 충돌 없음).

## 의사결정 로그

- 결정: Claude Code `PowerShell` 도구 matcher와 Codex 훅은 제작자가 직접 확인하고 결과를 알려 주면 기록한다. / 이유: 제작자가 대화에서 골랐다(이 세션에는 PowerShell 도구가 없고, 중첩 세션은 구독 사용량을 쓰며 Codex 훅의 신뢰 저장은 대화형이다). / 버린 대안: 이 세션이 `claude -p`·`codex exec`를 띄워 확인, 미룸.
- 결정: Codex `codex.cmd` 문제는 이 계획에서 고치지 않고 Issue #284로 나눈다. / 이유: 제작자가 "하네스에 머신별 경로 수단을 더한다"를 골랐고, 코드 변경이라 위험도·규모가 이 문서 계획과 다르다.
- 결정: #99에서 찾은 2건(`/c/…` 꼴 경로, `check` 로그의 끝부분)은 TD-14 상태 칸에 "그대로"로만 적는다. / 이유: 제작자 지시는 실측과 기록이다. 고치는 일은 제작자에게 제안한다.
- 결정: 위험도 low. / 이유: 보호 경로가 아닌 문서 두 파일만 바꾼다.

## 발견 사항

- main의 하네스 테스트 4건이 Windows 네이티브에서 실패한다(11-27~28에 더해진 테스트 코드. CI가 Linux만 돌려 못 잡았다, TD-15). → 처리: #286
- npm으로 설치한 Codex는 PATH에서 `codex.cmd`가 먼저 걸려 runner가 띄우지 못한다. → 처리: #284
- 시작 절차가 "다음 할 일"로 가리키던 `docs/20261123-q13-personal-account` worktree는 같은 내용이 PR #245로 병합돼 있었다(브랜치 이름이 달라 `start`의 병합 정리 대상이 아니었다). 제작자 승인으로 `git worktree remove`로 등록을 풀었다. 폴더 일부가 남았고, 로컬 브랜치는 훅이 `git branch -D`를 R14로 막아 남았다. → 처리: 해당 없음(리포 밖 로컬 정리다. 제작자에게 직접 지울 명령을 알린다)
- 이 PC의 대화 세션은 `HARNESS_WORKER`가 없어 작업자 이름이 기본값 `session`이다. macOS 쪽 계획은 `mac-session`을 쓴다(예: `20261129-a4-drop`). 절차서 1절은 머신마다 고유한 이름을 권한다. → 처리: 해당 없음(환경 변수는 제작자 PC 설정이다. 제작자에게 알린다)

## 검증 결과

- `grep -n '2026-11-30' …`: TD-14 행(`tech-debt-tracker.md` 20줄)과 ADR-0005 "남은 위험과 확인 항목"(50줄)에 나온다. TD-14 행에 `PowerShell`이 있다.
- `node scripts/harness.ts fmt --check`·`doc-lint` 통과. 표 칸 너비를 넘지 않게 줄여 `tech-debt-tracker.md`의 diff가 TD-14 한 줄이다.
- `node scripts/harness.ts check`(이 PC, Windows. 모두 깨끗한 작업 트리):
  - `85e94bd`(첫 push head, #287 병합 뒤 main 포함): 통과. fmt·lint·test(1248초)·test-effect·doc-lint·bypass-scan·secret-scan.
  - `5293b53`(판정 1라운드 대응 head. TD-14 상태 칸에 환경을 더함): 통과. 같은 단계, test 1246초.
  - `da9facc`(판정 2라운드 대응 head. `5293b53`과 이 계획 파일만 다름): 통과. 같은 단계, test 1252초. 같은 head에서 CI 필수 체크 `check`도 통과했다.
  - 그 뒤의 커밋(main 병합 `f3da027`과 이 줄들)도 push 직전에 같은 `check`를 `&&`로 이어 돌린다. 지금 head의 결과는 head에 묶인 CI `check` 상태로 본다(F2. 위 진행 로그의 경위).
