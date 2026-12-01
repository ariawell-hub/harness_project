---
id: 20261201-win-wt-junction
issue: 293 # GitHub Issue 번호
type: fix # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: active # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-01T12:00:23+09:00 # new-task가 채운다
---

# Windows에서 start가 병합된 worktree를 지우지 못한다 (pnpm junction 때문에 git worktree remove 실패, 폴더·브랜치가 남고 '없음'으로 출력)

## 목표와 수용 기준

제작자 Windows PC에서 `start`(와 runner의 할 일 없는 바퀴)가 병합된 worktree를 지우지 못했다(2026-11-30~12-01, 네 개). pnpm이 `node_modules`에 만든 디렉터리 junction을 Git for Windows 2.52.0의 `git worktree remove`가 지우지 못하고 `Directory not empty`(종료 코드 255)로 멈춘다. 그때 `.git`은 이미 지워져 `git worktree prune`이 등록을 지우므로 폴더 일부와 로컬 브랜치가 고아로 남는다. `cleanupMerged`는 실패를 알리지 않아 출력은 "병합된 worktree: 없음"이다(Issue #293). 같은 worktree에서 `node_modules` 안의 링크만 먼저 풀면 `git worktree remove`가 성공하는 것을 임시 저장소에서 확인했다.

수용 기준(1~4는 `scripts/test/cleanup.test.ts`로 확인한다. 5는 step0 AC의 문서 확인 명령으로 본다):

1. `scripts/runner/run.ts`가 `unlinkNodeModulesLinks(worktree: string): number`를 내보낸다. worktree 아래 이름이 `node_modules`인 모든 폴더(루트의 `node_modules`, 하위 패키지의 `packages/p/node_modules`, `.pnpm/<패키지>/node_modules`처럼 겹친 것 포함) 안의 링크(심볼릭 링크와 junction)를 모두 풀고 푼 수를 돌려준다.
   - 링크를 따라 들어가지 않는다. worktree 밖 폴더를 가리키는 링크를 풀어도 그 폴더와 안의 파일은 그대로다.
   - 링크가 아닌 파일·폴더는 지우지 않는다. 링크가 가리키던 대상 파일도 그대로다.
   - `node_modules` 폴더 밖의 링크는 풀지 않는다.
   - `node_modules`가 없으면 0을 돌려주고 오류가 없다.
2. `cleanupMerged(main, cfg, locals, here, platform)`에 다섯째 인자 `platform`(기본 `process.platform`)을 더한다. `platform`이 `win32`면 지금의 조건(병합됨, 깨끗함, `here`가 들어 있지 않음)을 통과한 worktree마다 `git worktree remove` 바로 앞에서 `unlinkNodeModulesLinks`를 부른다. 그 밖의 플랫폼에서는 부르지 않는다(지금과 같다). 테스트: `platform`이 `win32`이고 `node_modules`에 링크(type `junction`, 하위 패키지와 `.pnpm` 안 포함)가 있는 병합된 worktree는 지워진다. 돌려준 목록에 있고, 폴더가 없고, 브랜치가 지워졌다.
3. `git worktree remove`가 실패하면 지금처럼 돌려준 목록에 넣지 않고 브랜치를 지우지 않으며, 그 worktree에 대해 `- 남김: <worktree> — git worktree remove 실패: <git 오류의 첫 줄>`로 시작하는 줄을 출력한다. 그 줄에는 고치는 법(그 폴더를 쓰는 프로그램을 닫고 `start`를 다시 실행한다, `git worktree list`에서 빠진 채 폴더가 남았으면 폴더와 브랜치 `<브랜치>`를 제작자가 지운다)이 있다. 테스트: `git worktree lock`으로 잠근 병합된 worktree를 `platform` `darwin`으로 정리하면 돌려준 목록이 비고, 폴더와 브랜치가 남고, 출력에 `남김`, 그 worktree 경로, `git worktree remove 실패`, 브랜치 이름이 있는 줄이 있고, `node_modules` 안의 링크가 그대로다(macOS·Linux에서는 링크를 풀지 않는다).
4. 기존 `cleanupMerged` 테스트(세션이 든 worktree는 남김, 기본 `here`는 `process.cwd()`)가 그대로 통과한다.
5. 문서: `docs/harness/workflow.md` 1절의 "`start`는 병합된 worktree를 지우지만" 줄에 지우지 못했을 때 "남김"과 이유를 출력하고 그때 할 일을 적는다. 변경 조각 `docs/harness/changes/20261201-win-wt-junction-s0.md`에 `node_modules`가 든 항목이 한 줄 이상 있고 `doc-lint`가 통과한다.

제작자 PC(Windows)에서 확인한다("검증 방법과 결과"에 적는다): 수용 기준 2의 테스트가 고치기 전 코드에서 실패하고(폴더가 남는다) 고친 뒤 통과한다. Linux CI에서는 git이 심볼릭 링크를 지울 수 있어 고치기 전에도 통과하므로, 고치기 전 실패(R5)는 수용 기준 1·3의 테스트가 보인다.

## 범위 / 비범위

- 범위: `scripts/runner/run.ts`의 `cleanupMerged`와 새 함수 `unlinkNodeModulesLinks`, `scripts/test/cleanup.test.ts`, `docs/harness/workflow.md`의 한 줄, 변경 조각.
- 비범위:
  - 이미 고아가 된 폴더·브랜치(`docs/20261130-td14-win-verify`, `-2`) 정리. 이유: 등록이 지워져 `start`가 찾지 못한다. 로컬 브랜치 삭제(`git branch -D`)는 L1 훅(R14)이 막으므로 제작자가 지운다. 폴더도 제작자가 지운다.
  - `scripts/ci/revert.ts`의 `git worktree remove`. 이유: CI(Linux)에서만 돈다.
  - pnpm 설정(`node-linker=hoisted` 등)으로 링크를 만들지 않게 하기. 이유: 하네스를 쓰는 리포의 설치 방식을 바꾸고, 이미 만든 worktree는 그대로 실패한다.
  - 지우지 못한 worktree를 다시 시도하거나 강제로 지우기. 이유: 첫 실패에서 `.git`이 지워지면 git으로 다시 지울 수 없고, 하네스가 직접 재귀 삭제하면 R14의 범위를 넓힌다. 알리는 데서 멈춘다.
  - 이름이 `node_modules`인 링크 자체(폴더가 아니라 링크인 `node_modules`). 이유: 하네스의 `setup`은 worktree에 `node_modules`를 실제 폴더로 설치한다(`test-effect`의 `link`는 임시 체크아웃용이다).

## 관련 파일·문서

<!-- 바꿀 파일·폴더 경로를 백틱으로 감싸 적는다(glob 가능, 폴더는 그 아래 전부). 읽기만 할 파일은 "읽기만"으로 시작하는 항목에 따로 적는다. 범위 밖 변경 검사(scope, R18)의 기준 -->

- `scripts/runner/run.ts`
- `scripts/test/cleanup.test.ts`
- `docs/harness/workflow.md`
- `docs/harness/changes/20261201-win-wt-junction-s0.md`
- `docs/exec-plans/active/20261201-win-wt-junction/`
- 읽기만: `scripts/commands/start.ts`(`cleanupMerged` 호출과 출력), `scripts/lib/git.ts`(`gitTry`, `isClean`), `scripts/test/helpers.ts`, `docs/decisions/ADR-0005-windows-native.md`

## step 목록

<!-- 지시서는 stepN.md, 상태는 index.json. 예) - step0 rate-limit-store: 한 줄 목적 -->

- step0 wt-junction: Windows에서 `node_modules` 안의 링크를 먼저 풀어 병합된 worktree를 지우고, 지우지 못하면 이유를 출력한다

## 진행 로그

<!-- 시간순. step 완료, 실패, 방법 전환, 세션 종료 직전에 반드시 갱신 -->

- 2026-12-01 접수: 제작자가 Windows에서 병합된 worktree가 남는 문제를 "Issue 등록 후 고침"으로 골랐다(대화). 봇이 Issue #293을 등록했다.
- 2026-12-01 재현(임시 저장소, Git for Windows 2.52.0): `node_modules`에 junction이 있는 worktree의 `git worktree remove`가 `error: failed to delete '<worktree>': Directory not empty`, 종료 코드 255로 실패하고 `node_modules`와 이름순으로 그 뒤 항목이 남았다. Node `fs.unlinkSync`로 링크만 먼저 풀면 같은 명령이 종료 코드 0으로 폴더를 지웠다. 남은 td14 worktree의 `node_modules`에서 `dir /AL`로 `<JUNCTION>`(`prettier`, `typescript`)을 확인했다.

## 의사결정 로그

<!-- 결정 / 이유 / 버린 대안. 3회 방법 전환 기록도 여기에 -->

- 결정: `git worktree remove` 앞에서 `node_modules` 안의 링크만 풀고, 지우는 것은 git에 맡긴다. / 이유: 실패의 원인이 링크뿐이고, 링크를 푸는 것은 대상 파일을 건드리지 않는다. / 버린 대안: `node_modules`를 `fs.rmSync`로 재귀 삭제(하네스가 직접 재귀 삭제를 하게 된다), `git worktree remove --force`(junction 실패는 같다), 실패 뒤 다시 시도(첫 실패에서 `.git`이 지워져 git이 다시 지우지 못한다).
- 결정: 링크는 `platform`이 `win32`일 때만 푼다. / 이유: Git for Windows만 junction에서 실패한다. macOS·Linux는 동작과 비용(큰 `node_modules`를 도는 시간)을 그대로 둔다.
- 결정: 링크를 푼 뒤 `git worktree remove`가 다른 이유(잠금, 다른 프로그램이 쓰는 중)로 실패하면 그 worktree의 `node_modules`는 링크가 빠진 채 남는다. 되돌리지 않는다. / 이유: 병합된 worktree라 다시 쓰지 않는다. 다시 쓰려면 `setup`을 다시 돌리면 된다.
- 결정: 위험도 high. / 이유: 보호 경로(`scripts/**`)이고, 디렉터리를 지우는 정리 코드다(Issue #293).

## 발견 사항

<!-- 예상과 달랐던 것 → 처리: [문서](경로) | #Issue | TD-N | 해당 없음 -->

## 열린 질문

<!-- 선택지 + 추천안 (9.1절) -->

- 없음

## 검증 방법과 결과

<!-- 어떤 명령·증거로 수용 기준을 확인하는가 -->

- step0 AC: `node --test scripts/test/cleanup.test.ts`, 변경 조각과 절차서 줄의 `grep`, `doc-lint`.
- 제작자 PC(Windows): 수용 기준 2의 테스트가 고치기 전 코드에서 실패하는지(폴더가 남는다) 구현 전에 확인해 진행 로그에 적는다.
- 전체 `check`: push 직전 로컬(`&&`)과 PR의 필수 체크.

## 다음 할 일

<!-- 인수인계: 세션이 끊겨도 이어 갈 수 있게 -->

- 계획 검증(G1)을 받는다. 승인 뒤 step0을 구현한다.
- 병합 뒤 이 PC의 다음 `start`가 이 PR의 worktree(pnpm junction이 있다)를 지우는지 본다.
