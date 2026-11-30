# Step 0: win-tests

## 읽어야 할 파일

- `ARCHITECTURE.md`, `docs/harness/architecture.md`
- 계획 `docs/exec-plans/active/20261130-win-test-compat/plan.md`의 수용 기준·비범위·의사결정 로그
- `scripts/test/changes-collect.test.ts`의 `repo()`와 "(타) 255바이트 이름의 조각" 테스트
- `scripts/test/record.test.ts`의 `run()`, `recordArgs`, Issue #262의 100,000자 테스트 두 건
- `scripts/test/selftest.test.ts`의 "손자가 stdout·stderr를 쥐고 있어도" 테스트
- `scripts/test/standard-signal.test.ts`(만든 스크립트에서 `pathToFileURL(…).href`로 import하는 꼴)
- `scripts/test/helpers.ts`의 `tmp`, `gitInit`, `sh`
- `scripts/harness.ts`의 끝(`main(process.argv.slice(2))`)
- `docs/harness/workflow.md` 3절(test-effect 예외 줄)

## 작업

Windows PC면 고치기 전에 네 테스트가 실패하는 것을 먼저 보고 진행 로그에 적는다.

1. **changes-collect**: `scripts/test/changes-collect.test.ts`
   - `repo()`가 `gitInit(root)` 바로 뒤에 그 리포의 로컬 설정 `core.longpaths`를 `true`로 켠다(`sh('git', ['config', 'core.longpaths', 'true'], root)`). 주석에 이유(Git for Windows는 이 설정 없이 MAX_PATH를 넘는 경로를 색인하지 못한다)를 적는다.
   - "(타)" 테스트는 본문(`if (longRoot)` 안)의 단언을 모두 마친 뒤 `t.diagnostic('255바이트 이름 조각 본문 통과')`를 남긴다(테스트 함수가 `t`를 받는다). 본문을 건너뛰거나 단언이 실패하면 이 줄이 나오지 않고, AC가 이 줄이 반드시 있는지 본다. 건너뛰는 조건(`ENAMETOOLONG`·`ENOENT`)과 본문의 단언은 바꾸지 않는다.
2. **record**: `scripts/test/record.test.ts`
   - 판정 함수 `needsArgvFile(platform: NodeJS.Platform, args: string[]): boolean`을 둔다. `platform === 'win32'`이고 `args.join(' ').length > 30_000`일 때만 참이다.
   - `run()`은 `needsArgvFile(process.platform, args)`가 참이면 인자를 임시 폴더(`tmp`)의 JSON 파일에 쓰고, 같은 폴더의 시작 스크립트(`.mjs`)를 `process.execPath`로 띄운다. 시작 스크립트는 `process.argv`를 `[process.argv[0], HARNESS, ...JSON 파일의 인자]`로 채운 뒤 `pathToFileURL(HARNESS).href`를 `import`한다. 거짓이면 지금처럼 `[HARNESS, ...args]`를 명령줄로 넘긴다. `cwd`·`env`·출력 모으기는 두 길이 같다.
   - `needsArgvFile`의 단위 테스트를 더한다: `linux`·`darwin`은 100,000자 인자에도 거짓, `win32`는 30,000자 이하면 거짓·넘으면 참.
   - Issue #262의 두 테스트 본문과 값(정확히 100,000자인 예전 꼴 목록, 나눈 값)은 바꾸지 않는다.
3. **selftest**: `scripts/test/selftest.test.ts`의 그 테스트가 만드는 스크립트의 import 지정자를 `JSON.stringify(pathToFileURL(path.join(HARNESS_ROOT, 'scripts/selftest/run.ts')).href)`로 바꾼다. `node:url`의 `pathToFileURL`을 import한다. 다른 내용은 바꾸지 않는다.
4. **변경 조각** `docs/harness/changes/20261130-win-test-compat-s0.md`(`## CHANGELOG`에 한 줄. 설계서는 고치지 않는다).
5. **test-effect**: `node scripts/harness.ts test-effect`를 돌려, 세 파일이 변경 전 코드에서도 통과한다는 판정이 나오면 출력의 "고치는 법"에 나온 예외 줄을 계획의 의사결정 로그에 그대로 붙이고 사유를 적는다(사유: 제품 코드를 바꾸지 않고 테스트를 Windows 네이티브에서도 돌게 고쳤다. 고치기 전 Windows 실패와 고친 뒤 통과를 진행 로그에 적었다). 테스트 파일을 다시 고치면 새 줄로 바꾼다.
6. **확인**: AC와 `node scripts/harness.ts check`.
7. **Windows PC 확인(완료 조건)**: 구현한 환경과 관계없이, 완료 처리 전에 구현한 head를 제작자 Windows PC에서 체크아웃해 네 테스트(AC 1~3줄)와 `node scripts/harness.ts check`를 돌린다. 둘 다 통과하면 계획 진행 로그에 ``- <날짜> Windows PC 확인(head `<커밋 앞 7자 이상>`): 네 테스트 통과, `check` 통과``를 한 줄로 적는다. `<커밋>`은 Windows에서 돌린 그 커밋이다. AC 마지막 줄은 진행 로그의 마지막 확인 줄의 커밋이 있고, 그 커밋과 지금 head 사이에 계획 폴더(`docs/exec-plans/active/20261130-win-test-compat/`, 완료 처리 뒤에는 `docs/exec-plans/completed/20261130-win-test-compat/`. 계획 파일도 있는 쪽에서 읽는다) 밖의 변경이 없는지 본다(확인 뒤 진행 로그·완료 처리만 바꾼 커밋은 되고, 테스트 파일·공용 도우미·main 병합 등 계획 폴더 밖이 바뀌면 Windows에서 다시 확인하고 새 줄을 적어야 한다). Windows PC가 아니면 완료 처리하지 말고 진행 로그에 Windows PC 확인 대기로 적은 뒤 멈춘다.

## Acceptance Criteria

```bash
f=$(mktemp -d)/t.tap && node --test --test-reporter=tap --test-name-pattern='255바이트 이름의 조각' scripts/test/changes-collect.test.ts > "$f" && grep -qF '255바이트 이름 조각 본문 통과' "$f"
node --test --test-name-pattern='Issue #262|needsArgvFile' scripts/test/record.test.ts
node --test --test-name-pattern='손자가 stdout' scripts/test/selftest.test.ts
node --test scripts/test/changes-collect.test.ts scripts/test/record.test.ts scripts/test/selftest.test.ts
grep -qE '^- ' docs/harness/changes/20261130-win-test-compat-s0.md
node scripts/harness.ts doc-lint
P=docs/exec-plans/active/20261130-win-test-compat && { test -f "$P/plan.md" || P=docs/exec-plans/completed/20261130-win-test-compat; } && sha=$(grep -oE 'Windows PC 확인\(head `[0-9a-f]{7,}`\): 네 테스트 통과, `check` 통과' "$P/plan.md" | tail -n 1 | grep -oE '[0-9a-f]{7,}' | head -n 1) && [ -n "$sha" ] && git cat-file -e "$sha^{commit}" && git diff --quiet "$sha" HEAD -- . ':(exclude)docs/exec-plans/active/20261130-win-test-compat/' ':(exclude)docs/exec-plans/completed/20261130-win-test-compat/'
```

## 금지사항

- `.skip`·`todo`를 붙이거나, 단언을 지우거나, 100,000자·255바이트 값을 줄이지 마라. 이유: R4(검사를 약화하지 않는다). Windows에서도 같은 것을 검증하는 것이 이 계획의 목적이다.
- "(타)" 테스트의 건너뛰기 조건에 git 실패나 Windows를 더하지 마라. 이유: Windows에서 본문이 돌지 않게 된다.
- Linux·macOS에서 `record.test.ts`가 인자를 파일로 넘기게 하지 마라. 이유: 실제 판정 워크플로처럼 명령줄로 넘기는 길을 CI가 계속 검증해야 한다(수용 기준 2).
- 제품 코드(`scripts/` 아래 `test/` 밖)를 고치지 마라. 이유: 계획의 비범위.
- 제작자 Windows PC에서 구현한 head의 확인(작업 7) 없이 완료 처리하지 마라. 이유: 수용 기준 1·3은 Windows에서만 확인되고, 나머지 AC는 Linux·macOS에서도 통과한다.
- 계획 검증 승인 전에 구현하지 마라. 이유: 절차서 2절.
