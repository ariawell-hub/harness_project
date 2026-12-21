# 변경 조각: 20261221-pre-review-win-s0

## CHANGELOG

- push 전 사전 리뷰 명령 `pre-review`가 Windows 네이티브에서도 돈다(Issue #319). 사전 측정은 `mxc` 샌드박스 안의 Windows PowerShell로 하고, 접근 거부(종료 코드 5)일 때만 막힌 것으로 센다. 홈 목록 보기(`home_list`)를 더 잰다. 판정 폴더가 홈 아래면 거부 목록에서 홈만 빼고, 다른 거부 폴더가 판정 폴더의 조상이면 판정하지 않는다. Codex 실행 파일은 환경 변수 `HARNESS_CODEX_CMD`의 `.exe` 경로를 먼저 쓴다. 모든 OS에서 Codex CLI의 코드 모드 묶음(`tool_call`의 `exec`·`wait`)만 실행 기록 검사 앞에서 뺀다(CI의 검사는 그대로)
