---
id: 20261201-harness-adopt
issue: 295 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: active # draft | active | blocked | completed | abandoned
size: large # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-12-01T14:50:20+09:00 # new-task가 채운다
---

# /harness 스킬: 기존 프로젝트 폴더를 분석해 하네스를 들이고 사람이 할 일을 정리한다

## 목표와 수용 기준

기존 프로젝트에 하네스를 들이는 일(설계서 16절 "기존 프로젝트")은 지금 모두 손으로 한다. `init`은 하네스 템플릿을 복사한 폴더에 프로파일 설정만 병합할 뿐, 기존 프로젝트를 분석하거나 하네스 파일을 복사·병합하지 않는다. 테스트 리포 도입(#102 step6)에서는 템플릿 트리를 손으로 올렸다.

이 계획은 템플릿 리포에서 `/harness <대상 폴더>`를 입력하면 대상 프로젝트를 분석해 하네스 파일과 설정·문서를 자동으로 구성하고, 사람이 해야 할 일을 대상 리포의 문서와 대화 요약으로 넘기게 한다. 제작자 결정(2026-12-01 대화, Issue #295):

1. 실행 위치: 템플릿 리포에서 대상 폴더를 지정한다. 스킬은 `.claude/skills/harness/`에 두고, 대상 폴더에 쓰는 일은 스크립트(`node scripts/harness.ts adopt`)가 한다.
2. 자동 구성 범위: 하네스 파일 복사·병합, 표준 명령 연결, 경로 설정, 문서 골격.
3. 사람 할 일 전달: 대상 리포에 체크리스트 문서를 남기고 대화에도 요약한다.
4. 스택 범위: Node(pnpm·npm·yarn)만 명령을 자동으로 채운다. 그 밖의 스택은 감지 결과만 보이고 표준 명령을 사람 할 일로 넘긴다.

수용 기준:

1. **명령**: `node scripts/harness.ts adopt --repo <폴더> [--owner <제작자 계정>] [--bot <봇 계정>] [--dry-run]`이 있다. 복사 원본은 `scripts/harness.ts`가 든 리포(템플릿)의 **HEAD 커밋**이다(작업 트리가 아니다). `--repo`가 없으면 아무것도 하지 않고 종료 코드 2다.
2. **거절**: 아래면 아무것도 쓰지 않고 이유와 고치는 법을 내며 종료 코드 1이다. 대상 폴더가 없다, git 리포의 최상위가 아니다, 템플릿과 같은 리포다(실제 경로가 같거나 한쪽이 다른 쪽 안에 있다, 공용 git 디렉터리가 같다: 템플릿의 다른 worktree), 이미 `scripts/harness.ts`나 `harness.config.json`이 있다, 대상의 리포 설정(`extensions.worktreeConfig`가 켜져 있으면 worktree별 설정 포함)에 조회 중에 프로그램을 실행하거나 다른 설정을 끌어오는 키가 있다(`filter.*.clean|smudge|process`, 참·거짓 값이 아닌 `core.fsmonitor`, `include.path`, `includeIf.*.path`), 인덱스에 서브모듈(gitlink)이 있다, 추적하는 파일 경로에 역슬래시·`*`·`?`가 있다(하네스의 경로 판정이 역슬래시를 경로 구분자로, `*`·`?`를 와일드카드로 보아 그 이름을 글자 그대로 나타낼 수 없다), 작업 트리가 깨끗하지 않다(`git status --porcelain`이 비어 있지 않다), 만들거나 고칠 경로에 `.git` 구간이 있거나 그 실제 위치가 git 디렉터리 안이다, 그 경로나 상위 경로가 심볼릭 링크다(Windows junction 포함, 대상 안을 가리켜도), 실제 위치가 대상 폴더 밖이다, 두 경로의 목적지가 같다(대소문자를 가리지 않는 파일 시스템), 고칠 파일이 하드 링크로 다른 이름과 이어져 있다, 만들 `.ts`·`.js` 파일에서 가장 가까운 `package.json`의 `type`이 `commonjs`이거나 JSON 객체가 아니다(하네스 스크립트는 ESM이라 돌지 않고, 훅이 막지 못하는 종료 코드로 끝난다).
3. **분석(읽기만)**: git이 추적하는 파일만 보고 스택, Node 패키지 관리자와 lockfile, `package.json`의 scripts·의존성·`type`, 소스·테스트 위치, 인증·보안·마이그레이션·데이터 경로, 검사 결과를 정하는 도구 설정 파일, GitHub 원격과 기본 브랜치를 알아낸다.
4. **파일**: 템플릿의 추적 파일은 모두 복사·병합·생성·제외 가운데 하나로 분류돼 있다(분류되지 않은 파일이 있으면 테스트가 실패한다). 대상에 이미 있는 파일은 덮어쓰지 않는다. 고치는 것은 정한 병합 대상(`.gitignore`, `.prettierignore`, `AGENTS.md`, `CLAUDE.md`, `docs/index.md`)뿐이고 원래 내용을 그대로 남긴다. 복사하지 못한 파일(이미 있음)은 충돌로 보고한다.
5. **설정**: 생성한 `harness.config.json`이 대상에서 `loadConfig`를 통과한다. 표준 명령은 Node 프로젝트에서 감지한 것으로 채우고 못 찾은 것은 `null`이다. `riskPaths`·`protectedPaths`·`testEffect`·`deps.lockfiles`는 분석 결과로 정하고, 템플릿 리포에만 맞는 값(`github.dismissStaleSince`, `ci.repro`)은 빼거나 끈다. `stage`는 `build`다.
6. **문서 골격과 점검**: `AGENTS.md`(줄 수 상한 안), `CLAUDE.md`, `ARCHITECTURE.md`, `docs/index.md`, 기술 부채 표, 사람 할 일 문서(`docs/harness-setup.md`)를 만든다. 문서가 없던 Node 프로젝트에 적용하면 대상에서 doc-lint·설정 검사·CODEOWNERS 검사가 통과한다. 적용 뒤 대상의 세 검사 결과를 이번 실행이 만든 사람 할 일 문서에 적는다(이미 있던 문서는 바꾸지 않고 출력으로만 낸다). 검사 함수가 예외를 던져도 그 검사의 실패(`예외: <메시지>`)로 적고, 사람 할 일 문서를 끝까지 쓰며 종료 코드는 0이다.
7. **사람 할 일**: `docs/harness-setup.md`에 순서대로 체크리스트를 적는다(그 파일이 이미 있으면 바이트를 그대로 두고 같은 체크리스트를 출력으로만 낸다). 분석에서 나온 항목(못 찾은 명령, Node 밖 스택, 충돌 파일, 도구 설정이 하네스 파일을 검사하는 문제, 설치 정책, 기본 브랜치 등)과 GitHub 준비(봇 초대, 리포 설정, App·environment, 라벨, 필수 체크, 운영 전환)를 함께 적고, 절차 문서(`docs/SECURITY.md` 등)를 링크한다. 실행 결과에 요약과 그 문서의 경로를 출력한다.
8. **`--dry-run`**: 대상 폴더의 어떤 파일도 만들거나 바꾸지 않는다(모든 파일의 경로와 바이트가 그대로이고, git 인덱스(`.git/index`)도 그대로다). 대상의 리포 설정이 정한 프로그램(fsmonitor, 필터)을 실행하지 않는다. 대상에서 부르는 git은 모두 `--no-optional-locks -c core.fsmonitor=false`로 부른다. 분석 결과, 파일별 할 일(복사할 파일을 포함해 경로마다 한 줄), 사람 할 일을 출력하고 종료 코드 0이다(거절 조건에 걸리면 1).
9. **템플릿 리포는 바뀌지 않는다**: `adopt`를 실행해도 템플릿 리포의 작업 트리가 그대로다.
10. **스킬**: `.claude/skills/harness/SKILL.md`(이름 `harness`)가 dry-run → 제작자 확인 → 적용 → 요약 순서로 `adopt`를 부르고, 대상 폴더의 파일을 직접 고치지 않게 한다. 이 스킬은 대상에 복사되지 않는다.
11. **문서**: README의 기존 프로젝트 적용 절, 설계서 16절, 하네스 코드 구조 문서, 변경 조각이 위와 맞다.

## 범위 / 비범위

범위:

- `scripts/adopt/`(새 모듈): 분석, 설정 생성, 파일 분류·복사·병합, 문서 생성, 사람 할 일
- `scripts/harness.ts`: `adopt` 명령, 도움말, `--dry-run`을 받는 명령에 `adopt` 추가
- 테스트, 스킬, 문서

비범위:

- 대상 리포의 git 작업(브랜치·커밋·push·PR)과 GitHub 설정(보호 규칙, App, environment, 라벨, 봇 초대). 제작자만 할 수 있거나(R20) 대상의 이력을 바꾸는 일이다. 순서와 방법을 사람 할 일 문서에 적는다.
- 대상의 동작을 바꾸는 파일의 수정: `package.json`, lockfile, `pnpm-workspace.yaml`, `.npmrc`, `.gitattributes`, `tsconfig*.json`, ESLint·테스트 러너 설정, 이미 있는 `.claude/settings.json`·워크플로·CODEOWNERS. 무엇을 바꿔야 하는지 사람 할 일로 넘긴다.
- Node 밖 스택의 표준 명령 추론(제작자 결정 4).
- 이미 하네스가 있는 리포의 갱신(새 템플릿 반영). 거절한다.
- 서브모듈이 있는 리포. 거절한다(의사결정 로그, 원장 F11).
- 추적하는 파일 경로에 역슬래시·`*`·`?`가 든 리포. 거절한다(의사결정 로그, PR #297 원장 F3, PR #300 원장 F1).
- 대상의 웹 `verify` 준비(Playwright, `e2e/`). 사람 할 일에 절차 링크만 둔다.
- Codex용 스킬(`.agents/skills/harness/`). 제작자가 요청한 것은 Claude Code의 `/harness`다.
- L1 훅의 R3 규칙 변경.

## 관련 파일·문서

- `scripts/adopt/`(새 폴더)
- `scripts/harness.ts`, `scripts/test/init.test.ts`(`--dry-run` 오류 문구 단언만)
- `scripts/test/adopt-detect.test.ts`, `scripts/test/adopt-config.test.ts`, `scripts/test/adopt.test.ts`, `scripts/test/adopt-docs.test.ts`, `scripts/test/adopt-skill.test.ts`(새 파일)
- `.claude/skills/harness/SKILL.md`(새 파일)
- `README.md`, `docs/harness/design.md`, `docs/harness/architecture.md`, `docs/harness/changes/20261201-harness-adopt-s*.md`
- `docs/exec-plans/tech-debt-tracker.md`(발견 사항을 TD로 남길 때만)
- 읽기만: `scripts/commands/init.ts`(`resolvesInside`, `fileKey`), `scripts/lib/config.ts`, `scripts/lib/git.ts`, `scripts/lib/exec.ts`, `scripts/lib/util.ts`, `scripts/gates/codeowners.ts`, `scripts/gates/doc-lint.ts`, `scripts/gates/risk-gate.ts`, `scripts/test/helpers.ts`, `scripts/test/verify-skill.test.ts`, `profiles/web/profile.json`, `profiles/web/README.md`, `profiles/web/templates/`, `harness.config.json`, `AGENTS.md`, `CLAUDE.md`, `docs/index.md`, `docs/SECURITY.md`, `.gitignore`, `.claude/skills/new-task/SKILL.md`, `.claude/skills/web-verify/SKILL.md`

## step 목록

- step0 detect: 대상 폴더 분석(읽기만) `scripts/adopt/detect.ts`
- step1 config: 분석 결과로 대상의 `harness.config.json` 내용 만들기 `scripts/adopt/config.ts`
- step2 apply: 템플릿 파일 분류, 복사·병합, 안전 검사, `--dry-run`, `adopt` 명령
- step3 docs: 문서 골격, 사람 할 일 문서, 적용 뒤 점검, 요약 출력
- step4 skill: `/harness` 스킬과 문서(README, 설계서 16절, 구조 문서)

## 진행 로그

- 2026-12-01: 제작자 대화 지시로 Issue #295를 봇이 등록하고 `new-task`로 시작했다. 시작 전에 제작자에게 네 가지를 물어 정했다(목표의 결정 1~4). 계획을 쓰며 실측한 것은 의사결정 로그에 적었다.
- 2026-12-01: 계획 검증 1라운드(head `f0f3dd2`): claude P1 1건, codex P0 3건·P1 5건(원장 F1~F9). 모두 받아들여 지시서를 고쳤다. F1 → step2(`init.test.ts`의 문구 단언 수정, 관련 파일), F2·F6 → step2 거절 3·8, F3·F5 → step0 `targetGit`과 step2 거절 5·dry-run 테스트, F4 → step2 거절 9, F7 → step1 `riskPaths` 합치기, F8 → step3 점검 결과 형식과 예외 처리, F9 → step2 출력. 수용 기준 2·6·8을 맞췄다.
- 2026-12-01: 계획 검증 2라운드(head `3c79005`): claude 승인(지적 없음), codex 수정 요청. F1·F2·F4~F9는 fixed. F3은 worktree별 설정(`config.worktree`)이 `--local` 검사를 빠져나간다는 이유로 다시 열렸고, F10(P1, 이미 있는 `docs/harness-setup.md`에 점검 결과를 덧붙이는 지시)이 새로 나왔다. 둘 다 받아들였다. F3은 임시 리포에서 실측해 확인했다(아래 의사결정 로그). F3 → step2 거절 5와 테스트, F10 → step3 점검 결과 기록·출력과 테스트. 수용 기준 2·6·7을 맞췄다.
- 2026-12-01: 계획 검증 3라운드(head `152584f`): claude 승인(지적 없음), codex 수정 요청. F3·F10은 fixed. F11(P0, 서브모듈 설정의 필터를 `git status`가 실행한다)이 새로 나왔고 받아들였다. 임시 리포에서 실측해 확인했다(아래 의사결정 로그). F11 → step2 거절 5와 테스트, 수용 기준 2, 비범위.
- 2026-12-01: 계획 검증 4라운드(head `84663b1`): claude 승인(지적 없음), codex 수정 요청. F11은 fixed. F12(P1, 대조군이 표식을 만들지 않으면 서브모듈 거절 테스트까지 건너뛴다)가 새로 나왔고 받아들였다. step2 테스트에서 거절 검증(늘 돈다)과 프로그램 미실행 검증(대조가 안 되면 그것만 건너뛴다)을 나눴다. 같은 꼴인 fsmonitor 테스트도 같이 나눴다.
- 2026-12-01: 계획 검증 5라운드(head `0739dd0`): 두 검증자 승인(지적 없음), 원장의 차단 지적 없음(전체 12건). step0 detect를 구현했다. 계획을 쓰기 전에 만든 `detect.ts`에 `targetGit`을 더하고 대상 git 호출 네 곳(`ls-files`, `remote get-url`, `symbolic-ref` 둘)을 그것으로 바꿨다. `targetGit` 테스트는 구현 전 실패(export 없음)를 확인한 뒤 통과시켰다. `node --test scripts/test/adopt-detect.test.ts` 14개 통과.
- 2026-12-01T17:53:15+09:00 step0 재작업: PR #296 검증 6라운드(head dd9cc66)에서 codex P1 3건(F13 package.json 심볼릭 링크를 따라 읽는다, F14 --short가 로컬 브랜치 이름과 겹치면 원격 기본 브랜치를 놓친다, F15 원격 URL의 쿼리를 리포 이름에 넣는다)을 받아 detect.ts를 고친다
- 2026-12-01: F13~F15를 고쳤다. 테스트를 먼저 더해 F14·F15가 실패하는 것(`'trunk' !== 'main'`, `repo: 'shop?view=summary'`)을 확인한 뒤 고쳤다. F13 테스트(심볼릭 링크 `package.json`)는 이 Windows PC에서 링크를 만들 수 없어 건너뛰어졌다(`init.test.ts`와 같은 방식). 링크를 만들 수 있는 CI(Linux)의 `check`에서 돈다. 로컬 결과: 16개 가운데 통과 15, 건너뜀 1.
- 2026-12-02: step0 PR #296이 제작자 head 승인 뒤 병합됐다(`e602c32`). step1 config를 구현했다. `scripts/test/adopt-config.test.ts`(12개)를 먼저 써서 모듈이 없어 실패하는 것을 확인한 뒤 `scripts/adopt/config.ts`를 만들어 통과시켰다. `riskPaths` 합치기를 "처음 것만 남기기"로 바꾸면 F7 테스트 2개(합친 목록, `security/` 변경의 `assessRisk` high 판정)가 실패하는 것도 확인했다.
- 2026-12-02T10:08:36+09:00 step1 재작업: PR #297 검증 1라운드(head a516e57)에서 codex P1 1건(F1: 이름이 영문자와 콜론으로 시작하거나 역슬래시가 든 폴더의 테스트 glob을 testEffect.files에 그대로 넣어 loadConfig가 설정 전체를 거부한다)을 받아 config.ts를 고친다
- 2026-12-02: PR #297 원장 F1을 고쳤다. 회귀 테스트(`a:ui/`, `x\y/`, `..\t/` 폴더의 테스트 glob)를 먼저 더해 실패하는 것(glob이 그대로 남는다)을 확인한 뒤 `testEffect.files`만 바꿔 넣게 했다(아래 의사결정 로그). codex의 재현 시나리오도 그대로 실행해 `loadConfig` 통과를 확인했다. 로컬 결과: 13개 통과.
- 2026-12-02T10:48:58+09:00 step1 재작업: PR #297 검증 2라운드(head c7a35ad)에서 codex P1 1건(F2: 역슬래시를 **로 바꾼 테스트 glob이 detect가 제외한 e2e/ 시나리오까지 실효성 검사에 넣는다)을 받아 config.ts를 고친다
- 2026-12-02: PR #297 원장 F2를 고쳤다. 역슬래시가 든 테스트 glob을 바꿔 넣지 않고 빼게 했다(아래 의사결정 로그). 회귀 테스트를 `\unit/`·`e2e\unit/`·`x\y/` 폴더로 바꾸고 `e2e/unit/login.spec.ts` 등이 맞지 않는다는 단언과 모두 빠지면 `testEffect`가 `null`이라는 단언을 더해, 고치기 전 실패(`**unit/**` 등이 남는다)를 확인한 뒤 통과시켰다. 로컬 결과: 13개 통과.
- 2026-12-02: 실행 중인 step1의 계획 수정(이 PR, 절차서 2절 "실행 중인 step의 계획 수정"). step1 PR #297의 검증에서 codex가 같은 뿌리의 P1을 세 번 냈다(PR #297 원장 F1~F3). 역슬래시가 든 경로를 추적하는 POSIX 리포에서는 감지한 테스트 glob을 대상 `testEffect.files`에 그대로 넣으면 `loadConfig`가 거부하고(F1), `**`로 넓히면 `e2e/` 시나리오가 섞이며(F2), 빼면 그 테스트가 실효성 검사에서 빠진다(F3). F3은 "공용 경로 처리를 바꾸거나, 지원 범위와 적용 전 거절 조건을 계획에 적어 승인받으라"고 제안했다. 뒤의 길을 골라 수용 기준 2·비범위, step1(`testEffect` 규칙과 테스트), step2(거절 5와 테스트)를 고친다(아래 의사결정 로그). 제작자에게 대화로 알렸다. PR #297은 초안으로 두고 이 PR이 병합된 뒤 `origin/main`을 병합해 이어 간다.
- 2026-12-02: 이 PR(#300)의 계획 검증 1라운드(head `ec1699a`): claude 승인(지적 없음), codex P1 2건(PR #300 원장 F1·F2). 둘 다 받아들였다. F1(이름이 `*`인 폴더의 테스트 glob `*/**/*.test.ts`가 `e2e/`에도 맞는다): 거절할 글자를 역슬래시·`*`·`?`로 넓히고 step1 예외 조건과 테스트를 맞췄다. 실측(2026-12-02, git 2.52.0.windows.1): Windows의 git은 `x*y/a.test.ts`, `q?/b.test.ts`, `a:ui/c.test.ts`도 `Invalid path`로 넣지 못한다. F2(거절 이유에 넣은 경로의 줄바꿈이 출력 줄을 나눈다): step2 거절 이유의 경로를 `showPath`로 적게 하고, 역슬래시와 줄바꿈이 함께 든 경로로 이유가 한 줄이고 `고치는 법:`이 한 번만 나오는지 보는 테스트를 더했다.
- 2026-12-02: 계획 검증 2라운드(head `78a3479`): claude 승인(지적 없음), codex는 F1·F2 해소를 확인하고 P1 1건(PR #300 원장 F3: `showPath`가 역슬래시를 둘로 겹쳐 적으므로 거절 테스트는 원래 경로가 아니라 `showPath(경로)`를 찾아야 한다)을 냈다. 받아들여 step2 테스트 문구를 고쳤다.
- 2026-12-02T12:33:31+09:00 step1 재작업: PR #297 원장 F3과 계획 수정 PR #300(병합)에 따라 config.ts를 고친다: 폴더 부분에 역슬래시·*·?가 든 테스트 glob이면 예외를 던진다
- 2026-12-02: 계획 수정 PR #300이 병합되어 `origin/main`을 병합했다(plan.md 충돌: 진행 로그는 양쪽을 차례대로 두고, 의사결정 로그는 main의 거절 결정만 남기고 이 PR의 역슬래시 glob 빼기 결정과 그에 따른 발견 사항을 지웠다. step 파일은 main과 같다). 고친 step1 지시서대로 config.ts를 고쳤다: 역슬래시 glob을 빼던 것을 없애고, 폴더 부분에 역슬래시·`*`·`?`가 든 테스트 glob이면 vitest 여부와 무관하게 예외를 던진다. 테스트를 먼저 고쳐 예외가 없어 실패하는 것(`Missing expected exception: x\y/**/*.test.ts`)을 확인한 뒤 통과시켰다. 로컬 결과: 14개 통과.
- 2026-12-02: step1 PR #297이 제작자 head 승인 뒤 병합됐다(`9fcc150`). step2 apply를 구현했다. `scripts/test/adopt.test.ts`를 먼저 써서 모듈이 없어 실패하는 것(`ERR_MODULE_NOT_FOUND`)을 확인했다. 그 뒤 `scripts/adopt/manifest.ts`·`apply.ts`와 `adopt` 명령을 만들어 통과시켰다. 이 Windows PC의 결과는 22개 가운데 통과 19·건너뜀 3이다. 역슬래시·`*`·`?` 경로 테스트 2개는 git이 경로를 거부해서, 심볼릭 링크 테스트 1개는 링크를 만들 수 없어서 건너뛰었다. 셋 다 CI(Linux)의 `check`에서 돈다. fsmonitor와 서브모듈 필터의 대조는 이 PC에서 표식을 만들어 건너뛰지 않았다. 변이 확인: 상태 조회를 보통의 git으로 부르면 인덱스 테스트가 실패한다. 리포 설정 검사를 빼면 fsmonitor·필터·worktree 설정 테스트 3개가, 서브모듈 검사를 빼면 서브모듈 거절 테스트가 실패한다.
- 2026-12-02T14:49:38+09:00 step2 재작업: PR #301 검증 1라운드(head ce9ad5b)에서 codex P0 1건·P1 2건(F1 검사와 쓰기 사이에 경로가 링크로 바뀌면 검사 밖에 쓴다, F2 아직 없는 두 경로의 대소문자 충돌을 놓친다, F3 중첩 package.json이 FIFO면 멈춘다)을 받아 apply.ts를 고친다
- 2026-12-02: PR #301 원장 F1~F3을 고쳤다(아래 의사결정 로그). 회귀 테스트 4개를 먼저 더했고, 고치기 전 구현에 새 export 자리만 붙여 돌려 F1·F2·F3 테스트가 실패하는 것을 확인했다. 그 뒤 고쳐 통과시켰다.
  - F1: 계획 뒤 `.gitignore`를 다른 파일로 바꾸거나, `scripts`를 대상 밖 junction으로 바꾸거나, `.gitignore`를 대상 밖 파일 링크로 바꾸면 그 자리에서 멈추고 바뀐 곳에 쓰지 않는다.
  - F2: 대소문자만 다른 두 파일을 가진 작은 템플릿이면 dry-run과 적용이 모두 거절된다.
  - F3: 폴더인 `package.json`과 FIFO인 `package.json`이면 거절한다. FIFO 경우는 시간 제한이 있는 자식 프로세스로 확인한다.
  - 이 PC의 결과는 26개 가운데 통과 22·건너뜀 4다. 건너뛴 넷은 FIFO, 심볼릭 링크, 역슬래시·`*`·`?` 경로 둘이고 CI(Linux)에서 돈다. 1라운드의 CI `check`에서 앞의 건너뛴 3개가 통과했다.
- 2026-12-02T15:29:42+09:00 step2 재작업: PR #301 검증 2라운드(head 1544180)에서 codex가 F1을 다시 열고(상위 폴더 검사 뒤 절대 경로로 mkdir·open을 불러 그 사이 링크로 바뀌면 밖에 만든다) P1 1건(F4 병합 대상의 내용이 같은 크기로 바뀌면 놓친다)을 냈다. apply.ts의 쓰기 단계를 고친다
- 2026-12-02: PR #301 원장 F1(다시 열림)과 F4를 고쳤다(아래 의사결정 로그의 쓰기 단계 결정을 고쳐 적었다). 회귀 테스트 2개를 더했다.
  - F1: `process.chdir`를 가로채, 막 만들고 확인한 `scripts` 폴더를 들어가기 직전에 대상 밖 junction으로 바꾼다. 그래도 밖에 아무것도 생기지 않고 멈춘다.
  - F4: codex 재현 시나리오대로 계획 뒤 `.gitignore`를 같은 크기의 다른 내용으로 바꾸면 덧붙이지 않고 멈춘다.
  - 두 테스트는 직전 구현에서 실패한다. F1 테스트는 직전 구현이 `chdir`를 쓰지 않아 바꿔치기가 일어나지 않아서, F4 테스트는 이미 있는 줄을 다시 덧붙여서다. 이 PC의 결과는 28개 가운데 통과 24·건너뜀 4다.
- 2026-12-02T16:13:17+09:00 step2 재작업: PR #301 검증 3라운드(head 266b4b1)에서 codex가 F1을 다시 열었다 — 확인한 상위 폴더를 lstat 직후 대상 밖으로 옮기고 원래 자리에 그 폴더를 가리키는 링크를 두면 들어간 곳의 정체가 같아 검사를 통과한다
- 2026-12-02: PR #301 원장 F1(3라운드)을 고쳤다. 들어간 뒤 현재 폴더가 확인한 폴더 체인 그대로인지 본다(`inChain`: `lstat('.')`이 링크가 아닌 폴더이고 정체가 같으며, `..`을 올라가며 루트까지 정체가 같다). 의사결정 로그의 쓰기 단계 결정에 이유와 Windows 실측, 남는 위험을 적었다.
  - 회귀 테스트: codex 시나리오대로 `process.chdir`를 가로채, 막 만들고 확인한 `scripts`를 들어가기 직전에 대상 밖으로 옮기고 그 자리에 옮긴 폴더를 가리키는 링크를 둔다. 직전 구현에서는 첫 파일이 옮겨진 폴더에 쓰여 실패하고, 고친 구현에서는 밖에 아무것도 생기지 않고 멈춘다.
  - 변이 검사: `lstat('.')`을 `stat('.')`으로 바꾸면 이 PC(Windows)에서 이 테스트가 실패한다. `..` 검사는 CI의 Linux 테스트가 같은 테스트로 확인한다. 이 PC의 결과는 29개 가운데 통과 25·건너뜀 4다.
- 2026-12-02: PR #301 검증 4라운드(head 4ba4a46)에서 codex가 F1을 열어 두었다(Linux에서 마지막 체인 확인과 파일 열기 사이에 폴더가 통째로 옮겨지는 창). 재판정 3회 뒤라 `pr-state`가 "오래 열린 지적"으로 알렸고, 절차서 8절대로 더 고치기 전에 제작자에게 물었다(선택지: 남은 위험 수용 / A 한 번 더 고치기 / B 범위 줄이기 / C 포기).
  - 제작자는 남은 위험 수용을 골랐다(대화). 받아들인 위험은 의사결정 로그의 쓰기 단계 결정 "남는 위험"이다. 제작자 계정의 승인 댓글로 원장의 F1이 `accepted`가 됐고, codex 판정을 다시 돌려 승인을 받았다. PR #301은 제작자 head 승인으로 병합됐다.
- 2026-12-02: step3 docs 시작(`feat/20261201-harness-adopt-s3`).
- 2026-12-02: step3 구현. 테스트(`scripts/test/adopt-docs.test.ts`, 9개)를 먼저 쓰고 모듈이 없어 실패하는 것(`ERR_MODULE_NOT_FOUND`)을 확인한 뒤 구현했다.
  - `scripts/adopt/docs.ts`: 문서 골격의 내용(`AGENTS.md` 소개 바꾸기, 앞에 붙이기, `ARCHITECTURE.md`, 기술 부채 표, `docs/index.md`와 그 `## 하네스` 절).
  - `scripts/adopt/todo.ts`: 사람 할 일 항목, `docs/harness-setup.md`의 내용, 적용 직후 점검의 글.
  - `scripts/adopt/apply.ts`: 문서 골격·색인·사람 할 일 문서의 할 일, 앞에 붙이는 고치기, 적용 뒤 점검과 출력.
  - step2 테스트 두 곳을 이번 동작에 맞게 고쳤다: 문서 골격이 없어야 한다는 단언을 생성 출력 단언으로 바꾸고, 대소문자 충돌 테스트의 작은 템플릿에 문서 골격의 원본(`AGENTS.md` 등)을 넣었다. 그 파일이 없는 템플릿은 이제 "템플릿 HEAD에 AGENTS.md이 없다"로 먼저 거절된다.
  - 이 PC의 결과: `adopt-docs.test.ts`와 `adopt.test.ts` 38개 가운데 통과 34, 건너뜀 4(step2와 같은 넷).
  - 변이 검사 셋이 모두 테스트에 걸렸다: 점검을 검사마다 따로 잡지 않기(F8 테스트), 원래 색인이 링크한 문서를 다시 적기, 앞에 붙이기를 원래 끝부터 쓰기(이미 있는 문서 테스트).
  - 예제 pnpm 대상에 적용해 만든 문서를 눈으로 확인하고 고쳤다: 코드 스팬 바로 뒤의 조사를 없앴고, Node에서는 `verify`를 "찾지 못한 표준 명령" 항목에서 뺐다(웹 verify 준비 항목과 겹친다).

## 의사결정 로그

- 결정: 실행 위치, 자동 구성 범위, 사람 할 일 전달 방식, 스택 범위는 제작자가 정했다(목표의 1~4, 2026-12-01 대화). / 이유: 결과가 크게 갈리는 요구사항이라 시작 전에 물었다(절차서 7절). / 버린 대안: 사용자 전역 스킬로 기존 프로젝트 폴더에서 바로 부르기(전역 설치라는 사람 단계가 늘고 템플릿 위치를 알아야 한다), 사람 할 일을 터미널에만 출력하기, GitHub Issue로 등록하기(처음 도입하는 리포에는 원격·라벨·봇 권한이 없다), 주요 스택 자동 추론, 에이전트가 판단해 값을 넘기기.
- 결정: 대상 폴더에 쓰는 일은 검토된 명령(`adopt`)만 한다. 스킬을 따르는 에이전트는 대상의 파일을 Write·Edit나 임의의 셸 명령으로 고치지 않는다. / 이유: L1 훅이 리포 밖 파일 쓰기를 R3으로 막고, `docs/SECURITY.md` "테스트 리포 준비"가 "Bash로 돌려 쓰지 않는다"를 정했다. `init --repo`(#208)처럼 경계 검사를 갖춘 명령이 쓰는 것은 그 원칙 안이다. 제작자가 결정 1에서 이 방식을 골랐다. / 버린 대안: 훅에 대상 폴더 예외 두기(TD-46과 같은 질문으로 정하지 않았다).
- 결정: 위험도 high, 계획을 나누지 않는다. / 이유: 다른 리포의 파일을 쓰는 경계(#208에서 같은 이유로 high)이고, 분석 결과가 대상의 `riskPaths`·`protectedPaths`(어떤 변경에 제작자 승인이 필요한가)를 정하므로 분석 step도 보안 결정이다. 분석만 떼면 쓰는 곳이 없는 계획이 된다. / 버린 대안: 분석·문서(normal)와 적용(high)을 두 Issue로 나누기.
- 결정: 복사 원본은 템플릿 리포의 HEAD 커밋 트리다. / 이유: 작업 트리를 읽으면 커밋하지 않은 변경, `node_modules`, `.env` 같은 추적하지 않는 파일이 들어갈 수 있다. / 버린 대안: 작업 트리 복사, `git archive`를 셸로 풀기(Windows의 `tar` 차이와 경계 검사를 함께 하기 어렵다).
- 결정: 템플릿의 `lab/`(실험 기록, 69개 파일, 약 2.1MB)을 함께 복사한다. / 이유: 실측(2026-12-01): `lab/`을 뺀 묶음을 임시 리포에 풀면 doc-lint가 깨진 링크 11건으로 실패한다(`docs/decisions/ADR-0007`·`ADR-0008`, `docs/harness/actions-cost.md`, `profiles/web/README.md`가 `lab/`의 README를 가리킨다. `docs/index.md`는 새로 만드므로 뺀다). 넣으면 통과한다. 테스트 리포 도입(#102 step6)도 트리 전체를 올렸다. / 버린 대안: 그 문서들을 대상의 `docLint.exclude`에 넣기(검사 약화, R4), 대상마다 템플릿 문서의 링크를 고치기(템플릿을 갱신할 때 어긋난다).
- 결정: 이미 있는 파일은 덮어쓰지 않는다. 고치는 것은 병합 대상 다섯 개(`.gitignore`·`.prettierignore`는 빠진 줄 덧붙이기, `AGENTS.md`·`CLAUDE.md`는 하네스 내용을 앞에 두고 원래 내용을 뒤에 그대로, `docs/index.md`는 하네스 절 덧붙이기)뿐이다. / 이유: 대상은 사람이 만든 제품 리포다. 원래 내용을 그대로 남겨 diff로 검토할 수 있게 한다. / 버린 대안: 이미 있는 설정 파일(JSON·YAML·JS)의 구조 병합(대상의 동작을 바꾸고 규칙이 파일마다 다르다).
- 결정: 대상의 `stage`는 `build`로 둔다. / 이유: `operation`은 코드 오너 리뷰 필수, 봇의 `workflow` 권한 회수, 필수 체크 등록이 끝난 뒤의 상태다(설계서 10.4절, `docs/SECURITY.md` "운영 전환까지의 제작자 작업"). 그 전에 `operation`이면 CODEOWNERS를 반드시 요구하고 보호 경로 PR을 위험도 높음으로 올리지만 그 승인을 걸 설정이 아직 없다. 운영 전환은 사람 할 일의 마지막 묶음이다. 도입 PR 자체는 하네스가 main에 들어가기 전이라 `check`만 돈다(16절). / 버린 대안: `operation`으로 도입(설계서 16절의 "운영 단계로 도입"을 문자 그대로 따르기).
- 결정: `package.json`의 `type`이 `commonjs`면 거절한다. 없으면 진행하고 사람 할 일에 적는다. / 이유: 실측(2026-12-01, Node 24.12): `type`이 없으면 ESM `.ts`가 `MODULE_TYPELESS_PACKAGE_JSON` 경고와 함께 돈다. `commonjs`를 적으면 실행이 실패한다. 그러면 L1 훅이 종료 코드 1로 끝나 아무것도 막지 못한다(설계서 13.1절 "남는 위험"). 조용히 열린 훅을 남기느니 적용하지 않는다. / 버린 대안: `scripts/package.json`에 `type: module`을 두기(대상에 이미 `scripts/`가 있으면 그 안의 CommonJS 파일이 깨진다).
- 결정: pnpm이 아닌 프로젝트는 `deps.lockfiles`를 비우고 사람 할 일에 적는다. / 이유: `deps-guard`는 pnpm lockfile만 읽는다(`parsePnpmLock`). `package-lock.json`을 넣으면 새 패키지를 하나도 보지 못한 채 통과해 의존성 통제(R17)가 동작하는 것처럼 보인다. / 버린 대안: 감지한 lockfile을 그대로 넣기.
- 결정: `--owner`·`--bot`의 기본값은 템플릿 설정의 값이고, 검증 App(`ci.recorderAppId`·`recorderBot`)도 템플릿 값을 쓴다. / 이유: 같은 제작자가 자기 다른 프로젝트에 들이는 경우가 기본이고, App은 같은 계정의 여러 리포에 설치할 수 있다(테스트 리포 선례). dry-run이 값을 보이고 스킬이 제작자 확인을 받는다. / 버린 대안: 값을 반드시 받기(같은 값을 매번 적게 된다).
- 결정: 스킬 이름은 `harness`다. / 이유: 제작자가 `/harness`를 요청했다. Issue 댓글 명령 `/harness accept`(절차서 1절)와 글자가 같지만 쓰는 곳(Claude Code 입력과 GitHub 댓글)이 달라 겹치지 않는다. / 버린 대안: `harness-adopt`.
- 결정: 대상에서 부르는 git은 모두 `git --no-optional-locks -c core.fsmonitor=false`로 부르고(`targetGit`), 대상의 리포 설정에 필터(`clean`·`smudge`·`process`), 프로그램 경로인 `core.fsmonitor`, `include.path`·`includeIf.*.path`가 있으면 거절한다. 리포 설정은 `git config --local --list`로 읽고, 그 안의 `extensions.worktreeConfig`가 참이면 `git config --worktree --list`도 읽는다. 전역·시스템 설정은 보지 않는다. / 이유: 원장 F3·F5. 실측(2026-12-01, 임시 리포): `extensions.worktreeConfig`를 켜고 `git config --worktree`로 둔 필터는 `--local` 목록에 없고 `--worktree` 목록에만 나오며(include는 따라가지 않는다), `git status`가 그 필터를 실행했다. worktree 설정이 꺼져 있으면 git이 `config.worktree`를 읽지 않고, worktree가 둘 이상이면 `--worktree`가 종료 128로 실패하므로 켜져 있을 때만 읽는다(F3 2라운드). 조회 명령도 인덱스를 다시 쓰고(dry-run이 대상을 바꾼다), fsmonitor·필터는 대상 리포가 정한 프로그램을 실행한다. 명령줄 `-c`로 fsmonitor는 끌 수 있지만 필터는 속성마다 다르고, 적용 뒤 점검의 doc-lint가 부르는 git은 `targetGit`을 거치지 않으며, include로 끌어온 설정은 목록으로 볼 수 없어 거절이 단순하다. 전역 설정은 이 PC 사용자가 정한 것이다. / 버린 대안: 필터를 `-c filter.<이름>.clean=` 식으로 하나씩 끄기(이름을 다 알아야 하고 놓치면 실행된다), 대상의 리포 설정을 고치기(대상의 git 상태를 바꾼다).
- 결정: 쓸 경로에 `.git` 구간이 있거나, 경로나 상위 경로가 심볼릭 링크(Windows junction 포함)면 링크가 대상 안을 가리켜도 거절한다. / 이유: 원장 F2. 추적된 `.gitignore`가 `.git/config`를 가리키는 링크면 병합이 git 설정을 바꾼다. 링크를 따라 쓴 변경은 대상의 diff에 보이지 않는다. 실제 위치가 대상 안인지만 보면(`resolvesInside`) 막지 못한다. / 버린 대안: 링크를 풀어 실제 위치가 대상 안이고 git 디렉터리 밖이면 허용하기(검토자가 diff로 볼 수 없는 쓰기가 남는다).
- 결정: 루트 `package.json`만이 아니라 만들 `.ts`·`.js` 파일마다 가장 가까운 `package.json`의 `type`을 본다. / 이유: 원장 F4. 대상에 이미 `scripts/package.json`(`type: commonjs`)이나 `lab/package.json`이 있으면 그 아래 하네스 파일은 CommonJS로 읽혀 실행되지 않고 L1 훅이 막지 못한다. JSON으로 읽히지 않는 `package.json`도 Node가 실행을 거부하므로 같이 거절한다. / 버린 대안: 루트만 보기, 중첩 `package.json`을 고치기(대상의 동작을 바꾼다, 비범위).
- 결정: 템플릿과 같은 리포인지는 경로와 함께 공용 git 디렉터리(`git rev-parse --git-common-dir`)로도 본다. / 이유: 원장 F6. 템플릿의 다른 worktree는 경로가 겹치지 않지만 같은 리포라, 적용하면 템플릿 브랜치에 하네스 파일이 겹쳐 쓰인다. / 버린 대안: 경로만 비교하기.
- 결정: 대상 `riskPaths`에서 같은 glob이 여럿이면 하나로 합치고 가장 높은 등급을 쓴다. / 이유: 원장 F7. 1라운드 계획은 "같은 glob이 이미 있으면 더하지 않는다"여서, 최상위 `security/`처럼 소스 폴더이면서 높은 위험 폴더인 곳은 `security/**` normal만 남아 그 경로의 변경이 high로 판정되지 않았다. `assessRisk`는 맞는 항목 가운데 가장 높은 등급을 쓰므로 등급을 올려 합치면 판정이 맞고, 한 glob에 한 등급만 남아 설정을 읽는 사람도 헷갈리지 않는다. / 버린 대안: 중복을 그대로 두기(판정은 맞지만 같은 glob에 두 등급이 보인다).
- 결정: 적용 뒤 점검(`loadConfig`·doc-lint·CODEOWNERS)은 검사마다 따로 예외를 잡아 그 검사의 실패로 적고, 사람 할 일 문서를 끝까지 쓰며 종료 코드 0을 지킨다. / 이유: 원장 F8. 대상의 기존 문서가 doc-lint 함수에서 예외(잘못된 퍼센트 인코딩의 `URIError`)를 내면, 파일은 이미 썼는데 사람 할 일 문서가 반쯤 남고 종료 코드가 1이 된다. 점검 결과는 사람 할 일이라는 제작자 결정(3)과 맞지 않는다. / 버린 대안: 점검 전체를 하나의 `try`로 감싸기(한 검사의 예외가 나머지 결과를 가린다).
- 결정: 적용 뒤 점검 결과는 이번 실행이 만든 `docs/harness-setup.md`에만 덧붙인다. 대상에 그 파일이 이미 있으면 바이트를 그대로 두고, 사람 할 일과 점검 결과를 표준 출력에만 낸다. / 이유: 원장 F10. 이미 있는 파일은 병합 대상 다섯 개 말고는 바꾸지 않는다(수용 기준 4). 스킬이 출력을 대화에 요약하므로 사람 할 일은 전달된다. / 버린 대안: 이미 있으면 다른 이름(`docs/harness-setup-2.md` 등)으로 만들기(같은 내용의 문서가 둘이 되고 어느 쪽이 맞는지 헷갈린다), 이미 있는 문서에 덧붙이기(병합 대상이 늘어난다).
- 결정: 인덱스에 서브모듈(gitlink)이 있는 대상은 `git status` 전에 거절한다. 서브모듈이 있는 리포는 이번 범위 밖이다. / 이유: 원장 F11. 실측(2026-12-01, 임시 리포): 상위 리포 설정이 깨끗해도 기본 `git status`가 초기화된 서브모듈의 작업 트리를 조회하면서 서브모듈 설정의 `filter.x.clean`을 실행했다. `--ignore-submodules=all`이면 실행하지 않았다. 그래도 거절을 고른 것은, 쓸 경로가 서브모듈 작업 트리 안이면 다른 리포의 파일을 바꾸게 되고 서브모듈마다 설정 검사를 되풀이해야 하기 때문이다. 서브모듈은 웹 프로젝트에서 드물다. / 버린 대안: `git status --ignore-submodules=all`만 쓰기(서브모듈 안 쓰기와 적용 뒤 점검의 git 조회가 남는다), 서브모듈마다 설정 검사를 되풀이하기(중첩 서브모듈까지 따라가야 한다).
- 결정: 기본 브랜치는 step0 지시서의 `git symbolic-ref --short …`가 아니라 `git symbolic-ref refs/remotes/origin/HEAD`·`git symbolic-ref HEAD`의 전체 ref에서 `refs/remotes/origin/`·`refs/heads/`를 떼어 읽는다. 지시서와 다른 구현이다. / 이유: 원장 F14. 같은 이름의 로컬 브랜치(`origin/main`)가 있으면 `--short` 출력이 `remotes/origin/main`으로 바뀌어 `origin/` 뒤를 떼는 규칙이 원격 기본 브랜치를 놓친다(테스트로 재현). 지시서가 정한 결과(origin/HEAD가 가리키는 브랜치, 없으면 현재 브랜치)는 그대로다. step 실행 PR은 자기 step의 작업 섹션을 바꿀 수 없어(`plan-gate`) 여기에 적는다. / 버린 대안: `--short` 출력의 `remotes/origin/` 꼴도 받기(git이 줄이는 규칙에 기댄다).
- 결정: 추적하는 파일 경로에 역슬래시(`\`)·`*`·`?`가 하나라도 있는 대상은 적용 전에 거절한다(step2 거절 5. 이유에 넣는 경로는 `showPath`로 한 줄에 적는다, PR #300 원장 F2). `adoptConfig`는 폴더 부분에 그 글자가 든 테스트 glob을 받으면 예외를 던진다(거절을 거친 입력에는 없다). `*`·`?`도 같은 이유다(PR #300 원장 F1): 하네스 glob(`globToRegExp`)은 둘을 와일드카드로 읽고 글자 그대로 쓰는 표기가 없어서, 이름이 `*`인 폴더의 `*/**/*.test.ts`는 `e2e/smoke.test.ts`에도 맞는다. Windows의 git은 `*`·`?`가 든 경로도 넣지 못한다(같은 실측). 맨 앞의 "영문자:"(`a:ui/` 같은 POSIX 폴더)는 거절하지 않고 `testEffect.files`에서 `?:`로 바꾼다. / 이유: PR #297 원장 F1~F3. 하네스의 경로 판정 `matchesAny`(보호 경로, 테스트 실효성, `testInertPaths`, PR 크기 제외)는 파일 경로의 역슬래시를 `/`로 바꿔 견준다. 그래서 `e2e\unit/a.spec.ts`와 `e2e/unit/a.spec.ts`를 구별할 수 없고, 맨 앞이 역슬래시인 `\unit/a.spec.ts`는 맨 앞 `/`를 거부하는 설정 경로 검사 안에서 빈 문자열에도 맞는 `*`·`**`로만 고를 수 있어 `e2e/unit/…`에도 맞는다. 그 파일만 고르는 glob이 없으므로 넣으면 다른 경로가 섞이고(F2) 빼면 검사에서 빠진다(F3). 실효성 검사만의 문제가 아니라 그런 리포는 하네스의 다른 경로 판정도 맞지 않는다. 실측(2026-12-02, git 2.52.0.windows.1): Windows의 git은 그런 경로를 인덱스에 넣지 못한다(`error: Invalid path 'x\y.test.ts'`). 제작자의 Windows PC에서 체크아웃할 수 없는 리포라 거절의 비용이 작다. "영문자:"는 `?:`가 둘째 글자가 `:`인 폴더에만 맞아 `e2e/`를 고르지 않으므로 거절하지 않는다(F1). / 버린 대안: `matchesAny`를 POSIX의 리터럴 역슬래시를 구분하게 고치기(모든 게이트가 쓰는 공용 함수이고 Windows 경로 처리를 함께 바꿔야 한다, 이 계획의 범위 밖), 역슬래시 glob을 `**`로 넓히기(F2), 빼기(F3), 제작자가 남은 위험을 받아들이기(그런 리포를 들이면 실효성 검사 밖의 판정도 틀린다).
- 결정: `.prettierignore`에 더하는 줄은 루트 기준으로 적는다(`/scripts/`, `/scripts/harness.ts`). step2 지시서의 예시(`scripts/`)와 다른 구현이다. / 이유: gitignore 문법에서 끝에만 `/`가 있는 한 구간 패턴(`scripts/`)은 어느 깊이의 같은 이름 폴더에도 맞는다. 그래서 대상의 `src/scripts/` 같은 원래 파일까지 Prettier 검사에서 빠진다(검사 약화, R4). 지시서가 정한 결과(이번에 만든 하네스 파일만 빼고 대상이 원래 갖던 파일은 계속 검사받는다)는 그대로다. step 실행 PR은 자기 step의 작업 섹션을 바꿀 수 없어(`plan-gate`) 여기에 적는다. / 버린 대안: 예시대로 앞의 `/` 없이 적기.
- 결정: `extensions.worktreeConfig`가 켜져 있어도 그 worktree의 `config.worktree` 파일이 없으면 `git config --worktree --list`를 부르지 않는다. 파일이 있는데 조회가 실패하면 지시서대로 거절한다. / 이유: 실측(2026-12-02, git 2.52.0.windows.1): 켜져 있고 그 파일이 없으면 `--worktree --list`가 `unable to read config file '.git/config.worktree'`로 종료 128이다. 지시서의 "조회가 실패하면 거절"을 그대로 따르면 worktree별 설정이 하나도 없는 리포를 거절한다. 파일이 없으면 git이 읽을 worktree별 설정도 없다. / 버린 대안: 조회가 실패하면 늘 거절하기.
- 결정: 고칠 병합 대상(`.gitignore`·`.prettierignore`)이 있는데 일반 파일이 아니면(폴더, FIFO 같은 특수 파일) 거절한다. 지시서의 "놓일 자리가 폴더면 거절"을 넓혔다. / 이유: 무시 규칙으로 `git status`에 보이지 않는 FIFO를 읽으면 명령이 끝나지 않는다. / 버린 대안: 폴더만 거절하기.
- 결정: 쓰기 단계는 할 일마다 경로 검사(거절 8의 첫 네 가지)를 다시 한 뒤, 현재 폴더를 폴더 핸들처럼 써서 확인한 폴더 안에서만 만들고 연다(PR #301 원장 F1·F4).
  - 대상 루트로 `chdir`하고, 현재 폴더가 확인한 체인 그대로인지 본다(아래). 처음 체인은 검사 때 기록한 루트의 정체(장치·아이노드 번호) 하나다.
  - 상위 폴더는 한 구간씩 들어간다. 없으면 한 구간 이름으로 만들고(현재 폴더 안에만 생긴다), `lstat`으로 링크가 아닌 폴더인지 본 뒤 들어가 그 정체를 체인에 더하고, 현재 폴더가 체인 그대로일 때만 나아간다.
  - 체인 그대로라는 것은 두 가지다. `lstat('.')`이 링크가 아닌 폴더이고 정체가 체인의 마지막과 같다. `..`, `../..`…의 정체가 체인을 거꾸로 따라 루트까지 같다(PR #301 원장 F1 3라운드).
  - 파일은 그 폴더 안에서 한 구간 이름으로만 연다. 새 파일은 `O_EXCL`(그 자리의 링크를 따라가지 않는다)로 만든다.
  - 고칠 파일은 계획 때 연 파일의 정체와 바이트를 기록한다. 쓸 때는 `O_APPEND`로 열어 정체·링크 수 1과 지금 바이트가 같을 때만 덧붙인 부분을 쓴다. 원본을 잘라내지 않는다. 마지막 구간의 링크는 `O_NOFOLLOW`가 있는 OS에서 열 때 거부되고, Windows에서는 정체 확인이 가린다.
  - 어긋나면 그 자리에서 멈추고 표준 오류에 그때까지 쓴 파일 수를 적고 종료 코드는 1이다(`WriteStop`). 대상을 되돌리지 않는다(R14).
  - 이유: 검사와 쓰기 사이에 다른 프로세스가 경로를 링크로 바꾸면 검사하지 않은 곳에 쓸 수 있다(F1). 2라운드 구현은 상위 폴더 검사 뒤 절대 경로로 `mkdir`·`open`을 불러, 그 사이 상위 폴더가 링크로 바뀌면 다시 검사하기 전에 밖에 폴더나 빈 파일이 생겼다(F1 다시 열림). Node에는 폴더 핸들 기준으로 여는 `openat`이 없다. 현재 폴더는 들어간 순간의 폴더에 묶이므로, 한 구간 이름의 `mkdir`·`open`은 그 폴더 밖으로 나가지 못한다. 들어가는 순간 구간이 다른 폴더나 링크로 바뀌면 들어간 곳의 정체가 달라 아무것도 만들기 전에 멈춘다. 3라운드에서 codex는 정체만 보면 막지 못하는 경우를 짚었다. 확인한 폴더를 통째로 대상 밖으로 옮기고 원래 자리에 그 폴더를 가리키는 링크를 두면, 들어간 곳의 정체가 확인한 것과 같다(테스트로 재현했다. 직전 구현은 첫 파일을 옮겨진 폴더에 썼다). 그래서 체인을 본다. Linux 등에서는 현재 폴더가 폴더 자체에 묶이고 `..`이 실제 상위 폴더라, 옮겨졌으면 `..`이 달라진다. Windows에서는 Node가 상대 경로를 현재 폴더의 경로 문자열로 풀고 `..`도 글자로 줄인다. 그래서 `lstat('.')`이 그 경로의 마지막 구간이 링크(junction)인지 본다. 실측(2026-12-02, Windows 11): 어떤 프로세스가 들어가 있는 폴더와 그 상위 폴더는 다른 프로세스가 옮기지 못한다(`EBUSY`·`EPERM`). 형제 폴더는 옮겨진다. 그래서 확인한 뒤 경로가 고정된다. 같은 크기로 내용이 바뀐 병합 대상은 정체·크기로 가리지 못해 이미 있는 줄을 다시 덧붙였다(F4).
  - 남는 위험(Linux 등): 마지막 확인 뒤 파일을 열기 전에 확인한 폴더가 통째로 대상 밖으로 옮겨지면, 파일은 옮겨진 그 폴더 안에 생긴다. 링크를 따라가거나 확인하지 않은 폴더에 쓰지는 않는다. `openat`으로 구간마다 여는 구현도 연 폴더가 옮겨지는 것은 막지 못해 같은 한계가 있다. 대상의 폴더를 옮길 수 있는 프로세스는 대상의 `.git/config`와 훅도 바꿀 수 있어 이 명령이 막을 대상이 아니다. Windows에서는 위 실측대로 이 창이 없다.
  - 버린 대안: 절대 경로로 쓰고 연 뒤에 정체 확인하기(2라운드, 밖에 빈 파일이 생길 수 있다), 임시 파일에 써서 이름 바꾸기(병합 대상의 정체와 권한이 바뀌고 같은 경쟁이 남는다), 연 뒤에 체인을 한 번 더 보기(확인과 쓰기 사이의 창이 그대로 남고 테스트로 확인할 수 없다).
- 결정: 목적지 충돌은 `fileKey`를 소문자로 바꿔 견준다(PR #301 원장 F2). / 이유: `fileKey`는 아직 없는 구간을 원래 철자로 붙인다. 그래서 대소문자를 가리지 않는 파일 시스템에서 같은 파일이 되는 두 새 경로(`scripts/Example.ts`, `scripts/example.ts`)를 적용 전에 가리지 못하고, 적용 중에 둘째 쓰기가 실패해 반쯤 적용된 대상이 남는다. 대소문자를 가리는 파일 시스템에서도 거절된다. 그런 템플릿은 Windows에서 체크아웃할 수 없어 실제로 쓸 일이 없다. / 버린 대안: 대상 파일 시스템이 대소문자를 가리는지 알아보고 그때만 견주기(쓰기 검사가 필요하고 폴더마다 다를 수 있다).
- 결정: `package.json`(패키지 범위 검사)과 병합 대상은 일반 파일일 때만 읽는다(PR #301 원장 F3). 읽을 때 링크를 따라가지 않고(`O_NOFOLLOW`) 특수 파일을 열 때 기다리지 않게(`O_NONBLOCK`) 연다. 연 뒤 정체가 일반 파일인지 다시 본다. / 이유: 무시 규칙으로 감춘 FIFO `package.json`은 `git status`를 통과하고, 읽으면 dry-run도 끝나지 않는다. / 버린 대안: `lstat`만 보고 경로로 읽기(그 사이 바뀔 수 있다).
- 결정: 이미 있는 `AGENTS.md`·`CLAUDE.md`를 고칠 때(하네스 내용을 앞에 둔다) 쓰기 단계는 `O_APPEND` 없이 열어, 계획 때 읽은 바이트와 지금 바이트가 같은지 본 뒤 처음부터 새 내용 전체를 쓴다. 새 내용이 원래 바이트로 시작하면(덧붙이기) 원래 끝부터 쓴다. 계획에는 크기 대신 원래 바이트를 둔다(`base.data`). / 이유: step2의 쓰기 단계는 덧붙이기만 했다. 앞에 붙이려면 원래 자리를 덮어써야 한다. 정체·링크 수·바이트 확인(F1·F4)은 그대로이고, 새 내용은 원래 바이트를 품고 더 길어 잘라낼 것이 없다. 남는 위험: 쓰는 도중에 프로세스가 죽으면 그 파일이 반쯤 바뀐 채 남을 수 있다. 대상은 깨끗한 작업 트리에서 시작하므로 추적된 원본은 `git checkout`으로 되돌릴 수 있다. / 버린 대안: 임시 파일에 써서 이름 바꾸기(F1 결정과 같은 이유로 버렸다), 원래 내용 뒤에 하네스 내용을 붙이기(지시서와 제작자 결정이 하네스 지침을 앞에 둔다).
- 결정: 적용 뒤 점검의 doc-lint는 `docLint`를 직접 부르지 않고 `check`가 쓰는 진입점 `docLintGate`로 부른다. 지시서와 다른 구현이다. / 이유: 커밋이 없는 대상(`git init` 직후의 깨끗한 리포)에서 `docLint`는 커밋 시각을 읽다 `DocLintReadError`를 던진다. 그러면 대상의 `check`는 통과하는데 점검만 "예외"로 적힌다. `docLintGate`는 그 경우 커밋 시각 검사만 건너뛰고, git 읽기 실패는 오류 한 건으로 낸다. 그 밖의 예외(잘못된 퍼센트 인코딩의 `URIError`, 원장 F8)는 그대로 던져 점검이 `예외:`로 적는다. / 버린 대안: 지시서대로 `docLint`를 부르기.
- 결정: `loadConfig`가 `ConfigError`로 실패하면 그 메시지를 설정 검사의 오류 줄로 적는다(`예외:`가 아니다). 다른 예외만 `예외: <이름>: <메시지>`로 적는다. / 이유: `ConfigError`는 설정 검사의 보통 실패다. 지시서의 "예외"는 검사 함수가 뜻밖에 던진 것(F8)이다.
- 결정: `docs/index.md`가 링크할 문서는 이번에 만들거나 복사하는 docs/ 문서 가운데, docs/ 바로 아래 문서와 하위 폴더의 `index.md`, 그리고 "이번에 그 폴더의 `index.md`를 만들지 않는" 문서다. 지시서의 "index.md가 없는 하위 폴더(`docs/harness/`)의 문서"를 넓혔다. / 이유: 대상에 이미 `docs/decisions/index.md`가 있으면 템플릿의 색인은 복사되지 않고, 대상의 색인은 하네스의 ADR을 링크하지 않는다. 그 폴더의 문서도 `docs/index.md`가 링크해야 doc-lint 2를 지킨다. 템플릿만 있는 보통의 경우는 지시서의 목록과 같다. 대상 문서는 `doc-lint`의 `NO_FRONTMATTER`로 고른다. 그래서 `scripts/gates/doc-lint.ts`에서 그 상수를 내보내기만 했다(동작은 같다). 그 파일은 계획의 "관련 파일"에서 "읽기만"이었다. "관련 파일"을 고치면 계획 승인이 무효가 되어 고치지 않고, 범위 경고(R18)에는 PR 본문에 이유를 적는다. / 버린 대안: 그 목록을 `docs.ts`에 다시 적기(doc-lint와 어긋날 수 있다).
- 결정: 사람 할 일과 문서 골격에 넣는 대상의 이름(패키지 이름, 폴더, glob, 계정, 브랜치)은 한 줄 코드 스팬으로 적는다. 제어 문자는 `showPath`로, 백틱은 `\u{60}`으로 글자로 펼친다. 점검 오류는 코드 블록에 넣고 백틱 세 개 이상은 같은 식으로 펼친다. / 이유: 대상의 이름이 `[x](y)` 꼴이면 doc-lint가 링크로 읽어 깨진 링크 오류를 내고, 백틱이나 줄바꿈이 있으면 문서의 서식이 깨진다. 이 문서는 대상 리포에 커밋된다.

## 발견 사항

- 하네스 스크립트는 런타임에 npm 패키지를 쓰지 않는다(`prettier` import는 테스트에만 있다). 대상 리포에 하네스용 의존성을 더할 필요가 없고, 필요한 것은 표준 명령이 부르는 도구뿐이다. → 처리: 해당 없음(설계에 반영)
- 대상 프로젝트의 ESLint·테스트 러너(Vitest 기본 `include`)·`tsc`·Prettier가 복사한 하네스 파일(`scripts/**`, `lab/**`)까지 검사하면 대상의 `check`가 실패한다. 설정 파일은 고치지 않으므로(비범위) `.prettierignore`만 병합하고 나머지는 제외할 경로와 함께 사람 할 일로 넘긴다. → 처리: [step3 지시서](step3.md)(사람 할 일 항목)와 [step2 지시서](step2.md)(`.prettierignore` 병합)에 반영
- 대상의 무시 규칙(`.gitignore`, `.git/info/exclude`)이 하네스 파일의 경로(`scripts/` 등)를 무시하면, `adopt`가 복사한 파일이 `git status`에 보이지 않아 도입 커밋에서 빠진다. `adopt`는 대상의 무시 규칙을 고치지 않는다(이미 있는 줄을 지우지 않는다). → 처리: [step3 지시서](step3.md)(사람 할 일 섹션 1 "도입 내용 확인"의 `git status` 항목에 무시된 하네스 파일이 없는지 `git status --ignored`로 확인하라는 말을 함께 적는다)

## 열린 질문

없음(시작 전에 제작자 결정으로 닫았다).

## 검증 방법과 결과

- step마다 지시서의 Acceptance Criteria와 `node scripts/harness.ts check`.
- 전체: step3의 테스트가 문서가 없던 Node 프로젝트(pnpm, Prettier, Vitest)에 적용한 뒤 대상의 doc-lint·`loadConfig`·CODEOWNERS 검사가 통과하는 것을 확인한다.
- 마지막 step 뒤: 제작자의 실제 기존 프로젝트 하나에 `/harness`로 dry-run을 돌려 출력과 사람 할 일을 확인한다(적용 여부는 제작자가 정한다).

## 다음 할 일

- step3 PR: 검증을 받은 뒤 `pr-ready`로 제작자 head 승인을 받는다(위험도 high). 건너뛴 테스트 4개는 CI의 `check` 결과로 확인한다.
- 병합 뒤 `new-task --plan 20261201-harness-adopt --step 4`로 step4 skill을 이어 간다.
