# Step 0: wordpress

## 읽어야 할 파일

- 계획 `docs/exec-plans/active/20261207-adopt-wordpress/plan.md`의 수용 기준(용어 포함)·비범위·의사결정 로그
- `scripts/adopt/detect.ts`, `scripts/adopt/config.ts`, `scripts/adopt/todo.ts`, `scripts/adopt/apply.ts`의 `inspectTarget`·`describe`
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
3. **사람 할 일과 출력** `scripts/adopt/todo.ts`, `scripts/adopt/apply.ts`의 `describe`
   - 2절에 항목 둘: 서드파티로 보이는 높은 위험 경로(수용 기준 2), doc-lint에서 뺀 폴더(수용 기준 3). 경로는 `code()`로 적는다.
   - 분석 출력(`describe`)과 사람 할 일 문서의 "분석" 줄에 서드파티로 보이는 폴더를 더한다.
   - 테스트(`adopt-docs.test.ts`): WordPress 픽스처에 적용해 두 항목과 경로, 적용 직후 점검의 doc-lint 통과, 테마 문서의 깨진 링크는 오류, 서드파티가 없는 대상에는 두 항목이 없음.
4. **거절 안내** `scripts/adopt/apply.ts`의 "git 리포가 아니다" 거절, `README.md`, `.claude/skills/harness/SKILL.md`(수용 기준 4)
   - 세 곳 모두 "첫 커밋 전에"와 `.gitignore`를 적는다. 예로 `.env`와 `wp-config.php`를 든다.
   - 스킬은 대상에 `.gitignore`를 만들거나 `git init`을 하지 않고 안내만 한다(스킬의 규칙 그대로).
   - 테스트: `adopt.test.ts`의 거절 테스트가 고치는 법의 글을, `adopt-skill.test.ts`가 스킬의 글을 본다.
5. **문서**: 설계서 16절 "기존 프로젝트"의 분석·설정 설명에 수용 기준 2·3을 적는다. 변경 조각 `docs/harness/changes/20261207-adopt-wordpress-s0.md`(`## CHANGELOG`, `## 설계서 변경 이력`).
6. **확인**: AC와 `node scripts/harness.ts check`.

## Acceptance Criteria

```bash
node --test scripts/test/adopt-detect.test.ts scripts/test/adopt-config.test.ts
node --test scripts/test/adopt-docs.test.ts scripts/test/adopt.test.ts scripts/test/adopt-skill.test.ts
grep -F '첫 커밋 전에' README.md | grep -qF '.gitignore'
grep -F '첫 커밋 전에' .claude/skills/harness/SKILL.md | grep -qF '.gitignore'
grep -F '서드파티로 보이는 폴더' docs/harness/design.md | grep -qF 'docLint.exclude'
grep -F '서드파티로 보이는 폴더' docs/harness/design.md | grep -qF 'riskPaths'
grep -qF '(Issue #305)' docs/harness/changes/20261207-adopt-wordpress-s0.md
node scripts/harness.ts doc-lint
```

## 금지사항

- `highRiskGlobs`와 `riskPaths`에서 서드파티 경로를 빼지 마라. 이유: 이름만으로 대상의 위험 등급을 낮추지 않는다(의사결정 로그).
- 대상의 파일을 더 쓰거나 고치지 마라(`.gitignore` 생성, `git init` 포함). 이유: `adopt`는 정해진 파일만 쓰고 대상의 git 상태를 바꾸지 않는다(설계서 16절).
- 실제 프로젝트의 파일이나 이름을 픽스처에 넣지 마라. 이유: 제작자의 프로젝트 정보다. Issue에 적힌 공개 플러그인 이름도 쓰지 않고 지어낸 이름을 쓴다.
- 계획 검증 승인 전에 구현하지 마라. 이유: 절차서 2절.
