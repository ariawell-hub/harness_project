# Step 0: pre-review-cmd

## 읽어야 할 파일

- `docs/exec-plans/active/20261129-pre-review/plan.md`
- `.github/workflows/judge-codex.yml`(`plan`, `judge` job의 단계: 검증 입력, 인증 복원과 판정 설정, 사전 측정, 판정, 유출 검사)
- `scripts/harness.ts`의 `review-plan`, `review-prompt`, `codex-schema` 처리
- `scripts/ci/review-round.ts`(`writeRoundInput`, `promptFiles`, `pinnedPrompt`), `scripts/ci/review-input.ts`(`writeReviewInput`)
- `scripts/ci/codex-auth.ts`(`writeCodexConfig`, `FEATURES_OFF`), `scripts/ci/codex-probe.sh`
- `scripts/ci/codex-scan.ts`(`codexOutputSchema`, `usageLimitOutput`), `scripts/ci/verdict.ts`(`validateVerdict`)
- `scripts/ci/record.ts`(`reviewLogLines`), `scripts/runner/ledger-read.ts`(`readPrLedger`), `scripts/runner/agents.ts`(`resolveAgentCommand`)

## 작업

### 1. 판정 설정의 원본 하나 (`scripts/ci/codex-auth.ts`)

- `writeCodexConfig`가 쓰는 설정을 키와 값의 목록으로 돌려주는 함수 `codexJudgeSettings(o: { readDirs, denyDirs })`로 뗀다.
  - 승인 정책, 기본 권한 프로필, 웹 검색, 프로젝트 문서, 기능, 번들 스킬, 셸 환경, 권한 프로필의 파일 시스템, 프로젝트 신뢰.
  - 인증 저장 방식(`cli_auth_credentials_store`)은 CI만 쓰므로 목록에 넣지 않는다.
  - 거부 폴더가 읽기 폴더의 조상이거나 그 자신이면 예외다(지금의 검사 그대로).
- `writeCodexConfig`는 이 목록에 `cli_auth_credentials_store = "file"`을 더해 지금과 같은 `config.toml`을 쓴다. 바이트 단위로 같아야 한다(테스트로 지금 출력과 견준다).
- `codexJudgeOverrides(o)`: 같은 목록을 `codex exec -c <키>=<TOML 값>` 인자 배열로 바꾼다.

### 2. 명령 (`scripts/commands/pre-review.ts`, `scripts/harness.ts`)

`node scripts/harness.ts pre-review [--timeout-min <분>]`(기본 30분, worktree 안). `help` 출력에 한 줄을 더한다.

1. **확인**: 계획 브랜치의 worktree여야 한다. main 체크아웃이면 거부한다(종료 코드 2). Codex 실행 파일은 runner와 같은 `resolveAgentCommand('codex', cfg)`로 찾고, 없으면 종료 코드 2다.
2. **기준**: `<remote>`를 fetch하고 `BASE = merge-base(<remote>/<기준 브랜치>, HEAD)`로 정한다.
3. **스냅숏**: 운영체제 임시 폴더에 새 폴더(`harness-pre-review-`로 시작)를 만든다.
   - worktree를 `git clone --quiet --no-checkout`으로 받아 HEAD 커밋을 분리 체크아웃한다(`<임시>/pr`). 커밋하지 않은 변경은 들어가지 않는다.
   - 스냅숏은 지우지 않고 경로를 출력에 낸다.
   - worktree, 다른 브랜치, 원격은 바꾸지 않는다.
4. **검증 입력**: CI `plan` job의 `review-plan`과 같은 함수로 `<임시>/pr/.harness-review/`를 쓴다(`planReview`, `writeReviewInput`, `writeRoundInput`, `writeRebuttalInput`). 검증자는 `codex`다.
   - 원장과 반박은 그 브랜치의 열린 PR이 있으면 CI의 API 경로(`fromApi`)와 같은 방법으로 읽는다. PR이 없으면 원장 없음(라운드 1)이다.
   - CI처럼 이 검증자가 필요 없는 위험도면 그렇다고 알리고 판정하지 않는다(종료 코드 0, 결과 "해당 없음").
5. **프롬프트와 스키마**
   - 프롬프트: `pinnedPrompt`에 `promptFiles(['prompt.md', 'prompt-codex.md'], mode)`를 넘긴다. `mode`는 `planMode`가 정한다.
   - 버전: 라운드 입력의 `promptBase`다. 비었으면 `<remote>/<기준 브랜치>`의 커밋을 쓴다. `baseDir`는 worktree다(같은 저장소).
   - 스키마: `codexOutputSchema`로 만든다.
6. **사전 측정**: 판정 전에 같은 `-c` 설정으로 `codex sandbox`(이 운영체제의 하위 명령)를 돌린다. 판정 실행 파일을 그대로 쓴다.
   - 스냅숏의 파일은 읽힌다.
   - worktree 상태 폴더에 둔 표지 파일은 읽히지 않는다. 그 폴더는 홈 폴더 아래이고 거부 목록에 있다.
   - 기대와 다르거나 측정이 실패하면 판정하지 않는다(종료 코드 2, 결과 "사전 측정 실패").
7. **판정**: CI와 같은 플래그로 `codex exec`를 돌린다.
   - 플래그: `--json --ephemeral --ignore-rules --output-schema <스키마> -o <마지막 메시지> -C <임시>/pr -`, 프롬프트는 표준 입력.
   - `-c` 인자는 `codexJudgeOverrides({ readDirs: [<임시>/pr], denyDirs })`다. `denyDirs`는 홈 폴더, 메인 체크아웃, worktree다(홈 폴더 밖에 있으면 그것들도 넣는다).
   - 시간 제한을 넘기면 끝내고 종료 코드 2다.
8. **결과**
   - 이벤트에서 `usageLimitOutput`으로 사용 한도를 판별한다. 한도면 풀리는 시각(모르면 "모름")을 알리고 종료 코드 2다.
   - 마지막 메시지를 `validateVerdict`로 검사한다. 형식이 틀리면 종료 코드 2다.
   - 맞으면 `reviewLogLines`와 같은 형식으로 낸다.
   - worktree 상태 폴더(`.git` 아래 worktree별 하네스 상태 폴더, 승인 요청 표시가 있는 곳)에 `pre-review.json`을 쓴다. 담는 것: HEAD, 판정 방식, 판정, 시각, 스냅숏 경로.
   - 종료 코드는 차단 지적(P0·P1)이 없으면 0, 있으면 1이다.

- 출력에 인증 파일의 내용, 환경 변수, Codex의 원래 이벤트를 내지 않는다. 사용 한도 판별은 `usageLimitOutput`의 정한 값만 쓴다.

### 3. 테스트 (`scripts/test/pre-review.test.ts`, `scripts/test/codex-auth.test.ts`, `scripts/test/fixtures/fake-codex.ts`)

- **가짜 Codex**: 테스트가 만든 임시 폴더의 실행 스크립트로 `fake-codex.ts`를 부르고, 그 폴더를 `PATH` 앞에 둔다. 가짜는 받은 인자, 표준 입력(프롬프트), 작업 폴더를 파일로 남긴다. 시나리오(환경 변수)대로 아래를 낸다.
  - `sandbox`: 성공, 실패, 거부 폴더 읽기 성공
  - `exec`: 승인, P1 지적, 사용 한도 이벤트, 형식이 틀린 메시지, 시간 초과
- **`pre-review.test.ts`**(로컬 bare 원격, 가짜 GitHub)
  - 승인이면 종료 코드 0이고, `pre-review.json`의 HEAD가 worktree HEAD다.
  - P1 지적이면 종료 코드 1이고, 출력에 지적의 위치·제목·근거·제안 줄이 있다.
  - 사용 한도, 형식이 틀린 메시지, 시간 초과, 사전 측정 실패, 거부 폴더가 읽히는 샌드박스는 종료 코드 2다. 사전 측정이 실패하면 `exec`를 부르지 않는다.
  - 스냅숏에는 HEAD 커밋의 파일만 있다. 커밋하지 않은 변경 파일은 없다. 명령 뒤 worktree의 `git status`와 HEAD, 원격 브랜치가 그대로다.
  - 가짜가 받은 프롬프트는 같은 입력으로 `pinnedPrompt`가 낸 글과 같다. 계획 폴더만 바꾼 커밋이면 `prompt-plan.md`가 들어간다.
  - 가짜가 받은 `-c` 인자에 홈 폴더 거부와 스냅숏 읽기가 있다. 작업 폴더가 스냅숏이다.
  - PR이 있으면 원장의 프롬프트 버전과 라운드 입력을 쓴다. 없으면 라운드 1이다.
  - main 체크아웃, Codex 실행 파일 없음은 종료 코드 2다.
  - 출력에 표지 파일의 값과 가짜 인증 파일의 값이 나오지 않는다.
- **`codex-auth.test.ts`**
  - `writeCodexConfig`의 출력이 이 step 전의 출력과 바이트 단위로 같다. 테스트에 기대 글을 고정한다.
  - `codexJudgeOverrides`의 키와 값이 `config.toml`의 내용(인증 저장 방식 줄 제외)과 같다.

### 4. 변경 조각 (`docs/harness/changes/20261129-pre-review-s0.md`)

- `## CHANGELOG` 한 줄. 설계서는 step1에서 고친다.

## Acceptance Criteria

```bash
node --test scripts/test/pre-review.test.ts scripts/test/codex-auth.test.ts scripts/test/codex-scan.test.ts scripts/test/verdict.test.ts
node scripts/harness.ts help | grep -n "pre-review"
test -f docs/harness/changes/20261129-pre-review-s0.md
node scripts/harness.ts check
```

## 금지사항

- CI 판정의 프롬프트, 스키마, 워크플로를 바꾸지 마라. 이유: 이 계획은 CI와 같은 판정을 로컬에서 먼저 받는 것이다. CI를 바꾸면 로컬과 CI가 함께 바뀌어 효과를 가를 수 없고, `.github/workflows/`는 제작자가 올린다.
- 사용자의 Codex 인증 파일을 읽거나 복사하거나 출력하지 마라. 이유: 인증 파일 하나를 여러 곳에서 함께 쓰면 토큰 갱신이 갈라진다(설계서 13.3절). 유출 검사를 로컬에서 하지 않는 것도 이 때문이다.
- 스냅숏 대신 worktree를 Codex의 작업 폴더로 주지 마라. 이유: 커밋하지 않은 변경과 `.env` 같은 무시 파일이 판정에 들어간다(R10).
- 사전 리뷰 결과를 커밋 상태, PR 댓글, 원장에 쓰지 마라. 이유: 병합 판단에는 CI 판정만 쓴다(설계서 10.1절). 작성 쪽은 검증 상태를 만들 수 없다(10.4절).
