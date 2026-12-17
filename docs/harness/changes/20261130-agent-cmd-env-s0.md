# 변경 조각: 20261130-agent-cmd-env-s0

## CHANGELOG

- runner가 머신별 환경 변수 `HARNESS_CLAUDE_CMD`·`HARNESS_CODEX_CMD`를 `agents.<도구>.cmd`보다 먼저 써서 에이전트 CLI 실행 파일을 정한다(`resolveAgentCommand`, Issue #284). Windows에서 npm으로 설치한 Codex(`codex.cmd`)를 리포 설정을 바꾸지 않고 네이티브 `codex.exe`로 띄우기 위해서다. 지정한 값도 셸 래퍼(`.cmd`·`.bat`)면 거부한다(ADR-0005)
