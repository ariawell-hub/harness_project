---
id: 20261129-pre-review
issue: 278 # GitHub Issue 번호
type: feat # 브랜치 접두어: feat | fix | chore | docs | refactor | test
status: draft # draft | active | blocked | completed | abandoned
size: medium # small | medium | large (4.3절)
risk: high # low | normal | high (10.1절)
author: claude-code # claude-code | codex | <사람>
owner: mac-session # 선점한 runner 작업자 또는 사람
claimed_at: 2026-11-29T19:25:12+09:00 # new-task가 채운다
---

# ADR-0008 A2: push 전에 CI와 같은 Codex 프롬프트로 로컬 사전 리뷰를 돌려 판정 라운드를 줄인다

## 목표와 수용 기준

판정 라운드(G1 계획 라운드와 코드 라운드)가 B2 기간(2026-11-25~28) PR head 금액의 66%($10.39)였다. 두 기간(2026-11-21~28) PR 50개의 지적 원장(Issue #274 조사)을 보면 이렇다.

- 지적 433개 가운데 92%를 Codex가 냈다.
- Codex의 차단 지적(P0·P1) 373개 가운데 63%가 2라운드 이후에 새로 나왔다.

라운드마다 CI가 `check`, `gates`, 두 판정 워크플로를 돈다. 같은 Codex 판정을 push 전에 로컬에서 먼저 받으면, 그 라운드의 지적을 CI 라운드 없이 고칠 수 있다. 제작자가 2026-11-29에 A2를 골랐다(Issue #278).

수용 기준:

1. **명령**: worktree 안에서 main 체크아웃의 진입점(`node <main 체크아웃>/scripts/harness.ts pre-review`)으로 돌린다. 그 브랜치의 HEAD 커밋을 CI의 Codex 판정과 같은 입력·프롬프트·스키마로 로컬 Codex에 판정받는다.
   - **신뢰 경계**: CI처럼 실행하는 코드와 설정은 main 정의이고, PR(worktree)은 데이터다.
     - 명령은 자기 스크립트가 main 체크아웃 안에 있을 때만 돈다. worktree의 `scripts/harness.ts`로 부르면 거부한다.
     - 설정과 Codex 실행 파일은 main 체크아웃의 `harness.config.json`으로 정한다.
     - main 체크아웃이 `<remote>/<기준 브랜치>`와 다르면 거부하고 `start`를 안내한다.
   - **입력**: 검증 입력 폴더(`.harness-review/`), 라운드 입력, 반박. CI의 plan job과 같은 함수로, PR이 있으면 그 PR의 원장과 반박으로 만든다.
   - **프롬프트**: CI와 같은 파일(`prompt.md`, 계획 검증이면 `prompt-plan.md`, `prompt-codex.md`)이다. 버전은 원장의 프롬프트 버전이고, 없으면 `<remote>/<기준 브랜치>`의 커밋이다.
   - **판정 방식**: 계획 검증인지 구현 판정인지는 CI와 같은 함수(`planMode`)로 정한다.
2. **스냅숏**: 판정은 HEAD 커밋을 임시 폴더에 떠서 본다.
   - 커밋하지 않은 변경은 보지 않는다. worktree, 다른 브랜치, 원격을 바꾸지 않는다.
   - CI처럼 `core.symlinks=false`로 체크아웃해 심볼릭 링크는 대상 경로를 담은 일반 파일이 된다.
   - 원장이 가리키는 앞선 판정 head가 스냅숏 저장소에 없으면 원격에서 받는다. 받지 못하면 라운드 입력을 CI와 같게 만들 수 없어 판정하지 않는다(종료 코드 2).
3. **샌드박스와 설정**: 로컬 Codex는 CI 판정 설정과 같은 조건으로 돈다.
   - 판정 설정: 승인 없음, 웹 검색 끔, 프로젝트 문서 자동 읽기 끔, CI가 끄는 기능을 모두 끔. 스냅숏만 읽기, 홈 폴더와 리포 체크아웃 읽기 거부.
   - 이 설정은 CI의 `config.toml`과 같은 함수에서 나와 `-c`로 넘어간다.
   - 사용자 설정은 쓰지 않는다. `codex exec --ignore-user-config`로 사용자의 `config.toml`(모델, MCP 서버, 알림, 프로필)을 읽지 않는다. CI는 빈 임시 `CODEX_HOME`을 쓴다.
   - `CODEX_HOME`에 전역 지침 파일(`AGENTS.md`, `AGENTS.override.md`)이 있으면 CI와 같은 조건이 아니라 판정하지 않는다(종료 코드 2).
   - 인증은 사용자의 Codex 로그인을 그대로 쓰고 인증 파일을 복사하지 않는다(설계서 13.3절: 인증 파일 하나를 여러 곳에서 함께 쓰지 않는다).
   - 로컬 Codex CLI 버전은 CI와 다를 수 있어 결과에 함께 적는다.
4. **사전 측정**: 판정 전에 같은 설정·같은 작업 폴더(스냅숏)의 샌드박스에서 CI의 `codex-probe.sh`와 같은 항목을 잰다. 값은 내지 않고 종료 코드만 본다.
   - 되어야 하는 것: 스냅숏 읽기.
   - 안 되어야 하는 것: 스냅숏 쓰기 반영, 임시 폴더 쓰기, `CODEX_HOME`의 인증 파일 읽기, 홈 아래 표지 파일 읽기, 메인 체크아웃 읽기, 표지 환경 변수 보기, 네트워크, `sudo`.
   - 하나라도 기대와 다르면 판정하지 않는다(종료 코드 2).
   - `--probe-only`는 LLM 없이 사전 측정만 하고 끝난다(구독 한도를 쓰지 않는다).
5. **결과와 종료 코드**: 결과를 CI 기록 job 로그와 같은 형식(판정 한 줄, 지적마다 위치·제목, 근거, 제안)으로 내고, worktree 상태 폴더에 `pre-review.json`으로 남긴다.
   - 종료 코드 0: 차단 지적(P0·P1)이 없다.
   - 종료 코드 1: 차단 지적이 있다.
   - 종료 코드 2: 판정하지 못했다(사용 한도, 사전 측정 실패, 시간 초과, 형식이 틀린 판정). 사용 한도면 CI처럼 풀리는 시각을 알린다.
6. **절차**: 대화 세션은 판정 라운드가 되는 push(계획만 담은 head, 구현 head, 지적 대응) 전에 `pre-review`를 돌린다.
   - 차단 지적을 고치고 다시 돌리는 것은 push 하나에 3회까지다. 그 뒤에는 남은 지적을 진행 로그에 적고 올린다.
   - 종료 코드 2의 사용 한도면 한도가 풀릴 때까지 올리지 않는다. CI 판정도 같은 한도라 판정 없이 끝나기 때문이다(절차서 5절의 지금 규칙).
   - 진행 로그에 사전 리뷰 횟수와 고친 차단 지적 수를 한 줄로 남긴다.
   - 사전 리뷰 결과는 참고다. 병합 판단에는 CI 판정만 쓴다(설계서 10.1절).
7. **효과를 보는 값**: head 수를 줄이는 수단이라 "PR 하나당 금액"이다(기준선 문서의 판단 시점 1). PR마다의 G1 계획 라운드와 코드 라운드 head 수(ADR-0008 "A4를 뺀 근거"의 분류)도 함께 본다. 넣기 전 값은 B1의 넣은 뒤 값(2026-11-30~12-03)이다.

## 범위 / 비범위

- 범위: 위 수용 기준. step0은 명령, step1은 절차와 문서다.
- 비범위
  - **runner의 사전 리뷰**: 최근 계획 50여 개(2026-11-21~29)를 모두 대화 세션이 맡았다. runner는 실패 횟수와 수정 세션을 함께 설계해야 해서 후속 Issue로 둔다.
  - **Claude 판정의 사전 리뷰**: Claude의 지적은 대부분 P2였다(차단 지적 1개).
  - **CI 판정의 프롬프트·범위·스키마**: 바꾸지 않는다.
  - **사전 리뷰를 훅으로 강제하는 것**: 결과가 참고라 절차로 둔다.
- 병합 시점: B1의 넣은 뒤 값(2026-11-30~12-03)에 섞이지 않게, 판정까지 받은 뒤 초안으로 둔다. 2026-12-04 00:00Z 뒤 B1 값을 기록한 다음에 승인을 요청한다.

## 관련 파일·문서

- `scripts/commands/pre-review.ts`
- `scripts/ci/codex-auth.ts`
- `scripts/harness.ts`
- `scripts/test/pre-review.test.ts`
- `scripts/test/codex-auth.test.ts`
- `scripts/test/fixtures/fake-codex.ts`
- `docs/harness/design.md`
- `docs/harness/workflow.md`
- `AGENTS.md`
- `docs/harness/changes/20261129-pre-review-s0.md`
- `docs/harness/changes/20261129-pre-review-s1.md`
- `docs/exec-plans/active/20261129-pre-review/`
- 읽기만: `.github/workflows/judge-codex.yml`, `scripts/ci/review-round.ts`, `scripts/ci/review-input.ts`, `scripts/ci/codex-scan.ts`, `scripts/ci/verdict.ts`, `scripts/ci/record.ts`, `scripts/runner/ledger-read.ts`, `scripts/gates/risk-gate.ts`, `scripts/ci/codex-probe.sh`, `docs/decisions/ADR-0008-actions-cost.md`

## step 목록

- step0 pre-review-cmd: `pre-review` 명령(스냅숏, CI와 같은 입력·프롬프트·스키마, 같은 함수에서 나온 샌드박스 설정, 사전 측정, 결과와 종료 코드)
- step1 pre-review-procedure: 대화 세션의 push 전 사전 리뷰 절차와 문서(절차서 5절, `AGENTS.md`, 설계서 10.1절·13.3절)

## 진행 로그

- 2026-11-29 계획 검증 1라운드(head `9ba49c0`): `review/claude` 수정 요청(P1 1), `review/codex` 수정 요청(P0 1, P1 4). 모두 받아들였다. 원장 번호는 Codex F1~F5, Claude F6이다.
  - F1(P0, worktree의 진입점과 설정으로 돌리면 PR이 판정 실행 파일을 정한다): 진입점·설정·실행 파일을 main 체크아웃에서 정하고 worktree의 진입점을 거부한다고 정했다. PR이 바꾼 `agents.codex.cmd`가 불리지 않는 테스트를 넣었다.
  - F2(스냅숏에 CI의 심볼릭 링크 처리가 없다): `core.symlinks=false`로 체크아웃하고, 밖을 가리키는 링크가 일반 파일이 되는 테스트를 넣었다.
  - F3(사전 측정이 쓰기·환경 변수·네트워크를 보지 않는다): `codex-probe.sh`와 같은 항목으로 넓히고, 같은 작업 폴더와 설정을 쓴다고 정했다. 실제 CLI에서 확인하는 `--probe-only`를 AC에 넣었다.
  - F4(원장이 가리키는 앞선 판정 head를 확보하지 않는다): 없으면 원격에서 받고, 받지 못하면 종료 코드 2라고 정했다. 테스트를 넣었다.
  - F5(step1의 문서 AC가 한 파일만 맞아도 통과한다): 문서마다, 규칙마다 따로 확인하게 했다.
  - F6(Claude, 사용자 `~/.codex` 설정이 판정에 섞인다): `--ignore-user-config`와 전역 지침 파일 거부를 넣었다. 사용자 설정이 있는 `CODEX_HOME`으로 테스트한다.
- 2026-11-29 접수: 제작자가 Issue #274 조사 결과를 보고 A2를 골랐고 봇이 Issue #278을 등록했다. CI의 Codex 판정 job(`judge-codex.yml`)의 단계와 그 단계가 부르는 함수를 읽었다. 로컬에는 Codex CLI 0.169.0이 있다(CI는 0.167.2).

## 의사결정 로그

- 결정: 로컬 판정은 CI의 Codex 판정과 같은 함수로 입력·프롬프트·스키마를 만든다. / 이유: 같은 지적을 먼저 받는 것이 목적이다. 입력이 다르면 로컬에서 승인받고 CI에서 새 지적을 받는다. 함수를 나눠 쓰면 프롬프트 버전 고정(10.2절 (2))도 그대로 따른다. / 버린 대안: 간단한 로컬 프롬프트(CI와 다른 판정을 낸다).
- 결정: 샌드박스 설정은 CI의 `config.toml`을 쓰는 함수와 같은 원본에서 나온 값을 `codex exec -c`로 넘긴다. / 이유: 로컬은 사용자의 Codex 로그인(`~/.codex`)을 써야 해서 CI처럼 임시 `CODEX_HOME`에 설정 파일을 둘 수 없다. 인증 파일을 임시 폴더로 복사하면 토큰이 갱신될 때 두 사본이 갈라진다(설계서 13.3절). 원본을 하나로 두면 CI 설정이 바뀔 때 로컬도 따라간다. / 버린 대안: 인증 파일 복사, 로컬용 설정을 따로 적기(어긋난다).
- 결정: 스냅숏은 HEAD 커밋이다. / 이유: CI는 push한 커밋을 판정한다. 계획만 담은 head를 올릴 때 구현은 커밋하지 않은 채 둔다. 작업 트리를 보면 그 구현까지 계획 검증에 섞인다. / 버린 대안: 작업 트리를 본다.
- 결정: 진입점과 설정은 main 체크아웃의 것을 쓰고 worktree는 데이터로만 읽는다(계획 검증 1라운드 F1). / 이유: worktree의 스크립트나 설정(`agents.codex.cmd`)으로 돌리면 PR이 바꾼 실행 파일이 샌드박스 없이 사용자 권한으로 시작될 수 있다. CI도 main 정의로 돌고 PR 트리를 데이터로 읽는다(10.4절). / 버린 대안: worktree의 진입점(PR 코드가 판정 도구를 정한다).
- 결정: 사용자 설정은 `--ignore-user-config`로 끄고, 전역 지침 파일이 있으면 판정하지 않는다(계획 검증 1라운드, Claude F1). / 이유: CI는 빈 `CODEX_HOME`에서 돈다. 사용자 설정의 모델, MCP 서버, 알림이 섞이면 CI와 다른 판정이 나오고, MCP 도구가 PR 내용과 함께 돈다. 이 플래그는 인증만 `CODEX_HOME`에서 읽는다. / 버린 대안: 빈 임시 `CODEX_HOME`에 인증 파일을 복사하거나 링크한다(토큰 갱신이 갈라진다). 덮을 키를 `-c`로 하나씩 고른다(새 키를 놓친다).
- 결정: 로컬에서는 유출 검사(`codex-scan`의 인증 토큰 대조)를 하지 않는다. / 이유: CI의 유출 검사는 판정이 리포 밖(커밋 상태, 원장)으로 나가기 전에 한다. 로컬 판정은 로컬 터미널과 상태 폴더에만 남는다. 검사하려면 스크립트가 사용자의 인증 파일을 읽어야 한다. 사용 한도 판별(`usageLimitOutput`)과 판정 형식 검사(`validateVerdict`)는 같은 함수를 쓴다.
- 결정: push 하나에 사전 리뷰는 3회까지다. / 이유: 로컬 판정도 CI와 같은 Codex 구독 한도를 쓴다(설계서 13.3절 "사용량 한도 공유"). 한도를 다 쓰면 CI 판정이 판정 없이 끝난다. 원장으로 보면 새 지적은 라운드마다 줄어들며 이어진다. / 버린 대안: 차단 지적이 없어질 때까지(한도를 다 쓸 수 있다), 1회(2라운드 이후 지적을 잡지 못한다).
- 결정: runner의 사전 리뷰는 이 계획에서 빼고 후속 Issue로 둔다. / 이유: 최근 계획 50여 개(2026-11-21~29)가 모두 대화 세션의 것이었다. runner에 넣으려면 지적을 받은 세션의 수정, 실패 횟수(3회·5회), 사용 한도 대기를 함께 설계해야 한다. / 버린 대안: 이 계획에 runner step을 더한다(계획 검증 라운드와 PR 크기가 는다).

## 발견 사항

없음.

## 열린 질문

없음.

## 검증 방법과 결과

- step마다 AC 블록과 `node scripts/harness.ts check`.
- 넣은 뒤: 기준선 문서의 기록 표에 한 줄. "PR 하나당 금액"과 PR마다의 G1·코드 라운드 head 수를 넣기 전 값과 견준다.

## 다음 할 일

- 계획 검증(G1)을 받는다. 승인 뒤 step0부터 구현하고, 병합은 2026-12-04 00:00Z 뒤 B1 값을 기록한 다음에 한다.
- runner의 사전 리뷰 후속 Issue를 등록한다.
