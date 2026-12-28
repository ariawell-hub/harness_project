# Step 1: review-level

## 읽어야 할 파일

- `docs/decisions/ADR-0010-local-first-review.md`
- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- `scripts/commands/pre-review.ts`, `scripts/commands/pre-review-claude.ts`, `scripts/ci/codex-auth.ts`, `scripts/ci/claude-scan.ts`, `scripts/ci/review-plan.ts`
- `scripts/lib/config.ts`, `.githooks/`, `scripts/hooks/guard.ts`

## 작업

### 1. 등급표 (`scripts/lib/review-level.ts`, 설정 `review.levels`)

- 설정 `review.levels`는 높은 등급부터 적은 배열이다. 원소는 `{ name, authors: { model, minEffort?, maxEffort? }[], claude: { model, effort }, codex: { model, effort } }`다. 기본값은 ADR-0010의 표다(step0에 같은 표가 있다). 모델은 정확한 이름으로 적고, 두 CLI의 모델 목록에서 이름을 확인한다. 이름이 `top`인 등급이 꼭 있어야 하고, 없거나 형식이 틀리면 설정 오류다. 어느 줄이든 그 줄의 리뷰 모델과 강도를 작성자로 넣었을 때 더 낮은 등급이 나오면 설정 오류다.
- 순수 함수 `reviewLevel(o: { authors: { model: string; effort: string }[]; risk: Risk; levels })`는 `{ level, claude, codex, unknown: string[] }`를 돌려준다.
  - 작성자가 여럿이면 가장 높은 등급이다. 작성자가 없거나, 표에 없거나, 강도를 모르면 `top`이고 `unknown`에 넣는다. 위험도 high면 `top`보다 낮추지 않는다.
  - 추론 강도의 차례는 low < medium < high < xhigh < max < ultra다. 그 밖의 값은 모르는 강도다.
- `review.levels`는 판정 관련 설정이다. 바꾸는 PR은 `harness-guard`가 위험도 높음으로 올린다.

### 2. 작성 모델 기록 (`scripts/lib/author-model.ts`, git 훅)

- 커밋 메시지 훅이 트레일러 `Harness-Author: <모델>/<추론 강도>`를 넣는다. 이미 있으면(amend) 둘 중 높은 등급의 값을 남긴다. 충돌 없이 자동으로 병합된 커밋에는 넣지 않는다.
- Claude Code는 세션 id(`CLAUDE_CODE_SESSION_ID`)의 기록에서 이 브랜치의 직전 커밋 뒤에 쓰인 모델과 강도를 모두 모아 가장 높은 것을 쓴다. Codex는 그 세션 기록에서 읽는다. 읽지 못하면 `unknown`이다. 훅은 기록을 읽지 못해도 커밋을 막지 않는다.
- 세션 기록에서는 모델 이름과 강도만 읽는다. 대화 내용을 출력하거나 저장하지 않는다.
- PR의 작성자는 merge-base부터 head까지의 커밋 트레일러다. 병합 커밋은 결과 트리가 자동 병합 결과(`git merge-tree --write-tree`)와 같을 때만 뺀다. 충돌을 풀며 고친 병합 커밋은 센다. 트레일러가 없는 커밋은 `unknown`이다. 값은 형식 검사(`[a-z0-9.-]{1,60}`)를 통과한 것만 쓴다.

### 3. 모델 고정

- `pre-review`는 등급이 정한 모델과 강도를 Claude에는 `--model`·`--effort`로, Codex에는 `-c model`·`-c model_reasoning_effort`로 넘긴다. 출력에 `리뷰 모델: <등급> — claude <모델>/<강도>, codex <모델>/<강도>(작성: …)` 한 줄을 낸다.
- Claude는 실행 기록이 알려 준 모델이 요청과 다르면 판정하지 못한 것(종료 코드 2)으로 끝낸다. Codex는 실행 기록에 모델이 없으면 요청한 값이라고 적는다.
- CI 판정이 쓸 값을 `review-plan`의 출력에 더한다. 워크플로가 이 값을 쓰는 것은 step4의 패치다.
- 고정한 Codex CLI 버전이 등급표의 모델을 부를 수 있는지 확인하고, 안 되면 올릴 버전을 진행 로그에 적는다.

### 4. 등급에 따른 지적 차이 (`lab/local-first/`)

- 이 리포의 지난 PR에서 Codex가 P0·P1로 막은 head 5개를 고른다. 같은 입력으로 Claude 판정을 `claude-sonnet-5-5` 기본 강도와 `claude-opus-5-6`/xhigh로 한 번씩 돌린다.
- 결과는 `lab/local-first/level-compare.json`에 `{ rows: { pr, head, sonnet, opus, codex, overlapSonnet, overlapOpus }[] }`로 두고(수는 차단 지적의 수) README에 표로 옮긴다.
- head마다 차단 지적의 수와 Codex의 지적과 겹치는지를 표로 남긴다. 표본이 작다는 것을 함께 적는다. 결과로 등급표를 자동으로 바꾸지 않는다.

### 5. 테스트

- `scripts/test/review-level.test.ts`: 표의 각 줄, 리뷰 모델이 작성 등급보다 낮은 표의 거부, 여러 작성자, 모르는 모델과 강도, 위험도 high의 하한, 설정 오류
- `scripts/test/author-model.test.ts`: 가짜 세션 기록, 모델을 바꾼 세션, 읽지 못한 기록, 트레일러가 없는 커밋, 자동 병합된 커밋과 충돌을 푼 병합 커밋, 형식이 틀린 값
- `scripts/test/pre-review.test.ts`, `scripts/test/pre-review-claude.test.ts`: 넘긴 인자, 요청과 다른 모델이면 종료 코드 2

## Acceptance Criteria

```bash
node --test scripts/test/review-level.test.ts scripts/test/author-model.test.ts
node --test scripts/test/pre-review.test.ts scripts/test/pre-review-claude.test.ts
node -e "const r=JSON.parse(require('fs').readFileSync('lab/local-first/level-compare.json','utf8')).rows; if(r.length<5||r.some(x=>[x.sonnet,x.opus,x.codex].some(n=>!Number.isInteger(n))))process.exit(1)"
grep -n 'level-compare.json' lab/local-first/README.md
```

## 금지사항

- 정한 모델을 못 쓸 때 더 낮은 모델로 바꿔 돌리지 마라. 이유: 제작자의 기준(리뷰 등급이 작성 등급 이상)을 조용히 어긴다.
- 세션 기록의 대화 내용을 로그, 커밋, 테스트 자료에 넣지 마라. 이유: 이 리포는 공개다.
- 커밋 작성자 이름이나 `Co-Authored-By`로 등급을 정하지 마라. 이유: 추론 강도가 없고 손으로 쓰는 값이다.
