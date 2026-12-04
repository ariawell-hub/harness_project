# Step 2: apply

## 읽어야 할 파일

- `docs/exec-plans/active/20261201-harness-adopt/plan.md`(수용 기준 1·2·4·8·9, 의사결정 로그의 HEAD 원본·`lab/`·병합 대상·대상 git 호출·쓰기 경로 정책·패키지 범위)
- `scripts/adopt/detect.ts`(step0, `targetGit` 포함), `scripts/adopt/config.ts`(step1)
- `scripts/commands/init.ts`(`resolvesInside`, `fileKey`, 하드 링크 검사, 미리 정한 뒤 쓰는 차례)
- `scripts/gates/codeowners.ts`(`codeownersText`), `scripts/lib/config.ts`(`CONFIG_FILE`, `loadConfig`), `scripts/lib/git.ts`(`repoInfo`의 공용 git 디렉터리)
- `scripts/harness.ts`(`HELP`, `OPTIONS`, `--dry-run`을 `init`에만 허용하는 검사, `init` 분기)
- `scripts/test/init.test.ts`(링크 테스트, 명령줄 테스트, 290줄 근처의 `--dry-run` 문구 단언), `scripts/test/cli.test.ts`, `scripts/test/helpers.ts`
- `.gitignore`, `.prettierignore`

## 작업

템플릿 HEAD의 파일을 분류하고, 대상 폴더를 검사한 뒤 복사·병합·생성하는 `adopt` 명령을 만든다. 문서 골격(`AGENTS.md`·`CLAUDE.md`·`ARCHITECTURE.md`·`docs/index.md`·기술 부채 표)과 사람 할 일 문서는 step3이 더한다. 이 step에서 그 항목은 분류만 하고 쓰지 않는다.

### 1. 분류표 `scripts/adopt/manifest.ts`(새 파일)

```ts
export type Kind = 'copy' | 'merge' | 'generate' | 'skip';
/** 위에서부터 처음 맞는 항목이 분류를 정한다. glob은 리포 상대, `**`는 0개 이상의 구간 */
export const MANIFEST: readonly { glob: string; kind: Kind }[];
export function classify(rel: string): Kind | null;
```

차례대로:

1. skip: `.claude/skills/harness/**`, `docs/exec-plans/active/**`, `docs/exec-plans/completed/**`, `docs/harness/background/**`, `docs/harness/changes/**`, `docs/references/**`, `docs/generated/**`, `docs/QUALITY_SCORE.md`, `.github/workflows/q10-trial.yml`, `README.md`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `.prettierrc`, `.npmrc`, `.gitattributes`
2. merge: `.gitignore`, `.prettierignore`
3. generate: `harness.config.json`, `.github/CODEOWNERS`, `AGENTS.md`, `CLAUDE.md`, `ARCHITECTURE.md`, `docs/index.md`, `docs/exec-plans/tech-debt-tracker.md`
4. copy: `scripts/**`, `profiles/**`, `lab/**`, `.claude/**`, `.codex/**`, `.agents/**`, `.github/**`, `docs/harness/**`, `docs/decisions/**`, `docs/exec-plans/TEMPLATE*.md`, `docs/core-beliefs.md`, `docs/SECURITY.md`, `docs/product/**`

맞는 항목이 없으면 `null`이다. 템플릿에 새 파일이 생기면 테스트가 실패해 분류를 정하게 한다.

### 2. 적용 `scripts/adopt/apply.ts`(새 파일)

```ts
export interface AdoptOptions {
  owner?: string;
  bot?: string;
  dryRun?: boolean;
}

export interface FileOp {
  path: string; // 대상 리포 상대
  kind: 'copy' | 'merge' | 'generate';
  action: 'create' | 'modify' | 'skip-exists';
  content?: Buffer; // create·modify일 때 쓸 내용
  executable?: boolean; // 템플릿 모드 100755
}

export interface AdoptPlan {
  templateSha: string;
  facts: ProjectFacts;
  config: Record<string, unknown>;
  ops: FileOp[]; // 경로순
}

/** 검사하고 할 일을 정한다. 아무것도 쓰지 않는다. 거절이면 AdoptRefusal을 던진다 */
export function planAdoption(
  templateRoot: string,
  targetRoot: string,
  opts: AdoptOptions,
): AdoptPlan;
/** 명령 본체. 종료 코드를 돌려준다(0 성공·dry-run, 1 거절) */
export function adopt(templateRoot: string, targetRoot: string, opts: AdoptOptions): number;
export class AdoptRefusal extends Error {
  constructor(why: string, how: string);
}
```

**템플릿 읽기**: 템플릿 리포 HEAD의 트리를 `git ls-tree -r -z HEAD`로 나열하고 내용은 `git cat-file --batch` 한 번으로 읽는다(파일마다 프로세스를 띄우지 않는다. Windows에서 느리다). 작업 트리를 읽지 않는다. 복사·병합·생성 대상 가운데 모드가 `100644`·`100755`가 아닌 것(심볼릭 링크 `120000`, 서브모듈 `160000`)이 있으면 멈춘다(오류, 종료 코드 1).

**대상의 git 호출**: 대상에서 부르는 git 명령은 모두 step0의 `targetGit`(`--no-optional-locks`, `-c core.fsmonitor=false`)으로 부른다. 이유: 대상의 설정이 정한 fsmonitor 프로그램을 실행하지 않고(원장 F3), 상태 조회가 인덱스를 다시 쓰지 않게 한다(F5).

**거절 검사**(이 차례로, `dryRun`에서도 같다. 하나라도 걸리면 `AdoptRefusal`, 아무것도 쓰지 않는다):

1. 대상이 없거나 폴더가 아니다.
2. 대상이 git 리포의 최상위가 아니다(`git rev-parse --show-toplevel`의 실제 경로가 대상의 실제 경로와 다르다, 리포가 아니다).
3. 템플릿과 같은 리포다: 실제 경로가 같거나 한쪽이 다른 쪽 안에 있다, 또는 공용 git 디렉터리(`git rev-parse --git-common-dir`의 실제 경로)가 같다(템플릿의 다른 worktree, F6).
4. 대상에 `scripts/harness.ts`나 `harness.config.json`이 이미 있다(추적 여부와 무관하게). 고치는 법: 이미 하네스가 있는 리포의 갱신은 지원하지 않는다.
5. 대상의 리포 설정(`git config --local --list`, 그 목록에서 `extensions.worktreeConfig`가 참이면 `git config --worktree --list`도. 둘 다 include를 따라가지 않는다. 조회가 실패하면 확인할 수 없으므로 거절한다)에 git이 조회 중에 프로그램을 실행하게 하거나 다른 설정 파일을 끌어오는 키가 있다: `filter.<이름>.clean`·`filter.<이름>.smudge`·`filter.<이름>.process`, `core.fsmonitor`의 값이 참·거짓 값(`true`·`false`·`yes`·`no`·`on`·`off`·`1`·`0`, 빈 값)이 아닌 것(외부 프로그램 경로), `include.path`, `includeIf.<조건>.path`. 고치는 법: 그 설정을 확인하고 지운 뒤 다시 실행한다. 이유: 다음 검사의 `git status`가 깨끗해 보이는 파일의 내용을 다시 읽을 때 필터를 실행할 수 있고, 적용 뒤 점검(step3)의 doc-lint는 내부에서 `targetGit`을 거치지 않는 git 조회를 부르며, 끌어온 설정은 이 목록으로 볼 수 없다(F3). worktree별 설정(`config.worktree`)은 `--local` 목록에 나오지 않지만 `extensions.worktreeConfig`가 켜져 있으면 git이 읽고 그 필터를 실행한다(실측 2026-12-01: `--local`에는 없고 `--worktree`에만 나온 `filter.x.clean`을 `git status`가 실행했다). 꺼져 있으면 git이 그 파일을 읽지 않고, worktree가 여럿인 리포에서 `--worktree`는 종료 128로 실패하므로 켜져 있을 때만 읽는다(원장 F3 2라운드). 전역·시스템 설정은 이 PC 사용자의 것이라 보지 않는다.
   - 같은 검사에서, 대상의 인덱스에 서브모듈(gitlink, `git ls-files -s`의 모드 `160000`)이 하나라도 있으면 거절한다. 이 조회는 6의 `git status`보다 먼저 한다. 고치는 법: 서브모듈이 있는 리포는 지원하지 않는다(비범위). 이유: `git status`는 초기화된 서브모듈의 작업 트리도 조회하고, 그때 서브모듈 자신의 리포 설정에 둔 필터를 실행한다(실측 2026-12-01: 상위 리포 설정에는 필터가 없는데 기본 `git status`가 서브모듈 설정의 `filter.x.clean`을 실행했다). 위 설정 검사는 서브모듈의 설정을 보지 않는다. 쓸 경로가 서브모듈 작업 트리 안이면 다른 리포의 파일을 바꾸게 된다는 점도 함께 막는다(원장 F11).
   - 같은 검사에서, 대상 인덱스의 경로(`git ls-files -z`) 가운데 역슬래시(`\`)·`*`·`?`가 든 것이 하나라도 있으면 거절한다. 이유에는 그 글자들과 첫 경로를 `showPath`(`scripts/lib/util.ts`)로 적는다(경로 속 줄바꿈·제어 문자가 출력 줄을 나누지 않는다, PR #300 원장 F2). 이 조회도 6의 `git status`보다 먼저 한다. 고치는 법: 그 파일의 이름에서 그 글자를 뺀다(그런 경로를 추적하는 리포는 지원하지 않는다, 비범위). 이유: 하네스의 경로 판정 `matchesAny`(보호 경로, 테스트 실효성, `testInertPaths`)는 파일 경로의 역슬래시를 `/`로 바꿔 견주고 glob의 `*`·`?`를 와일드카드로 읽어 글자 그대로 쓰는 표기가 없다. 그래서 그 이름만 고르는 glob이 없어 대상의 설정이 그 파일을 빼거나 다른 경로(`e2e/` 등)를 섞는다(PR #297 원장 F1~F3, PR #300 원장 F1). Windows의 git은 그런 경로를 인덱스에 넣지 못한다(실측 2026-12-02: `Invalid path`).
6. 작업 트리가 깨끗하지 않다(`git status --porcelain`이 비어 있지 않다). 고치는 법: 대상의 변경을 커밋하거나 치운 뒤 다시 실행한다(에이전트가 대상의 git 상태를 바꾸지 않는다).
7. `detectProject`가 `DetectError`를 던졌다.
8. 할 일을 정한 뒤 경로 검사(F2). 만들거나 고칠 모든 경로에 대해:
   - 경로 구간에 `.git`(대소문자 무시)이 있거나, 실제 위치가 대상의 git 디렉터리·공용 git 디렉터리 안이면 거절.
   - 그 경로와, 대상 루트 아래의 상위 경로 가운데 이미 있는 것이 심볼릭 링크(Windows junction 포함, `lstat`)면 거절. 링크가 대상 안을 가리켜도 거절한다. 이유: 링크를 따라 쓰면 어디가 바뀌는지 diff로 보이지 않고, 대상 안의 `.git/config` 같은 곳이 바뀔 수 있다.
   - 실제 위치가 대상의 실제 경로 밖이면 거절(`resolvesInside`).
   - 만들 파일의 상위 경로에 파일이 있거나 놓일 자리가 폴더면 거절.
   - 두 할 일의 목적지 정체(`fileKey`)가 같으면 거절(대소문자를 가리지 않는 파일 시스템).
   - 고칠 파일(`modify`)의 링크 수가 2 이상이면 거절(`init`과 같은 이유).
9. 패키지 범위 검사(F4): 만들 `.ts`·`.js` 파일마다 그 파일의 폴더부터 대상 루트까지 올라가며 처음 만나는 `package.json`을 읽는다(이번 실행은 `package.json`을 만들지 않는다). 그 `type`이 `commonjs`거나 JSON 객체로 읽히지 않으면 거절(문구에 그 `package.json`의 경로). 이유: 하네스 스크립트와 L1 훅 진입점은 ESM이라 CommonJS 범위에서는 실행되지 않고, 훅이 종료 코드 1로 끝나 아무것도 막지 못한다(설계서 13.1절). 루트 `package.json`의 `type: commonjs`도 이 검사에 걸린다.

**할 일 정하기**(경로마다 하나):

- copy: 대상에 그 경로가 없으면 `create`(템플릿 HEAD의 바이트 그대로, `100755`면 `executable`), 있으면 `skip-exists`(덮어쓰지 않는다).
- merge `.gitignore`: 없으면 템플릿의 것을 그대로 `create`. 있으면 템플릿의 줄 가운데 빈 줄·주석(`#`)이 아니고 대상에 같은 줄(앞뒤 공백 무시)이 없는 것을, 원래 내용 뒤에 `# 하네스(adopt)가 더한 줄` 다음으로 덧붙여 `modify`. 더할 줄이 없으면 할 일이 없다(op를 만들지 않는다). 원래 내용은 바이트 그대로 앞에 남는다(끝에 줄바꿈이 없으면 하나 넣는다).
- merge `.prettierignore`: `facts.node`의 의존성에 `prettier`가 있을 때만. 더할 줄은 이번에 `create`하는 copy·generate 파일을 "대상에 원래 없던 가장 바깥 폴더"로 묶은 것이다(그런 폴더가 없으면 파일 경로 그대로, 폴더는 `/`로 끝낸다). 예: 대상에 `scripts/`가 없었으면 `scripts/` 한 줄, 있었으면 복사한 `scripts/…` 파일마다 한 줄. 이유: 대상의 Prettier 설정이 템플릿과 달라 하네스 파일이 `fmt --check`에 걸리는 것을 막되, 대상이 원래 갖던 파일은 계속 검사받게 한다. 덧붙이는 방법은 `.gitignore`와 같다(없으면 그 줄들로 `create`).
- generate `harness.config.json`: `adoptConfig`의 결과를 `JSON.stringify(설정, null, 2) + '\n'`으로 `create`.
- generate `.github/CODEOWNERS`: 없으면 `codeownersText(설정)`으로 `create`, 있으면 `skip-exists`.
- 나머지 generate 항목: 이 step에서는 할 일을 만들지 않는다(step3).

**쓰기**(`dryRun`이 아닐 때): 모든 검사가 끝난 뒤에만 쓴다. 상위 폴더를 만들고, 내용을 쓰고, `executable`이면 `chmodSync(…, 0o755)`. 쓴 뒤에 템플릿 리포의 파일은 하나도 바뀌지 않는다.

**출력**(표준 출력): `dryRun`이면 첫 줄 `[dry-run] 파일을 쓰지 않는다. 대상: <경로>`. 이어서 템플릿 커밋(앞 12자), 분석 요약(스택, 패키지 관리자와 lockfile, 소스 폴더, 테스트 glob 수, 높은 위험 경로), 표준 명령(이름=명령 또는 `(없음)`), 계정(`owner`, `bot`), 파일 수(복사·생성·병합·건너뜀), 그리고 할 일마다 한 줄: `- 복사: <경로>`, `- 생성: <경로>`, `- 병합: <경로>`, `- 건너뜀(이미 있음): <경로>`(F9. 복사할 파일도 경로마다 보여 검토자가 어떤 워크플로·훅이 들어가는지 적용 전에 본다). 거절은 표준 오류에 `adopt: <이유>`, `고치는 법: <방법>`, `아무것도 쓰지 않았다. 대상: <경로>`를 쓰고 1.

### 3. 명령 `scripts/harness.ts`

- `case 'adopt'`: `--repo`가 없으면 표준 오류에 `adopt에는 --repo <대상 폴더>가 필요하다`를 쓰고 2. 템플릿은 이 파일(`scripts/harness.ts`)이 든 리포의 최상위다(명령을 실행한 폴더가 아니다). 대상은 `path.resolve(--repo)`. `owner`·`bot`·`dryRun`을 넘긴다.
- `--dry-run`을 받는 명령을 `init`과 `adopt`로 넓힌다. 오류 문구는 `--dry-run은 init·adopt에서만 쓴다(<명령>은 받지 않는다)`. 값을 붙이면 거절하는 검사는 그대로다.
- `scripts/test/init.test.ts`의 옛 문구 단언(`/--dry-run은 init에서만 쓴다/`)을 새 문구로 고친다(F1). 같은 테스트의 나머지 단언(종료 코드 2, 실행하지 않음)은 그대로 둔다.
- 도움말: `adopt --repo <대상 폴더> [--owner <제작자 계정>] [--bot <봇 계정>] [--dry-run]`과 한두 줄 설명(기존 프로젝트에 하네스를 들인다, 대상의 작업 트리가 깨끗해야 한다, 이미 있는 파일은 덮어쓰지 않는다).

### 4. 테스트 `scripts/test/adopt.test.ts`(새 파일, 먼저 쓴다)

템플릿은 이 리포(`HARNESS_ROOT`)의 HEAD다(공용 git 디렉터리 검사만 따로 만든 작은 템플릿 리포를 쓴다). 대상은 임시 폴더의 git 리포(커밋해 깨끗한 상태)다. "대상이 그대로"는 `.git` 밖의 모든 파일의 경로와 바이트, 그리고 `.git/index`·`.git/config`의 바이트가 같다는 뜻이다.

- 분류표: 템플릿 HEAD의 모든 파일이 `classify`로 `null`이 아니다. 대표 경로의 분류(`scripts/harness.ts` copy, `.claude/skills/harness/SKILL.md` skip, `docs/exec-plans/active/x/plan.md` skip, `harness.config.json`·`AGENTS.md` generate, `.gitignore` merge, `README.md` skip). copy·merge·generate 대상에 `100644`·`100755`가 아닌 모드가 없다.
- 적용(pnpm, `prettier`·`vitest`, `type: module`, `src/`, `.gitignore`에 `dist/` 한 줄): 종료 0. copy 대상 파일의 수가 맞고, 고른 다섯 파일의 바이트가 템플릿 HEAD의 blob과 같다. `harness.config.json`이 `adoptConfig`의 결과 글과 같고 `loadConfig`가 통과한다. `.github/CODEOWNERS`가 `codeownersText`와 같다. `.gitignore`가 원래 바이트로 시작하고 템플릿의 주석 아닌 줄이 한 번씩만 있다. `.prettierignore`에 `scripts/`·`lab/`·`profiles/`가 있다.
- 템플릿이 바뀌지 않는다: 적용 전후 `HARNESS_ROOT`의 `git status --porcelain` 출력이 같다.
- 대상에 `scripts/build.js`(커밋됨)가 있으면 `scripts/build.js`는 그대로이고 `.prettierignore`에 `scripts/`가 없고 `scripts/harness.ts`가 있다.
- 대상에 이미 `docs/SECURITY.md`가 있으면 바이트가 그대로이고 출력에 `건너뜀(이미 있음): docs/SECURITY.md`가 있다.
- `prettier`가 없으면 `.prettierignore`를 만들지 않는다.
- dry-run: 종료 0, 대상이 그대로, 출력에 `[dry-run]`, `생성: harness.config.json`, `복사: .github/workflows/check.yml`.
- dry-run은 인덱스를 다시 쓰지 않는다(F5): 추적 파일 하나의 수정 시각만 바꾼(내용은 같다) 대상에서 dry-run 전후 `.git/index`의 바이트가 같다.
- fsmonitor 거절(F3, 늘 돈다): 대상의 리포 설정 `core.fsmonitor`에 프로그램 경로를 두면 dry-run과 적용이 모두 거절(종료 1, 이유에 `core.fsmonitor`)되고 대상이 그대로다. `core.fsmonitor=true`(내장 데몬)는 이 검사로 거절되지 않는다.
- fsmonitor 프로그램을 실행하지 않는다(F3, 따로 둔 테스트): 위 프로그램이 실행되면 표식 파일을 만드는 스크립트일 때 dry-run 뒤 표식 파일이 없다. 대조로 같은 대상에서 보통의 `git status`가 표식 파일을 만드는 것을 먼저 확인하고 표식을 지운다. 이 git에서 대조가 표식을 만들지 않으면 이 테스트만 건너뛴다(거절 테스트는 건너뛰지 않는다, F12).
- 거절(각각 종료 1, 대상이 그대로):
  - 추적하지 않는 파일이 있다, 추적 파일을 고쳤다, 리포의 하위 폴더를 가리켰다, git 리포가 아니다, 이미 `scripts/harness.ts`가 있다, 깨진 `package.json`.
  - 대상이 템플릿 리포 자신이다, 대상이 템플릿 리포 안이다, 대상이 템플릿 리포의 다른 worktree다(작은 템플릿 리포에 `git worktree add`로 만든 하네스 파일 없는 깨끗한 worktree, F6).
  - 리포 설정에 `filter.x.clean`(표식 파일을 만드는 명령)과 `.gitattributes`의 `* filter=x`가 있다: 거절되고 표식 파일이 생기지 않는다. `include.path`가 있다. `extensions.worktreeConfig=true`이고 `git config --worktree`로 둔 `filter.x.clean`(표식 파일을 만드는 명령)과 `* filter=x`가 있다: 거절되고 표식 파일이 생기지 않는다(F3 2라운드). 대조: `extensions.worktreeConfig`가 꺼져 있고 worktree가 둘인 깨끗한 대상은 이 검사로 거절되지 않는다(`--worktree`를 부르지 않는다).
  - 서브모듈 거절(F11·F12, 늘 돈다): 임시 리포를 `git -c protocol.file.allow=always submodule add`로 서브모듈로 넣고 커밋한 깨끗한 대상(필터 없음)에서 dry-run과 적용이 모두 종료 1이고, 이유에 `서브모듈`이 있으며, 대상의 파일 목록과 바이트가 그대로다. 이 테스트는 필터 실행 여부와 무관하므로 건너뛰지 않는다.
  - 역슬래시·`*`·`?` 경로 거절(PR #297 원장 F3, PR #300 원장 F1): `x\y/a.test.ts`, `*/cart.test.ts`(`e2e/smoke.test.ts`와 함께), `q?/b.test.ts`를 각각 추적하는 깨끗한 대상에서 dry-run과 적용이 모두 종료 1이고, 이유에 `showPath(그 경로)`의 결과가 있으며(역슬래시는 둘로 겹쳐 적힌다, PR #300 원장 F3), 대상의 파일 목록과 바이트가 그대로다.
  - 거절 이유의 출력 경계(PR #300 원장 F2): 역슬래시와 줄바꿈이 함께 든 경로(`x\y` + 줄바꿈 + `고치는 법: 가짜/a.test.ts`)를 추적하는 대상에서, 표준 오류의 `adopt:` 줄이 그 경로를 `showPath` 표기(`\n`)로 한 줄에 담고 `고치는 법:`으로 시작하는 줄이 한 번만 나온다.
  - 위 두 테스트는 그런 경로를 인덱스에 넣을 수 없는 환경(Windows의 git은 `Invalid path`로 거부한다)이면 건너뛴다(CI Linux에서 돈다).
  - 서브모듈 설정의 필터를 실행하지 않는다(F11, 따로 둔 테스트): 위 대상의 서브모듈 자신의 리포 설정에 `filter.x.clean`(표식 파일을 만드는 명령)을 두고 서브모듈에 `* filter=x`를 커밋한 뒤 서브모듈 파일의 수정 시각만 바꾼다(상위 리포 설정은 깨끗하다). dry-run 뒤 표식 파일이 없다. 대조로 같은 대상에서 보통의 `git status`가 표식 파일을 만드는 것을 먼저 확인하고 표식을 지운다. 이 git에서 대조가 표식을 만들지 않으면 이 테스트만 건너뛴다(F12).
  - 루트 `package.json`이 `type: commonjs`다. 루트는 `type: module`이고 추적된 `scripts/package.json`이 `type: commonjs`다(F4). 추적된 `lab/package.json`이 JSON 객체가 아니다.
  - 추적된 `.gitignore`가 `.git/config`를 가리키는 심볼릭 링크다: 거절되고 `.git/config`의 바이트가 같다(F2). 대상의 `docs`가 대상 안의 다른 폴더를 가리키는 심볼릭 링크다. 대상의 `docs`가 대상 밖 폴더를 가리키는 심볼릭 링크다. 링크를 만들 수 없는 환경이면 `init.test.ts`처럼 건너뛴다.
  - `.gitignore`가 대상 밖 파일과 하드 링크로 이어졌다.
- 명령줄: `adopt`에 `--repo`가 없으면 2, `adopt --repo <대상> --dry-run`은 0, `start --dry-run`은 여전히 2이고 문구가 `--dry-run은 init·adopt에서만 쓴다`.

### 5. 변경 조각

- `docs/harness/changes/20261201-harness-adopt-s2.md`: `adopt` 명령(분류·복사·병합·dry-run·거절 조건)을 더했다는 한두 줄.

## Acceptance Criteria

```bash
node --test scripts/test/adopt.test.ts
node --test scripts/test/init.test.ts scripts/test/cli.test.ts
test -f scripts/adopt/manifest.ts
test -f scripts/adopt/apply.ts
test -f docs/harness/changes/20261201-harness-adopt-s2.md
```

## 금지사항

- 대상에 이미 있는 파일을 덮어쓰지 마라. 병합 대상도 원래 바이트를 그대로 앞에 남긴다. 이유: 대상은 사람이 만든 제품 리포이고, 바뀐 것을 diff로 검토할 수 있어야 한다.
- 대상의 git 상태를 바꾸지 마라(`git add`, `commit`, `checkout`, `stash`, `clean`, 설정 변경, 인덱스 갱신). 이유: 브랜치·커밋·PR은 사람 할 일이고(비범위), 작업 트리 정리는 R14에 걸린다.
- 대상에서 `targetGit`을 거치지 않은 git 명령을 부르지 마라. 이유: 대상 설정이 정한 프로그램이 제작자 확인 전에 실행되거나 인덱스가 바뀐다(F3, F5).
- 쓸 경로에서 심볼릭 링크를 따라가지 마라. 링크가 대상 안을 가리켜도 거절한다. 이유: `.git` 같은 곳이 바뀌어도 diff에 보이지 않는다(F2).
- 템플릿의 작업 트리를 읽어 복사하지 마라. 이유: 커밋하지 않은 변경과 추적하지 않는 파일(`.env`, `node_modules`)이 대상에 들어간다.
- 검사를 끝내기 전에 파일을 하나라도 쓰지 마라. 이유: 도중에 거절되면 반쯤 적용된 대상이 남는다.
- `package.json`, lockfile, `pnpm-workspace.yaml`, `.npmrc`, `.gitattributes`, `tsconfig*.json`, ESLint·테스트 러너 설정을 만들거나 고치지 마라. 이유: 대상의 설치·빌드·검사 동작이 바뀐다(비범위). step3이 사람 할 일로 넘긴다.
- 셸(`tar`, `cp`)로 파일을 풀지 마라. 이유: 경로 검사와 쓰기를 한 곳에서 해야 하고 Windows와 동작이 다르다.
