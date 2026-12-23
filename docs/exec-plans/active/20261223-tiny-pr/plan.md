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

문서 오타 한 글자를 고쳐도 일반 작업과 같은 판정(LLM 검증자)과 전체 `test`를 거친다. 위험도 낮음이면 다른 도구 검증자 1명(`reviewersFor`)이고, 운영 단계의 보호 경로(`docs/harness/**`, `AGENTS.md` 등)면 위험도 높음이라 검증자 2명에 제작자 승인이다. 이 리포에서 실제로 있었던 오타 수정(설계서 14.3절의 쉼표, `AGENTS.md` 문구)은 대부분 보호 경로였다. 제작자가 2026-12-23 대화에서 정한 것은 넷이다.

- 게이트가 "오타 기준"을 확인하면 LLM 판정을 생략한다(검증자 0명). 기준은 사람이 아니라 코드가 확인하고, 맞지 않으면 지금처럼 판정한다.
- 보호 경로의 문서도 대상이다. 제작자 승인(`risk-gate`)은 그대로 둔다. LLM 판정 대신 사람이 짧은 diff를 본다.
- 테스트가 읽지 않는 문서만 바꾼 PR은 `test`를 건너뛴다(`testInertPaths`, 보호 경로는 지금처럼 제외).
- 계획 파일·`complete-step`·Issue 접수는 그대로 둔다.

수용 기준:

1. **오타 기준**(`tinyChange`): 아래를 모두 만족할 때만 충족이다. 계산하지 못하면(git 오류, 계획을 읽지 못함) 충족하지 않은 것으로 본다(fail-closed).
   - 계획: 브랜치가 소규모 계획(frontmatter `size: small`)의 브랜치다(`parseBranch`, 계획 파일이 있다).
   - 면제 파일: 그 계획 자신의 파일(`docs/exec-plans/active/<id>.md`, `docs/exec-plans/completed/<id>.md`)과 그 PR의 변경 조각(`fragmentPathFor(브랜치)`)은 새로 더한 경우에만 아래 검사에서 뺀다.
   - 대상 파일: 면제 파일을 뺀 바뀐 파일이 1~3개다. 모두 변경 종류가 수정(`M`)이고(추가·삭제·이름 바꾸기·복사 없음, `--no-renames`), base와 head에서 일반 파일(모드 `100644`)이다.
   - 경로: 루트의 `*.md`이거나 `docs/**/*.md`다. 다음은 뺀다: `docs/decisions/**`(결정 기록), `docs/exec-plans/**`(계획), `docs/references/**`(외부 원문), `docs/generated/**`(생성 파일), `docs/harness/changes/**`(변경 조각). `scripts/`·`.claude/`·`.agents/`·`.github/` 등의 `.md`(프롬프트·스킬)는 경로 조건에서 빠진다.
   - 줄: 바뀐 줄은 모두 있던 줄을 고친 것이다. diff 덩어리(`--unified=0`의 hunk)마다 지운 줄 수와 더한 줄 수가 같고 차례대로 짝짓는다. 바뀐 줄(짝)의 합이 5개 이하이고, 짝마다 편집 거리(유니코드 코드 포인트 단위 Levenshtein)가 10 이하다.
   - 형식: 짝지은 줄이 base와 head 모두에서 frontmatter 안, 울타리 코드 블록(` ``` `·`~~~`) 안, 제목 줄(`#`로 시작)이 아니다. 두 줄에서 다음의 차례가 같다: 인라인 코드(`` `…` ``), 링크·이미지 대상(`](…)`), 참조 정의(`[x]: …`)의 대상, 자동 링크(`<…>`), 맨 URL(`http://`·`https://`로 시작하는 낱말).
2. **판정 생략**: `planReview`가 오타 기준을 충족하면 `claude: false`, `codex: false`이고 `reasons`에 `오타 기준 충족: 파일 N개, 줄 M개`를 더한다.
   - 위험도 계산은 그대로 한다. 보호 경로면 high이고 `risk-gate`가 제작자 head 승인을 요구한다.
   - 충족하지 않으면 검증자는 지금과 같고, `reasons`에 `오타 기준 불충족: <첫 이유>`를 더한다(소규모 계획일 때만. plan job 로그에 보인다).
   - 확인된 revert PR이 먼저다(지금과 같다).
   - 기록 job의 "해당 없음" 설명에 오타 기준도 이유로 적는다(`recordReview`).
   - 판정 워크플로는 main의 스크립트·설정으로 `review-plan`을 돌리므로(`--config-root ../base`) PR이 자기 기준을 바꿔 판정을 피할 수 없다. 워크플로는 바꾸지 않는다.
   - `pre-review`는 같은 `planReview`를 쓰므로 기준을 채우면 "해당 없음"(종료 코드 0)이다. `pre-review.ts`는 고치지 않는다.
3. **test 건너뛰기**: 테스트가 읽지 않는 문서 경로를 `testInertPaths`에 더한다. 루트 `README.md`를 더하고, 다른 후보(`docs/references/**`, `docs/generated/**`)는 아래 검사를 통과할 때만 더한다.
   - 테스트가 읽는 문서는 넣지 않는다: `scripts/test/`의 테스트가 따옴표 안에 적은 리포의 `docs/` 파일, `adopt` manifest(`scripts/adopt/manifest.ts`의 `classify`)가 분류하는 경로, 테스트가 `HARNESS_ROOT`의 그 파일을 읽는 경로.
   - 기존 `lab/` 훑기 테스트(Issue #225)를 넓혀, 위 셋 가운데 하나라도 건너뛰기 대상이면 실패한다.
4. **문서**: 설계서(4.3절, 6절의 건너뛰기 목록, 10.1절의 위험도별 검증 수준 표와 "낮음에서도 다른 도구 검증자를 남기는 이유"), 절차서 1절의 규모 표, 새 ADR-0009(줄이는 보장·남기는 보장·버린 대안), ADR 색인, step마다 변경 조각.
   - 줄이는 보장: 오타 기준을 채운 변경의 LLM 판정(다른 모델의 시각, 검증자 의견으로 위험도를 올리는 길). 한두 글자로 뜻이 뒤집히는 수정(예: "한다"→"하지 않는다")과 면제 파일(계획 파일·변경 조각)의 내용은 LLM이 보지 않는다. 테스트가 읽지 않는 문서만 바꾼 PR은 PR에서 `test`를 돌리지 않는다.
   - 남기는 보장: `check`의 나머지 하위 검사(fmt, lint, doc-lint, bypass-scan, secret-scan), `gates`(revert-check, plan-gate, harness-guard, risk-gate, deps-guard), 보호 경로의 제작자 승인과 자체 테스트(`selftest`), main의 전체 `test`.

## 범위 / 비범위

- 범위: 오타 기준 계산, 판정 생략과 그 문서(step0). 테스트가 읽지 않는 문서의 `test` 건너뛰기와 그 문서(step1).
- 비범위
  - 계획 파일·`complete-step`·Issue 접수를 줄이는 일. 제작자가 고르지 않았다.
  - 워크플로 파일(`.github/workflows/`) 변경과 판정 워크플로 job 수 자체를 줄이는 일(ADR-0008 B3).
  - 보호 경로를 바꾼 PR의 자체 테스트(`selftest`) 생략.
  - `pre-review.ts` 변경. Issue #321이 고치는 중이고, 같은 `planReview`를 써서 따라온다.
  - 중·대 규모 계획의 step PR. 오타 기준은 소규모 계획에만 쓴다.

## 관련 파일·문서

- `scripts/lib/tiny-change.ts`
- `scripts/ci/review-plan.ts`
- `scripts/ci/record.ts`
- `scripts/test/tiny-change.test.ts`
- `harness.config.json`(`testInertPaths`만)
- `scripts/test/check-skip.test.ts`
- `docs/harness/design.md`
- `docs/harness/workflow.md`
- `docs/decisions/ADR-0009-tiny-change.md`
- `docs/decisions/index.md`
- `docs/harness/changes/20261223-tiny-pr-s0.md`
- `docs/harness/changes/20261223-tiny-pr-s1.md`
- `docs/exec-plans/tech-debt-tracker.md`
- 읽기만: `scripts/gates/risk-gate.ts`, `scripts/gates/harness-guard.ts`, `scripts/gates/plan-gate.ts`, `scripts/commands/check.ts`, `scripts/commands/pre-review.ts`, `scripts/harness.ts`, `scripts/lib/plan-read.ts`, `scripts/lib/changes.ts`, `scripts/adopt/manifest.ts`, `scripts/test/ci.test.ts`, `scripts/test/helpers.ts`, `.github/workflows/judge-claude.yml`, `.github/workflows/judge-codex.yml`, `docs/decisions/ADR-0008-actions-cost.md`

## step 목록

- step0 tiny-judge: 오타 기준(`tinyChange`)을 계산해 기준을 채운 소규모 문서 PR은 LLM 판정을 생략한다. 설계서 10.1·4.3절, 절차서, ADR-0009
- step1 docs-inert: 테스트가 읽지 않는 문서를 `testInertPaths`에 더하고 훑기 테스트를 넓힌다. 설계서 6절

## 진행 로그

- 2026-12-23 접수: 제작자가 2026-12-21 대화에서 지시해 봇이 등록한 Issue #322다. 같은 PC의 다른 계획(#321 step0, PR #323)이 `check`를 도는 동안 병행했다.
  - 조사(읽기 전용): 위험도 낮음·소규모 문서 PR은 head 하나에 job 약 10개(`check` 1, `gates` 2, `judge-claude` 2, `judge-codex` 5)가 돈다(워크플로 조건으로 센 값). 필수 체크 9개. 판정 워크플로는 `check` 성공 뒤에 시작한다. 검증자를 0명으로 하는 길은 확인된 revert PR뿐이다(`planReview`). 기록 job은 `needed=false`면 `review/*`를 "해당 없음"(success)으로 쓴다. `pr-size`는 `.md`·`docs/**`를 세지 않는다.
  - 제작자 결정(2026-12-23 대화): LLM 판정은 "판정 생략 + 오타 기준", 더 줄일 절차는 "문서 PR의 test 건너뛰기"만, 대상 경로는 "보호 문서 포함, 승인 유지".

## 의사결정 로그

- 결정: 오타 기준을 채우면 위험도와 관계없이 검증자를 0명으로 한다(2026-12-23, 제작자 결정). / 이유: 보호 문서의 오타는 위험도 높음이라 제작자 승인이 남는다. 사람이 짧은 diff를 보는 것이 LLM 판정 둘보다 강하다. 일반 문서는 기준(있던 줄만, 줄마다 10자, 5줄)으로 새 문장을 넣을 수 없게 좁힌다. / 버린 대안: 판정 1명 유지(설계서 10.1절 원칙은 지키지만 줄어드는 것이 절차뿐이다).
- 결정: 기준의 수치는 파일 3개, 줄 5개, 줄마다 편집 거리 10이다. / 이유: 오타·띄어쓰기·조사 수정은 줄마다 1~4자다. 새 문장이나 지시문을 넣으려면 10자를 넘거나 줄을 더해야 한다. 수치는 상수로 두고 설정으로 열지 않는다(검사 완화 설정이 늘지 않게). / 버린 대안: 줄 수만 본다(한 줄을 통째로 바꿔도 통과한다).
- 결정: 오타 기준은 소규모 계획에만 쓰고, 그 계획 파일과 그 PR의 변경 조각은 새로 더한 경우에만 면제한다. / 이유: 계획 파일은 제작자가 고르지 않아 남는다. 보호 문서를 고치면 `harness-guard`가 변경 조각을 요구한다. 면제 파일의 내용은 LLM이 보지 않는 것으로 ADR에 적는다. / 버린 대안: 면제 파일도 줄 기준을 적용한다(새 파일이라 늘 실패한다).
- 결정: 제목 줄과 frontmatter·코드 블록 안의 줄, 인라인 코드·링크 대상·URL이 바뀌는 줄은 기준에서 뺀다. / 이유: 제목은 앵커를 바꿔 링크를 깨고, frontmatter는 doc-lint의 `related_code`를 바꾸고, 코드·명령·링크 대상은 동작을 바꾼다(Issue의 후보 기준). / 버린 대안: 제목 줄은 허용하고 doc-lint의 링크 검사에 맡긴다(앵커 검사 범위를 확인하지 않았다).
- 결정: 기록 job의 "해당 없음" 설명은 이유 목록에 오타 기준을 더하는 문구로만 바꾼다. / 이유: 오타 기준인지 따로 알리려면 판정 워크플로에 출력을 더해야 한다. plan job 로그의 `reasons`에 이유가 남는다. / 버린 대안: 워크플로에 `tiny` 출력을 더한다(워크플로 변경은 비범위).
- 결정: `test` 건너뛰기에 더하는 문서는 테스트가 읽지 않는 것만이다(2026-12-23). / 이유: 이 리포는 테스트가 실제 문서를 읽는다. `docs/index.md`(`adopt-docs.test.ts`), `docs/QUALITY_SCORE.md`·`docs/exec-plans/tech-debt-tracker.md`(`metrics-local.test.ts`), `adopt`가 복사·생성하는 `docs/decisions/**`·`docs/product/**`·`docs/index.md`가 그렇다. 남는 후보가 루트 `README.md`, `docs/references/**`, `docs/generated/**`라 이 리포에서의 효과는 작다. 대상 리포는 `testInertPaths`를 자기 설정으로 둔다. / 버린 대안: `docs/**`를 통째로 넣는다(테스트가 읽는 문서의 변경을 PR에서 못 잡는다, R4).

## 발견 사항

## 열린 질문

- 없음

## 검증 방법과 결과

- step0 AC: `tinyChange` 단위 테스트(기준마다 통과·실패 사례), `planReview` 통합 테스트(보호 문서 오타 → 위험도 high·검증자 0명, 기준 불충족 → 지금과 같음, revert 우선), 문서 줄, `check`.
- step1 AC: 훑기 테스트(테스트가 읽는 문서가 건너뛰기 대상이 아님), 설정에 `README.md`, 설계서 6절 줄, `check`.

## 다음 할 일

- 계획만 담은 커밋 → 사전 리뷰 → push → 초안 PR → 계획 검증(G1).
- G1 승인 뒤 step0 구현.
