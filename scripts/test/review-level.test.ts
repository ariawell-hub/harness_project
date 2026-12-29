// 리뷰 모델 등급표(ADR-0010 결정 7): 작성 모델의 등급에 맞춰 리뷰 모델을 고르고, 그 등급보다 낮추지 않는다
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ConfigError, loadConfig } from '../lib/config.ts';
import {
  DEFAULT_LEVELS,
  levelProblems,
  reviewLevel,
  type Author,
  type ReviewLevel,
} from '../lib/review-level.ts';
import { fixtureConfig, tmp } from './helpers.ts';

const by = (...authors: string[]): Author[] =>
  authors.map((a) => {
    const [model, effort = 'unknown'] = a.split('/');
    return { model, effort };
  });
const pick = (authors: Author[], risk: 'low' | 'normal' | 'high' = 'normal') =>
  reviewLevel({ authors, risk, levels: DEFAULT_LEVELS });

test('reviewLevel: ADR-0010 등급표의 각 줄', () => {
  const table: [level: string, claude: string, codex: string, authors: string[]][] = [
    [
      'max',
      'claude-fable-5-2/xhigh',
      'gpt-6.3-astra/xhigh',
      [
        'claude-opus-5-6/max',
        'claude-fable-5-2/xhigh',
        'claude-fable-5-2/max',
        'gpt-6.3-astra/xhigh',
        'gpt-6.3-astra/ultra',
        'gpt-6.2-astra/max',
        'gpt-6.2-sol/max',
        'gpt-6.1-sol/ultra',
      ],
    ],
    [
      'top',
      'claude-opus-5-6/xhigh',
      'gpt-6.3-astra/high',
      [
        'claude-opus-5-6/xhigh',
        'claude-fable-5-2/high',
        'claude-fable-5-2/low',
        'gpt-6.3-astra/high',
        'gpt-6.2-sol/xhigh',
      ],
    ],
    [
      'base',
      'claude-opus-5-6/high',
      'gpt-6.2-sol/high',
      [
        'claude-opus-5-6/high',
        'claude-opus-5-6/low',
        'claude-opus-5-5/max',
        'claude-sonnet-5-6/max',
        'claude-sonnet-5-5/high',
        'claude-haiku-5-5/medium',
        'gpt-6.3-astra/medium',
        'gpt-6.2-sol/high',
        'gpt-6.1-terra/ultra',
        'gpt-6-luna/max',
      ],
    ],
  ];
  for (const [level, claude, codex, authors] of table)
    for (const a of authors) {
      const r = pick(by(a));
      assert.equal(r.level, level, a);
      assert.equal(`${r.claude.model}/${r.claude.effort}`, claude, a);
      assert.equal(`${r.codex.model}/${r.codex.effort}`, codex, a);
      assert.deepEqual(r.unknown, [], a);
    }
});

test('reviewLevel: 작성자가 여럿이면 가장 높은 등급이다(순서와 관계없다)', () => {
  assert.equal(pick(by('claude-haiku-5-5/medium', 'claude-opus-5-6/max')).level, 'max');
  assert.equal(pick(by('claude-opus-5-6/max', 'claude-haiku-5-5/medium')).level, 'max');
  assert.equal(pick(by('claude-sonnet-5-6/high', 'claude-opus-5-6/xhigh')).level, 'top');
});

test('reviewLevel: 작성자가 없거나 모델·강도를 모르면 top이고 unknown에 넣는다', () => {
  assert.equal(pick([]).level, 'top');
  assert.equal(pick([]).unknown.length, 1);
  for (const a of ['unknown', 'claude-next-9/low', 'claude-haiku-5-5/persistent', 'gpt-6-luna']) {
    const r = pick(by(a));
    assert.equal(r.level, 'top', a);
    assert.deepEqual(r.unknown, [a.includes('/') ? a : `${a}/unknown`], a);
  }
  // 모르는 작성자가 섞여도 아는 작성자의 더 높은 등급을 내리지 않는다
  const mixed = pick(by('unknown', 'claude-opus-5-6/max'));
  assert.equal(mixed.level, 'max');
  assert.deepEqual(mixed.unknown, ['unknown/unknown']);
  // 같은 값은 한 번만 적는다
  assert.equal(pick(by('unknown', 'unknown')).unknown.length, 1);
});

test('reviewLevel: 위험도 high면 top보다 낮추지 않고, 더 높은 등급은 그대로다', () => {
  assert.equal(pick(by('claude-haiku-5-5/low'), 'normal').level, 'base');
  assert.equal(pick(by('claude-haiku-5-5/low'), 'low').level, 'base');
  assert.equal(pick(by('claude-haiku-5-5/low'), 'high').level, 'top');
  assert.equal(pick(by('claude-opus-5-6/max'), 'high').level, 'max');
});

const copy = (): ReviewLevel[] => structuredClone(DEFAULT_LEVELS);
const edit = (f: (l: ReviewLevel[]) => unknown): unknown => {
  const l = copy();
  return f(l) ?? l;
};

test('levelProblems: 기본 표는 통과하고, 리뷰 모델이 그 줄의 작성 등급보다 낮은 표는 거부한다', () => {
  assert.deepEqual(levelProblems(copy()), []);
  const low = edit((l) => void (l[1].claude = { model: 'claude-sonnet-5-5', effort: 'high' }));
  assert.match(levelProblems(low).join('\n'), /top.*claude-sonnet-5-5\/high.*base/);
  const lowEffort = edit((l) => void (l[0].codex = { model: 'gpt-6.3-astra', effort: 'high' }));
  assert.match(levelProblems(lowEffort).join('\n'), /max.*gpt-6\.3-astra\/high.*top/);
  // 표에 없는 모델은 top이다: max 줄에는 쓸 수 없고 top 줄에는 쓸 수 있다
  const unknownMax = edit((l) => void (l[0].claude = { model: 'claude-next-9', effort: 'max' }));
  assert.match(levelProblems(unknownMax).join('\n'), /max.*claude-next-9\/max.*top/);
  const unknownTop = edit((l) => void (l[1].claude = { model: 'claude-next-9', effort: 'max' }));
  assert.deepEqual(levelProblems(unknownTop), []);
});

test('levelProblems: 형식이 틀리거나 top이 없는 표를 거부한다', () => {
  const bad: [string, unknown][] = [
    ['배열이 아니다', {}],
    ['비었다', []],
    ['top이 없다', edit((l) => l.filter((x) => x.name !== 'top'))],
    ['이름이 겹친다', edit((l) => void (l[2].name = 'max'))],
    ['이름 형식', edit((l) => void (l[2].name = 'Base 등급'))],
    ['모르는 키', edit((l) => void Object.assign(l[0], { note: 'x' }))],
    ['작성자 목록이 없다', edit((l) => void Object.assign(l[0], { authors: undefined }))],
    ['작성자 목록이 비었다', edit((l) => void (l[0].authors = []))],
    ['모델 형식', edit((l) => void (l[0].authors[0].model = 'Opus 5.6'))],
    ['강도', edit((l) => void Object.assign(l[0].authors[0], { minEffort: 'huge' }))],
    [
      '강도 범위가 뒤집혔다',
      edit((l) => void Object.assign(l[0].authors[0], { minEffort: 'max', maxEffort: 'low' })),
    ],
    ['작성자의 모르는 키', edit((l) => void Object.assign(l[0].authors[0], { effort: 'max' }))],
    ['리뷰 모델이 없다', edit((l) => void Object.assign(l[1], { claude: undefined }))],
    ['리뷰 강도', edit((l) => void Object.assign(l[1].codex, { effort: 'persistent' }))],
    ['null 원소', [null]],
  ];
  for (const [name, raw] of bad) assert.notEqual(levelProblems(raw).length, 0, name);
});

test('loadConfig: review.levels가 없으면 기본 표, 틀리면 설정 오류다', () => {
  const root = tmp('review-level-');
  const load = (over: Record<string, unknown>) => {
    writeFileSync(path.join(root, 'harness.config.json'), JSON.stringify(fixtureConfig(over)));
    return loadConfig(root);
  };
  assert.deepEqual(load({}).review.levels, DEFAULT_LEVELS);
  const own = copy().filter((l) => l.name !== 'max');
  assert.deepEqual(load({ review: { levels: own } }).review.levels, own);
  for (const review of [{ levels: [] }, { level: [] }, null, 'x'])
    assert.throws(() => load({ review }), ConfigError, JSON.stringify(review));
});
