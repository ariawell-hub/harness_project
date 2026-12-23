# 변경 조각: 20261222-pre-review-level-s1

## CHANGELOG

- push 전 사전 리뷰 `pre-review`가 `--reviewer` 없이 부르면 위험도·규모로 리뷰어를 고른다(Issue #321 step1). 위험도 high나 규모 large(계획 frontmatter `size`, 모르면 large로 본다)면 CI가 그 위험도에서 판정하는 검증자 모두, 그 밖은 작성 도구와 다른 검증자 하나다. 고른 리뷰어와 이유를 `리뷰어: … — …`로 내고, 둘이면 Claude, Codex 순서로 앞 결과와 관계없이 모두 돈다. 리뷰어마다 라운드 입력을 그 검증자의 원장 기록으로 다시 쓴다. 리뷰어별 줄은 `pre-review: [<검증자>]`로 시작하고, 종료 코드는 1이 하나라도 있으면 1, 아니면 2가 하나라도 있으면 2, 모두 0이면 0이다. 마지막 줄에 리뷰어별 결과를 모은다. `--reviewer <claude|codex>`를 주면 그 리뷰어만 돈다
