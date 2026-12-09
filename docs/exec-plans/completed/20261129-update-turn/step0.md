# Step 0: approval-first

## 읽어야 할 파일

- `docs/exec-plans/active/20261129-update-turn/plan.md`
- `scripts/runner/pr-state.ts`(`classifyPr`, `describeVerdict`)
- `scripts/runner/next.ts`(`behind`·`approval` 처리)
- `scripts/commands/pr-ready.ts`
- `scripts/hooks/session.ts`(`describePr`)
- `docs/harness/design.md` 4.5절(뒤처진 PR 갱신 조건), 10.3절(PR 갱신 절차 4)
- `docs/harness/workflow.md` 5절("승인 요청 전 조건", "main에 뒤처지거나 충돌한 PR 갱신")

## 작업

### 1. 승인 뒤 갱신 (`scripts/runner/pr-state.ts`)

- `classifyPr`에서 step이 완료된 PR의 마지막 판단 순서를 바꾼다. `risk-gate`가 failure면 뒤처졌어도 `approval`을 낸다. `risk-gate`가 failure가 아니고 뒤처졌으면 `behind`를 낸다.
- 그 앞의 판단(`closed`, `conflict`, `fix`, `wait-ci`, `review`, `infra-error`)과 step이 끝나지 않은 PR의 판단은 그대로다.
- 함수 머리 주석의 `behind`·`approval` 설명을 바뀐 순서에 맞춘다. `describeVerdict`의 `approval` 글에 "뒤처져도 승인 뒤에 갱신한다"를 더한다.

### 2. `pr-ready`의 조건 (`scripts/commands/pr-ready.ts`)

- "`<remote>/<기준 브랜치>`에 뒤처졌다" 조건을 뺀다.
- 대신 PR의 `mergeState`가 `DIRTY`면 거부한다. 이유는 "main과 충돌한다 → `git merge <remote>/<기준 브랜치>`로 풀고 check·push(절차서 5절)"다. `DIRTY`가 아닌 값(`BEHIND`, `BLOCKED`, `CLEAN`, `UNKNOWN` 등)은 막지 않는다.
- 다른 조건(완료 처리, 커밋하지 않은 변경, fetch 실패, push하지 않은 커밋)과 초안 해제·승인 요청 표시는 그대로다.
- 파일 머리 주석에 이 조건을 적는다.

### 3. 정지 알림 (`scripts/hooks/session.ts`)

- `describePr`에서 `mergeState`가 `BEHIND`이고 실패한 체크가 `risk-gate` 하나뿐이면, 뒤처짐 글 대신 승인 대기 글을 낸다. 초안이면 지금의 초안 글을 낸다.
- 승인 대기 글 끝에 "(뒤처짐은 승인 뒤에 갱신한다)"를 붙인다. 그 밖의 `BEHIND`와 `DIRTY` 글은 그대로다.

### 4. 테스트

- `scripts/test/pr-state.test.ts`
  - `risk-gate` failure + 뒤처짐 → `approval`. 지금 `behind`를 단언하는 줄을 바꾼다.
  - `risk-gate` success + 뒤처짐 → `behind`.
  - `risk-gate` failure + `review/*` failure + 뒤처짐 → `review`(앞선 판단이 먼저다).
  - `describeVerdict`의 `approval` 글에 "승인 뒤에 갱신"이 있다.
- `scripts/test/pr-ready.test.ts`
  - main이 앞서가 뒤처진 브랜치라도 다른 조건이 맞으면 초안을 해제한다.
  - 가짜 GitHub의 PR `mergeState`가 `DIRTY`면 "충돌" 이유로 거부하고 GitHub(초안 상태)을 건드리지 않는다.
  - 지금 "뒤처졌다"를 단언하는 테스트가 있으면 이 동작에 맞게 바꾼다.
- `scripts/test/session-hook.test.ts`: `BEHIND`이고 실패 체크가 `risk-gate` 하나면 승인 대기 글(초안이면 초안 글)이고 "갱신해야 한다"가 없다. `BEHIND`이고 다른 체크가 실패했거나 실패가 없으면 지금 글 그대로다.
- `scripts/test/next.test.ts`: 위험도 높음 PR이 `risk-gate` failure이고 main에 뒤처졌으면 `pickNext`가 `update`를 고르지 않는다. 승인 요청 표시가 없으면 `request-approval`이다. `risk-gate` success이고 뒤처졌으면 `update`다.

### 5. 문서

- `docs/harness/design.md` 4.5절: "뒤처진 PR은 필수 체크가 모두 success일 때(위험도 높음은 `risk-gate`를 뺀 나머지)만 갱신한다"를 바꾼다.
  - 필수 체크가 모두 success일 때만 갱신한다.
  - 위험도 높음 PR은 제작자 승인(`risk-gate` success) 뒤에 갱신한다. main 병합만 더한 갱신은 승인이 유지되므로(10.3절) 승인 전에 갱신할 까닭이 없다(ADR-0008 F3).
- `docs/harness/design.md` 10.3절 PR 갱신 절차 4: runner가 갱신하는 조건에 같은 말을 맞춘다.
- `docs/harness/workflow.md` 5절
  - "승인 요청 전 조건"의 "`origin/main`을 병합해 최신이고 `check`가 통과했다"를 "main과 충돌하지 않고(`mergeStateStatus`가 DIRTY가 아니다) `check`가 통과했다"로 바꾼다. 뒤처진 채 승인을 요청해도 되고, 승인 뒤에 갱신한다고 적는다.
  - "언제 갱신하나"에 위험도 높음 PR은 승인 뒤에 갱신한다고 적는다.
- `AGENTS.md` 작업 루프 6: "완료 처리·기록·main 병합·`check`·제작자 작업 반영이 끝난 뒤"의 "main 병합"을 "충돌 해결"로 바꾼다.

### 6. 변경 조각 (`docs/harness/changes/20261129-update-turn-s0.md`)

- `## CHANGELOG`에 한 줄, `## 설계서 변경 이력`에 한 줄. 설계서 머리말·변경 이력과 CHANGELOG는 고치지 않는다(절차서 5절).

## Acceptance Criteria

```bash
node --test scripts/test/pr-state.test.ts scripts/test/pr-ready.test.ts scripts/test/session-hook.test.ts scripts/test/next.test.ts
! grep -n "위험도 높음은 \`risk-gate\`를 뺀 나머지" docs/harness/design.md
grep -n "승인 뒤에 갱신" docs/harness/design.md docs/harness/workflow.md
! grep -n "origin/main\`을 병합해 최신이고" docs/harness/workflow.md
test -f docs/harness/changes/20261129-update-turn-s0.md
node scripts/harness.ts check
```

## 금지사항

- "main 최신이어야 병합" 보호 설정을 바꾸지 마라. 이유: 병합되는 트리를 병합 전에 검증하는 보장(10.3절)을 지키는 것이 이 계획의 전제다. 보호 설정은 제작자가 바꾼다(R20).
- 충돌(DIRTY) PR의 처리를 바꾸지 마라. 이유: 충돌한 PR에서는 `check`가 돌지 않는다. 지금처럼 바로 푼다.
- 승인 결속 규칙(`scripts/ci/binding.ts`)을 바꾸지 마라. 이유: F4(Issue #277)의 범위다.
