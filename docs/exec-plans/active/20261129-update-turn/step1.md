# Step 1: update-turn

## 읽어야 할 파일

- `docs/exec-plans/active/20261129-update-turn/plan.md`
- 앞 step에서 바꾼 파일: `scripts/runner/pr-state.ts`, `scripts/commands/pr-ready.ts`, `scripts/hooks/session.ts`
- `scripts/commands/task.ts`(선점 `claim/<N>`의 잡기·생존 확인·풀기. 같은 방식을 쓴다)
- `scripts/runner/next.ts`(`pickNext`의 `behind`·`conflict` 처리)
- `scripts/runner/run.ts`(`doUpdate`, `cleanupMerged`)
- `scripts/commands/start.ts`, `scripts/commands/pr-state.ts`
- `scripts/test/start.test.ts`, `scripts/test/runner-pr.test.ts`, `scripts/test/cli.test.ts`(실제 진입점을 도는 테스트의 틀)
- `scripts/lib/config.ts`(`limits` 기본값)

## 작업

### 1. 갱신 차례 모듈 (`scripts/lib/update-turn.ts`)

- 차례는 원격 브랜치 `update-turn` 하나다(상수 `TURN_BRANCH`). 브랜치는 지우지 않고 커밋을 이어 쌓는다.
  - 커밋은 빈 트리(`git hash-object -t tree /dev/null`)로 `git commit-tree`가 만든다. 작업 트리와 다른 브랜치를 바꾸지 않는다.
  - 메시지는 `turn #<PR 번호> by <작업자> at <ISO 시각>`(쥐었다) 또는 `free by <작업자> at <ISO 시각>`(비었다)이다.
- `readTurn(cwd, remote)`: 원격 끝을 읽는다. 브랜치가 없는 것과 조회 장애를 가른다.
  - 먼저 `git ls-remote --heads <remote> refs/heads/update-turn`을 부른다. 종료 코드가 0이 아니면 조회 장애이고 예외다. 0이고 출력이 비면 브랜치가 없다: `{ tip: null, holder: null }`이다.
  - 출력에 SHA가 있으면 `git fetch --quiet <remote> refs/heads/update-turn`으로 그 커밋을 받고, 받은 커밋이 그 SHA인지 확인한 뒤 메시지를 읽는다. fetch가 실패하거나 SHA가 다르면(그 사이 바뀌었다) 한 번 다시 읽고, 그래도 안 되면 예외다.
  - 있으면 `{ tip: <sha>, holder: { pr, owner, at } | null }`이다. `free`면 holder가 null이다. 메시지를 읽지 못하면 holder는 `{ pr: null, … }`(알 수 없음)이다.
- `isStale(holder, now, ttlMin, prOpen)`: 아래 가운데 하나면 참이다.
  - 쥔 지 `ttlMin`분이 지났다.
  - 쥔 PR이 열려 있지 않다(`prOpen(n)`이 false).
  - PR 번호나 시각을 읽지 못했다.
- 바꾸기는 모두 `advance(cwd, remote, tip, message)` 하나로 한다.
  - `tip`의 자식 커밋(브랜치가 없으면 부모 없는 커밋)을 만들어 force 없이 `<sha>:refs/heads/update-turn`으로 push한다.
  - 원격 끝이 `tip`이 아니면 fast-forward가 아니라 거부된다. 그때 false다. force push, `--force-with-lease`, `--delete`는 쓰지 않는다.
- `acquireTurn(cwd, cfg, o: { pr, owner, now, prOpen })`: 읽는다. 결과는 넷이다.
  - holder가 이 PR이면 `{ ok: true }`다.
  - 비었거나 낡았으면 `advance(…, turn …)`이다. 성공하면 `{ ok: true }`다. 거부되면 한 번 다시 읽어 같은 판단을 한 번만 더 한다.
  - 그래도 못 잡거나, 다른 PR이 낡지 않은 차례를 쥐었으면 `{ ok: false, holder }`다.
  - 넘겨받은 낡은 차례가 있으면 결과에 그 holder를 담는다.
- `releaseTurn(cwd, cfg, o: { pr, owner, now })`: 읽어 holder가 이 PR일 때만 `advance(…, free …)`다. 거부되면 false다(그 사이 다른 작업자가 넘겨받았다).
- `releaseStaleTurn(cwd, cfg, o: { owner, now, prOpen })`: 낡은 차례만 `free`로 바꾼다. 바꿨으면 옛 holder를, 아니면 null을 돌려준다.

### 2. 설정 (`scripts/lib/config.ts`)

- `limits.updateTurnMin`(분)의 기본값을 90으로 둔다. 양수가 아니면 설정 오류다.
- `harness.config.json`은 바꾸지 않는다.

### 3. runner와 `start` (`scripts/runner/next.ts`, `scripts/runner/run.ts`, `scripts/commands/start.ts`)

- **차례 정리**(`settleTurn`, `scripts/lib/update-turn.ts`나 `scripts/runner/next.ts`): 내 PR들의 분류를 받아, 차례를 쥔 내 PR이 갱신할 상태(`behind`, `wait-ci`, `ready`)가 아니면 `releaseTurn`한다. `closed`(병합 포함)도 푼다. runner는 `pickNext`로 할 일을 고르기 전에, `start`는 정리 단계에서 부른다. 할 일을 만들지 않는 상태(승인 요청 표시가 있는 `approval`, 기다리는 `infra-error`)도 여기서 풀린다.
- **`start`의 정리**: 위 정리 뒤 `releaseStaleTurn`으로 낡은 차례도 `free`로 바꾸고, 바꿨으면 ② 정리에 한 줄로 알린다.
- **`pickNext`**: `behind`인 내 PR을 고르기 전에 차례를 본다.
  - 다른 열린 PR이 낡지 않은 차례를 쥐었으면 `update`를 고르지 않는다. CI 대기와 같이 세고, 대기 글에 "갱신 차례 대기(PR #<번호>)"를 남긴다.
  - 차례가 비었거나, 이 PR이 쥐었거나, 낡았으면 지금처럼 `update`를 고른다.
  - `conflict`는 차례를 보지 않는다.
  - 차례는 `pickNext` 한 번에 한 번만 읽는다. 읽기가 실패하면 갱신하지 않고 그 이유로 기다린다.
- **`doUpdate`**: 충돌이 아닌 갱신이면 `updateBranchFromBase`를 부르기 전에 `acquireTurn`을 부른다.
  - 잡지 못하면 갱신(fetch 뒤 병합·push)하지 않는다. 이벤트 `update-wait`(쥔 PR 번호)를 남기고 실패로 세지 않는다(환경 대기).
  - 갱신 뒤에도 차례를 쥔다. 풀기는 위 정리가 한다.

### 4. 명령 (`scripts/harness.ts`, `scripts/commands/update-turn.ts`, `scripts/commands/pr-state.ts`)

- `node scripts/harness.ts update-turn`(worktree 안): 그 브랜치의 열린 PR을 `pr-state`와 같은 방법(필수 체크 상태와 로컬 git의 뒤처짐)으로 분류한다.
  - 분류가 `behind`가 아니면 그 분류를 알리고 원격을 바꾸지 않은 채 종료 코드 1이다. 승인 대기면 "승인 뒤에 갱신한다"를 알린다.
  - `behind`면 차례를 잡는다. 잡았거나 이미 쥐었으면 "차례를 잡았다 → `git merge <remote>/<기준 브랜치>` 뒤 check·push(절차서 5절)"를 내고 종료 코드 0이다.
  - 다른 PR이 쥐고 있으면 그 PR, 작업자, 쥔 시각, 낡은 차례가 되는 시각을 내고 종료 코드 1이다.
- `--release`: 자기 차례를 푼다. 쥐지 않았으면 그렇다고 알리고 원격을 바꾸지 않은 채 종료 코드 0이다.
- `--status`: 원격을 바꾸지 않고 지금 차례만 낸다.
- 열린 PR이 없거나 main 체크아웃이면 거부한다(종료 코드 1).
- `pr-state`: 출력에 `갱신 차례: 비었음` 또는 `갱신 차례: PR #<번호> (<작업자>, <시각>[, 낡음])` 한 줄을 더한다. 이 PR이 쥐었는데 갱신할 상태가 아니면 `update-turn --release`를 안내하는 줄을 더한다. 읽기만 한다.

### 5. 테스트

- **`scripts/test/update-turn.test.ts`**: 로컬 bare 원격과 두 클론을 쓴다.
  - 한 쪽이 잡으면 다른 쪽(다른 PR)은 `{ ok: false, holder }`를 받는다.
  - 같은 PR이 다시 잡으면 `ok`다.
  - 쥔 PR이 아니면 `releaseTurn`이 바꾸지 않는다.
  - 쥔 지 `updateTurnMin`이 지났거나 쥔 PR이 닫혔거나 메시지를 읽지 못하면, 다른 PR이 넘겨받는다.
  - **경합**: 두 클론이 같은 낡은 차례를 읽는다. A가 넘겨받은 뒤 B가 읽은 끝으로 넘겨받거나 풀려고 하면 거부되고, A가 계속 쥔다. B가 `acquireTurn`을 다시 부르면 A의 차례를 보고 `{ ok: false }`다.
  - 브랜치가 없는 bare 원격에서 첫 `readTurn`은 비었음이고, 첫 `acquireTurn`이 성공한다.
  - 원격 주소가 틀려 조회가 실패하면 `readTurn`은 예외이고, `acquireTurn`은 잡지 못한다(원격은 그대로).
  - 브랜치가 없을 때 두 클론이 함께 만들면 하나만 성공한다.
  - 어떤 경우에도 원격 브랜치는 지워지지 않고, 끝은 언제나 이전 끝의 자손이다(force 없음).
  - `limits.updateTurnMin`의 기본값은 90이다. 0이나 음수는 설정 오류다.
- **`scripts/test/update-turn-cli.test.ts`**: 실제 진입점(`node scripts/harness.ts update-turn`)을 가짜 GitHub과 로컬 원격으로 돌린다.
  - `behind`인 PR은 잡고 종료 코드 0이다.
  - 다른 PR이 쥐었으면 종료 코드 1이고 그 PR 번호를 낸다.
  - 승인 대기(`risk-gate` failure) PR은 종료 코드 1이고 원격 끝이 그대로다. 승인 뒤에는 잡는다.
  - `--status`는 원격 끝을 바꾸지 않는다.
  - `--release`는 자기 차례만 푼다. 남의 차례면 끝이 그대로다.
  - main 체크아웃과 PR 없는 브랜치에서는 거부한다.
- **`scripts/test/next.test.ts`**
  - 다른 열린 PR이 차례를 쥐었으면 `behind`인 내 PR을 `update`로 고르지 않는다.
  - 차례가 비었거나 낡았거나 내 것이면 고른다.
  - `conflict`는 차례와 무관하게 고른다.
  - 차례 읽기가 실패하면(조회 장애) 고르지 않는다. 브랜치가 없으면(첫 도입) 고른다.
  - `settleTurn`은 차례를 쥔 내 PR이 아래 상태면 푼다: 승인 요청 표시가 있는 `approval`, `infra-error`, `review`, `fix`, `conflict`, `closed`. `behind`, `wait-ci`, `ready`면 쥔 채 둔다.
- **`scripts/test/start.test.ts`**: `start`의 정리가 닫힌 PR의 차례와 낡은 차례를 `free`로 바꾸고 ② 정리에 알린다. 낡지 않은 남의 차례는 그대로다.
- **runner 갱신과 정리**(`scripts/test/runner-pr.test.ts`, 실제 runner 순환을 도는 기존 틀)
  - `doUpdate`가 차례를 잡지 못하면 PR 브랜치를 push하지 않고 실패로 세지 않는다.
  - 차례를 쥔 내 PR이 승인 대기(`risk-gate` failure, 승인 요청 표시 있음)라 runner가 할 일을 만들지 않는 상태에서, runner가 한 순환을 돌고 나면 원격 끝이 그 PR의 `free` 커밋이다(`settleTurn`이 할 일 선택 전에 불렸다).
  - 쥔 PR이 `wait-ci`면 한 순환 뒤에도 차례가 그대로다.
- **`pr-state` 출력**(`scripts/test/pr-state.test.ts`): 차례 한 줄과, 쥐었는데 갱신할 상태가 아닐 때의 안내 줄을 단언한다.

### 6. 문서

- **`docs/harness/design.md`**
  - 4.5절: runner가 뒤처진 PR을 갱신하는 조건에 갱신 차례를 더한다. 잡기, 풀기와 정리, 낡은 차례, 대기, 비교 후 교체 방식을 적는다.
  - 10.3절: PR 갱신 절차 4에 같은 말을 맞춘다.
- **`docs/harness/workflow.md` 5절 "main에 뒤처지거나 충돌한 PR 갱신"**
  - 뒤처진 PR(충돌 아님)은 `node scripts/harness.ts update-turn`으로 차례를 잡은 뒤 갱신한다. 차례가 없거나 승인 대기면 기다리고 다른 일을 한다.
  - 병합되면 `start`가 차례를 푼다. 승인 대기나 수정 요청으로 바뀌면 `update-turn --release`로 푼다.
  - 명령 블록에 `update-turn` 줄을 더한다.
- **변경 조각** `docs/harness/changes/20261129-update-turn-s1.md`: CHANGELOG 한 줄, 설계서 변경 이력 한 줄.

## Acceptance Criteria

```bash
node --test scripts/test/update-turn.test.ts scripts/test/update-turn-cli.test.ts scripts/test/next.test.ts scripts/test/start.test.ts scripts/test/runner-pr.test.ts scripts/test/pr-state.test.ts
! grep -n -E "force-with-lease|'--delete'" scripts/lib/update-turn.ts scripts/commands/update-turn.ts
grep -n "update-turn" docs/harness/design.md docs/harness/workflow.md
test -f docs/harness/changes/20261129-update-turn-s1.md
node scripts/harness.ts check
```

## 금지사항

- force push, `--force-with-lease`, 브랜치 지우기로 차례를 바꾸지 마라. 이유: R2. 읽고 나서 지우면 경합 중 새 차례를 지운다(계획 검증 1라운드 F1). 바꾸기는 읽은 끝의 자식 커밋 push 하나로 한다.
- 차례를 잡지 못했다고 갱신을 실패로 세지 마라. 이유: 다른 PR을 기다리는 것은 환경 대기다. 실패로 세면 3회·5회 규칙에 걸려 계획이 멈춘다.
- `harness.config.json`과 보호 설정을 바꾸지 마라. 이유: 기본값으로 충분하고, 보호 설정은 제작자가 바꾼다(R20).
- 충돌(DIRTY) PR의 갱신을 차례에 묶지 마라. 이유: 충돌한 PR은 `check`가 돌지 않아 아무것도 진행되지 않는다. 지금처럼 바로 푼다.
