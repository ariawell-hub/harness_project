# Step 0: wt-junction

## 읽어야 할 파일

- `ARCHITECTURE.md`, `docs/harness/architecture.md`
- 계획 `docs/exec-plans/active/20261201-win-wt-junction/plan.md`의 수용 기준·비범위·의사결정 로그
- `scripts/runner/run.ts`의 `cleanupMerged`, `insideDir`, 맨 위 `node:fs` import
- `scripts/commands/start.ts`에서 `cleanupMerged`를 부르고 결과를 출력하는 자리(읽기만)
- `scripts/lib/git.ts`의 `gitTry`(돌려주는 `ok`·`stderr`), `isClean`(읽기만)
- `scripts/test/cleanup.test.ts`의 `merged`와 두 테스트, `scripts/test/helpers.ts`의 `tmp`·`gitInit`·`sh`·`write`·`commitAll`
- `docs/harness/workflow.md` 1절의 "`start`는 병합된 worktree를 지우지만" 줄, 5절 "변경 조각"

## 작업

테스트를 먼저 쓰고, 구현 전에 실패하는 것을 확인해 계획의 진행 로그에 적는다(R5). 이 PC(Windows)에서는 수용 기준 2의 테스트도 구현 전에 실패하는지(폴더가 남는다) 본다.

1. **테스트**: `scripts/test/cleanup.test.ts`에 더한다. 시험용 리포는 `tmp()` 아래에 만들고, `node_modules/`를 `.gitignore`에 넣어 커밋한다(그래야 `isClean`이 참이다). 링크는 `symlinkSync(대상, 경로, 'junction')`으로 만든다(Windows는 junction, macOS·Linux는 심볼릭 링크). 실제 `process.platform`이나 전역 설정을 바꾸지 않는다. 출력은 기존 테스트처럼 `process.stdout.write`를 잠시 바꿔 모은다.
   - 수용 기준 1(`unlinkNodeModulesLinks`): worktree 대신 `tmp()` 폴더 하나에 다음을 만든다.
     - `node_modules/.pnpm/a@1/node_modules/a/index.js`(일반 파일)
     - 링크 `node_modules/a` → `node_modules/.pnpm/a@1/node_modules/a`
     - 링크 `node_modules/.pnpm/b@1/node_modules/a` → 같은 대상
     - 링크 `node_modules/out` → 그 폴더 밖 다른 `tmp()` 폴더. 그 밖의 폴더 안에 일반 파일 `keep.txt`와 링크 `inner`(→ `index.js`가 든 패키지 폴더)를 둔다(따라 들어가면 `inner`가 풀린다).
     - 링크 `packages/p/node_modules/x` → `node_modules/.pnpm/a@1/node_modules/a`
     - 링크 `node_modules/kept` → 같은 대상. `keep`에 `node_modules/kept`를 넘긴다.
     - 링크 `src/link` → `node_modules/.pnpm/a@1/node_modules/a`(`node_modules` 밖)
     - 일반 파일 `node_modules/plain.txt`
     - 단언: 돌려준 수가 4, 네 링크(`node_modules/a`, `.pnpm/b@1/node_modules/a`, `node_modules/out`, `packages/p/node_modules/x`) 경로가 `lstat`으로 없다, `index.js`·`keep.txt`·`plain.txt`가 그대로 있다, 밖의 `inner`와 `node_modules/kept`와 `src/link`는 링크로 남는다. `node_modules`가 없는 폴더에서는 0이고 오류가 없다.
   - 수용 기준 2(win32 정리): 병합된 worktree 하나를 만든다. 만들기 전에 main에 `git update-index --add --cacheinfo 120000,<git hash-object -w --stdin으로 만든 대상 글 blob>,tracked/node_modules/t`로 추적 심볼릭 링크 항목을 커밋해 둔다. worktree에 위의 `node_modules/a`, `.pnpm/b@1/node_modules/a`, `packages/p/node_modules/x` 링크를 만들고 `cleanupMerged(main, {} as HarnessConfig, locals, main, { platform: 'win32', unlinkLinks })`를 부른다. `unlinkLinks`는 받은 `keep`을 기록한 뒤 실제 `unlinkNodeModulesLinks`를 부른다. 단언: 받은 `keep`에 `tracked/node_modules/t`가 있다, 돌려준 목록이 `[worktree]`, 폴더가 없다, `git branch --list <브랜치>` 출력이 비었다.
   - 수용 기준 2(서브모듈): 다른 `tmp()` 리포(서브모듈 원본)에 `node_modules/`를 무시하는 `.gitignore`를 커밋해 두고(서브모듈은 별도 리포라 상위 `.gitignore`가 적용되지 않는다), 그 리포를 `git -c protocol.file.allow=always submodule add <그 경로> sub`로 main에 더해 커밋한 뒤 병합된 worktree를 만들고, worktree에서 `git -c protocol.file.allow=always submodule update --init`으로 초기화한다. worktree의 `node_modules/a`와 `sub/node_modules/y`에 링크를 만든다. `cleanupMerged` 전에 worktree의 `git status --porcelain` 출력이 비었음을 단언한다(깨끗함 검사를 통과해 링크 준비 분기에 닿는다). 그 뒤 `cleanupMerged(…, { platform: 'win32', unlinkLinks })`를 부른다(`unlinkLinks`는 불린 횟수를 센다). 단언: 불린 횟수 0, 두 링크가 그대로, 돌려준 목록이 빈 배열, 폴더와 브랜치가 남았다, 출력에 `남김`·그 worktree 경로·`git worktree remove 실패`가 든 줄이 있다.
   - 수용 기준 2·3(잠긴 worktree): `platform`을 `win32`와 `darwin`으로 각각 돌린다. 병합된 worktree에 `node_modules/a` 링크를 만들고 `git worktree lock`으로 잠근다. 먼저 테스트가 `git worktree remove <worktree>`를 직접 실행해(잠겨 있어 실패한다) 오류의 첫 줄을 얻는다. 그 뒤 `cleanupMerged(…, { platform })`. 단언: 돌려준 목록이 빈 배열, 폴더와 브랜치가 남았다, `node_modules/a`가 링크로 남았다, 같은 출력 줄에 `남김`, 그 worktree 경로, `git worktree remove 실패`, 얻은 오류의 첫 줄, `그 폴더를 쓰는 프로그램`, `start를 다시 실행한다`, `git worktree list`, 브랜치 이름, `제작자가 지운다`가 모두 있다.
   - 수용 기준 4(링크 준비 오류): 병합된 worktree 둘(A, B)과 오래된 등록 하나(`git worktree add --no-checkout`으로 만든 뒤 그 폴더의 `.git` 파일을 `unlinkSync`, 빈 폴더를 `rmdirSync`로 지운 것)를 만들고 `cleanupMerged(…, { platform: 'win32', unlinkLinks })`를 부른다. `unlinkLinks`는 A에서는 `new Error('EPERM 시험')`을 던지고 B에서는 `unlinkNodeModulesLinks`를 부른다. 단언: 돌려준 목록이 `[B]`, A의 폴더와 브랜치가 남았다, B의 폴더와 브랜치가 없다, 오래된 등록의 경로가 `git worktree list --porcelain` 출력에 없다(정리 전에는 있었다), 같은 출력 줄에 `남김`, A 경로, `node_modules 링크를 풀지 못했다`, `EPERM 시험`, `start를 다시 실행한다`가 모두 있다.
   - 기존 두 테스트는 고치지 않는다(수용 기준 5).
2. **구현**: `scripts/runner/run.ts`
   - `unlinkNodeModulesLinks(worktree: string, keep: ReadonlySet<string> = new Set()): number`를 내보낸다. `readdirSync(dir, { withFileTypes: true })`로 돌며 `isSymbolicLink()`면 따라 들어가지 않는다. 지금 폴더가 이름이 `node_modules`인 폴더이거나 그 아래이고, worktree 기준 상대 경로(`/` 구분)가 `keep`에 없으면 `unlinkSync`로 풀고 센다. 링크가 아닌 폴더면 들어간다(들어가는 폴더가 `node_modules`면 그 아래는 모두 "안"이다). 이름이 `.git`인 항목은 건너뛴다. 시작 폴더가 없으면 0. 파일 시스템 오류는 잡지 않는다. 함수 위 주석에 왜 필요한지(Git for Windows의 `git worktree remove`가 pnpm junction에서 멈춘다, Issue #293)와 링크를 따라가지 않고 링크만 푼다는 것을 적는다.
   - `cleanupMerged`에 다섯째 인자 `opts: { platform?: NodeJS.Platform; unlinkLinks?: typeof unlinkNodeModulesLinks } = {}`를 더한다(기본 `process.platform`, `unlinkNodeModulesLinks`). `win32`면 `git worktree remove` 바로 앞에서 링크 준비를 `try`로 감싸 한다.
     - `git -C <worktree> rev-parse --absolute-git-dir`(실패하면 예외)가 가리키는 폴더에 `locked` 파일이 있으면 링크를 풀지 않고 넘어간다.
     - `git -C <worktree> ls-files -s -z`(실패하면 예외)의 항목(`<모드> <객체> <단계>\t<경로>`) 가운데 모드 `160000`이고 `<worktree>/<경로>/.git`이 있는 것이 하나라도 있으면(초기화된 서브모듈) 링크를 풀지 않고 넘어간다.
     - 아니면 같은 항목의 경로 가운데 `/`로 나눈 구간에 `node_modules`가 있는 것을 `keep`으로 모아 `unlinkLinks(worktree, keep)`를 부른다.
     - 예외가 나면 `log`로 `- 남김: <worktree> — node_modules 링크를 풀지 못했다: <오류 메시지>. 고치는 법: 그 폴더를 쓰는 프로그램(터미널·편집기)을 닫고 start를 다시 실행한다`를 남기고 그 후보는 `git worktree remove` 없이 다음 후보로 간다.
   - `git worktree remove`가 실패하면 `log`로 한 줄을 남긴다: `- 남김: <worktree> — git worktree remove 실패: <stderr의 첫 줄(앞뒤 공백 제거)>. 고치는 법: 그 폴더를 쓰는 프로그램(터미널·편집기)을 닫고 start를 다시 실행한다. git worktree list에서 빠진 채 폴더가 남았으면 폴더와 브랜치 <브랜치>는 제작자가 지운다(R14)`. 돌려준 목록·브랜치 삭제·`worktree prune`은 지금과 같다.
   - `start.ts`와 runner의 호출(`cleanupMerged(main…, cfg, locals)`)은 바꾸지 않는다(기본값을 쓴다).
3. **문서**
   - `docs/harness/workflow.md` 1절의 "`start`는 병합된 worktree를 지우지만" 줄에 문장을 더한다: `git worktree remove`가 실패하면(Windows에서 다른 프로그램이 그 폴더를 쓰는 중 등) "남김"과 git의 오류를 출력한다. 그때는 그 폴더를 쓰는 프로그램을 닫고 `start`를 다시 실행한다. `git worktree list`에서 빠진 채 폴더가 남았으면 폴더와 브랜치는 제작자가 지운다(R14).
   - 변경 조각 `docs/harness/changes/20261201-win-wt-junction-s0.md`(`## CHANGELOG`에 한 줄. 설계서는 고치지 않으므로 `## 설계서 변경 이력`을 두지 않는다).
4. **확인**: AC와 `node scripts/harness.ts check`.

## Acceptance Criteria

```bash
node --test scripts/test/cleanup.test.ts
grep -qE '^- .*node_modules' docs/harness/changes/20261201-win-wt-junction-s0.md
grep -F '`start`는 병합된 worktree를 지우지만' docs/harness/workflow.md | grep -F 'git worktree remove' | grep -F '다시 실행' | grep -F 'git worktree list' | grep -qF '제작자가 지운다'
node scripts/harness.ts doc-lint
```

## 금지사항

- 구현(`scripts/runner/run.ts`)에 링크가 아닌 파일·폴더를 지우는 코드(`rmSync`, `rmdirSync`, `git worktree remove --force`)를 넣지 마라. 테스트가 시험용 리포에서 오래된 등록을 만들려고 `.git` 파일 하나와 빈 폴더를 지우는 것은 예외다. 이유: 지우는 것은 지금처럼 git이 한다. 하네스가 직접 재귀 삭제하면 R14의 범위가 넓어진다(의사결정 로그).
- 링크를 따라 들어가지 마라(`statSync`, `realpathSync`로 대상 판단 금지). 이유: worktree 밖을 가리키는 링크가 있으면 밖의 파일을 건드릴 수 있다.
- macOS·Linux에서 링크를 풀지 마라. 이유: 계획의 의사결정 로그(그 플랫폼의 동작과 비용을 그대로 둔다).
- git이 추적하는 링크와, 잠겼거나 초기화된 서브모듈이 있는 worktree의 링크를 풀지 마라. 이유: 깨끗하던 worktree를 고친 상태로 만들어 git이 거부하고 추적 링크만 사라진다(계획 의사결정 로그, 계획 검증 1·2라운드 F1).
- 기존 `cleanupMerged` 테스트와 `scripts/selftest/`를 고치지 마라. 이유: 수용 기준 5, 자체 테스트 파일을 고치면 `harness-guard`가 검사 약화로 본다.
- 이미 남은 고아 폴더·브랜치를 지우는 코드를 넣지 마라. 이유: 계획의 비범위.
- 계획 검증 승인 전에 구현하지 마라. 이유: 절차서 2절.
