# Step 0: adr

## 읽어야 할 파일

- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- `docs/decisions/ADR-0008-actions-cost.md`, `docs/harness/design.md` 0.1절(E3), 10.1절, 10.3절, 10.4절

## 작업

- `docs/decisions/ADR-0010-local-first-review.md`를 쓴다. 맥락(잰 값), 결정, 리뷰 모델 등급표, 예상 금액, 잃는 보장, 버린 대안, 되돌리는 조건을 넣는다. 구현 전이라는 것과 `ci.reviewMode`가 `local`인 리포에만 적용된다는 것을 "상태"에 적는다.
- `docs/decisions/index.md`에 한 줄을 더한다.
- `docs/decisions/ADR-0008-actions-cost.md`의 "다시 볼 때 먼저 볼 것"에 ADR-0010을 가리키는 한 줄을 더한다.
- 비공개 리포의 이름, PR 제목, 코드 내용은 적지 않는다. 수와 날짜만 적는다.

## Acceptance Criteria

```bash
grep -n '되돌리는 조건' docs/decisions/ADR-0010-local-first-review.md
grep -n 'ADR-0010' docs/decisions/index.md docs/decisions/ADR-0008-actions-cost.md
node scripts/harness.ts doc-lint
```

## 금지사항

- 설계서와 절차서의 규칙을 고치지 마라. 이유: 동작이 바뀌기 전이라 문서가 코드와 어긋난다. step5에서 고친다.
- 재지 않은 금액을 잰 값처럼 적지 마라. 이유: 되돌릴지 정하는 기준이 된다.
