---
id: 20261201-win-wt-junction
issue: 293 # GitHub Issue 번호
type: fix # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-01T12:00:23+09:00 # new-task가 채운다
---

# Windows에서 start가 병합된 worktree를 지우지 못한다 (pnpm junction 때문에 git worktree remove 실패, 폴더·브랜치가 남고 '없음'으로 출력)

## 목표와 수용 기준

제작자 Windows PC에서 `start`(와 runner의 할 일 없는 바퀴)가 병합된 worktree를 지우지 못했다(2026-11-30~12-01, 네 개). pnpm이 `node_modules`에 만든 디렉터리 junction을 Git for Windows 2.52.0의 `git worktree remove`가 지우지 못하고 `Directory not empty`(종료 코드 255)로 멈춘다. 그때 `.git`은 이미 지워져 `git worktree prune`이 등록을 지우므로 폴더 일부와 로컬 브랜치가 고아로 남는다. `cleanupMerged`는 실패를 알리지 않아 출력은 "병합된 worktree: 없음"이다(Issue #293). 같은 worktree에서 `node_modules` 안의 링크만 먼저 풀면 `git worktree remove`가 성공하는 것을 임시 저장소에서 확인했다.

수용 기준(1~5는 `scripts/test/cleanup.test.ts`로 확인한다. 6은 step0 AC의 문서 확인 명령으로 본다):

1. `scripts/runner/run.ts`가 `unlinkNodeModulesLinks(worktree: string, keep: ReadonlySet<string> = new Set()): number`를 내보낸다. worktree 아래 이름이 `node_modules`인 모든 폴더(루트의 `node_modules`, 하위 패키지의 `packages/p/node_modules`, `.pnpm/<패키지>/node_modules`처럼 겹친 것 포함) 안의 링크(심볼릭 링크와 junction)를 풀고 푼 수를 돌려준다.
   - worktree 기준 상대 경로(`/` 구분)가 `keep`에 있는 링크는 풀지 않는다(호출하는 쪽이 git이 추적하는 경로를 넘긴다).
   - 링크를 따라 들어가지 않는다. worktree 밖 폴더를 가리키는 링크를 풀어도 그 폴더, 안의 파일, 안의 링크는 그대로다.
   - 링크가 아닌 파일·폴더는 지우지 않는다. 링크가 가리키던 대상 파일도 그대로다.
   - `node_modules` 폴더 밖의 링크는 풀지 않는다.
   - `node_modules`가 없으면 0을 돌려주고 오류가 없다. 파일 시스템 오류는 잡지 않고 호출한 쪽으로 던진다.
2. `cleanupMerged(main, cfg, locals, here, opts)`에 다섯째 인자 `opts: { platform?: NodeJS.Platform; unlinkLinks?: typeof unlinkNodeModulesLinks }`(기본 `process.platform`, `unlinkNodeModulesLinks`)를 더한다. `platform`이 `win32`면 지금의 조건(병합됨, 깨끗함, `here`가 들어 있지 않음)을 통과한 worktree마다 `git worktree remove` 바로 앞에서 "링크 준비"를 한다.
   - git이 지우기를 거부할 worktree는 링크를 풀지 않는다. 바로 `git worktree remove`로 가서 git이 거부하게 둔다(수용 기준 3).
     - 잠긴 worktree: `git -C <worktree> rev-parse --absolute-git-dir`가 가리키는 폴더에 `locked` 파일이 있다.
     - 초기화된 서브모듈이 있는 worktree: `git -C <worktree> ls-files -s -z`의 모드 `160000` 항목(gitlink) 가운데 `<worktree>/<경로>/.git`이 있는 것이 하나라도 있다. git은 이런 worktree를 `working trees containing submodules cannot be moved or removed`로 거부한다. 서브모듈 안의 추적 링크는 위 `ls-files`에 나오지 않아 `keep`으로 지킬 수 없다.
   - 그 밖에는 같은 `ls-files -s -z`의 경로 가운데 `/`로 나눈 구간에 `node_modules`가 있는 것을 `keep`으로 넘겨 `unlinkLinks(worktree, keep)`를 부른다. git이 추적하는 링크를 풀어 깨끗한 worktree를 고친 상태로 만들지 않기 위해서다.
   - 그 밖의 플랫폼에서는 링크 준비를 하지 않는다(지금과 같다).
   - 테스트(win32):
     - `node_modules`에 무시되는 링크(type `junction`, 루트·`.pnpm` 안·하위 패키지)와 git이 추적하는 심볼릭 링크 항목(`tracked/node_modules/t`, `git update-index --cacheinfo 120000`으로 커밋)이 있는 병합된 worktree를 정리한다. 넣은 `unlinkLinks`가 받은 `keep`에 `tracked/node_modules/t`가 있고(Windows는 이 항목을 일반 파일로 체크아웃하므로 `keep`을 직접 본다), 실제 `unlinkNodeModulesLinks`를 불러 돌려준 목록에 worktree가 있고, 폴더가 없고, 브랜치가 지워졌다.
     - `git worktree lock`으로 잠근 worktree는 `node_modules` 안의 링크가 그대로 남는다.
     - 초기화된 서브모듈(`sub`)이 있는 worktree는 `unlinkLinks`가 불리지 않고, `sub/node_modules`와 worktree `node_modules` 안의 링크가 그대로 남으며, 수용 기준 3의 "남김" 줄이 나온다.
3. `git worktree remove`가 실패하면 지금처럼 돌려준 목록에 넣지 않고 브랜치를 지우지 않으며, 그 worktree에 대해 다음 한 줄을 출력한다: `- 남김: <worktree> — git worktree remove 실패: <git 오류의 첫 줄>. 고치는 법: 그 폴더를 쓰는 프로그램(터미널·편집기)을 닫고 start를 다시 실행한다. git worktree list에서 빠진 채 폴더가 남았으면 폴더와 브랜치 <브랜치>는 제작자가 지운다(R14)`. 테스트: 잠근 병합된 worktree를 `platform` `win32`와 `darwin`으로 각각 정리하면 돌려준 목록이 비고, 폴더와 브랜치가 남고, 같은 출력 줄에 `남김`, 그 worktree 경로, `git worktree remove 실패`, 테스트가 같은 worktree에 직접 `git worktree remove`를 실행해 얻은 오류의 첫 줄, `그 폴더를 쓰는 프로그램`, `start를 다시 실행한다`, `git worktree list`, 브랜치 이름, `제작자가 지운다`가 모두 있다.
4. 링크 준비(잠금 확인, `ls-files`, `unlinkLinks`)가 예외를 던지면 그 worktree는 `git worktree remove`를 하지 않고 남긴다. 돌려준 목록에 넣지 않고 브랜치를 지우지 않으며 `- 남김: <worktree> — node_modules 링크를 풀지 못했다: <오류 메시지>. 고치는 법: 그 폴더를 쓰는 프로그램(터미널·편집기)을 닫고 start를 다시 실행한다` 한 줄을 출력한다. 다음 후보를 이어 정리하고 마지막 `worktree prune`도 한다. 테스트: 같은 리포에 바로 prune되는 오래된 등록(`git worktree add --no-checkout`으로 만든 뒤 그 폴더의 `.git` 파일과 빈 폴더를 지운 것)을 하나 두고, `unlinkLinks`로 첫 후보에서만 오류(`EPERM 시험`)를 던지는 함수를 넣어 병합된 worktree 둘을 `win32`로 정리하면, 돌려준 목록은 둘째만이고, 첫째의 폴더와 브랜치는 남고, 둘째의 폴더와 브랜치는 없고, 오래된 등록이 `git worktree list --porcelain`에서 사라졌고, 같은 출력 줄에 `남김`, 첫째 경로, `node_modules 링크를 풀지 못했다`, `EPERM 시험`, `start를 다시 실행한다`가 있다.
5. 기존 `cleanupMerged` 테스트(세션이 든 worktree는 남김, 기본 `here`는 `process.cwd()`)가 그대로 통과한다.
6. 문서: `docs/harness/workflow.md` 1절의 "`start`는 병합된 worktree를 지우지만" 줄에, `git worktree remove`가 실패하면 "남김"과 git의 오류를 출력한다는 것과 그때 할 일(그 폴더를 쓰는 프로그램을 닫고 `start`를 다시 실행한다, `git worktree list`에서 빠진 채 폴더가 남았으면 폴더와 브랜치는 제작자가 지운다)을 적는다. 변경 조각 `docs/harness/changes/20261201-win-wt-junction-s0.md`에 `node_modules`가 든 항목이 한 줄 이상 있고 `doc-lint`가 통과한다.

제작자 PC(Windows)에서 확인한다("검증 방법과 결과"에 적는다): 수용 기준 2의 첫 테스트가 고치기 전 코드에서 실패하고(폴더가 남는다) 고친 뒤 통과한다. Linux CI에서는 git이 심볼릭 링크를 지울 수 있어 그 테스트가 고치기 전에도 통과하므로, 고치기 전 실패(R5)는 수용 기준 1·3·4의 테스트가 보인다.

## 범위 / 비범위

- 범위: `scripts/runner/run.ts`의 `cleanupMerged`(다섯째 인자 `opts`, 링크 준비, 실패 출력)와 새 함수 `unlinkNodeModulesLinks`, `scripts/test/cleanup.test.ts`, `docs/harness/workflow.md`의 한 줄, 변경 조각.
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
- 2026-12-01 계획 검증 1라운드(head `6cb57b5`): `review/claude` 승인, `review/codex` 수정 요청(P1 4). 모두 받아들였다.
  - F1(잠긴 worktree와 git이 추적하는 링크도 먼저 푼다): 잠긴 worktree는 풀지 않고, `ls-files`의 추적 경로를 `keep`으로 넘겨 풀지 않는다고 정했다. win32에서 추적 링크가 있는 worktree의 정리와 잠긴 worktree의 링크 보존을 테스트에 넣었다.
  - F2(링크를 풀다 오류가 나면 나머지 정리가 멈춘다): 링크 준비의 예외를 후보마다 잡아 "남김"과 오류를 출력하고 다음 후보로 간다고 정했다. 오류를 던지는 `unlinkLinks`를 넣은 두 후보 테스트를 넣었다.
  - F3(밖으로 가는 링크를 따라가는 회귀를 잡지 못한다): 밖의 폴더 안에 링크를 하나 더 두고 그대로인지 단언한다고 적었다.
  - F4(실패 원인과 고치는 법이 빠져도 통과한다): 출력 줄의 문구를 계획에 정하고, 같은 줄에 git 오류의 첫 줄(테스트가 직접 실행해 얻는다)과 고치는 법 문구가 모두 있는지 단언한다고 정했다. 절차서 줄의 AC도 고치는 법 문구까지 본다.
- 2026-12-01 계획 검증 2라운드(head `845c85d`): `review/claude` 승인, `review/codex` 수정 요청(P1 2, F1은 열린 채). F2~F4는 해결로 판정됐다. 모두 받아들였다.
  - F1(초기화된 서브모듈 안의 추적 링크는 `keep`에 나오지 않는다): 초기화된 서브모듈이 있는 worktree는 링크를 풀지 않는다고 정했다. 임시 저장소에서 git이 그런 worktree를 `working trees containing submodules cannot be moved or removed`(종료 코드 128)로 거부하는 것을 확인했다. 서브모듈 테스트를 넣었다.
  - F5(Windows는 추적 링크를 일반 파일로 체크아웃해 `keep` 없이도 통과한다): 넣은 `unlinkLinks`가 받은 `keep`에 그 경로가 있는지 단언한 뒤 실제 함수를 부른다고 정했다.
  - F6(마지막 `worktree prune`을 확인하지 않는다): 바로 prune되는 오래된 등록을 두고 정리 뒤 사라졌는지 단언한다고 정했다. `--no-checkout`으로 만든 등록의 `.git` 파일과 빈 폴더를 지우면 `git worktree prune`이 바로 지우는 것을 임시 저장소에서 확인했다.
- 2026-12-01 계획 검증 3라운드(head `1fe2a6d`): `review/claude` 승인, `review/codex` 수정 요청(P1 1). F1~F6은 해결로 판정됐다. 받아들였다.
  - F7(서브모듈 테스트의 `sub/node_modules`가 상위 `.gitignore`를 따르지 않아 worktree가 깨끗하지 않고 링크 준비 분기에 닿지 못한다): 서브모듈 원본에 `node_modules/`를 무시하는 `.gitignore`를 커밋하고, 정리 전에 worktree의 `git status --porcelain`이 비었음을 단언한다고 적었다.
- 2026-12-01 계획 검증 4라운드(head `1a44e4e`): 두 검증자 승인(해시 `e82b87ade246`). 지적 7건 모두 해결.
- 2026-12-01 step0 구현(TDD, 이 PC Windows):
  - 테스트를 먼저 썼다. 구현 전에는 `unlinkNodeModulesLinks`가 없어 파일을 불러오지 못했다. 그 함수만 빈 대역(`-1`)으로 바꾼 사본으로 돌리면 기존 2개는 통과하고 새 6개가 모두 실패했다. 수용 기준 2의 첫 테스트는 이 PC에서 고치기 전 코드로 worktree를 지우지 못했다(돌려준 목록 `[]`, 폴더 남음).
  - 구현 뒤 `node --test scripts/test/cleanup.test.ts` 8개 통과, `lint` 통과, step0 AC 4줄 모두 종료 코드 0.
  - 변형 확인(구현을 잠시 바꿔 돌리고 되돌렸다): `keep`을 넘기지 않으면 추적 링크 테스트, 서브모듈 확인을 빼면 서브모듈 테스트, 잠금 확인을 빼면 win32 잠금 테스트, 링크를 풀기 전에 따라 들어가면 `unlinkNodeModulesLinks` 테스트, `git worktree remove` 실패 출력을 빼면 잠금 테스트 2개와 서브모듈 테스트, 마지막 `worktree prune`을 빼면 링크 준비 오류 테스트가 실패했다.
- 2026-12-01 구현 판정 1라운드(head `daaa1ec`): `review/claude` 승인, `review/codex` 수정 요청(P0 1, P1 1). 계획 검증의 F1~F7은 해결로 판정됐다. `harness-guard` 자체 테스트 통과.
  - F9(P1, 재현됨. `Error`가 아닌 값을 던지면 `message`가 없어 출력에서 다시 예외가 나고 뒤 후보와 `prune`이 멈춘다): 받아들였다. `Error`면 `message`, 아니면 `String(값)`을 쓴다. 링크 준비 오류 테스트를 `Error`와 문자열 두 경우로 돌린다(옛 catch로 되돌리면 문자열 경우가 실패했다). 테스트 9개 통과.
  - F8(P0, 순회 도중 다른 프로세스가 `node_modules` 아래 폴더를 밖을 가리키는 junction으로 바꾸면 밖의 링크를 풀 수 있다): 반박했다(PR 댓글). Node의 `fs`는 경로 기반이라 디렉터리 핸들에 묶은 순회를 주지 못한다. 그 경합을 만들 수 있는 프로세스는 같은 사용자 권한이라 그 링크를 직접 지울 수 있고, 풀리는 것은 링크뿐이며 대상 파일은 남는다. `git worktree remove`의 재귀 삭제도 같은 경로 기반이다.
- 2026-12-01 구현 판정 2라운드(head `019a5f4`): `review/claude` 승인, `review/codex` 수정 요청(P1 1, F8은 열린 채). F9는 해결로 판정됐다.
  - F10(P1, 재현됨. 문자열로 바꿀 수 없는 값(`Object.create(null)`)을 던지면 `String()`이 다시 예외를 던진다): 받아들였다. 설명을 만드는 것도 `try`로 감싸고, 실패하면 `설명할 수 없는 예외`로 적는다. 링크 준비 오류 테스트에 그 경우를 더했다(F9 판 catch로 되돌리면 그 경우가 실패했다). 테스트 10개 통과, `tsc --noEmit` 통과.
  - F8(P0, 반박을 받아들이지 않았다): 제작자에게 물었다(보안 경계 결정). 선택지는 남은 위험 받아들임 / 실제 경로 확인을 더하고 받아들임 / 링크를 풀지 않음(범위 축소). 제작자가 "남은 위험 받아들임"을 골랐다(대화). 코드는 바꾸지 않고 제작자 계정의 `/harness accept F8` 댓글로 닫는다.

## 의사결정 로그

<!-- 결정 / 이유 / 버린 대안. 3회 방법 전환 기록도 여기에 -->

- 결정: `git worktree remove` 앞에서 `node_modules` 안의 링크만 풀고, 지우는 것은 git에 맡긴다. / 이유: 실패의 원인이 링크뿐이고, 링크를 푸는 것은 대상 파일을 건드리지 않는다. / 버린 대안: `node_modules`를 `fs.rmSync`로 재귀 삭제(하네스가 직접 재귀 삭제를 하게 된다), `git worktree remove --force`(junction 실패는 같다), 실패 뒤 다시 시도(첫 실패에서 `.git`이 지워져 git이 다시 지우지 못한다).
- 결정: 링크는 `platform`이 `win32`일 때만 푼다. / 이유: Git for Windows만 junction에서 실패한다. macOS·Linux는 동작과 비용(큰 `node_modules`를 도는 시간)을 그대로 둔다.
- 결정: 초기화된 서브모듈이 있는 worktree도 링크를 풀지 않는다(계획 검증 2라운드 F1). / 이유: git이 그 worktree를 어차피 거부하고(임시 저장소에서 확인), 서브모듈 안의 추적 링크는 바깥 `ls-files`에 나오지 않아 `keep`으로 지킬 수 없다. 판단은 git의 거부 조건(gitlink 경로에 `.git`이 있다)과 같게 한다. / 버린 대안: 순회가 `.git`이 든 폴더에 들어가지 않게 한다(풀지 않은 링크와 함께 git이 거부하는 것은 같고, 판단이 두 곳에 나뉜다).
- 결정: 잠긴 worktree와 git이 추적하는 링크는 풀지 않는다(계획 검증 1라운드 F1). / 이유: `isClean`은 추적 링크가 HEAD와 같으면 참이라, 풀면 깨끗하던 worktree가 고친 상태가 되어 git이 거부하고 추적 링크만 사라진다. 잠긴 worktree는 git이 어차피 거부하므로 그 전에 바꾸지 않는다. / 버린 대안: 잠금·추적 여부를 보지 않고 푼다.
- 결정: 링크 준비의 예외는 후보마다 잡아 "남김"으로 알리고 다음 후보로 간다(계획 검증 1라운드 F2). / 이유: 한 worktree의 파일 시스템 오류(권한, 다른 프로그램이 지움)로 뒤 후보 정리와 `worktree prune`이 모두 건너뛰어지면 안 된다. 테스트는 오류를 던지는 `unlinkLinks`를 넣어 본다(Windows 권한 오류를 CI에서 같게 만들 수 없다).
- 결정: 링크를 푼 뒤 `git worktree remove`가 다른 이유(다른 프로그램이 쓰는 중)로 실패하면 그 worktree의 `node_modules`는 링크가 빠진 채 남는다. 되돌리지 않는다. / 이유: 병합된 worktree라 다시 쓰지 않는다. 다시 쓰려면 `setup`을 다시 돌리면 된다.
- 결정: 위험도 high. / 이유: 보호 경로(`scripts/**`)이고, 디렉터리를 지우는 정리 코드다(Issue #293).

## 발견 사항

<!-- 예상과 달랐던 것 → 처리: [문서](경로) | #Issue | TD-N | 해당 없음 -->

- 이미 고아가 된 폴더와 로컬 브랜치(`docs/20261130-td14-win-verify`, `-2`)는 등록이 지워져 고친 뒤의 `start`도 찾지 못한다. 세션의 `git branch -D`는 L1 훅(R14)이 막는다. → 처리: 해당 없음(비범위. 제작자가 지운다)

## 열린 질문

<!-- 선택지 + 추천안 (9.1절) -->

- 없음

## 검증 방법과 결과

<!-- 어떤 명령·증거로 수용 기준을 확인하는가 -->

- step0 AC: `node --test scripts/test/cleanup.test.ts`, 변경 조각과 절차서 줄의 `grep`, `doc-lint`. 결과: 4줄 모두 종료 코드 0(진행 로그).
- 제작자 PC(Windows): 수용 기준 2의 첫 테스트가 고치기 전 코드에서 실패하고(폴더가 남는다) 고친 뒤 통과했다(진행 로그).
- 전체 `check`: push 직전 로컬(`&&`)과 PR의 필수 체크가 head마다 본다. 계획 파일에 head별 결과를 적지 않는다(적는 커밋이 head를 바꾼다. PR #288 F2의 경위).

## 다음 할 일

<!-- 인수인계: 세션이 끊겨도 이어 갈 수 있게 -->

- 구현 판정을 받고, 위험도 높음이라 `pr-ready`로 제작자 승인을 요청한다.
- 병합 뒤 이 PC의 다음 `start`가 이 PR의 worktree(pnpm junction이 있다)를 지우는지 본다.
