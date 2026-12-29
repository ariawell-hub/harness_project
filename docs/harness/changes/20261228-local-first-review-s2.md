# 변경 조각: 20261228-local-first-review-s2

## CHANGELOG

- 로컬 판정 방식을 더했다(Issue #333 step2, ADR-0010). 새 설정 `ci.reviewMode`가 `local`이면 `review/claude`, `review/codex`, `review-ledger`를 판정 워크플로 대신 `gates`가 PR 댓글의 증거로 정한다. 기본은 `ci`이고 지금 동작은 바뀌지 않는다. 이 리포의 설정도 아직 `ci`다
- `local`이면 `pre-review`가 위험도에 필요한 검증자와 병합을 막는 지적이나 판정을 풀 검증자를 모두 돌리고, 판정을 로컬 원장(git 폴더의 `harness/review-ledger.json`)에 남긴다. 등록, 동결, 종료 규칙은 CI 원장과 같은 함수를 쓴다(다만 미룬 P1이 바뀐 파일에 그대로 있다고 판정하면 연다). 원장에 열린 P0·P1이 남아 있으면 이번 판정이 승인이어도 종료 코드 1이다. 원장이 없거나 열린 PR의 증거가 더 앞섰으면 증거의 원장에서 잇는다(두 원장이 갈라졌거나 프롬프트 버전이 main의 커밋이 아니면 멈춘다). 고치는 동안 `review-ledger.json.lock`으로 잠그고, 30초 안에 풀리지 않으면 멈춘다(코드 2)
- `gates`는 증거에 적힌 값을 믿지 않고 patch, 바뀐 파일, 위험도, 작성 모델의 등급, 계획 해시, 프롬프트를 git으로 다시 잰다. 증거가 없거나 읽지 못하거나 깨졌으면 세 상태가 모두 error다. 통과하지 못한 상태의 설명은 고정된 사유 코드로 시작한다(`scripts/ci/local-review.ts`의 `EVIDENCE_REASONS`). 기록 job은 막는 상태를 성공보다 먼저 쓴다. `record-review`와 `ledger-ci-failure`는 main의 설정을 읽지 못하면 두 방식 모두에서 쓰지 않고 실패한다. 성공의 설명은 `로컬 승인`으로 시작해 CI 판정과 구별된다
- `local`의 제작자 승인은 `/harness accept F<번호> <지문>`이다. 지문은 지적의 등급, 파일, 제목, 근거로 정해지고 증거 댓글에 붙여 쓸 줄이 있다. `ci`의 승인 형식은 그대로다
- 로컬 판정의 승인은 설정을 `ci`로 되돌린 뒤 CI 판정으로 이어받지 않는다
