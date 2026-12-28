# Step 1: docs-inert

## 읽어야 할 파일

- `docs/exec-plans/active/20261223-tiny-pr/plan.md`(목표와 수용 기준 3·4, 의사결정 로그)
- `scripts/commands/check.ts`(`testInert`, `testSkip`)
- `scripts/test/check-skip.test.ts`(`quotedLabFiles`와 Issue #225의 이 리포 설정 테스트)
- `scripts/adopt/manifest.ts`(`classify`, `skip` 분류 목록), `scripts/test/adopt.test.ts`(모든 템플릿 파일의 분류를 요구하는 테스트)
- `scripts/test/helpers.ts`(픽스처가 만드는 `.gitkeep`)
- `harness.config.json`(`testInertPaths`, `protectedPaths`, `testEffect`)
- `scripts/gates/test-effect.ts`(추가·수정한 테스트 파일이 merge-base에서 실패해야 한다)
- `docs/harness/design.md` 6절(`test` 건너뛰기 조건과 목록)
- 앞 step에서 만든·바꾼 파일: `docs/decisions/ADR-0009-tiny-change.md`

## 작업

### 1. 훑기 테스트 넓히기 (`scripts/test/check-skip.test.ts`)

- `lab/` 경로 훑기(`quotedLabFiles`)를 `docs/` 경로도 찾게 넓힌다. 함수 이름을 바꿔도 된다. 이름이 `.gitkeep`인 파일은 찾은 목록에서 뺀다(픽스처가 만드는 빈 자리 표시 파일이다). 픽스처로 훑기 자체를 시험하는 기존 테스트에 `docs/` 사례와 `.gitkeep` 제외 사례를 더한다.
- 이 리포 설정 테스트에 셋을 단언한다.
  - 훑기가 찾은 리포의 `lab/`·`docs/` 파일은 건너뛰기 대상(`testInert`)이 아니다. 훑기가 헛돌지 않는 것도 단언한다(`docs/QUALITY_SCORE.md`를 찾는다).
  - `git ls-files`의 리포 파일 가운데 건너뛰기 대상이고 `lab/` 밖인 것은 `classify`가 `'skip'`이다(대상 리포로 복사·병합·생성되는 템플릿 파일이 아니다). `lab/**`는 위 훑기가 지킨다.
  - 테스트가 이 리포의 루트 `README.md`를 읽지 않는다: `scripts/test/`의 파일 가운데 따옴표(종류 무관) 안의 `README.md`(앞에 폴더가 없는 것)와 `HARNESS_ROOT`를 함께 쓰는 파일은 테스트에 둔 허용 목록에 있어야 한다. 목록의 파일마다 `README.md`가 픽스처 이름일 뿐인 이유를 주석으로 적고, 그 파일을 직접 읽어 확인한다(지금 후보: `adopt.test.ts`, `adopt-docs.test.ts`, `guard.test.ts`, `pr-size.test.ts`, 그리고 아래 `README.md` 단언을 더하는 `check-skip.test.ts` 자신). 목록 밖 파일이 둘을 함께 쓰면 실패한다.
- 같은 이 리포 설정 테스트에 `testInert('README.md', cfg)`가 참이라는 단언을 더한다. 설정을 바꾸기 전에는 실패하고 바꾼 뒤 통과한다. `check`의 `test-effect`는 추가·수정한 테스트 파일이 merge-base에서 실패하기를 요구하는데, 위 세 단언은 지금 설정에서도 통과해 이 단언이 없으면 `ineffective`로 `check`가 실패한다. 아래 2에서 `docs/references/**`·`docs/generated/**`를 더하면 그 경로의 파일 하나씩도 같은 방식으로 단언한다.
- 지금 설정(`docs/exec-plans/active/**`, `docs/exec-plans/completed/**`, `lab/**`)에서 세 단언이 통과하고 `README.md` 단언만 실패하는지 먼저 확인한다.

### 2. 설정 (`harness.config.json`의 `testInertPaths`)

- `README.md`를 더한다.
- `docs/references/**`, `docs/generated/**`는 위 테스트를 통과하면 더한다. 통과하지 못하면 더하지 않고 진행 로그에 이유를 적는다.
- 그 밖의 경로는 더하지 않는다.

### 3. 문서

- 설계서 6절의 `test` 건너뛰기: 목록에 문서 경로가 든다는 것, 테스트가 읽는 문서는 넣지 않고 훑기 테스트가 지킨다는 것(따옴표 경로, `adopt` 분류 `skip`, 루트 `README.md`)을 적는다. 실제로 더한 경로를 적는다.
- ADR-0009의 test 건너뛰기 항목에 실제로 더한 경로와, 이 리포에서는 테스트가 많은 문서를 읽어 대상이 좁다는 것을 적는다.
- 변경 조각 `docs/harness/changes/20261223-tiny-pr-s1.md`(`## CHANGELOG`, `## 설계서 변경 이력`).

## Acceptance Criteria

```bash
node --test scripts/test/check-skip.test.ts scripts/test/adopt.test.ts
node -e "process.exit(require('./harness.config.json').testInertPaths.includes('README.md') ? 0 : 1)"
awk '/^## 6\. /{f=1;next} /^## 7\. /{f=0} f' docs/harness/design.md | grep -q 'README.md'
test -f docs/harness/changes/20261223-tiny-pr-s1.md
node scripts/harness.ts check
```

## 금지사항

- 테스트가 읽는 문서를 `testInertPaths`에 넣지 마라. 이유: 그 문서의 변경을 PR의 `test`가 못 잡는다(검사 약화, R4).
- `scripts/commands/check.ts`의 건너뛰기 조건(`testInert`의 보호 경로 제외 포함)과 `scripts/adopt/manifest.ts`의 분류를 바꾸지 마라. 이유: 이 step은 목록만 넓힌다. 보호 경로는 지금처럼 제외한다(제작자 결정).
- 테스트를 건너뛰는 표시(`skip`, `todo`)를 쓰지 마라. 이유: R4.
