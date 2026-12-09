# 변경 조각: 20261201-win-wt-junction-s0

## CHANGELOG

- Windows에서 `start`(와 runner의 할 일 없는 바퀴)가 병합된 worktree를 지우기 전에 `node_modules` 안의 링크(pnpm junction)만 먼저 푼다(Issue #293). Git for Windows의 `git worktree remove`가 junction에서 멈춰 폴더 일부와 브랜치가 고아로 남던 문제다. 링크를 따라가지 않고, git이 추적하는 링크와 잠겼거나 초기화된 서브모듈이 있는 worktree는 건드리지 않는다. 지우지 못한 worktree는 "남김"과 git의 오류, 고치는 법을 출력한다(모든 OS)
