// 리뷰 모델 등급표(ADR-0010 결정 7): 작성 모델의 등급에 맞춰 리뷰 모델을 고르고, 그 등급보다 낮추지 않는다.
// 표는 설정 `review.levels`이고, 키가 없으면 DEFAULT_LEVELS다. 이 파일은 순수 함수만 둔다.
import type { Risk } from './plan.ts';

/** 추론 강도의 차례(낮은 것부터). 이 밖의 값은 모르는 강도다 */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type Effort = (typeof EFFORTS)[number];

export interface ReviewModel {
  model: string;
  effort: Effort;
}

export interface ReviewLevel {
  name: string;
  /** 이 등급의 작성 모델. minEffort·maxEffort는 그 값을 포함하고, 없으면 끝이 없다 */
  authors: { model: string; minEffort?: Effort; maxEffort?: Effort }[];
  claude: ReviewModel;
  codex: ReviewModel;
}

/** 작성 모델과 추론 강도. 모르면 'unknown'이다 */
export interface Author {
  model: string;
  effort: string;
}

/** 모르는 작성자의 등급. 이 이름의 등급은 표에 꼭 있어야 한다 */
export const TOP = 'top';

const ASTRA = ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6-astra'];
const SOL = ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6-sol'];
const each = (models: string[], range: { minEffort?: Effort; maxEffort?: Effort } = {}) =>
  models.map((model) => ({ model, ...range }));

/** ADR-0010 "리뷰 모델 등급"의 표. 높은 등급부터 적는다 */
export const DEFAULT_LEVELS: ReviewLevel[] = [
  {
    name: 'max',
    authors: [
      ...each(['claude-opus-5-6'], { minEffort: 'max' }),
      ...each(['claude-fable-5-2'], { minEffort: 'xhigh' }),
      ...each(ASTRA, { minEffort: 'xhigh' }),
      ...each(SOL, { minEffort: 'max' }),
    ],
    claude: { model: 'claude-fable-5-2', effort: 'xhigh' },
    codex: { model: 'gpt-6.3-astra', effort: 'xhigh' },
  },
  {
    name: TOP,
    authors: [
      ...each(['claude-opus-5-6'], { minEffort: 'xhigh', maxEffort: 'xhigh' }),
      ...each(['claude-fable-5-2'], { maxEffort: 'high' }),
      ...each(ASTRA, { minEffort: 'high', maxEffort: 'high' }),
      ...each(SOL, { minEffort: 'xhigh', maxEffort: 'xhigh' }),
    ],
    claude: { model: 'claude-opus-5-6', effort: 'xhigh' },
    codex: { model: 'gpt-6.3-astra', effort: 'high' },
  },
  {
    name: 'base',
    authors: [
      ...each(['claude-opus-5-6'], { maxEffort: 'high' }),
      ...each(['claude-opus-5-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5']),
      ...each(ASTRA, { maxEffort: 'medium' }),
      ...each(SOL, { maxEffort: 'high' }),
      ...each(['gpt-6.1-terra', 'gpt-6-luna', 'gpt-5.6-luna']),
    ],
    claude: { model: 'claude-opus-5-6', effort: 'high' },
    codex: { model: 'gpt-6.2-sol', effort: 'high' },
  },
];

const rank = (e: string): number => (EFFORTS as readonly string[]).indexOf(e);
export const authorText = (a: Author): string => `${a.model}/${a.effort}`;

/** 작성자가 든 등급의 자리(0이 가장 높다). 표에 없거나 강도를 모르면 null */
function rowOf(a: Author, levels: ReviewLevel[]): number | null {
  const e = rank(a.effort);
  if (e < 0) return null;
  const i = levels.findIndex((l) =>
    l.authors.some(
      (x) =>
        x.model === a.model &&
        (x.minEffort === undefined || e >= rank(x.minEffort)) &&
        (x.maxEffort === undefined || e <= rank(x.maxEffort)),
    ),
  );
  return i < 0 ? null : i;
}

const topOf = (levels: ReviewLevel[]): number => levels.findIndex((l) => l.name === TOP);

/**
 * 작성자 가운데 등급이 가장 높은 것. 같으면 앞의 것. 비었으면 null. 모르는 작성자는 top의 아는 작성자보다 앞세운다:
 * 등급은 같고, 이것을 남겨야 표를 고치라는 알림이 나온다
 */
export function highestAuthor(authors: Author[], levels: ReviewLevel[]): Author | null {
  const row = (a: Author) => rowOf(a, levels) ?? topOf(levels) - 0.5;
  return authors.reduce<Author | null>((m, a) => (m && row(m) <= row(a) ? m : a), null);
}

/**
 * 작성자들에 맞는 리뷰 모델. 여럿이면 가장 높은 등급이다. 작성자가 없거나, 표에 없거나, 강도를 모르면 top이고
 * `unknown`에 넣는다. 위험도 high면 top보다 낮추지 않는다
 */
export function reviewLevel(o: { authors: Author[]; risk: Risk; levels: ReviewLevel[] }): {
  level: string;
  claude: ReviewModel;
  codex: ReviewModel;
  unknown: string[];
} {
  const authors = o.authors.length ? o.authors : [{ model: 'unknown', effort: 'unknown' }];
  const unknown = authors.filter((a) => rowOf(a, o.levels) === null).map(authorText);
  const top = topOf(o.levels);
  const rows = authors.map((a) => rowOf(a, o.levels) ?? top);
  const { name, claude, codex } = o.levels[Math.min(...rows, ...(o.risk === 'high' ? [top] : []))];
  return { level: name, claude, codex, unknown: [...new Set(unknown)] };
}

/** 리뷰 모델이 그 등급이나 더 높은 등급의 값인가(표에 적힌 모델과 강도만 인정한다) */
export function meetsLevel(
  m: ReviewModel,
  reviewer: 'claude' | 'codex',
  level: string,
  levels: ReviewLevel[],
): boolean {
  const i = levels.findIndex((l) => l.name === level);
  return levels
    .slice(0, i + 1)
    .some((l) => l[reviewer].model === m.model && l[reviewer].effort === m.effort);
}

/** 모델 이름과 등급 이름에 받는 글자. 이 값은 CLI 인자와 job 출력으로 나간다 */
export const MODEL_RE = /^[a-z0-9][a-z0-9.-]{0,59}$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const extraKeys = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).filter((k) => !keys.includes(k));

/** 설정 `review.levels`의 문제들. 비었으면 쓸 수 있는 표다 */
export function levelProblems(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0)
    return ['review.levels는 높은 등급부터 적은 비어 있지 않은 배열이어야 한다'];
  const out: string[] = [];
  const isModel = (v: unknown) => typeof v === 'string' && MODEL_RE.test(v);
  const isEffort = (v: unknown) => typeof v === 'string' && rank(v) >= 0;
  raw.forEach((l: unknown, i) => {
    const at = `review.levels[${i}]`;
    if (!isObject(l) || extraKeys(l, ['name', 'authors', 'claude', 'codex']).length) {
      out.push(`${at}는 { name, authors, claude, codex }다`);
      return;
    }
    if (!isModel(l.name)) out.push(`${at}.name은 영문 소문자·숫자·\`.\`·\`-\`의 이름이다`);
    const okAuthor = (a: unknown) =>
      isObject(a) &&
      !extraKeys(a, ['model', 'minEffort', 'maxEffort']).length &&
      isModel(a.model) &&
      (a.minEffort === undefined || isEffort(a.minEffort)) &&
      (a.maxEffort === undefined || isEffort(a.maxEffort)) &&
      rank((a.minEffort as string) ?? 'low') <= rank((a.maxEffort as string) ?? 'ultra');
    if (!Array.isArray(l.authors) || !l.authors.length || !l.authors.every(okAuthor))
      out.push(
        `${at}.authors는 { model, minEffort, maxEffort }의 비어 있지 않은 배열이다(강도는 ${EFFORTS.join(' < ')}, 생략 가능)`,
      );
    for (const k of ['claude', 'codex']) {
      const m = l[k];
      if (
        !isObject(m) ||
        extraKeys(m, ['model', 'effort']).length ||
        !isModel(m.model) ||
        !isEffort(m.effort)
      )
        out.push(`${at}.${k}는 { model, effort }다`);
    }
  });
  if (out.length) return out;
  const levels = raw as ReviewLevel[];
  const names = levels.map((l) => l.name);
  if (new Set(names).size !== names.length) out.push('review.levels의 이름이 겹친다');
  const top = topOf(levels);
  if (top < 0) return [...out, `review.levels에 이름이 ${TOP}인 등급이 있어야 한다`];
  levels.forEach((l, i) => {
    for (const m of [l.claude, l.codex]) {
      const row = rowOf(m, levels) ?? top;
      if (row > i)
        out.push(
          `${l.name} 등급의 리뷰 모델 ${authorText(m)}은 작성 등급으로 ${levels[row].name}이라 더 낮다`,
        );
    }
  });
  return out;
}
