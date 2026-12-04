# Step 0: detect

## 읽어야 할 파일

- `ARCHITECTURE.md`, `docs/harness/architecture.md`(모듈 배치)
- `docs/exec-plans/active/20261201-harness-adopt/plan.md`(목표, 의사결정 로그)
- `scripts/lib/git.ts`(`git`, `gitTry`), `scripts/lib/exec.ts`(`runSync`)
- `scripts/test/helpers.ts`(`tmp`, `write`, `gitInit`, `commitAll`), `scripts/test/init.test.ts`(임시 리포를 쓰는 테스트의 모양)
- `profiles/web/profile.json`(`riskPaths`의 높음 항목)

## 작업

대상 프로젝트를 읽기만 하고 사실을 모으는 모듈을 만든다. 다음 step(설정 생성, 사람 할 일)이 이 결과만 보고 판단한다. 대상 폴더에 아무것도 쓰지 않는다.

### 1. `scripts/adopt/detect.ts`(새 파일)

```ts
export type PackageManager = 'pnpm' | 'npm' | 'yarn';

export interface NodeFacts {
  pm: PackageManager;
  /** 대상 루트의 lockfile 이름. 없으면 null */
  lockfile: 'pnpm-lock.yaml' | 'package-lock.json' | 'yarn.lock' | null;
  /** Yarn 2 이상(.yarnrc.yml이 있거나 packageManager가 yarn@2 이상) */
  yarnBerry: boolean;
  /** package.json의 type. 없으면 null */
  moduleType: 'module' | 'commonjs' | null;
  scripts: Record<string, string>;
  /** dependencies·devDependencies의 패키지 이름, 이름순, 중복 없음 */
  deps: string[];
}

export interface ProjectFacts {
  /** package.json의 name, 없으면 폴더 이름 */
  name: string;
  /** 루트의 manifest로 감지한 스택. 차례: node, python, go, rust, java, dotnet, php, ruby */
  stacks: string[];
  node: NodeFacts | null;
  /** 코드 파일이 든 최상위 폴더(아래 규칙), 이름순 */
  sourceDirs: string[];
  /** 테스트 파일 glob(아래 규칙), 이름순 */
  testGlobs: string[];
  /** 인증·보안·마이그레이션·데이터 폴더의 glob(`<폴더 경로>/**`), 이름순 */
  highRiskGlobs: string[];
  /** 루트의 검사 도구 설정 파일 이름(아래 목록), 이름순 */
  toolConfigs: string[];
  git: {
    /** origin이 GitHub이면 소유자와 리포 이름 */
    remote: { owner: string; repo: string } | null;
    /** origin/HEAD가 가리키는 브랜치, 없으면 현재 브랜치 이름, 둘 다 없으면 null */
    defaultBranch: string | null;
  };
}

export class DetectError extends Error {}

export function detectProject(root: string): ProjectFacts;

/** 대상 리포에서 git을 부른다: `git --no-optional-locks -c core.fsmonitor=false <args>`. 결과는 `gitTry`와 같은 꼴 */
export function targetGit(
  args: string[],
  root: string,
): { ok: boolean; stdout: string; stderr: string; code: number };
```

규칙:

- **대상의 git 호출**: 이 모듈(과 step2·3)이 대상에서 부르는 git 명령은 모두 `targetGit`으로 부른다. `--no-optional-locks`는 조회 명령이 인덱스를 다시 쓰지 않게 하고, `-c core.fsmonitor=false`는 대상의 리포 설정이 정한 fsmonitor 프로그램을 실행하지 않게 한다(원장 F3·F5).
- **파일 목록**은 `git ls-files -z`(추적 파일)로만 얻는다. 파일 시스템을 걷지 않는다. 이유: `node_modules`·빌드 산출물·`.env`를 보지 않고, 큰 리포에서도 시간이 정해진다. 루트가 git 리포가 아니면 `DetectError`를 던진다(문구에 경로).
- **스택**: 루트의 추적 파일로 본다. `package.json` → node, `pyproject.toml`·`requirements.txt`·`setup.py`·`Pipfile` → python, `go.mod` → go, `Cargo.toml` → rust, `pom.xml`·`build.gradle`·`build.gradle.kts` → java, 루트의 `*.csproj`·`*.sln` → dotnet, `composer.json` → php, `Gemfile` → ruby.
- **Node**(`package.json`이 있을 때만, 아니면 `null`):
  - `package.json`이 JSON 객체가 아니면 `DetectError`(파일 이름과 이유).
  - 패키지 관리자: `pnpm-lock.yaml` → pnpm, 없으면 `yarn.lock` → yarn, 없으면 `package-lock.json` → npm. 여럿이면 이 차례로 앞의 것. lockfile이 없으면 `packageManager` 필드의 앞부분(`pnpm@`·`yarn@`·`npm@`), 그것도 없으면 npm이고 `lockfile`은 `null`이다.
  - lockfile은 추적 파일이어야 한다(추적하지 않는 lockfile은 없는 것으로 본다).
- **소스 폴더**: 코드 확장자(`.ts .tsx .js .jsx .mjs .cjs .vue .svelte .astro .py .go .rs .java .kt .cs .php .rb .swift`)의 추적 파일이 하나라도 있는 최상위 폴더. 빼는 것: 이름이 `.`으로 시작하는 폴더, `docs`·`doc`·`test`·`tests`·`__tests__`·`e2e`·`node_modules`.
- **테스트 glob**: 이름이 `*.test.<확장자>` 또는 `*.spec.<확장자>`(확장자는 `ts tsx js jsx mjs cjs mts cts`)인 추적 파일을 최상위 폴더와 `test|spec`·확장자로 묶어 `<최상위 폴더>/**/*.<test|spec>.<확장자>`로 만든다. 루트에 바로 있는 파일은 `*.<test|spec>.<확장자>`다. `e2e/` 아래 파일은 뺀다(실행 중인 앱이 필요한 Playwright 시나리오라 `testEffect` 대상이 아니다, `profiles/web/README.md`).
- **높은 위험 경로**: 추적 파일 경로의 폴더 구간(대소문자 무시)이 `auth`·`authentication`·`authorization`·`security`·`migrations`·`migration`·`prisma`·`drizzle`·`seeds`·`seed` 가운데 하나면, 그 폴더까지의 경로에 `/**`를 붙인 glob을 낸다(예: `src/server/auth/**`). 이미 낸 glob 아래의 폴더는 따로 내지 않는다. 폴더 경로는 원래 대소문자 그대로 쓴다.
- **도구 설정 파일**: 루트의 추적 파일 가운데 `eslint.config.*`, `.eslintrc`, `.eslintrc.*`, `prettier.config.*`, `.prettierrc`, `.prettierrc.*`, `vitest.config.*`, `vitest.workspace.*`, `vite.config.*`, `jest.config.*`, `tsconfig.json`, `tsconfig.*.json`, `playwright.config.*`, `biome.json`, `biome.jsonc`.
- **원격**: `git remote get-url origin`이 `https://github.com/<owner>/<repo>(.git)`, `git@github.com:<owner>/<repo>(.git)`, `ssh://git@github.com/<owner>/<repo>(.git)` 꼴이면 그 둘, 아니면(원격 없음 포함) `null`. 원격에 접속하지 않는다.
- **기본 브랜치**: `git symbolic-ref --short refs/remotes/origin/HEAD`의 `origin/` 뒤, 실패하면 `git symbolic-ref --short HEAD`, 그것도 실패하면 `null`. 네트워크를 쓰지 않는다.
- 결과는 같은 입력에 같은 값이다(모든 목록을 정렬).

### 2. 테스트 `scripts/test/adopt-detect.test.ts`(새 파일, 먼저 쓴다)

임시 폴더에 git 리포를 만들고(`gitInit`, `write`, `commitAll`) `detectProject`의 결과를 단언한다.

- pnpm 프로젝트: `pnpm-lock.yaml`, `package.json`(name, scripts, dependencies·devDependencies, `type: module`), `src/a.ts`, `src/a.test.ts`, `src/ui/b.spec.tsx`, `e2e/smoke.spec.ts`, `docs/x.md`, `eslint.config.js`, `tsconfig.json` → `pm`·`lockfile`·`moduleType`·`deps`(이름순)·`sourceDirs: ['src']`·`testGlobs`(`e2e` 제외)·`toolConfigs`.
- npm(`package-lock.json`), yarn classic(`yarn.lock`), yarn berry(`yarn.lock` + `.yarnrc.yml`), lockfile 없음 + `packageManager: "pnpm@10.0.0"`, lockfile 없음 + 필드 없음(npm, `lockfile: null`), lockfile이 여럿(pnpm이 이긴다), 추적하지 않는 lockfile(없는 것으로 본다).
- `type`이 없으면 `moduleType: null`, `commonjs`면 `'commonjs'`.
- Python만 있는 프로젝트(`pyproject.toml`, `app/main.py`): `stacks: ['python']`, `node: null`, `sourceDirs: ['app']`, `testGlobs: []`. 여러 스택(`package.json` + `go.mod`)은 정한 차례.
- 높은 위험 경로: `src/server/auth/login.ts`, `src/server/auth/oauth/google.ts`, `db/migrations/001.sql`, `prisma/schema.prisma`, `src/Security/x.ts` → 중첩 없이 이름순, 대소문자 그대로.
- 추적하지 않는 파일은 보지 않는다: 커밋하지 않은 `node_modules/pkg/index.js`, `lib/auth/x.ts`, `untracked.test.ts`가 결과에 없다.
- 원격: https·scp 꼴·ssh URL과 `.git`이 있고 없는 꼴, GitHub이 아닌 원격(`https://gitlab.com/a/b.git`)은 `null`, 원격 없음은 `null`.
- 기본 브랜치: 원격 없이 `git symbolic-ref HEAD`의 브랜치 이름(테스트에서 `git checkout -b trunk` 뒤 `trunk`).
- `package.json`이 JSON 객체가 아니면(`[]`, 깨진 JSON) `DetectError`. git 리포가 아닌 폴더도 `DetectError`.
- `targetGit`: 리포 설정에 `core.fsmonitor`를 둔 리포에서 `targetGit(['config', 'core.fsmonitor'], root)`의 출력이 `false`다(명령줄의 설정이 이긴다). `detectProject`를 불러도 대상의 `git status --porcelain --ignored` 출력과 최상위 파일 목록이 그대로다.

### 3. 변경 조각

- `docs/harness/changes/20261201-harness-adopt-s0.md`(형식은 `docs/harness/changes/`의 다른 조각을 따른다): 기존 프로젝트 도입 분석 모듈을 더했다는 한 줄.

## Acceptance Criteria

```bash
node --test scripts/test/adopt-detect.test.ts
test -f scripts/adopt/detect.ts
test -f docs/harness/changes/20261201-harness-adopt-s0.md
```

## 금지사항

- 대상 폴더에 파일을 만들거나 git 상태를 바꾸지 마라(`git fetch`, `git remote set-head`, 인덱스 갱신 포함). 이유: 이 모듈은 dry-run에서도 불리고, 거절 판단 전에 돈다.
- 파일 시스템을 재귀로 걷지 마라. 이유: `node_modules`·빌드 산출물을 보게 되고 큰 리포에서 오래 걸린다. 목록은 `git ls-files`로 얻는다.
- 원격 저장소에 접속하지 마라(GitHub API 포함). 이유: 처음 도입하는 리포에는 봇 권한이 없고, 분석은 오프라인으로 같은 결과를 내야 한다.
- `harness.config.json`을 만들거나 표준 명령을 정하지 마라. 이유: step1의 일이다. 이 step은 사실만 모은다.
