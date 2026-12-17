---
id: 20261202-agents-lang-ko
issue: 298 # GitHub Issue 번호
type: docs # 브랜치 접두어
status: completed # draft | active | blocked | completed | abandoned
size: small
risk: low # low | normal | high
author: claude-code
owner: session
claimed_at: 2026-12-02T10:49:38+09:00
---

# AGENTS.md에 한국어로 응답·작성하는 언어 규칙을 넣는다

- 목표: 리포의 `AGENTS.md`만 읽은 에이전트(Claude Code, Codex)가 코드를 뺀 모든 출력을 한국어로 쓴다는 규칙을 안다(Issue #298). 지금은 이 규칙이 제작자 PC의 전역 지침(`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`)에만 있어 다른 PC·CI·외주 개발자 환경의 에이전트는 모른다. 동작은 바뀌지 않는다(문서만).
- 변경:
  - `AGENTS.md`: "작업 루프"와 "명령 작성 규칙" 사이에 "언어 규칙" 절을 넣는다. 한국어로 쓰는 것(대화 응답·계획·주석·커밋·PR·Issue·문서·도구 실행 설명), 원문 그대로 두는 것(식별자·명령·설정 키·로그 원문·기존 문자열 리터럴·Conventional Commits 접두어와 트레일러), 기술 용어 병기를 적는다. 전역 지침의 같은 규칙을 줄여 옮긴다.
  - `docs/harness/changes/20261202-agents-lang-ko.md`: 보호 경로(`AGENTS.md`) 변경의 변경 조각(CHANGELOG 한 줄).
- 검증: `grep -n '^## 언어 규칙' AGENTS.md`, `wc -l AGENTS.md`(상한 `docLint.agentsMdMaxLines` 120줄 이하), `node scripts/harness.ts fmt --check`, `node scripts/harness.ts doc-lint`. 전체 `check`는 push 직전 로컬(`&&`)과 PR의 필수 체크(CI)가 head마다 본다.

## 관련 파일·문서

<!-- 바꿀 파일·폴더 경로를 백틱으로 감싸 적는다(glob 가능, 폴더는 그 아래 전부). 읽기만 할 파일은 "읽기만"으로 시작하는 항목에 따로 적는다. 범위 밖 변경 검사(scope, R18)의 기준 -->

- `AGENTS.md`
- `docs/harness/changes/20261202-agents-lang-ko.md`
- `docs/exec-plans/active/20261202-agents-lang-ko.md`
- 읽기만: `harness.config.json`, `scripts/gates/doc-lint.ts`, `docs/harness/workflow.md`

## 진행 로그

- 2026-12-02 접수: 제작자가 대화에서 "최상위 지침에 한국어 응답 규칙이 있으면 프로젝트 `AGENTS.md`에도 넣으라"고 지시했다. 전역 지침 `~/.claude/CLAUDE.md`(같은 내용의 `~/AGENTS.md`, `~/.claude/AGENTS.md`)와 `~/.codex/AGENTS.md`에 규칙이 있음을 확인하고, 봇이 Issue #298을 등록했다.

## 의사결정 로그

- 결정: 전역 지침의 언어 규칙 전체(약 20줄)를 그대로 옮기지 않고 목록 세 줄로 줄인다. / 이유: `AGENTS.md`는 지도라 세부를 줄인다(B2, 줄 수 상한 120줄). 전역 지침의 "기존 파일이 영어면 그 언어를 따른다", "커밋 기록이 영어인 저장소" 항목은 이 리포의 문서·커밋이 모두 한국어라 해당이 없다.
- 결정: 계획 `risk`는 low로 두되 PR은 초안으로 올리고 `pr-ready`로 제작자 승인을 한 번 요청한다. / 이유: 문서만 바꾸지만 `AGENTS.md`는 보호 경로라 운영 단계에서는 제작자 승인 대상이다(절차서 5절 "운영 단계의 보호 경로 PR").

## 발견 사항

- 없음

## 검증 결과

- `grep -n '^## 언어 규칙' AGENTS.md`: 41줄.
- `wc -l AGENTS.md`: 97줄(상한 120줄).
- `node scripts/harness.ts fmt --check`: 통과.
- `node scripts/harness.ts doc-lint`: 통과. 경고 5건(ADR-0002·0003·0006, `docs/harness/CHANGELOG.md`, `docs/harness/architecture.md`의 related_code가 문서보다 나중에 바뀜)은 이 변경과 관계없이 main에 원래 있던 것이다.
- 전체 `check`: 위 "검증"대로 push 직전 로컬과 PR의 필수 체크가 본다.
