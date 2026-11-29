# Step 0: perhead-amount

## 읽어야 할 파일

- 이 계획의 `plan.md`(목표와 수용 기준, 의사결정 로그)
- `scripts/metrics/actions-cost.ts`(`CostReport`, `actionsCost`, `recordCells`, `renderCost`)
- `scripts/test/actions-cost.test.ts`("PR head 하나당 평균", "기록 칸" 테스트)
- `lab/actions-cost/check-doc.ts`(`TABLE_HEAD`, `CELL_OF`, `PROCEDURE`, `checkBaseline`, `checkRecord`), `lab/actions-cost/test/check-doc.test.ts`
- `docs/harness/actions-cost.md`("기준선"의 표식 구간, "판단 절차", "기록")
- `lab/actions-cost/README.md`
- 읽기만: `docs/exec-plans/completed/20261124-slim-runner/plan.md`(B2 행을 기록한 진행 로그)

## 작업

### 1. 측정 도구 (`scripts/metrics/actions-cost.ts`)

- `CostReport`에 `headMilli: number`와 `perHeadUsd: number | null`을 더한다.
  - `headMilli`: head가 있는 job의 금액(밀리달러 정수)이다. `headMinutes`와 같은 job 집합이다.
  - `perHeadUsd`: PR head 하나당 금액이다. head가 없으면 `null`이다.
- `actionsCost`에서 `headMinutes`를 더하는 자리에서 그 job의 밀리달러도 `headMilli`에 더한다. `perHeadUsd`는 `heads.size ? headMilli / heads.size / 1000 : null`이다.
- `recordCells`는 일곱 칸을 낸다. "PR head 하나당 청구 분" 다음, "30일 환산 금액" 앞에 `usd3(report.perHeadUsd)`를 넣는다. 주석의 칸 목록도 고친다.
- `renderCost`:
  - 요약 표의 "PR head 하나당 청구 분" 다음 행에 "PR head 하나당 금액"을 넣는다.
  - 판단에 쓰는 두 행은 반올림한 값 뒤에 분자와 분모를 정수로 낸다. 분모가 0이면 `해당 없음`만 낸다.
    - "PR 하나당 금액(PR 밖 포함)": `$0.786 (17298밀리달러 ÷ PR 22개)` 꼴.
    - "PR head 하나당 금액": `$0.101 (16513밀리달러 ÷ head 163개)` 꼴.
  - 이 두 행은 기록 칸(`recordCells`)과 다르다. 기록 칸은 반올림한 값만 낸다.
  - 머리 설명의 "PR head 하나당 청구 분" 줄에 "PR head 하나당 금액"도 같은 job으로 센다는 것과, 러너 단가가 다른 기간을 견줄 때 쓴다는 것을 적는다.
  - "기록 칸" 표의 머리 줄을 `recordCells`의 일곱 칸과 같게 한다.

### 2. 단위 테스트 (`scripts/test/actions-cost.test.ts`)

먼저 쓰고 지금 코드에서 단언 실패로 실패하는 것을 본다.

- `perHeadUsd`:
  - 같은 청구 분이 x64(분당 6밀리달러), arm64(5), 1코어(2) 러너에서 돈 경우 값이 단가대로 다르다.
  - PR 밖 실행(`offPr`)과 head가 없는 job의 금액은 분자에 들지 않는다.
  - 다시 실행한 시도(시도 번호 2)의 금액은 분자에 든다.
  - head가 없으면 `null`이다.
  - 분자의 job 집합이 `headMinutes`와 같다(같은 입력에서 `headMilli`가 그 job들의 청구 분 × 단가의 합이다).
- "기록 칸" 테스트: 일곱 칸의 값과 렌더의 그 행이 같다. head가 없을 때 그 칸은 `해당 없음`이다.
- 요약 표에 "PR head 하나당 금액" 행이 "PR head 하나당 청구 분" 바로 다음에 있다.
- 요약 표의 두 판단 행:
  - 표시값이 같은($0.100) 두 입력의 분자가 다르게 나온다. 예: head 10개에 1003밀리달러와 1001밀리달러.
  - 분모가 0이면 `해당 없음`이다.

### 3. 문서 검사 (`lab/actions-cost/check-doc.ts`와 테스트)

- `TABLE_HEAD`에 `PR head 하나당 금액`을 `PR head 하나당 청구 분`과 `30일 환산 금액` 사이에 넣는다(10칸). `CELL_OF`는 새 칸을 `recordCells`의 여섯째 값에 잇고, 뒤 칸의 번호를 하나씩 민다. 보존 기록 칸·판단 칸을 읽는 번호(`c[7]`, `c[8]`)도 하나씩 민다.
- `PROCEDURE`의 낱말을 바꾼다.
  - `- 판단 시점 1(절감 수단마다):`: 낱말 `PR head 하나당 금액`, `PR 하나당 금액`, `밀리달러`. 규칙 문장 "넣기 전 `a ÷ b`, 넣은 뒤 `c ÷ d`일 때 `c × b < a × d`이면 줄었다.", "어느 기간이든 분모가 0(`해당 없음`)이면 견줄 수 없으므로, 판단 칸에 그렇게 적고 기간을 더 재서 판단한다."
  - `- 효과가 없을 때:`: 낱말 `되돌린다`, `판단 시점 1`. 규칙 문장 "판단 시점 1에서 견줄 수 없는 기간(분모가 0)이면 되돌리지 않고 더 잰다."
  - 규칙 문장은 통째로 있어야 한다. 견줄 때 항목의 내용(머리 뒤의 글과 이어지는 줄)과 문장 모두 줄바꿈과 연이은 공백을 공백 하나로 바꾼다.
  - 줄을 나눌 수 있는 곳은 인라인 코드 밖이다. 백틱 짝이 한 줄 안에 있어야 한다는 기존 형식 규칙(`viewsOf`)은 바꾸지 않는다.
  - 이 낱말과 문장이 두 항목의 규칙을 지키는 유일한 검사다. AC는 이 검사를 돌린다.
- 테스트(`lab/actions-cost/test/check-doc.test.ts`):
  - 만드는 문서(`goodDoc` 등)와 행(`recordRow`)을 10칸으로 바꾼다.
  - 새 칸의 값이 틀리면 그 칸 이름으로 실패한다(기존 "기록 행의 수가 보존 기록과 다르면" 테스트의 칸 목록에 넣는다).
  - 옛 아홉 칸 머리 줄이면 머리 줄 문제로 실패한다.
  - 두 항목의 낱말이나 규칙 문장이 하나라도 빠지면 실패한다. 낱말·문장마다 그것만 바꾼 문서로 본다.
  - 규칙 문장을 뒤집어 쓴 문서가 실패한다. 예: "분모가 0이어도 먼저 교차 곱으로 판정하고 기간을 더 재서 판단한다", "견줄 수 없는 기간(분모가 0)이면 되돌린다".
  - 규칙 문장을 인라인 코드 밖에서 나눠 이어지는 줄(두 칸 들여 쓴 줄)에 걸쳐 쓴 문서는 통과한다.
  - 인라인 코드 안에서 줄을 나눈 문서(예: `` `c × b `` 뒤에서 줄을 바꿔 `` < a × d` ``를 이어 쓴다)는 형식 문제로 실패한다.

### 4. 판단 절차 문서 (`docs/harness/actions-cost.md`)

- "기준선"의 표식 구간을 `node scripts/harness.ts actions-cost --from lab/actions-cost/2026-11-17_2026-11-20.jsonl`의 출력으로 다시 붙인다. 손으로 고치지 않는다. 표식 밖의 글은 그대로다.
- "판단 절차":
  - "판단 시점 1": 넣기 전과 뒤의 기록 행을 견줘 효과를 본다. 효과를 보는 값은 그 수단이 무엇을 줄이는지로 정한다.
    - 러너 단가나 PR head 하나의 분을 줄이는 수단(예: A6, B1, B2, B3, F2)은 "PR head 하나당 금액"이다.
    - 검증하는 head 수나 PR 밖 실행을 줄이는 수단(예: A1~A5)은 "PR 하나당 금액"이다.
    - 수단을 넣는 계획에 어느 값인지 적는다. 나머지 값(PR head 하나당 청구 분 등)은 판단 칸의 설명에 적는다.
    - 까닭을 한두 문장으로 적는다: "PR 하나당 금액"은 PR 하나당 head 수에 따라 오르내리고, 청구 분은 러너 단가를 세지 못한다.
    - 견주는 법을 적는다. 반올림한 기록 칸이 아니라 `--from` 출력 요약 표의 분자와 분모(밀리달러 정수 ÷ 개수)로 견준다. 규칙 문장 둘(작업 3)을 글자 그대로 쓴다. 코드 밖에 `<`를 쓰지 않는다(문서 검사가 막는다).
  - "효과가 없을 때": 판단 시점 1의 값이 줄지 않았으면 그 수단을 되돌린다. 판단 시점 1에서 견줄 수 없는 기간(분모가 0)이면 되돌리지 않고 더 잰다. 되돌린 것도 기록 표에 한 줄로 남긴다.
  - 위 두 항목의 낱말과 규칙 문장(작업 3)을 글자 그대로 쓴다.
  - 다른 항목은 바꾸지 않는다. 다른 항목에 `판단 시점 1(절감 수단마다):` 머리 전체를 쓰지 않는다(문서 검사가 막는다).
- "기록":
  - 표의 머리 줄과 구분 줄에 "PR head 하나당 금액" 칸을 넣는다.
  - 세 행의 그 칸은 각 보존 기록의 `--from` 출력 "기록 칸" 행의 값을 그대로 옮긴다. 다른 칸과 판단 글은 그대로다.
  - 표 위의 설명("여섯 칸")을 "일곱 칸"으로 고친다.
- `node scripts/harness.ts fmt`로 표를 맞춘다.
- 세 보존 기록으로 계산한 "PR head 하나당 금액"을 진행 로그에 적고, Issue #269 표의 봇이 셈한 값과 다르면 까닭을 적는다.

### 5. 보존 기록 안내 (`lab/actions-cost/README.md`)

- "기록 칸" 행을 옮기는 단계에 다음을 더한다. `판단` 칸의 설명에 판단 시점 1의 값(그 수단의 계획이 정한 값)이 넣기 전보다 줄었는지 적는다. 견주는 것은 요약 표의 분자와 분모다.
- "문서 검사가 보는 것"의 "여섯 칸"을 "일곱 칸"으로 고친다(계획 검증 1라운드 F3).

### 6. 변경 조각 (`docs/harness/changes/20261129-perhead-amount-s0.md`)

`## CHANGELOG`에 한 줄을 적는다. 담을 것: Issue #269, `actions-cost`의 새 값과 기록 칸, 기록 표의 새 칸(지금 있는 행은 보존 기록으로 채웠다), 판단 시점 1의 판단 값, 문서 검사. 설계서를 고치지 않으므로 `## 설계서 변경 이력`은 두지 않는다.

## Acceptance Criteria

```bash
node --test scripts/test/actions-cost.test.ts scripts/test/actions-cost-command.test.ts && \
node --test lab/actions-cost/test/check-doc.test.ts && \
node lab/actions-cost/check-doc.ts && \
git diff --quiet origin/main HEAD -- lab/actions-cost/2026-11-17_2026-11-20.jsonl lab/actions-cost/2026-11-20_2026-11-23.jsonl lab/actions-cost/2026-11-25_2026-11-28.jsonl && \
T=$(mktemp -d) && node scripts/harness.ts actions-cost --from lab/actions-cost/2026-11-25_2026-11-28.jsonl > "$T/out.md" && grep -qE '^\| PR head 하나당 금액 +\| \$[0-9]+\.[0-9]{3} \([0-9]+밀리달러 ÷ head [0-9]+개\) +\|$' "$T/out.md" && grep -qE '^\| PR 하나당 금액\(PR 밖 포함\) +\| \$[0-9]+\.[0-9]{3} \([0-9]+밀리달러 ÷ PR [0-9]+개\) +\|$' "$T/out.md" && awk '/^\*\*기록 칸\*\*/{s=1;next} /^\*\*/{s=0} s' "$T/out.md" | grep "^| 기간" | tr -d ' ' | grep -qx "|기간|청구분|PR하나당청구분|PR하나당금액|PRhead하나당청구분|PRhead하나당금액|30일환산금액|" && \
grep "^| 기간 " docs/harness/actions-cost.md | tr -d ' ' | grep -qx "|기간|수단|청구분|PR하나당청구분|PR하나당금액|PRhead하나당청구분|PRhead하나당금액|30일환산금액|보존기록|판단|" && \
T=$(mktemp -d) && git show origin/main:docs/harness/actions-cost.md | awk '/^## 기록$/{s=1} s' | grep "^| 2026-" | awk -F'|' '{o=""; for(i=2;i<NF;i++){c=$i; gsub(/^ +| +$/,"",c); o=o "|" c} print o}' > "$T/old" && awk '/^## 기록$/{s=1} s' docs/harness/actions-cost.md | grep "^| 2026-" | awk -F'|' '{o=""; for(i=2;i<NF;i++){if(i==8) continue; c=$i; gsub(/^ +| +$/,"",c); o=o "|" c} print o}' > "$T/new" && test "$(grep -c "" "$T/old")" = 3 && cmp -s "$T/old" "$T/new" && \
grep -q "#269" docs/harness/changes/20261129-perhead-amount-s0.md && git diff --quiet origin/main HEAD -- docs/harness/CHANGELOG.md && \
node scripts/harness.ts check
```

- 블록은 줄 끝의 `&& \`로 이은 하나의 명령이다. `origin/main`과 견주는 줄은 로컬의 `origin/main`을 쓴다(먼저 `git fetch origin`. main이 앞서 있으면 병합한 뒤에 돌린다).
- 첫째·둘째 줄: 도구와 문서 검사의 테스트. 셋째 줄: 문서 검사(세 행의 새 칸과 기준선 표식 구간을 보존 기록으로 다시 계산해 견준다).
- 넷째 줄: 보존 기록 셋이 그대로다.
- 다섯째 줄: 출력의 요약 표에 새 행이 있고, 두 판단 행이 분자와 분모를 함께 낸다. "기록 칸" 표의 머리 줄이 일곱 칸이다.
- 여섯째 줄: 기록 표의 머리 줄이 10칸이다.
- 일곱째 줄: "기록" 절의 표 세 행에서 새 칸(여덟째 필드)을 뺀 모든 칸이, 칸마다 앞뒤 공백을 지운 뒤 `origin/main`의 세 행과 행 순서대로 같다(계획 검증 1라운드 F2).
- 여덟째 줄: 변경 조각과 CHANGELOG.
- 판단 시점 1·효과가 없을 때의 규칙(새 값, 비교식, 분모가 0이면 견줄 수 없고 더 잰다, 그때 되돌리지 않는다)은 셋째 줄의 문서 검사가 항목의 이어지는 줄까지 읽어 확인한다. 낱말을 지우면 실패한다는 것은 둘째 줄의 테스트가 단언한다(계획 검증 2라운드 F6, 3라운드 F6·F7).
- 수용 기준 1의 `test-effect`(merge-base에서 단언 실패)는 `check`가 본다.

## 금지사항

- 보존 기록(`lab/actions-cost/*.jsonl`)을 고치거나 다시 재지 않는다. 이유: 기록 표와 문서 검사의 기준이다.
- 기록 표의 지금 있는 행의 판단 글이나 다른 칸을 바꾸지 않는다. 이유: 그때의 기준으로 적은 기록이고, 값은 문서 검사가 보존 기록으로 견준다.
- 기준선 표식 구간을 손으로 고치지 않는다. 이유: `--from` 출력을 그대로 붙인 것이어야 문서 검사가 통과한다.
- 예산 판단(`verdictOf`)과 예산 값, 판단 시점 2·3을 바꾸지 않는다. 이유: 비범위다. 예산과의 비교는 PR 하나당 금액으로 한다는 제작자 결정(2026-11-21)이다.
- `docs/harness/CHANGELOG.md`를 고치지 않는다. 이유: 변경 조각에 적는다.
- B1의 넣은 뒤 값을 재지 않는다. 이유: 그 기간(2026-11-30~2026-12-03)이 끝나지 않았고, 별도 작업이다.
