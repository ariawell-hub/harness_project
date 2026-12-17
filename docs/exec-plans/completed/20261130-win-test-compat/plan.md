---
id: 20261130-win-test-compat
issue: 286 # GitHub Issue 번호
type: fix # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: completed # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: normal # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-11-30T11:09:22+09:00 # new-task가 채운다
---

# Windows 네이티브에서 하네스 테스트 4건이 실패한다 (긴 경로, 명령줄 길이, ESM 절대 경로)

## 목표와 수용 기준

2026-11-30 제작자 Windows PC 실측(Issue #283)에서 main `b6a665b`의 `node --test "scripts/test/*.test.ts"`가 4건 실패했다(1507건 중 통과 1444, 실패 4, 건너뜀 59). 모두 테스트 코드가 POSIX를 가정한 탓이고 CI는 Linux만 돌려(TD-15) 잡지 못했다. 이 PC에서 `check`가 통과하지 않아 어떤 PR도 push할 수 없다(#283, #284가 막혀 있다).

수용 기준:

1. 아래 네 테스트가 제작자 Windows PC에서 통과한다. 고친 뒤에도 같은 값과 같은 단언을 검증한다(`.skip`, 단언 삭제, 값 줄이기, 새 건너뛰기 조건을 쓰지 않는다).
   - `scripts/test/changes-collect.test.ts` "changes-collect #257 (타): 255바이트 이름의 조각도 끝까지 모은다": Windows에서 본문(`if (longRoot)` 안)까지 돈다. 본문의 단언을 모두 마친 뒤에만 테스트가 진단 줄(`t.diagnostic`)을 남기고, step0 AC가 그 줄이 반드시 있는지 본다(건너뛰거나 이름 패턴이 어긋나 테스트가 돌지 않으면 실패한다).
   - `scripts/test/record.test.ts` "record-review(Issue #262): 예전 배열 꼴로 100,000자이던 목록은 …(계획 검증 F7)"과 "… 100,000자인 목록을 나눈 값도 범위 구분이 남는다 …(계획 검증 F9)": 100,000자 넘는 `--round-changed` 값을 그대로 `record-review`에 준다.
   - `scripts/test/selftest.test.ts` "runSelfTest: 결과를 쓰고 스스로 끝난 자식의 손자가 stdout·stderr를 쥐고 있어도 실행기 프로세스는 보고서를 낸 뒤 끝난다".
2. Linux(CI의 `check`)에서도 네 테스트가 지금처럼 통과하고, `record.test.ts`는 Linux에서 지금처럼 인자를 명령줄로 넘긴다(바뀌는 것은 Windows에서 명령줄 상한을 넘을 때뿐이다). 그 판정은 `record.test.ts`의 `needsArgvFile(platform, args)` 하나에 두고 단위 테스트로 확인한다(`linux`·`darwin`은 100,000자에도 거짓, `win32`는 30,000자를 넘을 때만 참).
3. 제작자 Windows PC에서 `node scripts/harness.ts check`가 통과한다. 1과 3은 구현한 환경과 관계없이 구현한 head를 제작자 Windows PC에서 돌려 확인하고, 그 결과 줄이 진행 로그에 있어야 step을 완료한다(step0 작업 7과 AC 마지막 줄).
4. 제품 코드(`scripts/` 아래 테스트 밖)는 바꾸지 않는다.

## 범위 / 비범위

- 범위: 위 세 테스트 파일, 변경 조각, 계획 폴더.
- 비범위:
  - CI에 Windows 러너 행렬을 더하기(TD-15). 이유: 비용 결정(Q16)이고 제작자가 정할 일이다.
  - 제품의 긴 경로 지원(`changes-collect`가 부르는 git에 `core.longpaths`를 거는 일 등). 이유: 실측한 실패는 시험용 리포의 `git add`였다. 실제 리포에서 255바이트 조각 이름을 Windows로 다룰 일은 제작자 PC 설정(`git config core.longpaths true`)의 문제다.
  - `record-review`가 값을 파일로 받는 옵션. 이유: 이 명령은 Linux CI에서만 돌고 거기서는 명령줄로 넘길 수 있다. 제품 동작을 바꾸지 않는다.
  - #99에서 찾은 2건(`check` 로그가 끝부분만 담는다, 훅의 `/c/…` 경로). 이유: 테스트 실패가 아니다(TD-14에 남아 있다).

## 관련 파일·문서

- `scripts/test/changes-collect.test.ts`
- `scripts/test/record.test.ts`
- `scripts/test/selftest.test.ts`
- `docs/harness/changes/20261130-win-test-compat-s0.md`
- `docs/exec-plans/active/20261130-win-test-compat/`
- 읽기만: `scripts/test/helpers.ts`, `scripts/harness.ts`(끝의 `main(process.argv.slice(2))`), `scripts/commands/changes.ts`, `scripts/selftest/run.ts`, `docs/harness/workflow.md` 3절(test-effect 예외)

## step 목록

- step0 win-tests: 세 테스트 파일을 Windows 네이티브에서도 같은 것을 검증하며 통과하게 고친다

## 진행 로그

- 2026-11-30 접수: Issue #283의 실측 중 main 체크아웃의 전체 `check`가 test 단계에서 실패했다(1285초). `check` 로그는 끝부분만 담아(TD-14의 #99 발견) 전체 목록을 TAP으로 따로 받았다: 실패 4건(위 수용 기준 1). 제작자에게 물었고(에이전트가 찾은 일) "Issue 등록 후 바로 고친다"를 골랐다. 봇이 Issue #286을 등록했다.
- 2026-11-30 사전 실험(리포 밖, 스크래치 폴더의 로컬 클론. 리포 파일은 고치지 않았다): 아래 "의사결정 로그"의 세 방법을 넣고 이 PC에서 네 테스트만 골라 돌려 모두 통과했다. 255바이트 테스트는 사본에 `assert.ok(longRoot)`를 더해 본문이 도는 것도 봤고, 고치기 전 원본은 실패했다. 빈 리포에서 237자 이름 파일의 `git add`가 `Filename too long`(종료 코드 128)으로 실패하고 `core.longpaths=true`를 켜면 커밋까지 되는 것도 봤다.
- 2026-11-30 계획 검증 1라운드(head `4403041`): `review/claude` 승인, `review/codex` 수정 요청(P1 2). 모두 받아들였다.
  - F1(P1, Windows 검증이 step 완료 조건이 아니다. Linux에서 구현해도 AC가 모두 통과한다): step0에 작업 7(구현한 head를 제작자 Windows PC에서 확인하고 정한 꼴의 줄을 진행 로그에 적는다)과 그 줄을 보는 AC, 금지사항을 더했다. 수용 기준 3에 같은 조건을 적었다.
  - F2(P1, 이름 패턴이 어긋나거나 본문을 건너뛰어도 AC가 통과한다): "건너뛰면 진단 줄, AC는 없음을 본다"를 "본문 단언을 모두 마친 뒤에만 진단 줄, AC는 반드시 있음을 본다"로 바꿨다.
- 2026-11-30 계획 검증 2라운드(head `88805a0`): `review/claude` 승인, `review/codex` 수정 요청(F1·F2 해결, 새 F3). F3(P1, 앞 커밋의 Windows 통과 기록으로 새 구현이 통과한다)을 받아들였다. AC 마지막 줄이 진행 로그의 마지막 확인 줄에서 커밋을 읽어, 그 커밋이 있고 지금 head와 세 테스트 파일이 같을 때만 통과하게 했다. 임시 리포에서 기록 뒤 로그만 바뀜(통과), 기록 뒤 테스트 바뀜(실패), 없는 커밋(실패), 기록 없음(실패)을 확인했다.
- 2026-11-30 계획 검증 3라운드(head `5fb4ff8`): `review/claude` 승인, `review/codex` 수정 요청(F3 남음: 세 파일만 견주면 main 병합으로 공용 도우미 `scripts/test/helpers.ts`가 바뀌어도 통과한다). 받아들였다. 확인한 커밋과 head 사이에 계획 폴더 밖 변경이 하나도 없을 때만 통과하게 좁혔다(`git diff --quiet "$sha" HEAD -- . ':(exclude)<계획 폴더>/'`). 임시 리포에서 계획 폴더만 바뀜(통과), 공용 도우미 바뀜(실패)을 확인했다.
- 2026-11-30 계획 검증 4라운드(head `2f766ce`): 두 검증자 승인(G1 해시 `465e8fca883e`).
- 2026-11-30 step0 구현(제작자 Windows PC). 고치기 전 worktree(`2f766ce`)에서 네 테스트를 골라 돌려 모두 실패했다(changes-collect 1건, record 2건, selftest 1건). 세 파일을 고친 뒤(`37206cf`) 이 PC에서 AC 1~6줄이 모두 종료 코드 0이었다. `test-effect`는 세 파일 모두 "base에서도 통과"(제품 코드를 바꾸지 않아서)라 예외 줄 세 개를 의사결정 로그에 붙였다.
- 2026-11-30 Windows PC 확인(head `f6e0416`): 네 테스트 통과, `check` 통과
  - 전체 `check`: fmt·lint·test(1301초)·test-effect·doc-lint·bypass-scan·secret-scan 모두 통과. 네 테스트는 AC 1~3줄로 따로 돌려 통과했다(`37206cf`, 그 뒤 `f6e0416`까지 바뀐 것은 계획 파일뿐이다).
- 2026-11-30 완료 처리(`489c9df`) 뒤 push. 구현 판정 1라운드(head `489c9df`): `review/claude` 승인(P2 1), `review/codex` 수정 요청(P1 1), `risk-gate`는 운영 단계의 보호 경로 변경이라 위험도 높음(제작자 head 승인 필요).
  - F5(P1, codex)·F4(P2, claude): 완료 처리가 계획 폴더를 `completed/`로 옮겨 AC 마지막 줄이 없는 `active/` 경로를 읽어 실패한다. 받아들였다(같은 꼴의 선례 `20261121-owner-accept-p1`·`20261125-selftest-parallel`은 AC가 두 위치를 모두 받는다). AC 마지막 줄이 계획 파일을 있는 쪽(`active/`, 없으면 `completed/`)에서 읽고 두 폴더를 모두 비교에서 빼게 고쳤다. 임시 리포에서 완료 전(통과), 완료 뒤(통과), 완료 뒤 테스트 바뀜(실패)을 확인했다.
  - AC는 계획 검증 승인에 묶여 있어 절차서 2절 "코드를 이미 올린 PR"대로 완료 처리와 코드 커밋을 되돌리는 커밋으로 PR을 계획만 남겨 다시 검증받는다. 승인 뒤 코드(`37206cf`와 같은 내용)를 다시 올리고, 이 PC에서 `check`를 다시 돌려 새 확인 줄을 적은 뒤 완료 처리한다.
- 2026-11-30 계획 재검증(head `7746c05`, 판정 6라운드): 두 검증자 승인(G1 해시 `892907655b63`). 원장에 차단 지적 없음(F5 해결, F4는 P2 미룸).
- 2026-11-30 코드 다시 적용(`2c5d772`, `37206cf`를 그대로 cherry-pick. `f6e0416`과 계획 폴더 밖이 같다). 이 PC에서 AC 1~6줄 모두 종료 코드 0.
- 2026-11-30 Windows PC 확인(head `2c5d772`): 네 테스트 통과, `check` 통과
  - 전체 `check`(깨끗한 작업 트리): fmt·lint·test(1179초)·test-effect(세 파일 예외)·doc-lint·bypass-scan·secret-scan 모두 통과. 네 테스트는 AC 1~3줄로 같은 head에서 따로 돌려 통과했다.

## 의사결정 로그

- 결정: 255바이트 테스트는 그 파일의 시험용 리포 도우미 `repo()`가 `gitInit` 직후 리포 로컬 설정 `core.longpaths=true`를 켠다. / 이유: Windows에서 Node는 긴 경로의 파일을 만들지만 Git for Windows는 이 설정 없이 MAX_PATH(260)를 넘는 경로를 색인하지 못한다. 리포 로컬 설정이라 그 리포에서 도는 제품의 git 호출에도 같게 걸리고, POSIX에서는 효과가 없다. / 버린 대안: git 실패를 "만들 수 없는 환경"으로 보고 건너뛰기(Windows에서 검증이 사라진다), 테스트 임시 폴더를 짧은 경로로 옮기기(255바이트 이름 하나만으로도 MAX_PATH에 가깝다).
- 결정: `record.test.ts`의 자식 실행 도우미 `run()`은 `process.platform`이 `win32`이고 인자를 공백으로 이은 길이가 30,000자를 넘을 때만, 인자를 임시 JSON 파일에 쓰고 작은 시작 스크립트를 띄운다. 시작 스크립트는 `process.argv`를 `[node, harness.ts, ...인자]`로 채운 뒤 `harness.ts`를 `pathToFileURL`로 불러온다. 그 밖에서는 지금처럼 `[harness.ts, ...인자]`를 명령줄로 넘긴다. / 이유: Windows의 명령줄 상한(32,767자)은 OS의 제약이라 명령줄로는 넘길 수 없다. `harness.ts`는 불러올 때 `main(process.argv.slice(2))`를 돌리므로 같은 인자로 같은 코드가 돈다. Linux CI는 실제 판정 워크플로처럼 명령줄로 넘기는 길을 그대로 검증한다. / 버린 대안: 값 줄이기(100,000자 경계를 검증하는 테스트의 뜻이 사라진다), `record-review`에 파일 옵션 더하기(비범위), 모든 OS에서 시작 스크립트 쓰기(Linux의 명령줄 길이 검증이 사라진다).
- 결정: `selftest.test.ts`가 만드는 스크립트의 import 경로를 `pathToFileURL(…).href`로 쓴다. / 이유: Windows 절대 경로(`C:\…`)는 ESM 지정자로 쓸 수 없다. 같은 꼴의 다른 테스트(`standard-signal.test.ts`, `verify-playwright.test.ts`)가 이미 이렇게 쓴다.
- 결정: 위험도 normal, step 하나. / 이유: 테스트 코드만 바꾸고 검사·권한을 바꾸지 않는다. 세 파일 모두 작은 변경이다.
- 결정: R5 `test-effect`는 이 변경의 세 파일을 변경 전 코드에서 돌리면 Linux에서 통과한다(제품 코드를 바꾸지 않으므로). 구현 때 `test-effect`가 낸 예외 줄을 그대로 이 로그에 붙이고 사유를 적는다. / 이유: 절차서 3절의 "테스트만 리팩터했다면 예외 줄" 경우다. 실효성은 Windows PC에서 고치기 전 실패·고친 뒤 통과로 확인해 진행 로그에 적는다.
- test-effect 예외: `scripts/test/changes-collect.test.ts` @ `40a07da652d93f26b072f4421bb916c0cfa8c113` — 사유: 제품 코드를 바꾸지 않고 시험용 리포에 `core.longpaths`를 켜 Windows에서도 255바이트 테스트 본문이 돌게 했다(고치기 전 Windows 실패, 고친 뒤 통과를 진행 로그에 적었다)
- test-effect 예외: `scripts/test/record.test.ts` @ `f77fc754b053a4dd384fa2823e5fdb091955ed3d` — 사유: 제품 코드를 바꾸지 않고 Windows에서 명령줄 상한을 넘는 인자만 파일로 넘기게 했다(고치기 전 Windows `ENAMETOOLONG` 2건, 고친 뒤 통과를 진행 로그에 적었다)
- test-effect 예외: `scripts/test/selftest.test.ts` @ `f7913e0b2ce0670dfb79c8b80dd60421713d1bd0` — 사유: 제품 코드를 바꾸지 않고 만든 스크립트의 import를 `pathToFileURL`로 바꿨다(고치기 전 Windows `ERR_UNSUPPORTED_ESM_URL_SCHEME`, 고친 뒤 통과를 진행 로그에 적었다)

## 발견 사항

- `node --test`로 돈 `check`의 test 실패가 여러 파일에 흩어지면 `check` 로그(끝부분만)로는 4건 가운데 2건만 보였다. TD-14의 #99 발견과 같다. → 처리: TD-14(Issue #283에서 그대로임을 기록)

## 열린 질문

## 검증 방법과 결과

- step0 AC(네 테스트만 골라 실행, 그리고 세 파일 전체).
- 제작자 Windows PC: 고치기 전 네 테스트 실패와 고친 뒤 통과(진행 로그), `node scripts/harness.ts check` 통과.
- Linux: CI의 `check`.

## 다음 할 일

- 완료 처리 뒤 `check`를 돌리고 push한다. 구현 판정이 통과하면 `pr-ready`로 초안을 풀고 제작자 head 승인(위험도 높음: 보호 경로 변경)을 요청한다.
