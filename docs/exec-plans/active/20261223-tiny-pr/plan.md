---
id: 20261223-tiny-pr
issue: 322 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: active # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: win-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-23T11:26:05+09:00 # new-task가 채운다
---

# 문서 오타 같은 아주 작은 변경의 PR 절차를 가볍게 한다

## 목표와 수용 기준

문서 오타 한 글자를 고쳐도 일반 작업과 같은 판정(LLM 검증자)과 전체 `test`를 거친다. 위험도 낮음이면 다른 도구 검증자 1명(`reviewersFor`)이고, 운영 단계의 보호 경로(`docs/harness/**`, `AGENTS.md` 등)면 위험도 높음이라 검증자 2명에 제작자 승인이다. 이 리포에서 실제로 있었던 오타 수정(설계서 14.3절의 쉼표, `AGENTS.md` 문구)은 대부분 보호 경로였다. 제작자가 2026-12-23 대화에서 정한 것은 다섯이다.

- 게이트가 "오타 기준"을 확인하면 LLM 판정을 생략한다(검증자 0명). 기준은 사람이 아니라 코드가 확인하고, 맞지 않으면 지금처럼 판정한다.
- 보호 경로의 문서도 대상이다. 제작자 승인(`risk-gate`)은 그대로 둔다. LLM 판정 대신 사람이 짧은 diff를 본다.
- 판정 생략은 제작자 승인이 걸리는 위험도 높음일 때만이다(계획 사전 점검 뒤 결정). 위험도 낮음·보통이면 오타 기준을 채워도 지금처럼 판정한다. 병합되는 모든 글(면제한 계획 파일 포함)을 사람이나 LLM 가운데 하나는 본다.
- 테스트가 읽지 않는 문서만 바꾼 PR은 `test`를 건너뛴다(`testInertPaths`, 보호 경로는 지금처럼 제외).
- 계획 파일·`complete-step`·Issue 접수는 그대로 둔다.

수용 기준:

1. **오타 기준**(`tinyChange`): 아래를 모두 만족할 때만 충족이다. 계산하지 못하면(git 오류, 계획을 읽지 못함) 충족하지 않은 것으로 본다(fail-closed).
   - 계획: 브랜치가 소규모 계획(frontmatter `size: small`)의 브랜치다(`parseBranch`, 계획 파일이 있다).
   - 면제 파일: 그 계획 자신의 파일(`docs/exec-plans/active/<id>.md`, `docs/exec-plans/completed/<id>.md`)과 그 PR의 변경 조각(`fragmentPathFor(브랜치)`)은 새로 더한 경우에만 아래 검사에서 뺀다.
   - 대상 파일: 면제 파일을 뺀 바뀐 파일이 1~3개다. 모두 변경 종류가 수정(`M`)이고(추가·삭제·이름 바꾸기·복사 없음, `--no-renames`), base와 head에서 일반 파일(모드 `100644`)이다.
   - 경로: 루트의 `*.md`이거나 `docs/**/*.md`다. 다음은 뺀다: `docs/decisions/**`(결정 기록), `docs/exec-plans/**`(계획), `docs/references/**`(외부 원문), `docs/generated/**`(생성 파일), `docs/harness/changes/**`(변경 조각). `scripts/`·`.claude/`·`.agents/`·`.github/` 등의 `.md`(프롬프트·스킬)는 경로 조건에서 빠진다.
   - 줄: 바뀐 줄은 모두 있던 줄을 고친 것이다. diff 덩어리(`--unified=0`의 hunk)마다 지운 줄 수와 더한 줄 수가 같고 차례대로 짝짓는다. 바뀐 줄(짝)의 합이 5개 이하이고, 짝마다 편집 거리(유니코드 코드 포인트 단위 Levenshtein)가 10 이하다. 파일 끝 줄바꿈의 유무가 바뀌면(`\ No newline at end of file`) 불충족이다.
   - 형식: 짝지은 줄이 base와 head 모두에서 아래가 아니다. frontmatter 안(구분 줄 `---` 포함), 울타리 코드 블록(` ``` `·`~~~`) 안(울타리 줄 포함), 들여쓴 코드(4칸 이상 공백이나 탭으로 시작하고 목록 표시 `-`·`*`·`+`·`1.`로 이어지지 않는 줄), 제목 줄(`#`로 시작하는 줄, Setext 제목의 글 줄과 `=`·`-` 밑줄 줄), HTML이 든 줄(`<` 뒤에 영문자·`/`·`!`가 오는 줄. 태그와 주석).
   - 형식(계속): 두 줄에서 다음의 차례가 같다: 인라인 코드(`` `…` ``), 링크·이미지 대상(`](…)`), 참조 정의(`[x]: …`)의 대상, 맨 URL(`http://`·`https://`로 시작하는 낱말).
   - git은 사용자 설정의 영향을 받지 않게 부른다: `-c core.quotePath=false`, 경로는 `-z`로 받고, diff는 `--no-color --no-ext-diff --no-textconv`다.
2. **판정 생략**: `planReview`가 정상 계산한 위험도가 high이고 오타 기준을 충족하면 `claude: false`, `codex: false`이고 `reasons`에 `오타 기준 충족: 파일 N개, 줄 M개`를 더한다.
   - 정상 계산: `harnessGuard`와 `assessRisk`가 모두 던지지 않고 끝났다. 어느 하나라도 던져 fail-closed로 high가 됐으면 오타 기준을 채워도 검증자는 지금과 같고(두 검증자), `reasons`에 `오타 기준 충족이나 위험도를 정상 계산하지 못해 판정한다`를 더한다. `risk-gate`는 gates 워크플로에서 따로 계산하므로, 판정 job에서만 계산이 실패하면 위험도가 낮게 나와 제작자 승인이 걸리지 않을 수 있다. 그때 검증자까지 빠지면 아무도 보지 않는다.
   - 위험도 계산은 그대로 한다. high이면 `risk-gate`가 같은 계산으로 제작자 head 승인을 요구한다(`planReview`는 `gates`와 같은 위험도를 낸다).
   - 오타 기준을 충족해도 위험도가 high가 아니면 검증자는 지금과 같고, `reasons`에 `오타 기준 충족이나 위험도 <risk>라 판정한다(제작자 승인 없음)`를 더한다.
   - 충족하지 않으면 검증자는 지금과 같고, `reasons`에 `오타 기준 불충족: <첫 이유>`를 더한다(소규모 계획일 때만. plan job 로그에 보인다).
   - 확인된 revert PR이 먼저다(지금과 같다).
   - 기록 job의 "해당 없음" 설명에 오타 기준도 이유로 적는다(`recordReview`).
   - 판정 워크플로는 main의 스크립트·설정으로 `review-plan`을 돌리므로(`--config-root ../base`) PR이 자기 기준을 바꿔 판정을 피할 수 없다. 워크플로는 바꾸지 않는다.
   - `pre-review`는 같은 `planReview`를 쓰므로 기준을 채우면 고를 검증자가 없어 "해당 없음"(종료 코드 0)이다. 지금의 "해당 없음" 줄은 위험도나 리뷰어 고르기 이유만 말하므로, 검증자 없이 끝날 때 `planReview`의 `reasons`를 한 줄 더 낸다(`pre-review.ts`). 리뷰어 고르기(`localReviewers`)와 판정 흐름은 바꾸지 않는다.
   - 앞선 head의 판정에서 열린 지적(원장)이 있는 PR이 나중 head에서 판정을 생략하게 되면 원장이 어떻게 되는지 step0에서 확인해 절차서와 ADR에 적는다.
3. **test 건너뛰기**: 테스트가 읽지 않는 문서 경로를 `testInertPaths`에 더한다. 루트 `README.md`를 더하고, 다른 후보(`docs/references/**`, `docs/generated/**`)는 아래 검사를 통과할 때만 더한다.
   - 테스트가 읽는 문서는 넣지 않는다. 기존 `lab/` 훑기 테스트(Issue #225)를 넓혀, 이 리포 설정에서 아래가 하나라도 어긋나면 실패한다.
   - `scripts/test/`의 테스트가 따옴표 안에 적은 리포의 `lab/`·`docs/` 파일은 건너뛰기 대상이 아니다. 픽스처가 만드는 빈 자리 표시 파일(`.gitkeep`)은 훑기에서 뺀다.
   - 건너뛰기 대상인 리포 파일 가운데 `lab/` 밖의 것은 `adopt` manifest의 분류(`classify`)가 `skip`이다(대상 리포로 복사·병합·생성되는 템플릿 파일은 `adopt` 테스트가 읽는다).
   - 테스트가 `HARNESS_ROOT`의 루트 `README.md`를 읽지 않는다. 따옴표 안의 `README.md`와 `HARNESS_ROOT`를 함께 쓰는 테스트 파일은 이유를 적은 허용 목록에 있어야 한다.
   - 같은 테스트 파일에 이 리포 설정으로 `README.md`가 건너뛰기 대상이라는 단언을 둔다. `check`의 `test-effect`는 추가·수정한 테스트 파일이 merge-base에서 실패하기를 요구한다. 위 훑기 단언은 지금 설정에서도 통과하므로, 설정을 바꾸기 전에 실패하는 단언이 함께 있어야 한다.
4. **문서**: 설계서(4.3절, 6절의 건너뛰기 목록, 10.1절의 위험도별 검증 수준 표와 "낮음에서도 다른 도구 검증자를 남기는 이유"), 하네스 아키텍처 문서의 모듈 표, 절차서 1절의 규모 표, 새 ADR-0009(줄이는 보장·남기는 보장·버린 대안·다시 볼 때), ADR 색인, step마다 변경 조각.
   - 줄이는 보장: 위험도 높음에서 오타 기준을 채운 변경의 LLM 판정(다른 모델의 시각, 검증자 의견으로 위험도를 올리는 길). 그 경우 한두 글자로 뜻이 뒤집히는 수정(예: "한다"→"하지 않는다")과 면제 파일(계획 파일·변경 조각)은 제작자만 본다. 테스트가 읽지 않는 문서만 바꾼 PR은 PR에서 `test`를 돌리지 않는다.
   - 남기는 보장: 병합되는 모든 글을 사람(제작자 승인)이나 LLM 가운데 하나는 본다. `check`의 나머지 하위 검사(fmt, lint, doc-lint, bypass-scan, secret-scan), `gates`(revert-check, plan-gate, harness-guard, risk-gate, deps-guard), 보호 경로의 제작자 승인과 자체 테스트(`selftest`), main의 전체 `test`.

## 범위 / 비범위

- 범위: 오타 기준 계산, 판정 생략과 그 문서(step0). 테스트가 읽지 않는 문서의 `test` 건너뛰기와 그 문서(step1).
- 비범위
  - 계획 파일·`complete-step`·Issue 접수를 줄이는 일. 제작자가 고르지 않았다.
  - 워크플로 파일(`.github/workflows/`) 변경과 판정 워크플로 job 수 자체를 줄이는 일(ADR-0008 B3).
  - 보호 경로를 바꾼 PR의 자체 테스트(`selftest`) 생략.
  - `pre-review.ts`의 리뷰어 고르기와 판정 흐름 변경. Issue #321(PR #323, #326 병합)이 넣었고 같은 `planReview`를 써서 따라온다. 이 계획은 검증자 없이 끝날 때 `reasons`를 내는 출력만 고친다.
  - 중·대 규모 계획의 step PR. 오타 기준은 소규모 계획에만 쓴다.

## 관련 파일·문서

- `scripts/ci/tiny-change.ts`
- `scripts/ci/review-plan.ts`
- `scripts/ci/record.ts`
- `scripts/test/tiny-change.test.ts`
- `harness.config.json`(`testInertPaths`만)
- `scripts/test/check-skip.test.ts`
- `scripts/commands/pre-review.ts`(검증자 없이 끝날 때의 출력만)
- `scripts/test/pre-review.test.ts`
- `docs/harness/design.md`
- `docs/harness/workflow.md`
- `docs/harness/architecture.md`
- `docs/decisions/ADR-0009-tiny-change.md`
- `docs/decisions/index.md`
- `docs/harness/changes/20261223-tiny-pr-s0.md`
- `docs/harness/changes/20261223-tiny-pr-s1.md`
- 읽기만: `scripts/gates/risk-gate.ts`, `scripts/gates/harness-guard.ts`, `scripts/gates/plan-gate.ts`, `scripts/commands/check.ts`, `scripts/gates/test-effect.ts`, `scripts/harness.ts`, `scripts/lib/plan.ts`, `scripts/lib/plan-read.ts`, `scripts/lib/changes.ts`, `scripts/ci/ledger.ts`, `scripts/ci/ledger-store.ts`, `scripts/adopt/manifest.ts`, `scripts/test/adopt.test.ts`, `scripts/test/ci.test.ts`, `scripts/test/helpers.ts`, `.github/workflows/judge-claude.yml`, `.github/workflows/judge-codex.yml`, `docs/decisions/ADR-0008-actions-cost.md`

## step 목록

- step0 tiny-judge: 오타 기준(`tinyChange`)을 계산해 기준을 채운 위험도 높음의 소규모 문서 PR은 LLM 판정을 생략한다. 설계서 10.1·4.3절, 절차서, 아키텍처 문서, ADR-0009
- step1 docs-inert: 테스트가 읽지 않는 문서를 `testInertPaths`에 더하고 훑기 테스트를 넓힌다. 설계서 6절

## 진행 로그

- 2026-12-23 접수: 제작자가 2026-12-21 대화에서 지시해 봇이 등록한 Issue #322다. 같은 PC의 다른 세션이 #321 step0(PR #323)을 진행하는 동안 병행했다.
  - 조사(읽기 전용): 위험도 낮음·소규모 문서 PR은 head 하나에 job 약 10개(`check` 1, `gates` 2, `judge-claude` 2, `judge-codex` 5)가 돈다(워크플로 조건으로 센 값). 필수 체크 9개. 판정 워크플로는 `check` 성공 뒤에 시작한다. 검증자를 0명으로 하는 길은 확인된 revert PR뿐이다(`planReview`). 기록 job은 `needed=false`면 `review/*`를 "해당 없음"(success)으로 쓴다. `pr-size`는 `.md`·`docs/**`를 세지 않는다.
  - 제작자 결정(2026-12-23 대화): LLM 판정은 "판정 생략 + 오타 기준", 더 줄일 절차는 "문서 PR의 test 건너뛰기"만, 대상 경로는 "보호 문서 포함, 승인 유지".
- 2026-12-23 계획 head(`f054beb`)의 사전 리뷰: main의 `pre-review`가 판정하지 않았다(종료 코드 2, 이 PC의 `CODEX_HOME`에 전역 지침 파일). 대신 맥락 없는 서브에이전트로 CI 계획 검증 프롬프트(`prompt.md`, `prompt-plan.md`) 기준의 참고 점검을 받았다(병합 판단에 쓰지 않는다). P1 2, P2 3, P3 3. 모두 받아들였다.
  - P1: 위험도 낮음이면 제작자 승인이 없어, 검증자 0명이면 면제한 계획 파일이 사람·LLM 검토 없이 병합된다 → 제작자에게 물어 "제작자 승인이 있을 때만 생략"으로 정했다(의사결정 로그).
  - P1: step1의 훑기 기준("`classify`가 분류하지 않는다")은 `adopt` 테스트가 모든 템플릿 파일의 분류를 요구해 지금 리포에서 바로 실패하고, 픽스처의 `.gitkeep`도 걸린다 → 기준을 "`lab/` 밖의 건너뛰기 대상은 `skip` 분류"로 고치고 `.gitkeep`을 뺐다.
  - P2: 새 모듈을 `scripts/ci/`에 두고 아키텍처 문서를 범위에 넣었다. 형식 기준의 빈칸(구분 줄, 들여쓴 코드, Setext 제목, HTML, 끝 줄바꿈, git 설정)을 채웠다. 앞선 판정의 열린 지적이 있을 때의 원장 동작을 step0에서 확인하게 했다.
  - P3: 설계서 4.3절의 AC를 더했고, 할 일이 없는 기술 부채 표를 범위에서 뺐다. 같은 문서를 여러 오타 PR로 나누는 우회를 ADR의 "다시 볼 때"에 넣게 했다. pre-review 출력의 "해당 없음" 문구는 절차서에서 안내한다.
- 2026-12-23 고친 계획 head(`32f60be`)의 사전 리뷰: PR #323 병합으로 main의 `pre-review`에 Claude 판정이 들어와 `--reviewer claude`로 받았다(사전 측정 8개 기대대로). 승인, 차단 지적 없음, P2 2. 둘 다 받아들였다.
  - 루트 `README.md` 읽기 검사가 한 줄 일치뿐이라 약하다 → 파일 단위로 보고, 따옴표 안의 `README.md`와 `HARNESS_ROOT`를 함께 쓰는 파일은 이유를 적은 허용 목록에 있어야 하게 했다(step1).
  - `size: small`이어도 폴더형 계획은 면제가 없어 오타 기준을 채우지 못한다 → 의도한 동작으로 step0의 실패 사례와 절차서 안내에 넣었다.
  - 사전 리뷰 1회: 차단 지적 0개 고침(Claude. Codex는 전역 지침 파일로 판정하지 않음).
- 2026-12-23 계획 검증 1라운드(head `10ab5d3`, PR #325): `review/claude` 승인, `review/codex` 수정 요청(P1 3개, F1~F3). 이 계획을 쓴 세션이 그 뒤 멈췄다.
- 2026-12-23 이어받음: 제작자가 같은 날 대화에서 다른 세션(같은 작업자 `win-session`)에게 이어받기를 맡겼다. `origin/main`(`a3bfeb8`, #321 step1 병합)을 병합했다(충돌 없음). F1~F3을 모두 받아들였다.
  - F1: `planReview`는 `harnessGuard`나 `assessRisk`가 던져도 high를 낸다. high와 오타 기준만으로 검증자를 끄면, 판정 job에서만 계산이 실패하고 gates의 `risk-gate`는 낮게 계산한 경우 제작자 승인도 검증자도 없다 → 정상 계산한 high에서만 생략하고, 계산 실패의 high는 두 검증자를 남긴다(수용 기준 2, step0 작업 2·5·금지사항).
  - F2: step1의 훑기 단언은 지금 설정에서도 통과해 `test-effect`가 `check-skip.test.ts`를 `ineffective`로 본다 → 이 리포 설정으로 `README.md`가 건너뛰기 대상이라는 단언을 같은 파일에 둔다(설정 전 실패, 수용 기준 3, step1 작업 1).
  - F3: `pre-review`는 검증자가 없으면 위험도나 리뷰어 고르기 이유만 내고 끝나 `reasons`가 보이지 않는다 → 검증자 없이 끝날 때 `reasons`를 한 줄 더 내게 `pre-review.ts`를 범위에 넣었다(의사결정 로그). 작업 4의 "절차서(아래 5)"는 문서 항목 번호인 6으로 고쳤다.
  - 사전 리뷰 2회(`831c639`, Claude, main 진입점 `--reviewer claude`): 승인, P2 1개·P3 1개. 둘 다 받아들였다. P2: 이유 줄 테스트가 `--reviewer` 없는 리뷰어 고르기 경로(오타 기준 PR이 실제로 지나는 곳)를 덮지 않는다 → step0 작업 5에 그 사례를 더했다. P3: `README.md` 허용 목록 후보에 `check-skip.test.ts` 자신이 빠졌다 → step1 작업 1에 더했다.
  - 사전 리뷰 3회(`1dd8f9c`, Codex 참고 판정. main의 Codex 경로는 이 PC의 `CODEX_HOME` 전역 지침 파일로 판정하지 않아, 같은 판정 폴더·프롬프트·설정으로 직접 불렀다): 승인, 새 지적 없음, F1~F3 해소 확인. 사전 리뷰 3회: 차단 지적 0개 고침(비차단 2개 고침). G1 1라운드의 F1~F3은 위에서 고쳤다.
- 2026-12-23 계획 검증 2라운드(head `1b130a8`): `review/claude`·`review/codex` 승인(원장 `계획 검증(G1): 해시 2ea6e70eda7b · 승인: claude, codex`).
- 2026-12-24 step0 구현: `tinyChange`(`scripts/ci/tiny-change.ts`), `planReview`의 오타 기준 분기(정상 계산 여부를 따로 둔다), 기록 job의 "해당 없음" 설명, `pre-review`의 이유 줄, 문서(설계서 4.3·10.1절, 아키텍처 문서, 절차서 1·5절, ADR-0009, 색인, 변경 조각).
  - 테스트를 먼저 썼다. `tiny-change.test.ts`는 모듈이 없어 실패하고, `pre-review.test.ts`의 두 사례는 이유 줄이 없어 실패하는 것을 확인한 뒤 구현했다. 불충족 사례가 모두 의도한 이유로 실패하는지 이유를 찍어 확인했다.
  - 작업 4(원장): `needed=false`면 `recordReview`는 "해당 없음"(success)으로 끝나지만, 기록 job은 PR 번호가 있으면 `recordLedger`를 판정 없이 부른다. 원장의 열린 P0·P1은 그대로라 `review-ledger`가 실패한다(판정 생략이 열린 지적을 덮지 않는다). 푸는 길은 제작자 승인 댓글(다음 판정 실행의 기록 job이 반영)이나 기준을 넘는 변경의 재판정이다. 절차서 1절과 ADR-0009에 적었다. 동작은 바꾸지 않았다.
  - 변이 확인: 정상 계산 여부를 늘 참으로 바꾼 변이가 살아남았다(`assessRisk`가 던지는 경우만 덮었다). `harnessGuard`만 던지는 경우(설정 `ci: null`)를 테스트에 더해 잡았다.
  - 다시 읽다가 고친 빈틈(고치기 전에는 충족으로 새어 나갔다): CRLF로 저장된 문서의 frontmatter, 겹 백틱 코드 스팬, 괄호가 든 링크 대상.
  - 사전 리뷰 1회(`dec8ce3`, Claude, main 진입점 `--reviewer claude`): 승인, 차단 지적 없음, P2 2개. 둘 다 받아들였다. `diff.interHunkContext` 설정이 덩어리를 합쳐 줄 옮기기를 줄 수정으로 짝짓는다 → `--inter-hunk-context=0`을 주고 덩어리 안의 문맥 줄은 불충족으로 본다. 참조식 링크의 레이블·`www.` 자동 링크·대문자 스킴이 바뀌어도 지난다 → 비교에 넣었다(수용 기준 1의 목록보다 엄격한 쪽이다).
  - 사전 리뷰 2회(`2d31001`, Codex 참고 판정. main의 Codex 경로는 이 PC의 `CODEX_HOME` 전역 지침 파일로 판정하지 않아 같은 판정 폴더·프롬프트·설정으로 직접 불렀다): 수정 요청, P1 2개·P2 1개, F1~F3 해소 확인. 모두 받아들였다. P1: 인용문·목록 안의 울타리와 여러 줄 Setext 제목을 본문으로 본다 → 형식 판정을 여러 줄 영역(울타리는 인용문·목록 표시 뒤에서도 넉넉하게 열고 엄격하게 닫는다, 여러 줄 HTML 주석, 원문 HTML 블록), 줄 단위, 문단 단위(Setext 밑줄·인용문·HTML이 든 문단 전체)로 다시 짰다. P1: 이스케이프한 `\)` 뒤의 링크 대상 변경을 놓친다 → 이스케이프를 괄호로 세지 않는다. P2: 절차서가 `오타 기준 충족` 부분 문자열로 안내한다 → `오타 기준 충족: 파일 N개, 줄 M개`로 고치고 `오타 기준 충족이나 …`와 구분했다.
  - 문단 단위로 바꾸자 인라인 코드 안의 자리 표시(`<N>`)가 목록 전체를 HTML로 빼서, 이 리포 절차서의 140줄이 빠졌다. 코드 스팬을 지운 뒤 HTML을 찾게 고쳤다(이스케이프한 백틱이 있으면 지우지 않는다). 고친 뒤 절차서는 HTML로 빠지는 줄이 없고 설계서는 22줄이다.
  - 사전 리뷰 3회(`30a799c`, `origin/main`(#327 병합)을 병합한 head, Codex 참고 판정): 수정 요청, P1 2개, F1~F3 해소 확인. 둘 다 받아들였다. P1: 여러 줄에 걸친 인라인 코드의 변경을 놓친다. P1: 참조 정의의 다음 줄에 있는 대상의 변경을 놓친다 → 같은 뿌리(줄만 보고 판정할 수 없는 인라인 구조)라 다른 줄에서 닫히는 링크 괄호와 여러 줄 레이블까지 묶어, 그런 구조가 든 문단은 전체를 뺀다(짝 없는 백틱, 참조 정의 표시, 수가 맞지 않는 대괄호, 닫히지 않은 링크 괄호). 고친 뒤에도 이 리포 문서에서 새로 빠지는 줄은 없다. 사전 리뷰 3회: 차단 지적 5개 고침(Claude 1회 비차단 2개, Codex 2회 차단 2개·비차단 1개, Codex 3회 차단 2개). 3회 뒤의 수정은 사전 리뷰를 받지 않았고 CI 판정에서 본다.
- 2026-12-24 step0 1라운드(head `3efbe15`, PR #325): `review/claude` 승인(지적 없음), `review/codex` 수정 요청(P1 2개, F4·F5, 재현 job이 둘 다 재현). 둘 다 받아들였다. step을 되돌려(`reopenStep`) 고쳤다.
  - F4: 일반 울타리 안의 ` > ``` ` 줄을 닫는 울타리로 본다 → 여는 울타리와 인용문 깊이가 같은 꼴로만 닫는다.
  - F5: 공백 뒤에 탭이 오는 들여쓰기 코드를 본문으로 본다 → 들여쓰기를 탭 정지점(4열 단위)으로 센다.
  - 테스트를 먼저 써서 고치기 전에 충족으로 새는 것을 확인했고, 고친 뒤 두 수정을 하나씩 끈 변이를 테스트가 단언 실패로 잡는 것을 확인했다.
  - 사전 리뷰 1회(`974bdb4`, Codex 참고 판정): 수정 요청, P1 1개, F1~F5 해소 확인. 받아들였다. F5의 탭 정지점 계산 때문에 공백 하나로 연 최상위 울타리가 ` \t``` `(4열, 코드 내용) 줄로 닫혔다(닫는 한도가 여는 들여쓰기 + 3) → 닫는 한도를 max(3, 여는 들여쓰기)로 바꿨다. 진짜 울타리의 여는 줄은 컨테이너 내용 열 + 3 안에 있어 이 한도는 실제보다 더 닫지 않는다. 처음에는 컨테이너 내용 열(목록 표시 + 1)로 잡았으나 목록 항목 아래에 따로 들여쓴 울타리가 닫히지 않아 절차서의 23줄이 더 빠져서 바꿨다.
  - 사전 리뷰 2회(`728cd6d`, Codex 참고 판정): 수정 요청, P1 1개, F1~F5 해소 확인. ` - ``` `로 연 목록 안 울타리의 유효한 닫는 줄(4칸)을 놓치면, 다음 블록의 여는 줄을 닫는 줄로 써서 그 블록의 코드 변경이 통과한다(덜 닫아도 뒤 블록의 짝이 뒤집힌다). 해석의 빈틈이 이어져 제작자에게 물었고, 바뀐 글자 조건(한글만)을 더하기로 했다(의사결정 로그). 이 사례는 영문 명령의 변경이라 글자 조건에서 막히고, 회귀 테스트로 남겼다. 글자 조건을 끈 변이를 테스트가 잡는 것을 확인했다.
- 2026-12-24T14:05:49+09:00 step0 재작업: CI 판정(review/codex) P1 2개(F4, F5) 대응

## 의사결정 로그

- 결정: 오타 기준을 채우고 위험도가 high일 때만 검증자를 0명으로 한다(2026-12-23, 제작자 결정. 처음에는 위험도와 관계없이 0명이었다). / 이유: 위험도 high면 `risk-gate`가 제작자 head 승인을 요구해 사람이 짧은 diff와 면제 파일을 본다. 위험도 낮음·보통에는 제작자 승인이 없어, 0명이면 면제한 계획 파일(완료 뒤 에이전트가 읽는 "발견 사항" 포함)이 아무 검토 없이 병합된다(계획 사전 점검의 P1). 이 리포의 실제 오타 수정은 대부분 보호 문서라 절감은 거의 그대로다. / 버린 대안: 위험도와 관계없이 0명(구멍이 남는다), 계획 파일에 기계 상한을 둔다(코드가 늘고 상한 안의 자유 글은 여전히 무검토다), 판정 1명 유지(설계서 10.1절 원칙은 지키지만 줄어드는 것이 절차뿐이다).
- 결정: 기준의 수치는 파일 3개, 줄 5개, 줄마다 편집 거리 10이다. / 이유: 오타·띄어쓰기·조사 수정은 줄마다 1~4자다. 새 문장이나 지시문을 넣으려면 10자를 넘거나 줄을 더해야 한다. 수치는 상수로 두고 설정으로 열지 않는다(검사 완화 설정이 늘지 않게). / 버린 대안: 줄 수만 본다(한 줄을 통째로 바꿔도 통과한다).
- 결정: 오타 기준은 소규모 계획에만 쓰고, 그 계획 파일과 그 PR의 변경 조각은 새로 더한 경우에만 면제한다. / 이유: 계획 파일은 제작자가 고르지 않아 남는다. 보호 문서를 고치면 `harness-guard`가 변경 조각을 요구한다. 판정을 생략하는 경우(위험도 high)에는 제작자가 면제 파일까지 본다. / 버린 대안: 면제 파일도 줄 기준을 적용한다(새 파일이라 늘 실패한다).
- 결정: 제목 줄과 frontmatter·코드 블록·들여쓴 코드 안의 줄, HTML이 든 줄, 인라인 코드·링크 대상·URL이 바뀌는 줄은 기준에서 뺀다. / 이유: 제목은 앵커를 바꿔 링크를 깨고, frontmatter는 doc-lint의 `related_code`를 바꾸고, 코드·명령·링크 대상·HTML 속성은 동작을 바꾼다(Issue의 후보 기준). HTML 주석은 화면에 보이지 않는 글이다. 판단이 애매한 꼴은 불충족 쪽으로 둔다. / 버린 대안: 제목 줄은 허용하고 doc-lint의 링크 검사에 맡긴다(앵커 검사 범위를 확인하지 않았다).
- 결정: 오타 기준 모듈은 `scripts/ci/tiny-change.ts`에 둔다. / 이유: `planReview`(ci)만 쓰고, 바뀐 파일 목록 등 gates의 도우미를 재사용할 수 있다. lib에 두면 lib→gates 역의존이 생긴다(아키텍처 문서의 레이어 규칙).
- 결정: 기록 job의 "해당 없음" 설명은 이유 목록에 오타 기준을 더하는 문구로만 바꾼다. / 이유: 오타 기준인지 따로 알리려면 판정 워크플로에 출력을 더해야 한다. plan job 로그의 `reasons`에 이유가 남는다. / 버린 대안: 워크플로에 `tiny` 출력을 더한다(워크플로 변경은 비범위).
- 결정: `test` 건너뛰기에 더하는 문서는 테스트가 읽지 않는 것만이다(2026-12-23). / 이유: 이 리포는 테스트가 실제 문서를 읽는다. `docs/index.md`(`adopt-docs.test.ts`), `docs/QUALITY_SCORE.md`·`docs/exec-plans/tech-debt-tracker.md`(`metrics-local.test.ts`), `adopt`가 복사·생성하는 `docs/decisions/**`·`docs/product/**`·`docs/index.md`가 그렇다. 남는 후보가 루트 `README.md`, `docs/references/**`, `docs/generated/**`(셋 다 `adopt` 분류가 `skip`)라 이 리포에서의 효과는 작다. 대상 리포는 `testInertPaths`를 자기 설정으로 둔다. / 버린 대안: `docs/**`를 통째로 넣는다(테스트가 읽는 문서의 변경을 PR에서 못 잡는다, R4).
- 결정: 판정 생략은 정상 계산한 위험도 high에서만 한다(2026-12-23, 계획 검증 1라운드 F1). / 이유: `planReview`의 high에는 fail-closed의 high가 섞인다. gates의 `risk-gate`는 따로 계산하므로 두 계산이 엇갈리면 "제작자 승인이 있을 때만 생략"이라는 위 결정이 깨진다. / 버린 대안: `risk-gate`의 결과를 판정 job에 넘긴다(워크플로 변경, 비범위).
- 결정: `pre-review`는 검증자 없이 끝날 때 `planReview`의 `reasons`를 한 줄 더 낸다(2026-12-23, F3). / 이유: 처음 계획은 Issue #321이 `pre-review.ts`를 고치는 중이라 손대지 않았다. #321이 병합돼(PR #323, #326) 그 이유가 없어졌다. 오타 기준으로 판정을 생략하는지 push 전에 알 수 있어야 사전 리뷰가 쓸모 있다. 고치는 곳은 "해당 없음" 두 곳의 출력 한 줄이다. / 버린 대안: 절차서에서 CI plan job 로그(`review-plan`)를 보라고 안내한다(F3의 제안. push한 뒤에야 볼 수 있다).
- 결정: 오타 기준에 바뀐 글자 조건(한글과 한글 옆의 띄어쓰기·문장 부호만)을 더한다(2026-12-24, 제작자 결정). / 이유: 손으로 쓴 Markdown 해석에서 판정마다 새 빈틈이 나왔고 고칠 때마다 다른 짝이 어긋났다. 코드·명령·링크·숫자는 영문·숫자·기호라 이 조건에서 막혀, 해석 오류의 영향이 이미 받아들인 한글 글 수정의 위험에 그친다. 형식 판정은 겹 방어로 남긴다. 수용 기준 1보다 좁히는 쪽이라 계획 핵심 섹션은 바꾸지 않았다. / 버린 대안: 애매한 해석을 모두 따라가게 해석을 더 정교하게(코드가 늘고 빈틈이 이어질 수 있다), 단순한 문서만 대상(설계서·절차서가 빠져 효과가 거의 없다), 지금 상태로 올려 남은 지적은 제작자 승인으로 받아들임.

## 발견 사항

## 열린 질문

- 없음

## 검증 방법과 결과

- step0 AC: `tinyChange` 단위 테스트(기준마다 통과·실패 사례), `planReview` 통합 테스트(보호 문서 오타 → 위험도 high·검증자 0명, 일반 문서 오타 → 위험도 low·검증자 1명, 기준 불충족 → 지금과 같음, 위험도 계산 실패 → 두 검증자, revert 우선), `pre-review`의 "해당 없음" 이유 줄, 문서 줄, `check`.
- step1 AC: 훑기 테스트(테스트가 읽는 문서가 건너뛰기 대상이 아님, 설정 전에는 실패하는 `README.md` 단언), 설정에 `README.md`, 설계서 6절 줄, `check`(`test-effect` 포함).

## 다음 할 일

- step0: 사전 리뷰 → `check` → `complete-step` → push → CI.
- step0 병합 뒤 step1(`new-task --plan 20261223-tiny-pr --step 1`).
