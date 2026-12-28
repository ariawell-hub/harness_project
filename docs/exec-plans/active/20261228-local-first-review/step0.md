# Step 0: adr

## 읽어야 할 파일

- `docs/exec-plans/active/20261228-local-first-review/plan.md`
- `docs/decisions/ADR-0008-actions-cost.md`, `docs/harness/design.md` 0.1절(E3), 10.1절, 10.3절, 10.4절

## 작업

- `docs/decisions/ADR-0010-local-first-review.md`를 쓴다. 맥락(잰 값), 결정, 리뷰 모델 등급표, 예상 금액, 잃는 보장, 버린 대안, 되돌리는 조건을 넣는다. 구현 전이라는 것과 `ci.reviewMode`가 `local`인 리포에만 적용된다는 것을 "상태"에 적는다.
- `docs/decisions/index.md`에 한 줄을 더한다.
- `docs/decisions/ADR-0008-actions-cost.md`의 "다시 볼 때 먼저 볼 것"에 ADR-0010을 가리키는 한 줄을 더한다.
- 리뷰 모델 등급표는 아래를 그대로 옮긴다. `top` 줄은 제작자가 정했고 `max`와 `base`는 추천안이다. 등급은 `max` > `top` > `base`다.

  | 등급   | 작성 모델과 추론 강도                                                                                                    | Claude 리뷰                | Codex 리뷰              |
  | ------ | ------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ----------------------- |
  | `max`  | Opus 5.6 max, Fable 5.2 xhigh 이상, GPT Astra xhigh 이상, GPT Sol max 이상                                               | `claude-fable-5-2` / xhigh | `gpt-6.3-astra` / xhigh |
  | `top`  | Opus 5.6 xhigh, Fable 5.2 high 이하, GPT Astra high, GPT Sol xhigh. 모르는 모델이나 강도도 여기                          | `claude-opus-5-6` / xhigh  | `gpt-6.3-astra` / high  |
  | `base` | 표에 적은 그 아래: Opus 5.6 high 이하, Opus 5.5, Sonnet, Haiku, GPT Astra medium 이하, GPT Sol high 이하, GPT Terra·Luna | `claude-opus-5-6` / high   | `gpt-6.2-sol` / high    |
  - 표가 지킬 조건: 각 줄의 리뷰 모델과 강도를 작성자로 넣으면 그 줄이나 더 높은 등급이 나온다. 위험도 high는 `top`보다 낮추지 않는다.

- 맥락에 적을 잰 값(비공개 리포 하나, 2026-12-24~12-27 UTC, job마다 분으로 올린 계산값): PR 35개, 검증받은 head 133개, 1분 미만 job을 1코어로 옮긴 뒤 $10.08(PR당 $0.288, 월 260개면 약 $75). `check` 51%, 판정 job 19%, 자체 테스트 7%, 나머지 짧은 job 23%. 막은 횟수는 Codex 59번, Claude 0번, `check` 3번이다.
- 예상 금액은 준비된 head 1.31개(첫 실행 1, main 병합 갱신 0.29, 실패 뒤 0.02)로 계산한다: PR당 $0.051~0.064, 월 약 $13~17. 재지 않은 값이라고 적는다.
- 비공개 리포의 이름, PR 제목, 코드 내용은 적지 않는다. 수와 날짜만 적는다.

## Acceptance Criteria

```bash
grep -n '되돌리는 조건' docs/decisions/ADR-0010-local-first-review.md
grep -n 'claude-fable-5-2' docs/decisions/ADR-0010-local-first-review.md
grep -n 'ADR-0010' docs/decisions/index.md
grep -n 'ADR-0010' docs/decisions/ADR-0008-actions-cost.md
node scripts/harness.ts doc-lint
```

## 금지사항

- 설계서와 절차서의 규칙을 고치지 마라. 이유: 동작이 바뀌기 전이라 문서가 코드와 어긋난다. step5에서 고친다.
- 재지 않은 금액을 잰 값처럼 적지 마라. 이유: 되돌릴지 정하는 기준이 된다.
