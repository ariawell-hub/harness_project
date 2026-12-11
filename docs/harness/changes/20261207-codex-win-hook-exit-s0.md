# 변경 조각: 20261207-codex-win-hook-exit-s0

## CHANGELOG

- Windows의 Codex 세션에서 L1 훅의 차단이 전달되게 했다(Issue #289, `.codex/hooks.json`의 `commandWindows`). Codex가 훅을 PowerShell로 실행하면서 종료 코드 2가 1로 바뀌어 막지 못했다. 훅이 시작하지 못한 경우도 막는다. Windows에서는 훅 신뢰를 한 번 다시 저장해야 한다
