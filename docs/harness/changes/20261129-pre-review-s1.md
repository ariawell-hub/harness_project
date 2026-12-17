# 변경 조각: 20261129-pre-review-s1

## CHANGELOG

- push 전 사전 리뷰 절차(Issue #278 step1, ADR-0008 A2): 대화 세션은 판정 라운드가 되는 push(계획만 담은 head, 구현 head, 지적 대응) 전에 main 체크아웃에서 `node scripts/harness.ts pre-review --worktree <worktree 경로>`를 돌린다. 차단 지적을 고치고 다시 돌리는 것은 push 하나에 3회까지다. 사용 한도면 풀릴 때까지 올리지 않고, 그 밖의 이유로 판정하지 못하면 이유를 진행 로그에 적고 올린다. 결과는 참고이고 병합 판단에는 CI 판정만 쓴다. 절차서 4.1절·5절과 `AGENTS.md` 작업 루프 4에 적었다. runner의 사전 리뷰는 Issue #317로 넘겼다

## 설계서 변경 이력

- 10.1절에 push 전 로컬 사전 리뷰(`pre-review`)를, 13.3절에 그 판정 조건(CI와 같은 함수, 판정 폴더의 객체 범위, 사용자 로그인과 설정)과 사용량 한도 공유(push 하나에 3회까지)를 더했다(Issue #278 step1, ADR-0008 A2)
