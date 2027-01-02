# Step 0: switch-procedure

## 읽어야 할 파일

- `docs/SECURITY.md`의 "로컬 판정 방식의 변수 (제작자)"
- `docs/harness/workflow.md` 5절 "로컬 판정 방식"
- `docs/decisions/ADR-0010-local-first-review.md`의 "켜는 법", "되돌리는 법"
- `lab/local-first/README.md`의 "켜고 끄는 순서"

## 작업

문서만 바꾼다. 절차의 본문은 `docs/SECURITY.md` 한 곳에 두고, 나머지 문서는 그 절을 가리킨다. 켜고 끄는 순서(켤 때: 설정 병합 → 변수. 끌 때: 변수 삭제 → 설정 병합)는 그대로 둔다.

### 1. "방식을 바꿀 때 열린 PR" (켤 때와 끌 때 모두)

1. 닫을 PR마다 커밋하지 않은 변경을 먼저 커밋해 push한다(준비된 PR이면 초안으로 되돌린 뒤에). 그다음 연결된 Issue의 댓글에 이어 갈 것을 남긴다: 브랜치와 원격 브랜치의 마지막 head SHA, 원장의 열린 P0·P1(`open`, `parked`. 로컬 원장도)의 번호·제목·근거.
2. 설정을 바꾸는 PR 말고는 초안까지 모두 병합하거나 닫는다. 설정과 변수가 모두 바뀐 것을 확인할 때까지 새 PR을 열지 않는다. 이유: 이미 있는 head에는 앞 방식의 상태가 남고, 원장의 지적과 계획 승인은 두 방식 사이에 이어지지 않는다.
3. 닫은 PR은 다시 열지 않는다. 기존 worktree와 브랜치는 지우지 않고 둔다(git이 추적하지 않는 파일이 함께 사라진다). 이어 갈 작업은 1에 적은 head에서 새 브랜치와 새 worktree를 만들어 한다: `git worktree add -b <새 브랜치> <새 경로> <head SHA>` 뒤에 `node scripts/harness.ts setup`. 새 브랜치의 이름은 옛 이름에서 `type`만 바꾼다(계획과 step은 이름에서 읽는다): 소규모 계획은 `<다른 type>/<계획 id>`, 중·대 규모는 `<다른 type>/<계획 id>-s<N>`이다. `new-task`는 쓰지 않는다(`origin/main`에서 시작한다). 새 worktree는 로컬 원장이 빈 채로 시작한다. 새 커밋을 더한 head로 새 PR을 열고 새 방식의 순서를 처음부터 따른다. 앞 방식에서 받은 계획 승인은 없는 것으로 보고, 계획 검증이 필요한지와 그 순서는 절차서 2절을 처음부터 따른다(소규모 계획은 대상이 아니고, main에 있는 실행 중인 step의 수정은 별도 계획 수정 PR로 한다).
4. 1에 남긴 P0·P1을 새 PR의 본문에 옮긴다. 모두 고치거나 제작자가 그 PR의 댓글로 받아들일 때까지 초안으로 둔다. 새 판정이 같은 문제를 다시 내면 그 번호로 절차서 8절을 따른다.

### 2. "비상 복구" (`local`의 판정이 고장 나, 설정을 되돌리는 PR도 병합되지 않을 때)

변수와 보호 규칙을 바꾸고 복구 PR을 병합하는 일은 제작자만 한다(R20). 필수 체크 목록은 바꾸지 않는다. 아래 순서로 적는다.

1. 다른 PR을 모두 닫고, 자동 병합 예약이 남지 않은 것을 확인한다.
2. 제작자가 리포 변수 `REVIEW_MODE`를 지운다.
3. 봇이 `harness.config.json`의 `ci.reviewMode` 한 줄과 계획 파일만 바꾸는 복구 PR을 연다. 제작자가 그 브랜치를 잠근다: Settings → Branches → Add branch protection rule에서 이름에 복구 브랜치를 정확히 적고 "Lock branch"를 켠다. **잠근 뒤에** 바뀐 파일과 head SHA를 확인하고 Issue에 그 SHA를 적는다. 잠근 브랜치에는 아무도 push할 수 없어, 확인한 커밋이 그대로 병합된다. 고쳐야 하면 잠금을 풀고 고친 뒤 이 번호를 처음부터 한다.
4. 제작자가 main 보호 규칙의 "Do not allow bypassing the above settings"를 끄고, 복구 PR의 head가 적어 둔 SHA인 것을 보고 관리자 권한으로 병합하고, 바로 다시 켠다. **병합이 실패하거나 중단돼도 먼저 다시 켠다.** 다시 시도하려면 3부터 한다. 병합한 뒤 복구 브랜치의 잠금 규칙을 지운다.
5. 봇은 `gh api repos/<owner>/<repo>/branches/main --jq .protection.required_status_checks.enforcement_level`이 `everyone`인 것을 확인한다. 그 전에는 새 PR을 열지 않는다.
6. 복구 PR의 병합 커밋 SHA를 Issue에 적는다. `revert` 워크플로가 그 커밋을 되돌리는 PR(`revert/<SHA>`)을 만들면 언제 생겼든 승인하지 않고 닫는다. 병합하면 고장 난 설정으로 돌아간다. main의 `check`가 실패한 원인은 `ci` 방식의 새 PR로 고친다.
7. 다른 커밋을 되돌리는 PR이 그사이 생겼으면 닫고, 필요한 되돌리기는 `ci` 방식의 새 PR로 한다.

이 절차는 글로만 정했고 해 보지 않았다는 것을 함께 적는다.

### 3. 끄는 순서에 더할 것

끄는 순서의 설정 PR이 병합될 수 있는 상태(승인과 증거)를 갖추고도 24시간 안에 병합되지 않거나, 판정이 고장 나 그 상태를 갖출 수 없으면 "비상 복구"로 간다. 그 PR에 설정 말고 다른 기록이 있었으면 복구가 끝난 뒤 `ci` 방식의 새 PR로 올린다.

### 4. 가리키는 문서

- `docs/SECURITY.md`, `docs/decisions/ADR-0010-local-first-review.md`, `lab/local-first/README.md`의 "방식을 바꿀 때 열린 PR의 처리와 비상 복구는 Issue #345가 정한다"를 지우고, 뒤의 두 문서에는 SECURITY.md의 두 절을 가리키는 글을 둔다. `docs/harness/workflow.md` 5절 "로컬 판정 방식"의 첫 문단에도 같은 글을 더한다. 가리키는 글에는 두 절의 이름을 그대로 쓴다. 시험이 끝나기 전에는 켜지 않는다는 글과, 이 시험을 위한 예외는 그대로 둔다.
- 변경 조각 `docs/harness/changes/20270102-local-trial-s0.md`를 더한다.

## Acceptance Criteria

```bash
grep -n '^### 방식을 바꿀 때 열린 PR' docs/SECURITY.md
grep -n '^### 비상 복구' docs/SECURITY.md
# 절차의 단계가 본문에 있다
for t in '연결된 Issue의 댓글' '닫은 PR은 다시 열지 않는다' '자동 병합 예약' 'Lock branch' 'head SHA' '병합이 실패하거나 중단돼도 먼저 다시 켠다' 'enforcement_level' 'revert/<SHA>' '해 보지 않았다'; do grep -qF -- "$t" docs/SECURITY.md || { echo "없음: $t"; exit 1; }; done
# 세 문서가 두 절을 가리킨다
for f in docs/harness/workflow.md docs/decisions/ADR-0010-local-first-review.md lab/local-first/README.md; do grep -q '방식을 바꿀 때 열린 PR' "$f" && grep -q '비상 복구' "$f" || { echo "안 가리킴: $f"; exit 1; }; done
! grep -n 'Issue #345가 정한다' docs/SECURITY.md docs/decisions/ADR-0010-local-first-review.md lab/local-first/README.md
test -f docs/harness/changes/20270102-local-trial-s0.md
node scripts/harness.ts check
```

명령으로 가릴 수 없는 것은 아래를 사람이 확인한다. 세션이 항목마다 근거(문서의 줄이나 실행의 주소)를 PR 본문에 적고, 제작자가 승인할 때 본다. 하나라도 어긋나면 이 step은 완료가 아니다.

- "방식을 바꿀 때 열린 PR"의 네 단계와 "비상 복구"의 일곱 단계, 끄는 순서에 더한 글이 "작업"에 적은 뜻과 순서로 모두 있다.
- 비상 복구의 순서가 브랜치 잠금 → 바뀐 파일과 SHA 확인 → main 보호 완화 → 적어 둔 SHA인 head의 병합 → 보호 복원이고, 실패와 중단에서도 보호 복원이 먼저다.
- 세 문서의 글이 SECURITY.md의 두 절로 이어진다.

## 금지사항

- `harness.config.json`을 바꾸지 마라. 이유: 절차가 병합된 뒤에 바꾼다(수용 기준 1).
- 필수 체크를 빼거나 끄는 절차를 적지 마라. 이유: 봇의 PR까지 검사 없이 병합된다.
