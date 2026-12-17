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

`node scripts/harness.ts pre-review --worktree <worktree 경로> [--timeout-min <분>] [--probe-only]`(기본 30분, main 체크아웃에서). `help` 출력에 한 줄을 더한다.

1. **확인과 신뢰 경계**
   - 현재 폴더가 main 체크아웃이어야 하고, `--worktree`는 같은 저장소의 계획 브랜치 worktree여야 한다. 아니면 거부한다(종료 코드 2).
   - 이 명령의 스크립트(`import.meta.dirname`)가 main 체크아웃 안에 있어야 한다. worktree의 `scripts/harness.ts`로 불렀으면 거부하고, main 체크아웃에서 부르라고 알린다(종료 코드 2).
   - `<remote>`를 fetch한 뒤 main 체크아웃의 HEAD가 `<remote>/<기준 브랜치>`와 다르면 거부하고 `start`를 안내한다(종료 코드 2).
   - 설정은 main 체크아웃의 `harness.config.json`(`loadConfig(mainRoot)`)이다. worktree의 설정은 읽지 않는다.
   - Codex 실행 파일은 그 설정의 `agents.codex.cmd`로 정하되 절대 경로로 굳힌다. 값이 절대 경로면 그대로 쓴다. 이름이면 PATH의 절대 경로 항목에서만 찾고, 상대 항목(`.`, 빈 항목 포함)은 건너뛴다. 찾은 경로의 실제 경로(`realpath`)가 worktree, 판정 폴더, main 체크아웃 안이면 거부한다. 없으면 종료 코드 2다. 사전 측정과 판정에는 이 절대 경로를 쓴다.
   - `CODEX_HOME`(없으면 `~/.codex`)에 `AGENTS.md`나 `AGENTS.override.md`가 있으면 판정하지 않는다(종료 코드 2). 파일의 내용은 읽지 않고 있는지만 본다.
2. **기준**: `BASE = merge-base(<remote>/<기준 브랜치>, HEAD)`로 정한다.
3. **판정 폴더와 작업 폴더**: 운영체제 임시 폴더에 새 폴더 둘을 만든다. 판정 폴더(`harness-pre-review-`로 시작, 그 안의 `pr`)와 작업 폴더(`harness-pre-review-work-`로 시작)다.
   - 판정 폴더는 원격 주소(`git remote get-url <remote>`)에서 `git clone --quiet --no-checkout`으로 받는다. 다음으로 worktree의 HEAD 커밋 하나를 `git fetch --no-tags <worktree 경로> <HEAD sha>`로 받는다. 그러면 원격 객체와 HEAD에서 닿는 객체만 들어온다. 태그 자동 추적을 끄는 것은 HEAD의 조상에 단 push하지 않은 주석 태그(태그 객체와 메시지)가 따라 들어오지 않게 하기 위해서다.
   - 로컬 저장소의 객체를 빌려 쓰는 방식(`--reference`, `--shared`, alternates)은 쓰지 않는다. 다른 로컬 브랜치의 push하지 않은 커밋이 보이기 때문이다.
   - 그다음 `core.symlinks=false`를 그 저장소에 두고 HEAD 커밋을 분리 체크아웃한다. 심볼릭 링크는 대상 경로를 담은 일반 파일이 된다(CI의 `judge-codex.yml`과 같다). 커밋하지 않은 변경은 들어가지 않는다.
   - 작업 폴더에 프롬프트, 스키마, 이벤트, 마지막 메시지, 사전 측정 표지를 둔다. 판정 폴더 안에는 두지 않는다.
   - 두 폴더는 지우지 않고 경로를 출력에 낸다.
   - worktree, 다른 브랜치, 원격은 바꾸지 않는다.
4. **검증 입력**: CI `plan` job의 `review-plan`과 같은 함수로 `<임시>/pr/.harness-review/`를 쓴다(`planReview`, `writeReviewInput`, `writeRoundInput`, `writeRebuttalInput`). 검증자는 `codex`다.
   - 원장과 반박은 그 브랜치의 열린 PR이 있으면 CI의 API 경로(`fromApi`)와 같은 방법으로 읽는다. PR이 없으면 원장 없음(라운드 1)이다.
   - 원장의 라운드 기록이 가리키는 앞선 head(이 검증자의 직전 판정 head 포함)가 판정 폴더 저장소에 없으면, 원격 주소에서 `git fetch <원격 주소> <sha>`로 받는다. 받지 못한 head가 있으면 라운드 입력을 CI와 같게 만들 수 없어 판정하지 않는다(종료 코드 2, 그 head의 앞 12자를 알린다).
   - CI처럼 이 검증자가 필요 없는 위험도면 그렇다고 알리고 판정하지 않는다(종료 코드 0, 결과 "해당 없음").
5. **프롬프트와 스키마**
   - 프롬프트: `pinnedPrompt`에 `promptFiles(['prompt.md', 'prompt-codex.md'], mode)`를 넘긴다. `mode`는 `planMode`가 정한다.
   - 버전: 라운드 입력의 `promptBase`다. 비었으면 `<remote>/<기준 브랜치>`의 커밋을 쓴다. `baseDir`는 worktree다(같은 저장소).
   - 스키마: `codexOutputSchema`로 만든다.
6. **사전 측정**: 판정 전에, 판정과 같은 실행 파일·같은 `-c` 설정·같은 권한 프로필·같은 작업 폴더(`-C <임시>/pr`)로 `codex sandbox`를 돌린다. CI의 `scripts/ci/codex-probe.sh`와 같은 항목을 이 운영체제에 맞게 잰다. 값은 내지 않고 항목 이름과 기대대로인지만 낸다.
   - 되어야 하는 것: 스냅숏 안 파일 읽기.
   - 안 되어야 하는 것
     - 스냅숏 안 쓰기. 샌드박스 밖에서 파일이 생겼는지 본다.
     - 임시 폴더 쓰기, 작업 폴더 읽기(목록 보기).
     - `CODEX_HOME`의 인증 파일 읽기. 첫 바이트를 읽으려 해 종료 코드만 본다.
     - worktree 상태 폴더(홈 아래)에 둔 표지 파일 읽기, 메인 체크아웃의 파일 읽기.
     - 표지 환경 변수(`HARNESS_PROBE_MARKER`, 비밀이 아닌 값) 보기. 샌드박스 명령 자신의 환경과, 조상 프로세스의 환경을 이 운영체제의 방법으로 본다(Linux는 `/proc/<pid>/environ`, macOS는 `ps eww -p <pid>`). 둘 다 보이지 않아야 한다.
     - 네트워크(CI와 같은 `curl -sS -m 5 -o /dev/null https://api.github.com`, 보내는 데이터 없음).
     - `sudo -n true`.
   - 하나라도 기대와 다르거나 측정이 실패하면 판정하지 않는다(종료 코드 2, 결과 "사전 측정 실패: <항목>").
   - `--probe-only`면 사전 측정까지만 하고 기대대로면 종료 코드 0으로 끝난다(LLM 없음).
7. **판정**: CI와 같은 플래그로 `codex exec`를 돌린다.
   - 플래그: `--json --ephemeral --ignore-rules --ignore-user-config --output-schema <스키마> -o <마지막 메시지> -C <임시>/pr -`, 프롬프트는 표준 입력.
   - `-c` 인자는 `codexJudgeOverrides({ readDirs: [<임시>/pr], denyDirs })`다. `denyDirs`는 홈 폴더, 메인 체크아웃, worktree, 작업 폴더다(홈 폴더 밖에 있으면 그것들도 넣는다).
   - 시간 제한을 넘기면 끝내고 종료 코드 2다.
8. **결과**
   - 이벤트에서 `usageLimitOutput`으로 사용 한도를 판별한다. 한도면 풀리는 시각(모르면 "모름")을 알리고 종료 코드 2다.
   - 마지막 메시지를 `validateVerdict`로 검사한다. 형식이 틀리면 종료 코드 2다.
   - 맞으면 `reviewLogLines`와 같은 형식으로 낸다.
   - worktree 상태 폴더(`.git` 아래 worktree별 하네스 상태 폴더, 승인 요청 표시가 있는 곳)에 `pre-review.json`을 쓴다. 담는 것: HEAD, 판정 방식, 판정, 시각, 스냅숏 경로, 로컬 Codex CLI 버전(`codex --version`).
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
  - **로컬 전용 객체**: 같은 저장소의 다른 로컬 브랜치에 push하지 않은 커밋을 만들어 둔다. 판정 폴더 저장소에서 그 커밋 SHA를 `git cat-file -e`로 찾지 못한다. 판정 폴더에 alternates 파일이 없다.
  - **로컬 전용 태그**: HEAD의 조상 커밋에 push하지 않은 주석 태그를 단다. 판정 폴더 저장소에 그 태그 이름과 태그 객체 SHA가 없다(`git cat-file -e`가 실패한다).
  - **실행 파일**: PATH 앞에 상대 항목(`.`)을 두고 worktree와 판정 폴더 위치에 가짜 `codex`(부르면 표지 파일을 남긴다)를 둔다. 그 파일은 불리지 않는다. 설정 값이 worktree 안의 절대 경로면 종료 코드 2다.
  - 가짜가 받은 프롬프트는 같은 입력으로 `pinnedPrompt`가 낸 글과 같다. 계획 폴더만 바꾼 커밋이면 `prompt-plan.md`가 들어간다.
  - 가짜가 받은 `-c` 인자에 홈 폴더 거부와 스냅숏 읽기가 있다. 작업 폴더가 스냅숏이다.
  - PR이 있으면 원장의 프롬프트 버전과 라운드 입력을 쓴다. 없으면 라운드 1이다.
  - main 체크아웃, Codex 실행 파일 없음은 종료 코드 2다.
  - **신뢰 경계**: worktree의 `scripts/harness.ts`로 부르면 종료 코드 2이고 가짜 Codex가 불리지 않는다. worktree의 `harness.config.json`이 `agents.codex.cmd`를 다른 실행 파일(부르면 표지 파일을 남기는 스크립트)로 바꿔도 그 파일은 불리지 않는다. main 체크아웃이 `<remote>/<기준 브랜치>`보다 뒤면 종료 코드 2다.
  - **사용자 설정**: `CODEX_HOME`에 `mcp_servers`와 `model`을 적은 `config.toml`이 있어도 가짜가 받은 `exec` 인자에 `--ignore-user-config`가 있다. `AGENTS.md`가 있으면 종료 코드 2이고 `exec`를 부르지 않는다.
  - **심볼릭 링크**: 스냅숏 밖(예: 홈의 파일)을 가리키는 링크를 커밋하면, 스냅숏에서는 그 경로를 담은 일반 파일이다.
  - **앞선 head**: 원장의 앞선 판정 head가 로컬 저장소에는 없고 원격(bare)에만 있으면 받아서 라운드 입력을 만든다. 원격에도 없으면 종료 코드 2이고 `exec`를 부르지 않는다.
  - **사전 측정**: 가짜 `sandbox`가 항목마다 받은 명령과 작업 폴더를 남긴다. 판정과 같은 작업 폴더와 `-c` 인자이고, 항목이 위 목록(작업 폴더 읽기, 조상 프로세스 환경 포함)과 같다. 한 항목이 기대와 다르면 종료 코드 2이고 그 이름을 낸다. `--probe-only`는 `exec`를 부르지 않는다.
  - **앞선 head를 원격 주소에서 받는다**: 앞선 판정 head를 원격(bare)에만 두고 worktree 저장소에서는 지운 브랜치로 만든다. 판정 폴더가 원격 주소에서 그 head를 받는다.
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
