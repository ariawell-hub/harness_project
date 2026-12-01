# Step 2: apply

## 읽어야 할 파일

- `docs/exec-plans/active/20261201-harness-adopt/plan.md`(수용 기준 1·2·4·8·9, 의사결정 로그의 HEAD 원본·`lab/`·병합 대상)
- `scripts/adopt/detect.ts`(step0), `scripts/adopt/config.ts`(step1)
- `scripts/commands/init.ts`(`resolvesInside`, `fileKey`, 하드 링크 검사, 미리 정한 뒤 쓰는 차례)
- `scripts/gates/codeowners.ts`(`codeownersText`), `scripts/lib/config.ts`(`CONFIG_FILE`, `loadConfig`)
- `scripts/harness.ts`(`HELP`, `OPTIONS`, `--dry-run`을 `init`에만 허용하는 검사, `init` 분기)
- `scripts/test/init.test.ts`(링크 테스트, 명령줄 테스트), `scripts/test/cli.test.ts`, `scripts/test/helpers.ts`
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

**거절 검사**(이 차례로, `dryRun`에서도 같다. 하나라도 걸리면 `AdoptRefusal`, 아무것도 쓰지 않는다):

1. 대상이 없거나 폴더가 아니다.
2. 대상이 git 리포의 최상위가 아니다(`git rev-parse --show-toplevel`의 실제 경로가 대상의 실제 경로와 다르다, 리포가 아니다).
3. 템플릿 리포와 같거나 한쪽이 다른 쪽 안에 있다(실제 경로로 본다).
4. 대상에 `scripts/harness.ts`나 `harness.config.json`이 이미 있다(추적 여부와 무관하게). 고치는 법: 이미 하네스가 있는 리포의 갱신은 지원하지 않는다.
5. 작업 트리가 깨끗하지 않다(`git status --porcelain`이 비어 있지 않다). 고치는 법: 대상의 변경을 커밋하거나 치운 뒤 다시 실행한다(에이전트가 대상의 git 상태를 바꾸지 않는다).
6. `detectProject`가 `DetectError`를 던졌다, 또는 `facts.node.moduleType === 'commonjs'`(이유: 하네스 스크립트가 ESM이라 실행되지 않고 L1 훅이 막지 못한다. 의사결정 로그).
7. 할 일을 정한 뒤 경로 검사: 만들거나 고칠 모든 경로가 대상의 실제 경로 안이어야 한다(`resolvesInside`). 만들 파일의 상위 경로에 파일이 있거나 놓일 자리가 폴더면 거절. 고칠 파일(`modify`)의 링크 수가 2 이상이면 거절(`init`과 같은 이유).

**할 일 정하기**(경로마다 하나):

- copy: 대상에 그 경로가 없으면 `create`(템플릿 HEAD의 바이트 그대로, `100755`면 `executable`), 있으면 `skip-exists`(덮어쓰지 않는다).
- merge `.gitignore`: 없으면 템플릿의 것을 그대로 `create`. 있으면 템플릿의 줄 가운데 빈 줄·주석(`#`)이 아니고 대상에 같은 줄(앞뒤 공백 무시)이 없는 것을, 원래 내용 뒤에 `# 하네스(adopt)가 더한 줄` 다음으로 덧붙여 `modify`. 더할 줄이 없으면 할 일이 없다(op를 만들지 않는다). 원래 내용은 바이트 그대로 앞에 남는다(끝에 줄바꿈이 없으면 하나 넣는다).
- merge `.prettierignore`: `facts.node`의 의존성에 `prettier`가 있을 때만. 더할 줄은 이번에 `create`하는 copy·generate 파일을 "대상에 원래 없던 가장 바깥 폴더"로 묶은 것이다(그런 폴더가 없으면 파일 경로 그대로, 폴더는 `/`로 끝낸다). 예: 대상에 `scripts/`가 없었으면 `scripts/` 한 줄, 있었으면 복사한 `scripts/…` 파일마다 한 줄. 이유: 대상의 Prettier 설정이 템플릿과 달라 하네스 파일이 `fmt --check`에 걸리는 것을 막되, 대상이 원래 갖던 파일은 계속 검사받게 한다. 덧붙이는 방법은 `.gitignore`와 같다(없으면 그 줄들로 `create`).
- generate `harness.config.json`: `adoptConfig`의 결과를 `JSON.stringify(설정, null, 2) + '\n'`으로 `create`.
- generate `.github/CODEOWNERS`: 없으면 `codeownersText(설정)`으로 `create`, 있으면 `skip-exists`.
- 나머지 generate 항목: 이 step에서는 할 일을 만들지 않는다(step3).

**쓰기**(`dryRun`이 아닐 때): 모든 검사가 끝난 뒤에만 쓴다. 상위 폴더를 만들고, 내용을 쓰고, `executable`이면 `chmodSync(…, 0o755)`. 쓴 뒤에 템플릿 리포의 파일은 하나도 바뀌지 않는다.

**출력**(표준 출력): `dryRun`이면 첫 줄 `[dry-run] 파일을 쓰지 않는다. 대상: <경로>`. 이어서 템플릿 커밋(앞 12자), 분석 요약(스택, 패키지 관리자와 lockfile, 소스 폴더, 테스트 glob 수, 높은 위험 경로), 표준 명령(이름=명령 또는 `(없음)`), 계정(`owner`, `bot`), 파일 수(복사·생성·병합·건너뜀), 그리고 `- 건너뜀(이미 있음): <경로>`, `- 병합: <경로>`, `- 생성: <경로>`를 경로마다 한 줄. 복사는 수만 출력한다. 거절은 표준 오류에 `adopt: <이유>`, `고치는 법: <방법>`, `아무것도 쓰지 않았다. 대상: <경로>`를 쓰고 1.

### 3. 명령 `scripts/harness.ts`

- `case 'adopt'`: `--repo`가 없으면 표준 오류에 `adopt에는 --repo <대상 폴더>가 필요하다`를 쓰고 2. 템플릿은 이 파일(`scripts/harness.ts`)이 든 리포의 최상위다(명령을 실행한 폴더가 아니다). 대상은 `path.resolve(--repo)`. `owner`·`bot`·`dryRun`을 넘긴다.
- `--dry-run`을 받는 명령을 `init`과 `adopt`로 넓힌다. 오류 문구는 `--dry-run은 init·adopt에서만 쓴다(<명령>은 받지 않는다)`. 값을 붙이면 거절하는 검사는 그대로다.
- 도움말: `adopt --repo <대상 폴더> [--owner <제작자 계정>] [--bot <봇 계정>] [--dry-run]`과 한두 줄 설명(기존 프로젝트에 하네스를 들인다, 대상의 작업 트리가 깨끗해야 한다, 이미 있는 파일은 덮어쓰지 않는다).

### 4. 테스트 `scripts/test/adopt.test.ts`(새 파일, 먼저 쓴다)

템플릿은 이 리포(`HARNESS_ROOT`)의 HEAD다. 대상은 임시 폴더의 git 리포(커밋해 깨끗한 상태)다.

- 분류표: 템플릿 HEAD의 모든 파일이 `classify`로 `null`이 아니다. 대표 경로의 분류(`scripts/harness.ts` copy, `.claude/skills/harness/SKILL.md` skip, `docs/exec-plans/active/x/plan.md` skip, `harness.config.json`·`AGENTS.md` generate, `.gitignore` merge, `README.md` skip). copy·merge·generate 대상에 `100644`·`100755`가 아닌 모드가 없다.
- 적용(pnpm, `prettier`·`vitest`, `src/`, `.gitignore`에 `dist/` 한 줄): 종료 0. copy 대상 파일의 수가 맞고, 고른 다섯 파일의 바이트가 템플릿 HEAD의 blob과 같다. `harness.config.json`이 `adoptConfig`의 결과 글과 같고 `loadConfig`가 통과한다. `.github/CODEOWNERS`가 `codeownersText`와 같다. `.gitignore`가 원래 바이트로 시작하고 템플릿의 주석 아닌 줄이 한 번씩만 있다. `.prettierignore`에 `scripts/`·`lab/`·`profiles/`가 있다.
- 템플릿이 바뀌지 않는다: 적용 전후 `HARNESS_ROOT`의 `git status --porcelain` 출력이 같다.
- 대상에 `scripts/build.js`(커밋됨)가 있으면 `scripts/build.js`는 그대로이고 `.prettierignore`에 `scripts/`가 없고 `scripts/harness.ts`가 있다.
- 대상에 이미 `docs/SECURITY.md`가 있으면 바이트가 그대로이고 출력에 `건너뜀(이미 있음): docs/SECURITY.md`가 있다.
- `prettier`가 없으면 `.prettierignore`를 만들지 않는다.
- dry-run: 종료 0, 대상의 모든 파일(`.git` 제외)의 경로와 바이트가 그대로, 출력에 `[dry-run]`과 `생성: harness.config.json`.
- 거절(각각 종료 1, 대상의 모든 파일이 그대로): 추적하지 않는 파일이 있다, 추적 파일을 고쳤다, 리포의 하위 폴더를 가리켰다, git 리포가 아니다, 대상이 템플릿 리포 자신이다, 대상이 템플릿 리포 안이다, 이미 `scripts/harness.ts`가 있다, `type: commonjs`, 깨진 `package.json`, 대상의 `docs`가 대상 밖 폴더를 가리키는 심볼릭 링크(만들 수 없는 환경이면 `init.test.ts`처럼 건너뛴다), `.gitignore`가 대상 밖 파일과 하드 링크로 이어졌다.
- 명령줄: `adopt`에 `--repo`가 없으면 2, `adopt --repo <대상> --dry-run`은 0, `start --dry-run`은 여전히 2.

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
- 대상의 git 상태를 바꾸지 마라(`git add`, `commit`, `checkout`, `stash`, `clean`, 설정 변경). 이유: 브랜치·커밋·PR은 사람 할 일이고(비범위), 작업 트리 정리는 R14에 걸린다.
- 템플릿의 작업 트리를 읽어 복사하지 마라. 이유: 커밋하지 않은 변경과 추적하지 않는 파일(`.env`, `node_modules`)이 대상에 들어간다.
- 검사를 끝내기 전에 파일을 하나라도 쓰지 마라. 이유: 도중에 거절되면 반쯤 적용된 대상이 남는다.
- `package.json`, lockfile, `pnpm-workspace.yaml`, `.npmrc`, `.gitattributes`, `tsconfig*.json`, ESLint·테스트 러너 설정을 만들거나 고치지 마라. 이유: 대상의 설치·빌드·검사 동작이 바뀐다(비범위). step3이 사람 할 일로 넘긴다.
- 셸(`tar`, `cp`)로 파일을 풀지 마라. 이유: 경로 검사와 쓰기를 한 곳에서 해야 하고 Windows와 동작이 다르다.
