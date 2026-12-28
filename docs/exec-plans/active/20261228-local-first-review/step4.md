# Step 4: ci-once

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- 앞 step에서 만든·바꾼 파일: `scripts/ci/local-review.ts`, `scripts/commands/pr-ready.ts`
- `.github/workflows/` 전체, `scripts/ci/gates.ts`의 `selfTestNeeded`, `scripts/commands/check.ts`, `scripts/ci/revert-evidence.ts`, `scripts/ci/revert.ts`
- `docs/SECURITY.md` "워크플로 변경 절차", `docs/harness/design.md` 6절과 10.4절, `scripts/test/ci.test.ts`

## 작업

### 1. 초안 생략 (워크플로 패치)

- 리포 변수 `REVIEW_MODE`가 `local`이면 초안 PR에서 `check`와 `gates`의 job이 돌지 않고, 두 판정 워크플로의 job은 언제나 돌지 않는다. 변수가 없거나 다른 값이면 지금과 같다.
- `check`는 `ready_for_review`에도 돈다.
- **건너뛴 `check`가 병합을 열면 안 된다.** GitHub은 조건으로 건너뛴 job을 성공으로 보고한다. 초안의 head를 준비 완료로 바꾼 직후에 옛 성공이 남아 있으면 검사 없이 병합될 수 있다. 그래서 job의 `name`을 식으로 정한다: 초안이고 변수가 `local`이면 `check (초안 생략)`, 아니면 `check`다. 건너뛴 job의 이름에서 식이 풀리지 않더라도 `check`와 같은 이름은 되지 않는다. 시험 PR로 두 가지를 확인한다: 초안 head에 `check`라는 이름의 체크가 없고, 준비 완료로 바꾼 직후 `check`가 끝나기 전에는 병합이 막힌다.
- 확인에 실패하면 수용 기준 1을 채우지 못한 것이다. 초안에서도 `check`를 돌리는 쪽으로 두고, 계획을 멈춰 제작자에게 묻는다(절차서 7절). 조용히 다음 step으로 가지 않는다.

### 2. main의 같은 트리 생략 (`scripts/ci/same-tree.ts`)

- main의 push에서 먼저 작은 job 하나(1분 미만 job의 러너 스위치를 따른다. 토큰은 `contents`·`pull-requests`·`checks` 읽기)가 본다. 아래를 모두 확인했을 때만 전체 `check`를 생략한다.
  - 병합 커밋의 PR을 찾았고, 그 PR head가 병합 커밋의 부모를 조상으로 가지며, 두 트리의 SHA가 같다.
  - 그 head의 `check`가 GitHub Actions App의 것이고 success이며, 건너뛴 실행이 아니다.
  - 그 변경이 설계서 6절의 `test` 건너뛰기 대상이 아니다. 대상이면 지금처럼 main에서 전부 돌린다.
- 하나라도 확인하지 못하면 전체 `check`를 돌린다. revert 워크플로와 `revert-check`가 main의 `check` 결론을 읽는 방식이 깨지지 않는지 테스트한다.

### 3. 자체 테스트 범위

- `selfTestNeeded`는 바뀐 보호 경로가 모두 설명 문서이면 `false`다. 설명 문서는 상수 목록이다: `docs/harness/**/*.md`, `ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/core-beliefs.md`. 계획 템플릿, `AGENTS.md`, `CLAUDE.md`, 스킬과 프롬프트의 `.md`는 넣지 않는다. 판단하지 못하면 지금처럼 `true`다.

### 4. 리뷰 모델 (워크플로 패치)

- 두 판정 워크플로가 `review-plan`이 낸 모델과 강도를 넘긴다. Codex CLI는 등급표의 모델을 부를 수 있는 버전으로 고정한다. Claude Code도 같다.

### 5. 패치와 테스트

- 워크플로 변경은 `lab/local-first/workflows.patch` 하나에 모은다. 제작자가 SECURITY.md의 절차로 한 번에 올린다.
- `scripts/test/ci.test.ts`가 새 구조를 단언한다: 초안 조건, `ready_for_review`, 판정 job의 조건, 작은 job의 권한, 변수는 조건과 러너에만 쓰는 것
- `scripts/test/same-tree.test.ts`: 같은 트리, 다른 트리, 건너뛴 `check`, 흉내 체크, 조회 실패
- `scripts/test/gates.test.ts`: 자체 테스트 범위의 표

## Acceptance Criteria

```bash
node --test scripts/test/ci.test.ts
node --test scripts/test/same-tree.test.ts
node --test scripts/test/gates.test.ts scripts/test/harness-guard.test.ts
node scripts/harness.ts self-test
```

## 금지사항

- 워크플로 파일을 봇이 커밋해 push하지 마라. 이유: 봇 토큰에 권한이 없어 push 전체가 거부된다.
- 리포 변수의 값으로 증거를 인정할지 정하지 마라. 이유: 변수는 협업자도 바꿀 수 있다. main의 설정이 정한다.
- 확인하지 못한 경우를 생략 쪽으로 두지 마라. 이유: 검사 없이 main이 깨진다.
