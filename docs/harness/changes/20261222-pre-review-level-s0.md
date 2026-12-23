# 변경 조각: 20261222-pre-review-level-s0

## CHANGELOG

- push 전 사전 리뷰 명령 `pre-review`가 Claude 판정도 받는다(`--reviewer claude`, Issue #321 step0. 기본은 지금처럼 Codex). CI의 `judge-claude.yml`과 같은 입력·프롬프트(`prompt.md`)·스키마·플래그(`--restricted`, 도구는 Read·Grep·Glob)로 판정 폴더에서 로컬 Claude Code를 부르고, CI와 같은 `scanClaudeRun`으로 검사한다. 판정 전에 작은 모델(`--model haiku`)로 측정 대화를 한 번 돌려, 측정 폴더 밖·링크를 거친 밖·Claude 설정 폴더·worktree 상태 폴더·main 체크아웃 읽기와 밖 폴더 Grep·Glob이 거부되는지 실행 기록의 도구 결과로 확인한다(`--probe-only`도 이 측정은 한다). Claude 설정 폴더(`CLAUDE_CONFIG_DIR`, 없으면 홈의 `.claude`)가 판정 대상 worktree나 main 체크아웃 안이면 판정하지 않는다. Windows는 Claude 실행 파일로 `HARNESS_CLAUDE_CMD`를 먼저 쓴다. 판정 기록은 worktree 상태 폴더의 `pre-review-<검증자>.json`이다(전의 `pre-review.json`은 더 쓰지 않는다)
