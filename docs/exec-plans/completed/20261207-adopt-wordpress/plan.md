---
id: 20261207-adopt-wordpress
issue: 305 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: mac-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-07T10:24:41+09:00 # new-task가 채운다
---

# adopt: 실제 WordPress 프로젝트 시험 적용에서 드러난 개선점 (PHP 감지, 서드파티 코드의 위험 경로·doc-lint)

## 목표와 수용 기준

실제 WordPress 프로젝트에 `adopt`를 시험 적용해 드러난 개선점 넷을 반영한다(Issue #305).

용어:

- **WordPress 대상**: 추적 파일에 `wp-includes/version.php`가 있거나 `wp-content/plugins/`·`wp-content/themes/` 아래 파일이 있는 대상.
- **서드파티로 보이는 폴더**: 아래 둘을 이름순으로 모은 것. 이미 든 폴더 아래의 폴더는 따로 넣지 않는다.
  - 추적 파일의 폴더 경로에서 이름이 정확히 `vendor`나 `node_modules`인 첫 폴더(그 폴더까지의 경로). 최상위가 `docs`인 경로는 보지 않는다.
  - WordPress 대상이면 추적 파일이 있는 `wp-admin`, `wp-includes`, `wp-content/plugins`.

수용 기준(1~4는 테스트로 본다):

1. **스택 감지**: WordPress 대상의 스택에 `php`, `wordpress`가 이 차례로 있다(`dotnet` 뒤, `ruby` 앞). `composer.json`만 있으면 `php`만 있다. 둘 다 아니면 지금과 같다. 표준 명령은 지금처럼 Node만 채운다.
2. **높은 위험 경로**: `highRiskGlobs`와 설정의 `riskPaths`는 지금과 같다(서드파티 코드도 `high`로 남는다). 서드파티로 보이는 폴더 아래의 높은 위험 경로가 있으면 사람 할 일 2절에 그 경로를 모두 적고, 남이 만든 코드면 `riskPaths`에서 빼라고 안내하는 항목이 하나 있다. 서드파티로 보이는 폴더가 있어도 그 아래에 높은 위험 경로가 없으면 그 항목이 없다.
3. **doc-lint**: 대상 설정의 `docLint.exclude`가 템플릿의 목록 뒤에 서드파티로 보이는 폴더마다 `<폴더>/**`를 더한 것이다. 사람 할 일 2절에 그 폴더를 모두 적은 항목이 하나 있다. 그런 폴더가 없으면 목록은 템플릿과 같고 항목이 없다.
   - `wp-content/plugins/<이름>/README.md`에 깨진 링크가 있는 WordPress 대상에 적용하면 적용 직후 점검의 doc-lint가 통과한다.
   - 서드파티로 보이는 폴더 밖의 문서(`wp-content/themes/<이름>/README.md`)의 깨진 링크는 지금처럼 오류다.
   - 적용 직후 점검이 doc-lint를 부르기 전에 하는 "읽을 파일이 일반 파일인가" 검사도 `docLint.exclude`에 든 문서와 변경 조각은 보지 않는다(doc-lint가 읽지 않는 파일이다). 플러그인의 `README.md`가 심볼릭 링크여도 테마 문서의 깨진 링크가 보고된다. doc-lint가 읽는 파일(제외되지 않은 문서와 변경 조각, 제외와 상관없이 읽는 `AGENTS.md`)에 링크나 특수 파일이 있으면 지금처럼 doc-lint를 건너뛴다.
4. **git 리포가 아닌 대상**: 거절 문구의 고치는 법, README의 "기존 프로젝트에 적용하기", `/harness` 스킬에 첫 커밋 전에 비밀·로그·백업 파일(세 종류 모두)을 `.gitignore`에 적으라는 안내가 있다. 거절은 지금처럼 아무것도 쓰지 않는다.
5. 설계서 16절 "기존 프로젝트"가 2·3의 동작을 적는다. Issue의 1~5를 반영했는지와 이유가 의사결정 로그에 있다.

## 범위 / 비범위

- 범위: `adopt`의 분석·설정·사람 할 일·거절 문구, 적용 직후 점검이 doc-lint 전에 보는 파일 목록, 그 테스트, README·스킬·설계서 16절, 변경 조각.
- 비범위:
  - PHP·WordPress의 표준 명령 추론. 이유: Node만 채우는 범위(계획 `20261201-harness-adopt`)를 그대로 둔다.
  - 서드파티 코드를 `risk: high`에서 자동으로 빼기. 이유: 의사결정 로그.
  - 추적된 비밀 파일 탐지. 이유: 대상의 `check`에 시크릿 스캔이 있다.
  - Windows `core.autocrlf`의 줄바꿈 경고(Issue의 5). 이유: 사람 할 일의 `.gitattributes` 항목이 이미 다룬다.
  - Bedrock처럼 폴더 배치를 바꾼 WordPress(`web/app/plugins`). 이유: 시험한 대상이 없다.

## 관련 파일·문서

<!-- 바꿀 파일·폴더 경로를 백틱으로 감싸 적는다(glob 가능, 폴더는 그 아래 전부). 읽기만 할 파일은 "읽기만"으로 시작하는 항목에 따로 적는다. 범위 밖 변경 검사(scope, R18)의 기준 -->

- `scripts/adopt/detect.ts`
- `scripts/adopt/config.ts`
- `scripts/adopt/todo.ts`
- `scripts/adopt/apply.ts`
- `scripts/test/adopt-detect.test.ts`
- `scripts/test/adopt-config.test.ts`
- `scripts/test/adopt-docs.test.ts`
- `scripts/test/adopt.test.ts`
- `scripts/test/adopt-skill.test.ts`
- `.claude/skills/harness/SKILL.md`
- `README.md`
- `docs/harness/design.md`
- `docs/harness/changes/20261207-adopt-wordpress-s0.md`
- `docs/exec-plans/active/20261207-adopt-wordpress/`
- 읽기만: `scripts/gates/doc-lint.ts`, `scripts/lib/config.ts`, `scripts/lib/util.ts`

## step 목록

<!-- 지시서는 stepN.md, 상태는 index.json. 예) - step0 rate-limit-store: 한 줄 목적 -->

- step0 wordpress: `adopt`가 WordPress를 알아보고, 서드파티로 보이는 폴더를 doc-lint에서 빼고 사람 할 일로 알리며, git 리포가 아닌 대상의 안내를 보탠다

## 진행 로그

<!-- 시간순. step 완료, 실패, 방법 전환, 세션 종료 직전에 반드시 갱신 -->

- 2026-12-07 접수: 제작자가 대화에서 열린 Issue부터 해결하라고 지시했다. `adopt`의 코드와 Issue의 시험 결과를 읽고 계획을 썼다.
- 2026-12-07 계획 검증 1라운드: Claude 승인, Codex 수정 요청(F1~F3 P1). 셋 다 받아들였다. F1: 적용 직후 점검의 사전 검사도 `docLint.exclude`를 따르게 했다. F2: 서드파티 폴더는 있고 높은 위험 경로는 없는 경우의 테스트를 더했다. F3: 안내 문장을 정해 세 곳에서 확인한다.
- 2026-12-07 계획 검증 2라운드: Claude 승인(F4 P2), Codex는 F1~F3을 닫고 F5(P1)를 냈다. 둘은 같은 지적이다: doc-lint는 변경 조각에도 제외 설정을 적용하는데 계획이 반대로 적었다. 코드(`scripts/gates/doc-lint.ts`)로 확인해 고쳤다.
- 2026-12-07 계획 검증 3라운드: Claude 승인, Codex는 F5를 닫고 F6(P1)을 냈다(변경 조각 테스트가 목록 함수만 봐서 점검의 결과를 확인하지 않는다). 실제 점검 함수(`postCheck`)의 결과를 보게 고쳤다.
- 2026-12-07 계획 검증 4라운드: 두 검증자가 승인했다(해시 `2f50f689ac4f`).
- 2026-12-07 구현: 테스트를 먼저 써서 다섯 테스트 파일이 모두 실패하는 것을 확인했다(감지 2건, 설정 1건, 거절 1건, 스킬 1건, 문서 테스트는 `postCheck`를 내보내지 않아 파일 전체). 구현 뒤 모두 통과했다.
- 2026-12-07 구현 판정 1라운드: Claude 승인, Codex 수정 요청(F7·F8 P1, 둘 다 재현됨). F7: 템플릿 설정에 `docLint.exclude`가 없으면 `adopt`가 멈췄다. F8: 이름이 `.sln`뿐인 루트 파일이 .NET 감지에서 빠졌다. 실패하는 테스트를 먼저 더하고 고쳤다.

## 의사결정 로그

<!-- 결정 / 이유 / 버린 대안. 3회 방법 전환 기록도 여기에 -->

- 결정(Issue 1, 반영): `php`와 `wordpress`를 감지해 보여 주기만 한다. / 이유: 사람이 표준 명령을 고르기 쉬워진다. 명령 추론은 범위 밖이다.
- 결정(Issue 2, 안내로 반영): 서드파티 코드도 `risk: high`로 두고 사람 할 일로 확인하게 한다. / 이유: 이름으로는 남이 만든 코드인지 확실히 알 수 없다(직접 만든 플러그인도 `wp-content/plugins/`에 있고 `vendor`는 판매자라는 뜻으로도 쓴다). 자동으로 빼다 틀리면 인증 코드의 변경이 제작자 승인 없이 병합된다. 두어서 틀리면 승인이 한 번 더 들 뿐이다. 등급을 낮추는 결정은 제작자가 승인하는 도입 PR에서 사람이 한다. / 버린 대안: `vendor/` 등을 `highRiskGlobs`에서 뺀다.
- 결정(Issue 3, 자동으로 반영): 서드파티로 보이는 폴더를 대상의 `docLint.exclude`에 넣는다. / 이유: 남의 문서 때문에 대상의 `check`가 도입하자마자 실패한다. 틀려도 그 폴더 문서의 링크 검사가 빠질 뿐이라 위험이 낮고, 사람 할 일에 폴더를 적어 되돌릴 수 있다. / 버린 대안: 사람 할 일에만 적는다(도입 직후 `check`가 늘 실패한다), `wp-content/**` 전체를 뺀다(직접 만든 테마의 문서까지 빠진다).
- 결정(Issue 4, 반영): 거절 문구·README·스킬 세 곳에 모두 적는다. / 이유: 거절을 만나는 길(명령, 문서, 스킬)이 셋이다. 커밋한 비밀은 나중에 지워도 이력에 남는다.
- 결정(Issue 5, 반영하지 않음): 줄바꿈 경고는 따로 다루지 않는다. / 이유: 사람 할 일의 `.gitattributes` 항목과 같은 문제다.

## 발견 사항

<!-- 예상과 달랐던 것 → 처리: [문서](경로) | #Issue | TD-N | 해당 없음 -->

- 없음

## 열린 질문

<!-- 선택지 + 추천안 (9.1절) -->

- 없음

## 검증 방법과 결과

<!-- 어떤 명령·증거로 수용 기준을 확인하는가 -->

- 수용 기준 1~4: step0 AC의 테스트(WordPress 꼴의 작은 픽스처). 5: step0 AC의 확인 명령과 의사결정 로그.
- push 직전에 `node scripts/harness.ts check`.
- 결과(2026-12-07, 이 Mac): step0 AC 전부 통과. 심볼릭 링크 테스트도 건너뛰지 않고 돌았다.

## 다음 할 일

<!-- 인수인계: 세션이 끊겨도 이어 갈 수 있게 -->

- step0을 완료 처리하고 PR의 판정과 제작자 승인을 받는다.
