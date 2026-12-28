---
id: 20261228-bundle-small-fixes
issue: 331 # GitHub Issue 번호
type: feat # 브랜치 접두어
status: completed # draft | active | blocked | completed | abandoned
size: small
risk: low # low | normal | high
author: claude-code
owner: win-session
claimed_at: 2026-12-28T13:47:42+09:00
---

# 작은 수정 여러 개를 PR 하나로 묶는 규칙을 절차서와 설계서에 넣는다

- 목표: 위험도가 high가 아닌 작은 수정 여러 개를 Issue·계획·step·PR 하나로 묶을 수 있다는 규칙과 그 조건을 에이전트가 절차서에서 안다(Issue #331). 문서만 바꾸고 스크립트·검사의 동작은 그대로다.
- 변경:
  - `docs/harness/workflow.md` 1절: "작은 수정 묶기" 항목(조건, 묶지 않는 것, 계획·커밋 적는 법, 이미 있는 Issue, 막힌 수정 빼기). 2절 step 설계 원칙 1에 예외 참조.
  - `docs/harness/design.md` 4.3절·10.2절 (1): "PR 하나에 목적 하나"의 예외와 이유·대가. 8.2절 step 설계 원칙 1에 예외 참조.
  - `docs/harness/changes/20261228-bundle-small-fixes.md`: 변경 조각.
- 검증: `grep -n '작은 수정 묶기' docs/harness/workflow.md docs/harness/design.md`가 두 파일에서 나온다. `node scripts/harness.ts check` 통과.

## 관련 파일·문서

- `docs/harness/workflow.md`
- `docs/harness/design.md`
- `docs/harness/changes/20261228-bundle-small-fixes.md`
- 읽기만: `docs/decisions/ADR-0008-actions-cost.md`, `scripts/gates/pr-size.ts`

## 진행 로그

- 2026-12-28 접수: 제작자가 대화에서 PR이 많아 요금이 나오니 묶을 방법을 물었고, 작은 수정만 묶는 규칙을 문서에 넣자는 제안을 승인했다. 봇이 Issue #331을 등록했다.
- 2026-12-28 사전 리뷰 1회(`1b92679`): Claude 승인, 차단 지적 0개, P2 3개. 모두 받아들였다(`pr-size`가 문서·테스트를 세지 않는 점, 원래 Issue 다시 열기, step 설계 원칙 1의 예외 참조). Codex는 이 PC의 `CODEX_HOME` 전역 지침 파일로 판정하지 못했다(종료 코드 2). CI 판정을 받는다.
- 2026-12-28 사전 리뷰 2회(`d4b8a7a`, Claude만): 승인, 새 지적 없음. 사전 리뷰 2회: 차단 지적 0개 고침(비차단 3개 고침).

## 의사결정 로그

- 결정: 큰 기능의 step은 합치지 않는다. / 이유: 비용은 PR 수보다 push(판정 라운드) 수에 비례하고, 큰 PR은 지적과 재검증이 늘 수 있다(설계서 10.2절 "발산 원인과 대책").
- 결정: 묶은 PR의 크기 상한은 새 숫자를 만들지 않고 `pr-size` 상한을 쓴다. / 이유: 이미 재고 있는 값이다(R15).
- 결정: 계획 `risk`는 그대로 두되 초안 PR로 올리고 `pr-ready`로 제작자 승인을 한 번 요청한다. / 이유: `docs/harness/**`가 보호 경로다(절차서 5절).

## 발견 사항

- 없음

## 검증 결과

- `grep -n '작은 수정 묶기'`: `docs/harness/workflow.md`(1절, 2절 원칙 1)와 `docs/harness/design.md`(4.3절, 8.2절, 10.2절)에서 나온다.
- `node scripts/harness.ts check`(`d4b8a7a`, Windows 네이티브): 통과.
