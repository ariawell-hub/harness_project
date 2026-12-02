# Step 1: config

## 읽어야 할 파일

- `docs/exec-plans/active/20261201-harness-adopt/plan.md`(수용 기준 5, 의사결정 로그의 `stage`·`deps`·계정 기본값)
- `scripts/adopt/detect.ts`(step0이 만든 `ProjectFacts`, `NodeFacts`)
- `scripts/lib/config.ts`(`HarnessConfig`, `CommandDef`, `StandardName`, `STANDARD_COMMANDS`, `loadConfig`의 검사)
- `scripts/commands/init.ts`(프로파일을 병합하는 차례: 설정 위에 `profile.config`를 덮어쓰고 `profile`·`profileVersion`을 적는다)
- `harness.config.json`, `profiles/web/profile.json`, `profiles/web/README.md`("표준 명령", "테스트 실효성 검사")
- `scripts/gates/risk-gate.ts`(`assessRisk`: 맞는 glob 가운데 가장 높은 등급을 쓴다)

## 작업

분석 결과로 대상 리포의 `harness.config.json` 내용을 만드는 순수 함수를 만든다. 파일을 읽거나 쓰지 않는다(입력은 모두 인자로 받는다).

### 1. `scripts/adopt/config.ts`(새 파일)

```ts
type Json = Record<string, unknown>;

export interface WebProfile {
  name: string;
  version: string;
  config: Json;
}

export interface AdoptConfigInput {
  /** 템플릿 HEAD의 harness.config.json */
  template: Json;
  /** 템플릿 HEAD의 profiles/web/profile.json */
  web: WebProfile;
  facts: ProjectFacts;
  owner?: string;
  bot?: string;
}

export function nodeCommands(
  node: NodeFacts,
  web: WebProfile,
): Record<StandardName, CommandDef | null>;
export function adoptConfig(i: AdoptConfigInput): Json;
```

`nodeCommands` 규칙(감지한 것만 채우고 나머지는 `null`, `timeoutSec`은 웹 프로파일의 같은 명령 값):

- 스크립트 실행 `R(s)`: pnpm `pnpm run <s>`, npm `npm run <s>`, yarn `yarn run <s>`.
- 패키지 실행 `X(b)`: pnpm `pnpm exec <b>`, npm `npm exec -- <b>`, yarn `yarn <b>`.
- `setup`: pnpm `pnpm install --frozen-lockfile`, npm은 lockfile이 있으면 `npm ci` 없으면 `npm install`, yarn classic `yarn install --frozen-lockfile`, yarn berry `yarn install --immutable`. pnpm·yarn도 lockfile이 없으면 고정 옵션을 붙이지 않는다(`pnpm install`, `yarn install`).
- `fmt`: 의존성에 `prettier`가 있으면 `run: X('prettier') --write .`, `check: X('prettier') --check .`. 없으면 `null`.
- `lint`: scripts에 `lint`가 있으면 `R('lint')`, 없고 의존성에 `eslint`가 있으면 `X('eslint') .`, 둘 다 없으면 `null`. `--max-warnings=0`을 붙이지 않는다(이유: 기존 프로젝트의 경고를 도입과 동시에 실패로 바꾸지 않는다).
- `test`: scripts에 `test`가 있고 npm이 만든 기본값(`no test specified`가 든 글)이 아니면 `R('test')`, 아니면 `null`.
- `build`: scripts에 `build`가 있으면 `R('build')`. `dev`: scripts에 `dev`가 있으면 `R('dev')`. `verify`: 늘 `null`(웹 `verify`는 대상의 준비가 필요하다, 비범위).

`adoptConfig` 규칙(결과는 같은 입력에 같은 값·같은 키 순서):

1. 기본: `{ ...template, ...web.config }`에 `profile: web.name`, `profileVersion: '<name>@<version>'`(`init`의 병합과 같은 차례).
2. `stage: 'build'`.
3. `github`: 템플릿의 `github`에서 `owner`·`bot`을 인자 값으로 바꾸고(없으면 템플릿 값), `collaborators: []`, `dismissStaleSince` 키를 뺀다(그 리포의 규칙 세트를 켠 시각이라 대상에서는 사람이 켠 뒤 적는다). `defaultBranch`는 `facts.git.defaultBranch`가 있으면 그 값.
4. `commands`: `facts.node`가 있으면 `nodeCommands`, 없으면 일곱 명령 모두 `null`.
5. `riskPaths`: 웹 프로파일의 목록에서
   - `src/**`(normal) 항목을 `facts.sourceDirs`마다 `<폴더>/**`(normal) 항목으로 바꾼다(소스 폴더가 없으면 뺀다).
   - `pnpm-lock.yaml`(normal) 항목을 `facts.node?.lockfile`(normal)로 바꾼다(없으면 뺀다).
   - `facts.highRiskGlobs`를 high 항목으로 끝에 더한다.
   - 나머지 항목(`docs/**` low, 일반 high 항목)은 그대로 둔다.
   - 마지막으로 같은 glob이 여럿이면 하나로 합치고 등급은 그 가운데 가장 높은 것(low < normal < high)으로 한다. 자리는 처음 나온 곳이다. 이유: 최상위 `security/`처럼 소스 폴더이면서 높은 위험 폴더인 곳이 normal로만 남으면 `risk-gate`가 그 경로의 변경을 normal로 본다(원장 F7. `risk-gate`는 맞는 glob 가운데 가장 높은 등급을 쓰므로 다른 glob끼리의 겹침은 문제가 아니다).
6. `protectedPaths`: 템플릿의 목록에 `facts.toolConfigs` 가운데 없는 것을 끝에 더한다. 이유: 검사 결과를 정하는 설정은 템플릿의 `tsconfig.json`·`.prettierrc`처럼 보호 경로다(설정을 바꿔 검사를 약화하는 길, R4).
7. `testEffect`: `facts.node`의 의존성에 `vitest`가 있고 `facts.testGlobs`가 비어 있지 않으면 웹 프로파일의 `testEffect`에서 `files`만 바꾼다. 아니면 `null`(래퍼가 Vitest 전용이다, `profiles/web/README.md`).
   - `files`는 `facts.testGlobs`에서 맨 앞의 "영문자:"를 `?:`로 바꾼 목록이다(중복 없이, 차례 유지). 이유: POSIX 리포는 `a:ui/` 같은 폴더를 추적할 수 있는데 설정의 경로 검사(`loadConfig`)가 드라이브 경로 꼴을 거부해 설정 전체가 로드되지 않는다(PR #297 원장 F1). `?`는 `/`가 아닌 한 글자라 원래 파일에 맞고 `e2e/`에는 맞지 않는다.
   - `facts.testGlobs` 가운데 폴더 부분(첫 `/` 앞. detect가 최상위 폴더 이름을 그대로 넣는다)에 역슬래시·`*`·`?`가 든 glob이 있으면 예외를 던진다(vitest 여부와 무관). 이유: 그런 경로를 추적하는 대상은 step2가 적용 전에 거절한다(비범위, PR #297 원장 F3, PR #300 원장 F1). 하네스의 `matchesAny`는 파일 경로의 역슬래시를 `/`로 바꿔 견주고 `*`·`?`를 와일드카드로 읽어, 그 폴더만 고르는 glob이 없다(이름이 `*`인 폴더의 `*/**/*.test.ts`는 `e2e/`에도 맞는다).
8. `ci`: 템플릿의 `ci`에서 `repro: null`(템플릿의 재현 설정은 이 리포의 `scripts/test`와 `node --test`용이다). 나머지(`requiredChecks`, `recorderAppId`, `recorderBot`, `environments`)는 그대로.
9. `deps`: 템플릿의 `deps`에서 `lockfiles`를 pnpm이고 lockfile이 있으면 `['pnpm-lock.yaml']`, 아니면 `[]`(의사결정 로그: `deps-guard`는 pnpm lockfile만 읽는다).
10. 그 밖의 키(`limits`, `failure`, `docLint`, `bypass`, `guard`, `planReview`, `agents`, `paths`, `testInertPaths`, 웹 프로파일의 `golden`·`architecture` 등)는 1의 결과 그대로.

### 2. 테스트 `scripts/test/adopt-config.test.ts`(새 파일, 먼저 쓴다)

`template`과 `web`은 이 리포의 `harness.config.json`과 `profiles/web/profile.json`을 읽어 쓰고, `facts`는 테스트 안에서 객체로 만든다.

- pnpm + prettier + eslint + vitest + scripts(`lint`, `test`, `build`, `dev`): 일곱 명령의 `run`·`check`·`timeoutSec`이 규칙과 같다.
- npm(lockfile 있음·없음), yarn classic, yarn berry의 `setup`과 실행 꼴. npm 기본 `test` 스크립트는 `null`. scripts에 `lint`가 없고 `eslint`만 있으면 `X('eslint') .`.
- Node가 아닌 프로젝트(`node: null`): 일곱 명령이 모두 `null`, `testEffect: null`, `deps.lockfiles: []`.
- `stage`, `profile`, `profileVersion`, `github`(`owner`·`bot` 인자와 기본값, `collaborators: []`, `dismissStaleSince` 없음, `defaultBranch`), `ci.repro: null`과 나머지 `ci` 값이 템플릿과 같음.
- `riskPaths`: `src/**`가 소스 폴더들로 바뀌고, lockfile 항목이 바뀌거나 빠지고, 높은 위험 glob이 high로 더해진다. 같은 glob은 한 번만 있다. 소스 폴더와 높은 위험 폴더가 같은 최상위 `security/`는 `security/**` 한 항목이 high다. 그 설정으로 `assessRisk`(`scripts/gates/risk-gate.ts`)가 `security/x.ts`를 바꾼 변경을 high로 판정한다(임시 git 리포에서).
- `protectedPaths`: 템플릿 목록이 그대로 앞에 있고 도구 설정 파일이 겹치지 않게 뒤에 붙는다.
- `testEffect`: vitest + 테스트 glob이면 `files`만 바뀌고, vitest가 없거나 테스트 glob이 비면 `null`. 맨 앞이 "영문자:"인 glob(`a:ui/**/*.test.ts`)은 `?:ui/**/*.test.ts`가 되어 `matchesAny`로 원래 파일(`a:ui/cart.test.ts`)에 맞고 `e2e/` 경로에 맞지 않으며, 그 설정이 `loadConfig`를 통과한다. 폴더 부분에 역슬래시·`*`·`?`가 든 glob(`x\y/**/*.test.ts`, `*/**/*.test.ts`, `q?/**/*.test.ts`)이 있으면 `e2e/` 파일과 함께 감지됐어도 예외를 던진다. 루트의 `*.test.ts`처럼 폴더 부분이 없는 glob은 예외가 아니다.
- 결과를 임시 폴더에 `harness.config.json`으로 써서 `loadConfig`가 통과한다(위 경우들 모두).
- 같은 입력으로 두 번 부르면 `JSON.stringify` 결과가 같다.

### 3. 변경 조각

- `docs/harness/changes/20261201-harness-adopt-s1.md`: 분석 결과로 대상 설정을 만드는 모듈을 더했다는 한 줄.

## Acceptance Criteria

```bash
node --test scripts/test/adopt-config.test.ts
test -f scripts/adopt/config.ts
test -f docs/harness/changes/20261201-harness-adopt-s1.md
```

## 금지사항

- 이 모듈에서 파일을 읽거나 쓰지 마라. 이유: 입력을 인자로만 받아야 dry-run과 테스트가 같은 결과를 보고, 템플릿 HEAD의 내용(작업 트리가 아니다)을 쓰는지는 step2가 정한다.
- 템플릿 설정의 보호·검사 항목(`protectedPaths`, `guard`, `bypass`, `docLint`, `ci.requiredChecks`)에서 항목을 빼지 마라. 이유: 대상의 검사를 약화하는 것이다(R4). 더하는 것만 한다.
- 표준 명령에 `--max-warnings=0` 같은 엄격 옵션을 덧붙이거나 대상의 scripts에 없는 명령을 지어내지 마라. 이유: 기존 프로젝트가 도입과 동시에 실패하거나, 대상에 없는 도구를 부르게 된다. 못 찾은 명령은 `null`로 두고 사람 할 일로 넘긴다(step3).
