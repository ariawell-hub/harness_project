# Step 1: pre-review-procedure

## 읽어야 할 파일

- `docs/exec-plans/active/20261129-pre-review/plan.md`
- 앞 step에서 만든 파일: `scripts/commands/pre-review.ts`
- `docs/harness/workflow.md` 5절("push 한 번이 판정 한 라운드다", "승인 요청 전 조건"), 4.1절(계획 검증), 8절(반박)
- `docs/harness/design.md` 10.1절(교차 검증, 로컬 사전 점검), 13.3절(로컬 사전 점검, 사용량 한도 공유)
- `AGENTS.md` 작업 루프

## 작업

### 1. 절차서 (`docs/harness/workflow.md`)

- 5절 "push 한 번이 판정 한 라운드다" 아래에 "push 전 사전 리뷰" 항목을 둔다.
  - **언제**: 판정 라운드가 되는 push 전, 곧 계획만 담은 head(계획 검증), 구현 head, 지적 대응이다. 기록만 바꾸는 push와 main 병합 갱신에는 돌리지 않는다.
  - **어떻게**: worktree 안에서 main 체크아웃의 진입점으로 부른다: `node <main 체크아웃>/scripts/harness.ts pre-review`. worktree의 진입점은 PR 코드라 거부된다.
  - **종료 코드 1**(차단 지적): 고치고 다시 돌린다. push 하나에 3회까지다. 3회 뒤에도 남은 지적은 진행 로그에 적고 올린다.
  - **종료 코드 2**: 사용 한도면 한도가 풀릴 때까지 올리지 않는다. CI 판정도 같은 한도라 판정 없이 끝난다(이 절의 "검증자가 멈춘 것을 알면"과 같다). 사전 측정 실패처럼 그 밖의 이유면 사전 리뷰 없이 올리고 진행 로그에 이유를 적는다.
  - **기록**: 진행 로그에 `사전 리뷰 <n>회: 차단 지적 <m>개 고침[, 남은 지적 …]` 한 줄을 남긴다.
  - **결과의 무게**: 사전 리뷰는 참고다. 병합 판단에는 CI 판정만 쓴다. 사전 리뷰의 지적에 반박하지 않는다(반박은 CI 원장의 지적에만, 8절). 틀렸다고 보면 고치지 않고 올린다.
- 4.1절 "계획 검증" 차례에 계획만 담은 head를 올리기 전 사전 리뷰를 한 줄로 적고 5절로 잇는다.

### 2. 지도 (`AGENTS.md`)

- 작업 루프 4 "자체 검증"에 "판정 라운드가 되는 push 전 `node scripts/harness.ts pre-review`(절차서 5절)"를 더한다.

### 3. 설계서 (`docs/harness/design.md`)

- 10.1절: "로컬에서 서브에이전트로 미리 점검하는 것은 자유다" 뒤에 CI와 같은 Codex 판정을 로컬에서 먼저 받는 `pre-review`를 적는다. 병합 판단에는 CI 결과만 쓴다는 문장은 그대로다.
- 13.3절 "로컬 사전 점검"
  - `pre-review`가 CI와 같은 입력·프롬프트·스키마·샌드박스 설정(같은 함수)으로 HEAD 커밋의 스냅숏을 판정한다고 적는다.
  - 사용자의 로그인을 쓰고 인증 파일을 복사하지 않는다고 적는다.
  - "사용량 한도 공유"에 로컬 사전 리뷰도 같은 한도를 쓰고 push 하나에 3회까지라고 적는다.

### 4. 변경 조각 (`docs/harness/changes/20261129-pre-review-s1.md`)

- `## CHANGELOG` 한 줄, `## 설계서 변경 이력` 한 줄. 설계서 머리말·변경 이력과 CHANGELOG는 고치지 않는다(절차서 5절).

### 5. 후속 Issue

- runner의 사전 리뷰를 후속 Issue로 등록하고 계획의 "다음 할 일"에 번호를 적는다. 담을 것: 지적을 받은 세션의 수정, 실패 횟수, 사용 한도 대기.

## Acceptance Criteria

```bash
# 문서마다 따로 확인한다
grep -n "pre-review" docs/harness/workflow.md
grep -n "pre-review" AGENTS.md
grep -n "pre-review" docs/harness/design.md
# 절차서의 규칙마다 따로 확인한다: 진입점, 횟수, 종료 코드 1·2의 대응, 병합 판단의 효력, 반박, 진행 로그
grep -n "main 체크아웃.*scripts/harness.ts pre-review" docs/harness/workflow.md
grep -n "push 하나에 3회까지" docs/harness/workflow.md
grep -n "종료 코드 1" docs/harness/workflow.md
grep -n "종료 코드 2" docs/harness/workflow.md
grep -n "병합 판단에는 CI 판정만" docs/harness/workflow.md
grep -n "사전 리뷰의 지적에 반박하지 않는다" docs/harness/workflow.md
grep -n "사전 리뷰 <n>회" docs/harness/workflow.md
# 설계서 13.3절의 한도 공유
grep -n "push 하나에 3회" docs/harness/design.md
# 후속 Issue 번호가 계획에 있다
grep -n -E "runner의 사전 리뷰.*#[0-9]+" docs/exec-plans/*/20261129-pre-review/plan.md
test -f docs/harness/changes/20261129-pre-review-s1.md
node scripts/harness.ts check
```

## 금지사항

- 사전 리뷰를 병합 조건이나 필수 체크로 만들지 마라. 이유: 결과는 작성 쪽 환경에서 나와 검증 상태가 될 수 없다(설계서 10.1절, 10.4절).
- 사전 리뷰의 지적에 반박하는 절차를 만들지 마라. 이유: 반박은 CI 원장의 지적에만 쓴다(절차서 8절). 사전 리뷰의 지적은 고치거나 그대로 둔다.
