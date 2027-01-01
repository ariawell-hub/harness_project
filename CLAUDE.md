@AGENTS.md

# Claude Code 전용 사항

- **훅**: `.claude/settings.json`의 PreToolUse 훅이 모든 Bash·Read·Edit·Write 호출을 `scripts/hooks/guard.ts`로 검사한다. 차단되면 메시지의 "고치는 법"을 따른다. 훅을 끄거나 우회하지 않는다(R4).
- **MCP 도구**: MCP 도구 호출(`mcp__*`)도 같은 훅을 거친다. 읽기·검색·작성·브라우저 조작은 적극 쓴다. 삭제 계열 도구와 메일 발송(R14, 초안까지만 만든다), 브라우저 도구로 GitHub을 여는 일(R20, `gh`를 쓴다)은 막힌다. 규칙은 설계서 13.1절.
- **세션 훅**: 새 세션을 열면 SessionStart 훅(`scripts/hooks/session.ts`)이 `start`를 실행해 결과를 넣는다. 멈출 때는 Stop 훅이 열린 내 PR의 대기 상태(승인 대기, 충돌, 뒤처짐, 체크 실패)를 사용자에게 보여 준다. 알림용이라 실패해도 세션을 막지 않고, runner 세션에서는 돌지 않는다.
- **무인 실행**: runner는 `claude -p --permission-mode dontAsk`와 무인 권한 프로필(`.claude/runner-settings.json`)로 세션을 띄운다. 허용되지 않은 도구는 묻지 않고 거부된다. push·PR은 runner가 한다.
- **자동 메모리는 끈다**: 리포 밖에 남는 지시 경로이기 때문이다. 알게 된 것은 계획의 "발견 사항"이나 `docs/`에 적는다(B1).
- **서브에이전트**: 로컬 사전 점검용으로 자유롭게 쓴다. 병합 판단에는 CI 검증 결과만 쓴다(2단계부터. `ci.reviewMode`가 `local`이면 `pre-review`가 남긴 증거를 쓴다).
