# Step 1: update-turn

## 읽어야 할 파일

- `docs/exec-plans/active/20261129-update-turn/plan.md`
- 앞 step에서 바꾼 파일: `scripts/runner/pr-state.ts`, `scripts/commands/pr-ready.ts`, `scripts/hooks/session.ts`
- `scripts/commands/task.ts`(선점 `claim/<N>`의 잡기·생존 확인·풀기. 같은 방식을 쓴다)
- `scripts/runner/next.ts`(`pickNext`의 `behind`·`conflict` 처리)
- `scripts/runner/run.ts`(`doUpdate`, `cleanupMerged`)
- `scripts/commands/start.ts`, `scripts/commands/pr-state.ts`
- `scripts/lib/config.ts`(`limits` 기본값)

## 작업

### 1. 갱신 차례 모듈 (`scripts/lib/update-turn.ts`)

- 차례는 원격 브랜치 `update-turn` 하나다(상수 `TURN_BRANCH`).
  - 브랜치의 커밋은 기준 브랜치 끝의 트리와 부모로 만든 커밋 하나이고, 메시지는 `turn #<PR 번호> by <작업자> at <ISO 시각>`이다.
  - 선점(`claimIssue`)처럼 `git commit-tree`로 만든다. 작업 트리와 다른 브랜치를 바꾸지 않는다.
- `readTurn(cwd, remote)`: 원격의 차례를 읽는다.
  - 없으면 `null`이다. 있으면 `{ pr, owner, at, sha }`다.
  - 메시지를 읽지 못하면 `{ pr: null, … }`(알 수 없는 차례)다. 원격 조회가 실패하면 예외다.
- `acquireTurn(cwd, cfg, o: { pr, owner, now, prOpen })`: 차례를 잡는다.
  - 원격에 `update-turn`을 force 없이 새로 push한다. 성공하면 `{ ok: true }`다.
  - 거부되면 차례를 읽는다. 잡은 PR이 이 PR이면 `{ ok: true }`다(이미 잡았다).
  - 낡은 차례면 지우고 한 번만 다시 잡는다.
    - 낡은 차례: 잡은 지 `limits.updateTurnMin`분이 지났다, 잡은 PR이 열려 있지 않다(`prOpen(n)`이 false), 메시지를 읽지 못했다.
  - 그 밖은 `{ ok: false, holder }`다.
- `releaseTurn(cwd, cfg, pr)`: 차례를 읽어, 잡은 PR이 이 PR일 때만 원격 브랜치를 지운다. 지웠으면 true다.
- `releaseStaleTurn(cwd, cfg, o: { now, prOpen })`: 낡은 차례만 지운다. 지웠으면 그 차례를, 아니면 null을 돌려준다.
- force push와 `--force-with-lease`는 쓰지 않는다. 지우기는 `git push <remote> --delete update-turn`이다.

### 2. 설정 (`scripts/lib/config.ts`)

- `limits.updateTurnMin`(분)의 기본값을 90으로 둔다. 양수가 아니면 설정 오류다.
- `harness.config.json`은 바꾸지 않는다.

### 3. runner와 `start` (`scripts/runner/next.ts`, `scripts/runner/run.ts`, `scripts/commands/start.ts`)

- **`pickNext`**: `behind`인 내 PR을 고르기 전에 차례를 본다.
  - 다른 열린 PR이 낡지 않은 차례를 잡고 있으면 `update`를 고르지 않는다. CI 대기와 같이 세고, 고른 까닭이나 대기 글에 "갱신 차례 대기(PR #<번호>)"를 남긴다.
  - 차례가 비었거나, 이 PR이 잡았거나, 낡았으면 지금처럼 `update`를 고른다.
  - `conflict`는 차례를 보지 않는다.
  - 차례는 `pickNext` 한 번에 한 번만 읽는다. 읽기가 실패하면 갱신하지 않고 그 이유로 기다린다.
- **`doUpdate`**: 충돌이 아닌 갱신이면 `updateBranchFromBase`를 부르기 전에 `acquireTurn`을 부른다.
  - 잡지 못하면 갱신하지 않는다. 이벤트 `update-wait`(잡은 PR 번호)를 남기고 실패로 세지 않는다(환경 대기).
  - 갱신 뒤에도 차례를 쥔다. 풀기는 아래 둘이다.
- **풀기**
  - (a) `cleanupMerged`가 병합된 PR을 정리할 때 그 PR의 차례를 푼다. `start`의 정리는 낡은 차례(`releaseStaleTurn`)도 지우고 ② 정리에 한 줄로 알린다.
  - (b) runner가 차례를 잡은 자기 PR에서 `fix-pr`, `review`, `update`(충돌), `request-approval` 할 일을 시작하기 전에 그 차례를 푼다.
  - 승인 대기, 고칠 실패, 수정 요청 중에는 그 PR이 곧 병합되지 않기 때문이다.

### 4. 명령 (`scripts/harness.ts`, `scripts/commands/pr-state.ts`)

- `node scripts/harness.ts update-turn`(worktree 안): 그 브랜치의 열린 PR로 차례를 잡는다.
  - 잡았거나 이미 잡았으면 "차례를 잡았다 → `git merge <remote>/<기준 브랜치>` 뒤 check·push(절차서 5절)"를 내고 종료 코드 0이다.
  - 다른 PR이 잡고 있으면 그 PR, 작업자, 잡은 시각, 낡은 차례가 되는 시각을 내고 종료 코드 1이다.
  - `--release`는 자기 차례를 푼다(없으면 그렇다고 알리고 0). `--status`는 읽기만 한다.
  - 열린 PR이 없거나 main 체크아웃이면 거부한다.
- `pr-state`: 출력에 `갱신 차례: 없음` 또는 `갱신 차례: PR #<번호> (<작업자>, <시각>[, 낡음])` 한 줄을 더한다. 읽기만 한다.

### 5. 테스트

- **`scripts/test/update-turn.test.ts`**: 로컬 bare 원격과 두 클론을 쓴다.
  - 한 쪽이 잡으면 다른 쪽(다른 PR)은 `{ ok: false, holder }`를 받는다.
  - 같은 PR이 다시 잡으면 `ok`다.
  - 잡은 PR이 아니면 `releaseTurn`이 지우지 않는다.
  - 잡은 지 `updateTurnMin`이 지났거나 잡은 PR이 닫혔으면 다른 PR이 지우고 잡는다.
  - 메시지를 읽지 못하는 차례도 낡은 차례로 본다.
  - force 없이 지운다(원격 브랜치가 사라진다).
  - `limits.updateTurnMin`의 기본값은 90이다. 0이나 음수는 설정 오류다.
- **`scripts/test/next.test.ts`**
  - 다른 열린 PR이 차례를 잡고 있으면 `behind`인 내 PR을 `update`로 고르지 않는다.
  - 차례가 비었거나 낡았거나 내 것이면 고른다.
  - `conflict`는 차례와 무관하게 고른다.
  - 차례 읽기가 실패하면 고르지 않는다.
- **runner 갱신**: `doUpdate`가 차례를 잡지 못하면 갱신(push)하지 않는다. 기존 runner 테스트 틀(`scripts/test/runner*.test.ts`)이나 `doUpdate`를 떼어 낸 함수 테스트 가운데 하나로 단언한다.
- **`pr-state` 출력**: 차례 한 줄을 단언한다.

### 6. 문서

- **`docs/harness/design.md`**
  - 4.5절: runner가 뒤처진 PR을 갱신하는 조건에 갱신 차례를 더한다. 잡기, 풀기, 낡은 차례, 대기를 적는다.
  - 10.3절: PR 갱신 절차 4에 같은 말을 맞춘다.
- **`docs/harness/workflow.md` 5절 "main에 뒤처지거나 충돌한 PR 갱신"**
  - 뒤처진 PR(충돌 아님)은 `node scripts/harness.ts update-turn`으로 차례를 잡은 뒤 갱신한다. 차례가 없으면 기다리고 다른 일을 한다.
  - 병합되면 `start`가 차례를 푼다. 승인 대기나 수정 요청으로 바뀌면 `update-turn --release`로 푼다.
  - 명령 블록에 `update-turn` 줄을 더한다.
- **변경 조각** `docs/harness/changes/20261129-update-turn-s1.md`: CHANGELOG 한 줄, 설계서 변경 이력 한 줄.

## Acceptance Criteria

```bash
node --test scripts/test/update-turn.test.ts scripts/test/next.test.ts scripts/test/pr-state.test.ts
grep -n "update-turn" docs/harness/design.md docs/harness/workflow.md
test -f docs/harness/changes/20261129-update-turn-s1.md
node scripts/harness.ts check
```

## 금지사항

- force push나 `--force-with-lease`로 차례를 바꾸거나 지우지 마라. 이유: R2. 차례를 잃어도 지금과 같은 상태(함께 갱신)일 뿐이다.
- 차례를 잡지 못했다고 갱신을 실패로 세지 마라. 이유: 다른 PR을 기다리는 것은 환경 대기다. 실패로 세면 3회·5회 규칙에 걸려 계획이 멈춘다.
- `harness.config.json`과 보호 설정을 바꾸지 마라. 이유: 기본값으로 충분하고, 보호 설정은 제작자가 바꾼다(R20).
- 충돌(DIRTY) PR의 갱신을 차례에 묶지 마라. 이유: 충돌한 PR은 `check`가 돌지 않아 아무것도 진행되지 않는다. 지금처럼 바로 푼다.
