---
id: 20261223-agents-protect
issue: 324 # GitHub Issue 번호
type: feat # 브랜치 접두어
status: completed # draft | active | blocked | completed | abandoned
size: small
risk: high # low | normal | high
author: claude-code
owner: win-session
claimed_at: 2026-12-23T11:36:33+09:00
---

# .agents/skills의 Codex용 스킬 사본을 커밋하고 .agents/**를 보호 경로에 넣는다

- 목표: Codex 세션이 스킬(지시)로 읽는 `.agents/**`를 `.claude/**`·`.codex/**`와 같이 보호 경로로 다룬다. main 체크아웃에 커밋되지 않고 남은 Codex용 스킬 사본 둘(`.claude/skills/`의 같은 스킬과 같은 내용)을 커밋해, 병합 뒤 그 사본을 치우면 `start`가 main을 다시 당길 수 있게 한다.
- 변경: `harness.config.json`의 `protectedPaths`에 `.agents/**` 한 줄, `codeowners --write`로 다시 만든 `.github/CODEOWNERS`, 실제 설정의 CODEOWNERS 규칙에 `/.claude/`·`/.codex/`·`/.agents/`가 있는지 보는 단언(`scripts/test/codeowners.test.ts`), 설계서 10.4절 보호 경로 목록에 `.agents/`, 변경 조각, 스킬 사본 `.agents/skills/harness/SKILL.md`·`.agents/skills/web-verify/SKILL.md`. adopt 분류표(`scripts/adopt/manifest.ts`)에서 템플릿 전용 스킬의 사본(`.agents/skills/harness/**`)은 원본(`.claude/skills/harness/**`)처럼 제외(skip)하고, 그 분류를 `scripts/test/adopt.test.ts`의 분류표 테스트에 단언한다.
- 검증: 단언을 먼저 더해 실패(`/.agents/`)를 본 뒤 고친다. `node --test scripts/test/codeowners.test.ts`, `node scripts/harness.ts codeowners`, 두 사본이 `.claude/skills/`의 원본과 바이트가 같은지(`cmp`), `node scripts/harness.ts check`.

## 관련 파일·문서

- `harness.config.json`(`protectedPaths`에 한 줄만)
- `.github/CODEOWNERS`
- `.agents/skills/harness/SKILL.md`
- `.agents/skills/web-verify/SKILL.md`
- `scripts/test/codeowners.test.ts`
- `scripts/adopt/manifest.ts`(skip 그룹에 한 줄만)
- `scripts/test/adopt.test.ts`(분류표 테스트의 단언만)
- `docs/harness/design.md`(10.4절 보호 경로 목록 한 줄만)
- `docs/harness/changes/20261223-agents-protect.md`
- 읽기만: `.claude/skills/harness/SKILL.md`, `.claude/skills/web-verify/SKILL.md`, `scripts/adopt/config.ts`, `scripts/gates/codeowners.ts`

## 진행 로그

- 2026-12-23 접수: 세션 시작 절차가 main 체크아웃의 추적 안 된 파일(`.agents/skills/harness/`, `.agents/skills/web-verify/`, 2026-12-16 생성) 때문에 main을 당기지 못했다. 두 파일은 `.claude/skills/`의 같은 스킬과 바이트가 같다. 제작자가 같은 날 대화에서 "커밋하고 `.agents/**`를 보호 경로에 추가"로 정해 봇이 Issue #324를 등록했다.
- 2026-12-23 구현: `codeowners.test.ts`의 실제 설정 테스트에 세 폴더 단언을 먼저 더해 `/.agents/`로 실패하는 것을 봤다. 설정에 `.agents/**`를 넣고 `codeowners --write`로 CODEOWNERS를 다시 만들었다(보호 경로 30개). 사본 둘을 main 체크아웃에서 복사했고 `cmp`로 `.claude/skills/`의 원본과 같음을 확인했다.
- 2026-12-23 이어받음: 구현 커밋(`1c73ad2`) 뒤 세션이 멈춰 push되지 않았다. 제작자가 같은 날 대화에서 다른 세션(같은 작업자 `win-session`)에게 마무리를 맡겼다. `origin/main`(`a3bfeb8`)을 병합했다(충돌 없음). `codeowners.test.ts` 7개 통과, `codeowners` 통과(보호 경로 30개), 두 사본이 `.claude/skills/`의 원본·main 체크아웃의 추적 안 된 사본과 바이트가 같다(`cmp`).
- 2026-12-23 사전 리뷰 1회(`dc15237`, Claude): P1 1개, P3 1개. 받아들였다.
  - P1: 새로 커밋한 `.agents/skills/harness/SKILL.md`가 adopt 분류표에서 `.agents/**`(copy)에 걸려 대상 리포로 복사된다. 원본 `.claude/skills/harness/**`는 skip이고 스킬 본문도 "대상에는 복사되지 않는다"고 적는다. 분류표 skip 그룹에 `.agents/skills/harness/**`를 더했다. 분류표 테스트에 두 사본의 분류(harness는 skip, web-verify는 copy)를 단언했다(고치기 전 실패 확인). 계획의 변경과 관련 파일에 두 파일을 더했다.
  - P3: "검증 결과" 절이 비었다. 완료 처리 전에 채운다.

## 의사결정 로그

- 결정: 위험도 high, 규모 small. / 이유: 보호 경로와 `harness.config.json`의 판정 관련 키(`protectedPaths`)를 바꾼다. 보호 경로를 더한 선례(#226 `20261123-results-not-inert`, `20261122-patch-not-inert`)와 같이 설정 한 줄과 생성 파일, 테스트 단언이라 소규모 계획으로 한다. 검사를 넓히는 쪽이고 약화하지 않는다.
- 결정: 새 테스트 파일을 만들지 않고 실제 설정을 보는 기존 테스트(`codeownersText: 이 리포의 보호 경로 전체가…`)에 단언을 더한다. / 이유: 그 테스트가 이미 이 리포의 보호 경로 규칙을 하나씩 단언한다. `.claude/`·`.codex/`도 함께 단언해 에이전트 지시 폴더가 빠지는 회귀를 잡는다.
- 결정: main 체크아웃의 추적 안 된 사본은 이 PR에서 지우지 않는다. / 이유: worktree 밖 파일이다(R3). 병합 뒤 main을 당기려면 그 사본을 치워야 한다(git이 추적 안 된 파일을 덮어쓰지 않는다). 내용이 같으므로 제작자가 지우거나 제작자 확인 뒤 지운다.

## 발견 사항

없음.

## 검증 결과

- `node --test scripts/test/codeowners.test.ts`: 7개 통과. 새 단언은 고치기 전 `/.agents/`로 실패했다.
- `node scripts/harness.ts codeowners`: 통과(보호 경로 30개).
- 분류표 테스트(`scripts/test/adopt.test.ts`의 "분류표: 템플릿 HEAD의 모든 파일…"): 통과. 새 단언은 고치기 전 `.agents/skills/harness/SKILL.md`로 실패했다.
- `cmp`: 두 사본이 `.claude/skills/`의 원본, main 체크아웃의 추적 안 된 사본과 같다.
- 사전 리뷰: 1회(Claude) P1 1개·P3 1개 반영, 2회 Codex 참고 판정 승인(지적 없음)·Claude 승인(P3 1개, 이 절).
- `node scripts/harness.ts check`: `complete-step` 직전에 돌린다(`check && complete-step`). 결과는 PR 본문에 적는다.
