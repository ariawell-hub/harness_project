# Step 1: docs-inert

## 읽어야 할 파일

- `docs/exec-plans/active/20261223-tiny-pr/plan.md`(목표와 수용 기준 3·4, 의사결정 로그)
- `scripts/commands/check.ts`(`testInert`, `testSkip`)
- `scripts/test/check-skip.test.ts`(`quotedLabFiles`와 Issue #225의 이 리포 설정 테스트)
- `scripts/adopt/manifest.ts`(`classify`)
- `harness.config.json`(`testInertPaths`, `protectedPaths`)
- `docs/harness/design.md` 6절(`test` 건너뛰기 조건과 목록)
- 앞 step에서 만든·바꾼 파일: `docs/decisions/ADR-0009-tiny-change.md`

## 작업

### 1. 훑기 테스트 넓히기 (`scripts/test/check-skip.test.ts`)

- `lab/` 경로 훑기(`quotedLabFiles`)를 `docs/` 경로도 찾게 넓힌다. 함수 이름을 바꿔도 된다. 픽스처로 훑기 자체를 시험하는 기존 테스트도 `docs/` 사례를 더해 맞춘다.
- 이 리포 설정 테스트에 셋을 단언한다.
  - `scripts/test/`의 테스트가 따옴표 안에 적은 리포의 `lab/`·`docs/` 파일은 건너뛰기 대상이 아니다. 훑기가 헛돌지 않는 것도 단언한다(`docs/QUALITY_SCORE.md`를 찾는다).
  - `git ls-files`의 리포 파일 가운데 건너뛰기 대상(`testInert`)인 것은 `adopt` manifest가 분류하지 않는다(`classify`가 null).
  - `scripts/test/`의 어떤 줄에도 `HARNESS_ROOT`와 `'README.md'`가 함께 있지 않다(테스트가 이 리포의 루트 `README.md`를 읽지 않는다).

### 2. 설정 (`harness.config.json`의 `testInertPaths`)

- `README.md`를 더한다.
- `docs/references/**`, `docs/generated/**`는 위 테스트를 통과하면 더한다. 통과하지 못하면 더하지 않고 진행 로그에 이유를 적는다.
- 그 밖의 경로는 더하지 않는다.

### 3. 문서

- 설계서 6절의 `test` 건너뛰기: 목록에 문서 경로가 든다는 것, 테스트가 읽는 문서는 넣지 않고 훑기 테스트가 지킨다는 것을 적는다(실제로 더한 경로를 적는다).
- ADR-0009의 test 건너뛰기 항목에 실제로 더한 경로와, 이 리포에서는 테스트가 많은 문서를 읽어 대상이 좁다는 것을 적는다.
- 변경 조각 `docs/harness/changes/20261223-tiny-pr-s1.md`(`## CHANGELOG`, `## 설계서 변경 이력`).

## Acceptance Criteria

```bash
node --test scripts/test/check-skip.test.ts
node -e "process.exit(require('./harness.config.json').testInertPaths.includes('README.md') ? 0 : 1)"
awk '/^## 6\. /{f=1;next} /^## 7\. /{f=0} f' docs/harness/design.md | grep -q 'README.md'
test -f docs/harness/changes/20261223-tiny-pr-s1.md
node scripts/harness.ts check
```

## 금지사항

- 테스트가 읽는 문서를 `testInertPaths`에 넣지 마라. 이유: 그 문서의 변경을 PR의 `test`가 못 잡는다(검사 약화, R4).
- `scripts/commands/check.ts`의 건너뛰기 조건(`testInert`의 보호 경로 제외 포함)을 바꾸지 마라. 이유: 이 step은 목록만 넓힌다. 보호 경로는 지금처럼 제외한다(제작자 결정).
- 테스트를 건너뛰는 표시(`skip`, `todo`)를 쓰지 마라. 이유: R4.
