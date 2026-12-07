# Step 0: wordpress

## 읽어야 할 파일

- 계획 `docs/exec-plans/active/20261207-adopt-wordpress/plan.md`의 수용 기준(용어 포함)·비범위·의사결정 로그
- `scripts/adopt/detect.ts`, `scripts/adopt/config.ts`, `scripts/adopt/todo.ts`, `scripts/adopt/apply.ts`의 `inspectTarget`·`describe`·`docLintReads`·`postCheck`
- `scripts/test/adopt-detect.test.ts`의 `repo`, `scripts/test/adopt-config.test.ts`의 `factsOf`, `scripts/test/adopt-docs.test.ts`의 `target`·`run`·`todo`, `scripts/test/adopt.test.ts`의 `refused`
- `README.md`의 "기존 프로젝트에 적용하기", `.claude/skills/harness/SKILL.md`, 설계서 16절 "기존 프로젝트"

## 작업

테스트를 먼저 쓰고, 구현 전에 실패하는 것을 확인해 계획의 진행 로그에 적는다(R5). 픽스처는 테스트가 임시 폴더에 만드는 작은 리포다.

1. **분석** `scripts/adopt/detect.ts`
   - 스택에 `wordpress`를 더한다(수용 기준 1). 판정은 추적 파일 전체의 경로로 한다.
   - `ProjectFacts`에 `thirdPartyDirs: string[]`(서드파티로 보이는 폴더, 계획의 정의)를 더한다. `highRiskGlobs`의 계산은 바꾸지 않는다.
   - 테스트(`adopt-detect.test.ts`): WordPress 판정의 세 경로(`wp-includes/version.php`, 플러그인, 테마)와 아닌 경우, `composer.json`만, `vendor`·`node_modules`의 깊은 경로와 겹침, 이름이 비슷한 폴더(`vendors`, `Vendor`)와 파일 이름 `vendor`는 제외, `docs/vendor/`는 제외, WordPress가 아니면 `wp-admin` 폴더도 제외, 서드파티 아래의 높은 위험 폴더가 `highRiskGlobs`에 그대로 남음.
2. **설정** `scripts/adopt/config.ts`: `docLint.exclude`(수용 기준 3). 입력을 바꾸지 않고 `docLint`의 다른 키는 그대로 둔다.
   - 테스트(`adopt-config.test.ts`): 서드파티 폴더가 있을 때와 없을 때, 만든 설정을 `loadConfig`가 읽음, `riskPaths`가 `thirdPartyDirs`에 따라 달라지지 않음.
3. **사람 할 일과 출력, 적용 직후 점검** `scripts/adopt/todo.ts`, `scripts/adopt/apply.ts`
   - 2절에 항목 둘: 서드파티로 보이는 높은 위험 경로(수용 기준 2), doc-lint에서 뺀 폴더(수용 기준 3). 경로는 `code()`로 적는다.
   - `docLintReads`가 문서 목록(`*.md`)과 변경 조각 폴더의 목록에서 대상 설정의 `docLint.exclude`에 맞는 것을 뺀다. 맞춤은 doc-lint와 같은 `matchesAny`로 한다. doc-lint가 제외 설정과 상관없이 읽는 루트 `AGENTS.md`는 늘 넣는다. 일반 파일이 아닌 것을 거르는 `notPlain`은 그대로 둔다.
   - 분석 출력(`describe`)과 사람 할 일 문서의 "분석" 줄에 서드파티로 보이는 폴더를 더한다.
   - 테스트(`adopt-docs.test.ts`): WordPress 픽스처에 적용해 두 항목과 경로, 적용 직후 점검의 doc-lint 통과, 테마 문서의 깨진 링크는 오류. 그리고 아래 경우마다 하나씩:
     - 서드파티가 없는 대상에는 두 항목이 모두 없다.
     - 서드파티 폴더는 있고 그 아래 높은 위험 경로가 없는 대상(서드파티 밖에는 높은 위험 경로가 있다)에는 doc-lint 항목만 있다.
     - 플러그인 `README.md`가 추적된 심볼릭 링크이고 테마 `README.md`에 깨진 링크가 있으면 doc-lint가 건너뛰지 않고 테마의 오류를 낸다(심볼릭 링크를 만들 수 없는 환경에서는 건너뛴다고 알린다).
     - 제외된 변경 조각이 심볼릭 링크여도 적용 직후 점검이 테마의 오류를 낸다. 템플릿의 제외 목록에는 변경 조각 경로가 없으므로 적용을 마친 대상에서 본다: 대상의 `harness.config.json`의 `docLint.exclude`에 변경 조각 아래의 폴더를 더하고, 그 안에 추적된 심볼릭 링크를, 테마에 깨진 링크가 든 `README.md`를 둔 뒤 적용이 부르는 `postCheck`(내보낸다)를 부른다. doc-lint의 결과가 `skipped`가 아니라 `error`이고 테마의 경로가 든다. 대조: 제외 목록에 더하지 않은 설정에서는 같은 링크 때문에 `skipped`다.
     - 루트 `AGENTS.md`가 심볼릭 링크면 제외 목록에 `AGENTS.md`가 있어도 `postCheck`의 doc-lint가 `skipped`다.
     - 테마 `README.md`가 심볼릭 링크면 지금처럼 doc-lint를 건너뛴다.
4. **거절 안내** `scripts/adopt/apply.ts`의 "git 리포가 아니다" 거절, `README.md`, `.claude/skills/harness/SKILL.md`(수용 기준 4)
   - README와 스킬에는 이 문장을 글자 그대로 넣는다(AC가 확인한다): 첫 커밋 전에 비밀(`.env`, `wp-config.php` 등)·로그·백업 파일을 `.gitignore`에 적는다
   - 거절의 고치는 법에는 같은 문장을 백틱 없이 넣는다.
   - 스킬은 대상에 `.gitignore`를 만들거나 `git init`을 하지 않고 안내만 한다(스킬의 규칙 그대로).
   - 테스트: `adopt.test.ts`의 거절 테스트가 고치는 법에서, `adopt-skill.test.ts`가 스킬에서 그 문장 전체(첫 커밋 전, 비밀·로그·백업, `.gitignore`)를 본다. 거절 테스트는 임시 폴더의 상위가 git 리포가 아닌 곳에서 "git 리포가 아니다" 거절로 본다(지금 테스트는 "최상위가 아니다"도 받는다. `GIT_CEILING_DIRECTORIES` 등으로 갈라지지 않게 한다).
5. **문서**: 설계서 16절 "기존 프로젝트"의 분석·설정 설명에 수용 기준 2·3을 적는다. 변경 조각 `docs/harness/changes/20261207-adopt-wordpress-s0.md`(`## CHANGELOG`, `## 설계서 변경 이력`).
6. **확인**: AC와 `node scripts/harness.ts check`.

## Acceptance Criteria

```bash
node --test scripts/test/adopt-detect.test.ts scripts/test/adopt-config.test.ts
node --test scripts/test/adopt-docs.test.ts scripts/test/adopt.test.ts scripts/test/adopt-skill.test.ts
grep -qF '첫 커밋 전에 비밀(`.env`, `wp-config.php` 등)·로그·백업 파일을 `.gitignore`에 적는다' README.md
grep -qF '첫 커밋 전에 비밀(`.env`, `wp-config.php` 등)·로그·백업 파일을 `.gitignore`에 적는다' .claude/skills/harness/SKILL.md
grep -qF '첫 커밋 전에 비밀(.env, wp-config.php 등)·로그·백업 파일을 .gitignore에 적는다' scripts/adopt/apply.ts
grep -F '서드파티로 보이는 폴더' docs/harness/design.md | grep -qF 'docLint.exclude'
grep -F '서드파티로 보이는 폴더' docs/harness/design.md | grep -qF 'riskPaths'
grep -qF '(Issue #305)' docs/harness/changes/20261207-adopt-wordpress-s0.md
node scripts/harness.ts doc-lint
```

## 금지사항

- `highRiskGlobs`와 `riskPaths`에서 서드파티 경로를 빼지 마라. 이유: 이름만으로 대상의 위험 등급을 낮추지 않는다(의사결정 로그).
- 적용 직후 점검에서 doc-lint가 읽는 파일의 링크·특수 파일 검사를 빼지 마라. 이유: 링크를 따라 대상 밖을 읽는다(PR #302 원장 F1).
- 대상의 파일을 더 쓰거나 고치지 마라(`.gitignore` 생성, `git init` 포함). 이유: `adopt`는 정해진 파일만 쓰고 대상의 git 상태를 바꾸지 않는다(설계서 16절).
- 실제 프로젝트의 파일이나 이름을 픽스처에 넣지 마라. 이유: 제작자의 프로젝트 정보다. Issue에 적힌 공개 플러그인 이름도 쓰지 않고 지어낸 이름을 쓴다.
- 계획 검증 승인 전에 구현하지 마라. 이유: 절차서 2절.
