# Step 0: tiny-judge

## 읽어야 할 파일

- `docs/exec-plans/active/20261223-tiny-pr/plan.md`(목표와 수용 기준 1·2·4, 의사결정 로그)
- `scripts/ci/review-plan.ts`(`planReview`, `planAuthor`, `reviewersFor`)
- `scripts/ci/record.ts`(`recordReview`의 `needed`)
- `scripts/commands/pre-review.ts`("해당 없음" 출력 두 곳), `scripts/test/pre-review.test.ts`("해당 없음" 테스트)
- `scripts/ci/ledger.ts`, `scripts/ci/ledger-store.ts`(판정 없는 기록의 원장 처리)
- `scripts/lib/plan.ts`(`parseBranch`), `scripts/lib/plan-read.ts`(`planReader`), `scripts/lib/changes.ts`(`fragmentPathFor`)
- `scripts/gates/harness-guard.ts`, `scripts/gates/risk-gate.ts`(base와 HEAD의 diff를 읽는 방식, 바뀐 파일 목록 도우미)
- `scripts/test/ci.test.ts`(`planReview` 픽스처의 예), `scripts/test/helpers.ts`
- `docs/harness/architecture.md`(레이어 규칙, 모듈 표)
- `docs/harness/design.md` 4.3절, 10.1절
- `docs/harness/workflow.md` 1절, 5절의 "교차 검증"
- `docs/decisions/ADR-0008-actions-cost.md`(ADR 형식), `docs/decisions/index.md`

## 작업

### 1. 오타 기준 (`scripts/ci/tiny-change.ts` 새 파일)

```ts
export interface TinyChange {
  ok: boolean;
  /** 충족이면 `파일 N개, 줄 M개`, 아니면 첫 불충족 이유(경로·줄 번호 포함, 200자 이내) */
  reason: string;
  files: number;
  lines: number;
}
export function tinyChange(o: { root: string; base: string; branch: string }): TinyChange;
```

- 계획의 수용 기준 1을 그대로 구현한다. 수치는 모듈 상수(파일 3, 줄 5, 편집 거리 10)이고 설정으로 열지 않는다.
- `o.root`의 `HEAD`와 `o.base`를 비교한다(`harnessGuard`와 같은 base). 이름 바꾸기는 옛 경로 삭제와 새 경로 추가로 본다(`--no-renames`).
- git은 수용 기준 1의 마지막 항목대로 부른다(`-c core.quotePath=false`, `-z`, `--no-color --no-ext-diff --no-textconv`).
- 파일 모드는 git의 diff 출력(`--raw`)에서 base와 head 모두 읽는다. 작업 트리의 파일은 보지 않는다.
- frontmatter·코드 블록·들여쓴 코드·제목 판단은 그 줄이 든 base와 head의 파일 전체 내용(`git show <rev>:<path>`)에서 한다.
- 던지지 않는다. 예외는 잡아 `ok: false`와 이유로 돌려준다(fail-closed).
- `scripts/lib/`에서 이 모듈을 import하지 않는다(레이어 규칙). 이 모듈은 lib과 gates의 도우미를 써도 된다.

### 2. 판정 생략 (`scripts/ci/review-plan.ts`)

- `planReview`: 확인된 revert PR이면 지금처럼 끝낸다. 그 밖에 계획이 소규모(frontmatter `size: small`)면 `tinyChange`를 부른다.
  - 위험도를 정상 계산했는지 따로 둔다: `harnessGuard`와 `assessRisk`가 모두 던지지 않고 끝났으면 정상이다. 지금 코드는 둘 다 잡아서 high로 두므로(fail-closed) high만 보고는 구분할 수 없다.
  - 충족이고 정상 계산한 `risk`가 high: `claude: false`, `codex: false`, `reasons`에 `오타 기준 충족: <reason>`을 더한다.
  - 충족이지만 위험도를 정상 계산하지 못함: 검증자는 지금과 같고(high라 두 검증자) `reasons`에 `오타 기준 충족이나 위험도를 정상 계산하지 못해 판정한다`를 더한다.
  - 충족이고 `risk`가 high가 아님: 검증자는 `reviewersFor(risk, author)`이고 `reasons`에 `오타 기준 충족이나 위험도 <risk>라 판정한다(제작자 승인 없음)`를 더한다.
  - 불충족: 검증자는 `reviewersFor(risk, author)`이고 `reasons`에 `오타 기준 불충족: <reason>`을 더한다.
  - 계획이 소규모가 아니거나 계획을 읽지 못하면 `tinyChange`를 부르지 않고 지금과 같다.
- 계획 frontmatter는 `planAuthor`와 같은 방식으로 읽는다. 둘을 한 번에 읽는 함수로 바꿔도 된다. `planAuthor`의 내보내기와 동작은 유지한다.

### 3. "해당 없음" 설명 (`scripts/ci/record.ts`, `scripts/commands/pre-review.ts`)

- 기록 job: `needed`가 false일 때의 설명을 `해당 없음(위험도·작성 도구·오타 기준으로 이 검증자는 실행하지 않는다)`로 바꾼다. 상태(success)는 그대로다.
- `pre-review`: 검증자 없이 "해당 없음"으로 끝나는 두 곳(`--reviewer`로 준 검증자를 CI가 돌리지 않을 때, 리뷰어 고르기가 아무것도 고르지 않을 때)에서 "해당 없음" 줄 뒤에 `planReview`의 `reasons`를 `이유: <reasons를 '; '로 이은 것>` 한 줄로 낸다. 종료 코드(0), 리뷰어 고르기, 판정 흐름은 바꾸지 않는다.

### 4. 열린 지적이 있을 때의 원장 확인

- 앞선 head의 판정에서 그 검증자의 열린 지적(P0·P1)이 원장에 있는 PR이 나중 head에서 판정을 생략하면(`needed=false`) `review-ledger`가 어떻게 되는지 코드로 확인한다(`recordLedger`와 원장 판정).
- 확인한 동작과 해소 방법을 절차서(아래 6)와 ADR-0009에 적는다. 동작은 바꾸지 않는다. 바꿔야 한다고 보면 발견 사항에 적는다.

### 5. 테스트 (`scripts/test/tiny-change.test.ts` 새 파일)

- 임시 git 리포에 base 커밋을 만들고, 소규모 계획 파일과 문서 수정을 담은 head 커밋을 만들어 시험한다.
- 통과 사례: 일반 문서의 한 글자 오타, 보호 문서(`docs/harness/` 아래) 오타와 그 브랜치의 변경 조각, 경계(파일 3개, 줄 5개, 편집 거리 10), 4칸 들여쓴 목록 항목의 오타, 한글 이름 파일의 오타.
- 실패 사례(이유에 그 조건이 드는지 단언): 줄 추가, 줄 삭제, 줄 6개, 편집 거리 11, 파일 4개, `.md`가 아닌 파일, 제외 경로(`docs/decisions/`, 다른 계획의 파일), `scripts/` 아래의 `.md`, 새 문서 파일, 이름 바꾸기, 실행 권한 변경, 심볼릭 링크(모드 `120000`), 끝 줄바꿈 유무 변경, `#` 제목 줄, Setext 제목의 글 줄과 밑줄 줄, frontmatter 안의 줄과 구분 줄, 울타리 코드 블록 안의 줄과 울타리 줄, 들여쓴 코드 줄, HTML 태그가 든 줄, HTML 주석이 든 줄, 인라인 코드가 바뀐 줄, 링크 대상이 바뀐 줄, 참조 정의의 대상이 바뀐 줄, URL이 바뀐 줄, 중규모 계획의 브랜치, `size: small`이지만 폴더형인 계획(`<id>/plan.md`. 면제가 없어 새 계획 파일이 걸린다. 의도한 동작이다), 계획이 없는 브랜치, 없는 base.
- 사용자 git 설정에 흔들리지 않는다: 픽스처 리포에 `diff.external`이나 `core.quotePath=true`를 설정해도 같은 결과다.
- `planReview` 통합:
  - 보호 문서 오타: `risk`가 high이고 두 검증자가 false이며 `reasons`에 `오타 기준 충족`이 든다.
  - 일반 문서 오타(위험도 low): 검증자가 `reviewersFor('low', author)`와 같고 `reasons`에 `제작자 승인 없음`이 든다.
  - 줄을 더한 보호 문서 변경: 검증자가 `reviewersFor`와 같고 `오타 기준 불충족`이 든다.
  - 보호 문서 오타지만 위험도를 정상 계산하지 못함(`harnessGuard`나 `assessRisk`가 던지는 상황. 예: 그 함수가 읽는 설정 값을 잘못 준다): 두 검증자가 true이고 `reasons`에 `정상 계산하지 못해`가 든다. `tinyChange` 자체는 충족인지 함께 단언한다(검증자가 남는 이유가 오타 기준 불충족이 아니어야 한다).
  - 확인된 revert(`revert.verified`): revert 이유가 들고 `오타 기준`은 들지 않는다.
- `recordReview({ needed: false, … })`의 설명에 `오타 기준`이 든다.
- `scripts/test/pre-review.test.ts`: "해당 없음" 두 곳 모두 "해당 없음" 줄 바로 뒤에 `이유: `로 시작하고 `planReview`의 이유가 든 줄이 나온다.
  - `--reviewer` 경로: 검증자 없이 끝나는 기존 사례(위험도 low에서 `--reviewer claude`).
  - 리뷰어 고르기 경로: 보호 문서 오타로 오타 기준을 채운 소규모 계획 PR을 `--reviewer` 없이 돌리면 종료 코드 0, 가짜 Claude·Codex 호출 0회이고, 이유 줄에 `오타 기준 충족`이 든다.

### 6. 문서

- 설계서 10.1절: 위험도별 검증 수준 표 아래에 "오타 기준" 항목을 둔다. 기준 요약, 위험도 high에서만 검증자 0명이고 제작자 승인은 그대로라는 것, main의 스크립트로 계산한다는 것을 적는다. "낮음에서도 다른 도구 검증자를 남기는 이유"에 이 예외는 제작자 승인이 있을 때만이라는 것과 ADR-0009 링크를 더한다.
- 설계서 4.3절: 소규모 계획이 오타 기준을 채우고 위험도 high면 LLM 판정을 생략한다는 한 줄.
- 아키텍처 문서의 모듈 표에 `ci/tiny-change.ts` 한 줄.
- 절차서 1절 규모 표 아래: 오타·문구 수정은 소규모 계획으로 한다. 보호 문서의 오타가 오타 기준(설계서 10.1절)을 채우면 LLM 판정 없이 제작자 승인만으로 병합된다. 기준을 넘거나 위험도 high가 아니면 지금처럼 판정한다. 첫 head부터 기준을 채워 올린다(4의 확인 결과를 함께 적는다). 오타 기준은 단일 파일 소규모 계획(`new-task --size small`)에만 맞는다(폴더형 계획은 면제가 없다).
- 절차서 5절 "push 전 사전 리뷰": `pre-review`가 "해당 없음"이라 하면 다음 줄(`이유: …`)에서 `오타 기준 충족`인지 본다.
- `docs/decisions/ADR-0009-tiny-change.md`(ADR-0008과 같은 frontmatter 형식): 맥락, 결정(제작자 2026-12-23 대화, 사전 점검 뒤 위험도 high로 한정), 기준, 줄이는 보장, 남기는 보장, 버린 대안(위험도와 관계없이 생략, 계획 파일 상한, 판정 1명 유지, 계획 파일 생략, Issue 생략, 보호 경로 제외), 열린 지적이 있을 때(4의 결과), 다시 볼 때(오타 기준으로 병합된 PR이 되돌려진 사례, 기준 밖 변경이 통과한 사례, 같은 문서를 여러 오타 PR로 나눠 고친 사례).
- `docs/decisions/index.md`에 ADR-0009 한 줄.
- 변경 조각 `docs/harness/changes/20261223-tiny-pr-s0.md`(`## CHANGELOG`, `## 설계서 변경 이력`).

## Acceptance Criteria

```bash
node --test scripts/test/tiny-change.test.ts scripts/test/ci.test.ts scripts/test/pre-review.test.ts
test -f docs/decisions/ADR-0009-tiny-change.md
grep -q 'ADR-0009-tiny-change.md' docs/decisions/index.md
awk '/^### 10\.1 /{f=1;next} /^### 10\.2 /{f=0} f' docs/harness/design.md | grep -q '오타 기준'
awk '/^### 4\.3 /{f=1;next} /^### 4\.4 /{f=0} f' docs/harness/design.md | grep -q '오타 기준'
awk '/^## 1\. /{f=1;next} /^## 2\. /{f=0} f' docs/harness/workflow.md | grep -q '오타 기준'
grep -q 'ci/tiny-change.ts' docs/harness/architecture.md
test -f docs/harness/changes/20261223-tiny-pr-s0.md
node scripts/harness.ts check
```

## 금지사항

- 워크플로 파일(`.github/workflows/`)을 고치지 마라. 이유: 비범위다. 판정 워크플로는 main의 `review-plan` 출력으로 이미 검증자를 정한다.
- 위험도 high가 아닌 PR의 검증자를 줄이지 마라. 이유: 제작자 승인이 없으면 면제한 계획 파일이 아무 검토 없이 병합된다(제작자 결정 2026-12-23).
- 기준의 수치나 경로를 `harness.config.json` 설정으로 열지 마라. 이유: 판정 생략 범위를 넓히는 설정은 검사 완화다. 상수여야 바꿀 때 코드 리뷰와 제작자 승인을 거친다.
- 오타 기준을 계산하지 못했거나 판단이 애매한 꼴을 충족으로 보지 마라. 이유: fail-closed(설계서 10.1절).
- 위험도 계산(`assessRisk`, `risk-gate`)과 원장 동작(`scripts/ci/ledger*.ts`)을 바꾸지 마라. 이유: 보호 문서의 제작자 승인과 지적 원장은 그대로 둔다. 원장은 확인만 한다.
- `scripts/commands/pre-review.ts`는 검증자 없이 끝날 때의 이유 줄 말고 고치지 마라(리뷰어 고르기 `localReviewers`, 판정 흐름, 종료 코드). 이유: Issue #321이 넣은 동작이고 같은 `planReview`를 써서 따라온다. 이 step은 이유를 보이게만 한다.
- 위험도를 정상 계산하지 못한 high에서 검증자를 줄이지 마라. 이유: `risk-gate`는 따로 계산해 낮게 나올 수 있어, 그때 제작자 승인도 검증자도 없이 병합된다(fail-closed, 계획 검증 1라운드 F1).
- 테스트를 건너뛰는 표시(`skip`, `todo`)를 쓰지 마라. 이유: R4. 심볼릭 링크 사례는 파일 시스템 링크 대신 git 색인에 모드 `120000`으로 넣어 OS와 관계없이 만든다.
