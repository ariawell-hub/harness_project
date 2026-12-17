# Step 3: docs

## 읽어야 할 파일

- `docs/exec-plans/active/20261201-harness-adopt/plan.md`(수용 기준 6·7·8, 의사결정 로그, 발견 사항)
- `scripts/adopt/detect.ts`, `scripts/adopt/config.ts`, `scripts/adopt/manifest.ts`, `scripts/adopt/apply.ts`(step0~2)
- `scripts/gates/doc-lint.ts`(`docLint`의 규칙 1~7, `STATUSES`·`CYCLES`, `NO_FRONTMATTER`), `scripts/gates/codeowners.ts`(`codeownersProblems`), `scripts/lib/config.ts`(`loadConfig`, `docLint.agentsMdMaxLines`)
- `AGENTS.md`, `CLAUDE.md`, `docs/index.md`, `docs/exec-plans/tech-debt-tracker.md`(머리 여섯 줄), `profiles/web/templates/PRD.md`, `profiles/web/templates/ADR.md`
- `docs/SECURITY.md`("운영 전환까지의 제작자 작업", "필수 체크 등록", "오래된 승인 철회 규칙 세트", "테스트 리포 준비"), `docs/harness/design.md` 0.1·0.2·16절, `profiles/web/README.md`("패키지 설치 정책", "verify")

## 작업

step2의 `planAdoption`에 문서 골격을 더하고, 사람 할 일 문서를 만들고, 적용 뒤 대상을 점검해 그 결과까지 적는다. 문서 내용은 모두 템플릿 HEAD의 파일과 분석 결과로 만든다(작업 트리를 읽지 않는다).

### 1. 문서 골격 `scripts/adopt/docs.ts`(새 파일)

`planAdoption`이 아래 generate 항목의 할 일을 만든다. 템플릿 원본은 템플릿 HEAD에서 읽은 내용이다.

- `AGENTS.md`: 템플릿 `AGENTS.md`에서 첫 제목(`# AGENTS.md — 지도`)과 첫 `## ` 제목 사이의 소개 문단만 이 프로젝트의 소개로 바꾼다(프로젝트 이름, 하네스를 템플릿 커밋 `<앞 12자>`에서 `adopt`로 들였다는 것, `ARCHITECTURE.md`와 `docs/harness-setup.md`로 가는 링크). 나머지는 템플릿 그대로다.
  - 없으면 그 내용으로 `create`.
  - 있으면 그 내용 + 빈 줄 + `## 프로젝트 지침 (하네스 도입 전 AGENTS.md)` + 빈 줄 + 원래 바이트 그대로로 `modify`.
- `CLAUDE.md`: 없으면 템플릿 `CLAUDE.md` 그대로 `create`. 있고 앞뒤 공백을 뺀 줄 가운데 `@AGENTS.md`가 없으면 템플릿 `CLAUDE.md` + 빈 줄 + 원래 바이트 그대로로 `modify`. 이미 있으면 `skip-exists`(사람 할 일에 적는다).
- `ARCHITECTURE.md`: 없으면 새로 만든다(`create`): 제목, 이 파일이 최상위 지도라는 한 줄, `## 코드 지도`(소스 폴더마다 ``- `<폴더>/` — (역할을 적는다)``, 테스트 glob, 높은 위험 경로), `## 하네스`(`docs/harness/architecture.md`로 가는 링크, 웹 프로파일의 레이어 규칙 한 줄). 있으면 `skip-exists`.
- `docs/index.md`: 색인 규칙(doc-lint 2)을 만족하도록 링크할 문서를 고른다. 이번에 만들거나 복사하는 `docs/` 아래 문서 가운데 `NO_FRONTMATTER`에 들지 않는 것으로, `docs/` 바로 아래 파일, 하위 폴더의 `index.md`, 그리고 `index.md`가 없는 하위 폴더(`docs/harness/`)의 문서다. 없으면 frontmatter(`status: active`, `related_code: []`, `review_cycle: on-change`)와 묶음별 링크로 `create`. 있으면 원래 바이트 뒤에 `## 하네스` 절을 덧붙여 `modify`(원래 내용에 이미 같은 링크 대상이 있으면 그 줄은 빼고, 남는 줄이 없으면 할 일을 만들지 않는다).
- `docs/exec-plans/tech-debt-tracker.md`: 없으면 제목, 한 줄 설명, 템플릿 표의 머리 줄과 구분 줄만 있는 빈 표로 `create`. 있으면 `skip-exists`.
- `docs/product/TEMPLATE.md`, `docs/decisions/TEMPLATE.md`: 템플릿 HEAD의 `profiles/web/templates/PRD.md`, `ADR.md`를 없을 때만 `create`(kind는 generate. 템플릿 리포에 없는 경로라 분류표와는 상관없다).
- step2의 `.prettierignore` 병합 줄 계산에 이 step의 `create` 파일도 들어간다(같은 규칙).

### 2. 사람 할 일 `scripts/adopt/todo.ts`(새 파일)

```ts
export interface TodoItem {
  section: 1 | 2 | 3 | 4;
  text: string;
}
export function todoItems(plan: AdoptPlan): TodoItem[];
export function renderSetupDoc(plan: AdoptPlan, items: TodoItem[], when: string): string;
export function renderCheck(r: PostCheck): string;
/** 검사마다 하나. 검사 함수가 예외를 던졌으면 ok: false이고 lines에 `예외: <메시지>` 한 줄 */
export interface CheckResult {
  name: 'config' | 'doc-lint' | 'codeowners';
  ok: boolean;
  lines: string[];
}
export type PostCheck = CheckResult[];
```

- `docs/harness-setup.md`는 늘 만든다(`create`. 이미 있으면 `skip-exists`이고 그 파일은 바이트가 그대로다. 사람 할 일과 적용 뒤 점검 결과는 출력으로만 낸다, 원장 F10). frontmatter는 `status: active`, `related_code: [harness.config.json]`, `review_cycle: on-change`.
- 내용 차례: 제목, 도입 정보(날짜, 템플릿 커밋, 대상 이름), `## 자동으로 한 것`(분석 요약, 표준 명령 표, 파일 수, 병합·건너뛴 파일 목록), 섹션 1~4의 체크리스트(`- [ ] …`), 적용 뒤 `## 적용 직후 점검`.
- 섹션과 항목(조건이 붙은 항목은 조건이 맞을 때만):
  1. **도입 내용 확인**: `git status`·`git diff`로 볼 것과 병합한 파일 목록. 건너뛴 파일마다 하네스의 것과 합칠 것(특히 `.claude/settings.json`은 "하네스 훅이 켜지지 않는다", `.github/CODEOWNERS`는 "`check`가 실패한다", `.github/workflows/*`는 "그 검사가 돌지 않는다"를 붙인다). `AGENTS.md`가 줄 수 상한(`docLint.agentsMdMaxLines`)을 넘으면 원래 지침을 `docs/`로 옮길 것. `CLAUDE.md`를 건너뛰었으면 템플릿의 Claude Code 전용 사항을 합칠 것.
  2. **프로젝트 도구**: Node가 아니면 감지한 스택과 일곱 표준 명령을 채울 것. Node면 `null`인 표준 명령마다 채울 것. lockfile이 없으면 그것. pnpm이 아니면 의존성 통제(R17)가 동작하지 않는다는 것(`deps-guard`는 pnpm lockfile만 읽는다). pnpm이면 설치 정책(`pnpm-workspace.yaml`의 `minimumReleaseAge`·`onlyBuiltDependencies`, 설치 스크립트가 필요한 패키지를 먼저 확인, `profiles/web/README.md` 링크). `moduleType`이 `null`이면 하네스 명령마다 Node 경고가 나고 `"type": "module"`을 넣으면 프로젝트의 `.js`가 ESM으로 바뀐다는 것. `testEffect`가 `null`이면 테스트 실효성 검사(R5)가 꺼져 있다는 것. 도구 설정 파일에 ESLint가 있으면 ignores에 더할 경로, Vitest·Jest·Vite 설정이나 의존성이 있으면 테스트 러너 exclude에 더할 경로, `tsconfig*.json`이 있으면 `include`가 하네스 경로를 포함하지 않는지(셋 다 경로는 `.prettierignore` 병합과 같은 규칙으로 계산한 하네스 경로). 대상에 원래 `scripts/`가 있었으면 그 폴더가 보호 경로(`scripts/**`)가 되어 바꿀 때 제작자 승인이 필요하다는 것. `.gitattributes`(템플릿은 `* text=auto eol=lf`, ADR-0005. 넣으면 기존 파일의 줄바꿈이 바뀔 수 있다). 기본 브랜치가 `main`이 아니면 워크플로의 `main`. 웹 `verify`를 쓰려면 `profiles/web/README.md` "verify" 절. 의존성을 설치한 뒤 `node scripts/harness.ts fmt`와 `check`. 적용 직후 점검에 오류가 있으면 고칠 것.
  3. **GitHub 준비(제작자, R20)**: 전제 조건 E1~E5(설계서 0.1절 링크). 원격이 없으면 리포를 만들고 main을 push할 것, 있으면 그 리포 이름. 봇 계정을 Write로 초대. 리포 설정·Actions 설정·main 보호(`docs/SECURITY.md` "테스트 리포 준비" 3~5번 링크). 검증 App·인증 저장 App 설치와 environment 다섯 개(같은 절 6번). 라벨(`needs-human`, `priority:high|medium|low`, `size:small|medium|large`, `risk:low|high`, `bug`). 설정의 `github.owner`·`github.bot` 값 확인(원격 소유자와 `owner`가 다르면 그렇다고 적는다).
  4. **도입 PR과 운영 전환(제작자)**: 브랜치를 만들어 커밋하고 PR(main이 보호돼 있으면 PR로만, 이 PR에서는 `check`만 돈다, 설계서 16절). 다음 PR에서 체크가 한 번씩 보고된 뒤 필수 체크 등록과 `node scripts/harness.ts required-checks`. 오래된 승인 철회 규칙 세트와 `github.dismissStaleSince`. 운영 전환(`docs/SECURITY.md` "운영 전환까지의 제작자 작업", `node scripts/harness.ts ops-check`, `stage: operation`).
- 링크는 `docs/harness-setup.md` 기준 상대 경로로 쓰고, 대상에 실제로 있을 파일만 가리킨다(doc-lint 1).

### 3. 적용 뒤 점검과 출력 (`scripts/adopt/apply.ts`)

- 쓰기가 끝난 뒤(dry-run이 아닐 때) 대상에서 `loadConfig`, `docLint`, `codeownersProblems(…, { missingOk: true })`를 함수로 부른다(대상의 명령을 실행하지 않는다). 검사마다 따로 `try`로 감싸, 검사 함수가 던진 예외(예: 대상 문서의 잘못된 퍼센트 인코딩 링크에서 `decodeURIComponent`가 던지는 `URIError`)도 그 검사의 실패 결과(`예외: <메시지>`)로 모은다. `loadConfig`가 실패하면 설정이 필요한 나머지 두 검사는 `설정을 읽지 못해 건너뛰었다`로 적는다(원장 F8).
- 결과를 `renderCheck`로 만든다. 이번 실행이 `docs/harness-setup.md`를 만들었으면(`create`) 그 끝에 덧붙인다. 이미 있던 문서(`skip-exists`)에는 덧붙이지 않고 같은 내용을 표준 출력에만 낸다(원장 F10. 이미 있는 파일은 병합 대상 다섯 개 말고는 바꾸지 않는다, 수용 기준 4). 오류 문구는 코드 블록 안에 넣는다(링크로 읽히지 않게). 점검이 실패하거나 예외가 나도 사람 할 일 문서는 끝까지 쓰고 종료 코드는 0이다(사람 할 일이다).
- 출력: step2의 출력 뒤에 사람 할 일 섹션별 항목 수와 각 항목의 한 줄, 그리고 `사람 할 일: <대상>/docs/harness-setup.md`. 적용했으면 점검 결과 요약(`doc-lint: 통과` 또는 `doc-lint: 오류 N건`). dry-run이면 마지막 줄 대신 `적용하면 docs/harness-setup.md에 적는다`. `docs/harness-setup.md`가 이미 있으면 마지막 줄 대신 `docs/harness-setup.md가 이미 있어 바꾸지 않는다. 사람 할 일은 이 출력에만 있다`(dry-run이 아니면 `renderCheck` 전체도 출력한다).

### 4. 테스트 `scripts/test/adopt-docs.test.ts`(새 파일, 먼저 쓴다)

템플릿은 `HARNESS_ROOT`의 HEAD, 대상은 임시 git 리포.

- 문서가 없던 pnpm 프로젝트(`prettier`·`vitest`, `eslint.config.js`, `tsconfig.json`, `src/`): 종료 0. 대상에서 `docLint` 오류 0, `loadConfig` 통과, `codeownersProblems` 없음. `AGENTS.md`가 상한 안이고 프로젝트 이름과 `## 세션 시작 절차`가 있다. `CLAUDE.md`가 템플릿의 것과 같다. `ARCHITECTURE.md`에 `` `src/` ``가 있다. `docs/index.md`가 `harness-setup.md`를 링크한다. 기술 부채 표의 머리 줄이 템플릿과 같고 행이 없다. `docs/harness-setup.md`에 ESLint·테스트 러너·`tsconfig`·설치 정책 항목과 섹션 3·4가 있고, 끝에 `적용 직후 점검`과 `doc-lint: 통과`가 있다.
- 이미 있는 문서: `AGENTS.md`는 원래 바이트로 끝난다. `@AGENTS.md`가 없는 `CLAUDE.md`는 템플릿 `CLAUDE.md`로 시작하고 원래 바이트로 끝난다. `@AGENTS.md`가 있는 `CLAUDE.md`·이미 있는 `ARCHITECTURE.md`는 바이트가 그대로다. `docs/index.md`는 원래 바이트로 시작하고 `## 하네스` 절이 있다.
- 줄 수 상한을 넘는 `AGENTS.md`(200줄): 사람 할 일에 그 항목이 있다.
- 프로젝트 문서가 doc-lint를 어긴다(`docs/guide.md`, frontmatter 없음): 종료 0, `적용 직후 점검`에 그 파일 이름이 있다.
- 검사 함수가 예외를 던진다(원장 F8): 추적된 `notes.md`에 잘못된 퍼센트 인코딩 링크(`[x](a%E0%A4%A.md)`)가 있는 대상에 적용하면 종료 0이고, `docs/harness-setup.md`가 섹션 1~4와 `적용 직후 점검`까지 있고, 점검에 doc-lint의 `예외:` 줄이 있으며, 나머지 검사(설정, CODEOWNERS)의 결과도 있다.
- Python 프로젝트(`package.json` 없음): 사람 할 일에 스택 `python`과 표준 명령 채우기 항목이 있고 ESLint 항목이 없다.
- npm 프로젝트: 의존성 통제 항목이 있고 설치 정책(pnpm) 항목이 없다. `type`이 없으면 Node 경고 항목이 있고 `type: module`이면 없다. 기본 브랜치가 `trunk`면 워크플로 항목이 있다. 원래 `scripts/`가 있으면 보호 경로 항목이 있다.
- dry-run: 대상의 모든 파일이 그대로이고, 출력에 섹션 1~4의 항목과 `적용하면 docs/harness-setup.md에 적는다`가 있다.
- 이미 추적된 `docs/harness-setup.md`가 있다(원장 F10): 적용하면 종료 0이고 그 파일의 바이트가 그대로다. 출력에 섹션 1~4의 항목, `이미 있어 바꾸지 않는다`, `적용 직후 점검`과 세 검사(설정, doc-lint, CODEOWNERS)의 결과가 있다. dry-run에서도 같은 문구가 나온다.

### 5. 변경 조각

- `docs/harness/changes/20261201-harness-adopt-s3.md`: `adopt`가 문서 골격과 사람 할 일 문서를 만들고 적용 뒤 점검한다는 한두 줄.

## Acceptance Criteria

```bash
node --test scripts/test/adopt-docs.test.ts
node --test scripts/test/adopt.test.ts
test -f scripts/adopt/docs.ts
test -f scripts/adopt/todo.ts
test -f docs/harness/changes/20261201-harness-adopt-s3.md
```

## 금지사항

- 대상의 원래 문서 내용을 지우거나 고치지 마라. 병합은 앞이나 뒤에 붙이기만 한다. 이유: 제품 리포의 기존 지침을 잃으면 되돌리기 어렵고, 원래 바이트가 그대로여야 diff로 검토할 수 있다.
- 사람 할 일 문서에 비밀 값, 토큰, 이메일 주소를 적지 마라. 계정은 설정에 든 계정 이름만 쓴다. 이유: 이 문서는 대상 리포에 커밋된다(R10, 14.2절).
- 적용 뒤 점검에서 대상의 표준 명령(`setup`·`test` 등)이나 `check`를 실행하지 마라. 이유: 의존성이 설치되지 않았고, 대상의 코드를 실행하는 일은 사람이 도입 내용을 확인한 뒤의 일이다. 점검은 함수로 부르는 doc-lint·설정·CODEOWNERS 검사뿐이다.
- 점검 오류를 이유로 적용을 되돌리거나 종료 코드를 바꾸지 마라. 이유: 적용된 파일은 그대로 두고 사람 할 일로 넘기는 것이 제작자 결정(3)이다.
