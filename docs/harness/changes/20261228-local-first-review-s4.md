# 변경 조각: 20261228-local-first-review-s4

## CHANGELOG

- 병합 뒤 main의 `check`는 같은 트리를 다시 검사하지 않는다(Issue #333 step4, ADR-0010 결정 5, ADR-0008 A5). main push에서 작은 job `same-tree`가 먼저 본다: 병합 커밋의 PR을 찾았고, 그 head가 병합 커밋의 부모를 품고 트리가 같으며, 그 head의 `check`(GitHub Actions의 것)가 그 트리를 그 부모와 비교해 `test`까지 돌려 통과했을 때만 전체 `check`를 생략한다. 하나라도 확인하지 못하면 전부 돌린다. `test` 건너뛰기(설계서 6절) 대상만 바꾼 병합도 지금처럼 전부 돌린다. `reviewMode`와 관계없이 적용한다
- `check --ci`는 GitHub Actions에서 `test`를 돌려 통과하면 본 트리와 비교 기준을 알림(`harness-check`, `tree=<SHA> base=<SHA> test=ran`)으로 남긴다. `same-tree`가 이것을 읽는다. 이 표시가 없는 옛 head의 병합은 전부 돌린다
- 리포 변수 `REVIEW_MODE`가 `local`이면 초안 PR에서 `check`·`gates`·`review-trigger`의 job이 돌지 않고, 두 판정 워크플로의 job은 언제나 돌지 않는다. `check`는 준비 완료로 바꾼 때(`ready_for_review`) 돈다. 변수가 없거나 다른 값이면 지금과 같다. 변수는 job의 조건·이름·그룹에만 쓰고, 증거를 인정할지는 main의 설정이 정한다
- 건너뛴 `check` job은 `check`가 아닌 이름으로 남는다. GitHub은 건너뛴 job을 성공으로 보고하므로 이름이 같으면 필수 체크를 채운다. 워크플로에는 `check (생략)`으로 정했지만, 실제 화면에는 GitHub이 풀지 않은 `name`의 식이 그대로 나온다(PR #341에서 확인). 건너뛰는 실행(`check`, `gates`)과, 할 일이 없는 판정 실행(`check`의 결론이 성공·실패가 아닌 것)은 다른 concurrency 그룹에 두어 진행 중인 실행을 취소하지 않는다
- 바뀐 보호 경로가 모두 설명 문서(`docs/harness/**/*.md`, `ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/core-beliefs.md`)이면 `gates`의 자체 테스트 job을 돌리지 않는다. 위험도와 제작자 승인은 그대로다
- 두 판정 워크플로가 `review-plan`이 정한 리뷰 모델과 추론 강도를 CLI에 넘긴다(ADR-0010 결정 7). 값이 비면 CLI의 기본 모델로 판정하지 않고 실패한다. CLI 버전은 그대로다: Claude Code 2.1.314와 Codex 0.167.2가 등급표의 모델을 부르는 것을 확인했다. `claude-scan`은 요청한 모델(`--model`)을 받아, 실행 기록의 세션이나 응답의 모델이 다르면 판정을 내지 않는다(로컬 `pre-review`와 같은 함수). Codex의 실행 기록에는 모델이 없어 요청한 값만 안다
- 등급표의 `top`에서 Codex 리뷰를 `gpt-6.3-astra` high에서 같은 등급의 `gpt-6.2-sol` xhigh로 바꾼다(제작자 결정, ADR-0010). 구독 한도를 덜 쓰려는 것이다
- `actions-cost`는 식으로 적은 job 이름을 이름 목록에 넣지 않는다
