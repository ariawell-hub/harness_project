# 변경 조각: 20261223-agents-protect

## CHANGELOG

- Codex 스킬 폴더 `.agents/**`를 보호 경로(`protectedPaths`)와 `.github/CODEOWNERS`에 더했다(Issue #324). Codex 세션이 스킬을 지시로 읽는 경로라 `.claude/**`·`.codex/**`와 같이 다룬다. 운영 단계에서 이 폴더를 바꾸는 PR은 위험도 높음이고 제작자 승인이 필요하다. 템플릿의 보호 경로는 `adopt`가 대상 리포 설정의 앞에 그대로 넣으므로 대상 리포에도 적용된다. main 체크아웃에 커밋되지 않고 남아 있던 Codex용 스킬 사본 `.agents/skills/harness/SKILL.md`, `.agents/skills/web-verify/SKILL.md`(`.claude/skills/`의 같은 스킬과 같은 내용)를 커밋했다. adopt 분류표에서 템플릿 전용 스킬의 사본(`.agents/skills/harness/**`)은 원본(`.claude/skills/harness/**`)처럼 대상에 복사하지 않는다. 검사를 약화하지 않는다.

## 설계서 변경 이력

- 10.4절 "보호 경로 정책"의 하네스 로직 목록에 `.agents/`(Codex 스킬)를 더했다(Issue #324)
