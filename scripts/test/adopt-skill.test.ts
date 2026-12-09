// /harness 스킬(Issue #295, 계획 20261201-harness-adopt step4 수용 기준 10): 스킬은 `adopt`를 언제·어떻게 부르는지만 적은
// 얇은 안내이고, 대상에 쓰는 일은 `scripts/adopt/`가 한다(설계서 13.1절). 템플릿 리포에서만 쓰므로 대상에 복사되지 않는다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { classify } from '../adopt/manifest.ts';
import { HARNESS_ROOT, sh } from './helpers.ts';

const SKILL = '.claude/skills/harness/SKILL.md';

/** frontmatter(첫 `---`와 다음 `---` 사이)의 `키: 값`과 본문 */
function parseSkill(text: string): { meta: Map<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(m, 'frontmatter가 없다');
  const meta = new Map<string, string>();
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  return { meta, body: m[2] };
}

test('harness 스킬: 이름과 설명이 있고 본문이 adopt의 dry-run·사람 할 일 문서를 가리킨다', () => {
  assert.ok(existsSync(path.join(HARNESS_ROOT, SKILL)), `${SKILL}이 없다`);
  const { meta, body } = parseSkill(readFileSync(path.join(HARNESS_ROOT, SKILL), 'utf8'));
  assert.equal(meta.get('name'), 'harness');
  assert.ok((meta.get('description') ?? '').length > 0, 'description이 비었다');
  for (const needle of ['adopt --repo', '--dry-run', 'harness-setup.md'])
    assert.ok(body.includes(needle), `스킬 본문에 ${needle}이 없다`);
  // 템플릿이 원격 main과 같은지는 읽기만으로 본다. `start`는 fetch·fast-forward·worktree 정리·선점 해제로
  // 템플릿과 원격의 상태를 바꾼다(PR #303 원장 F1)
  assert.ok(!body.includes('harness.ts start'), '스킬이 상태를 바꾸는 start를 부른다');
  assert.ok(body.includes('ls-remote'), '스킬 본문에 원격 main을 읽기만으로 보는 방법이 없다');
});

test('harness 스킬: git 리포가 아닌 대상에는 첫 커밋 전에 비밀·로그·백업 파일을 빼라고 안내한다(Issue #305)', () => {
  const { body } = parseSkill(readFileSync(path.join(HARNESS_ROOT, SKILL), 'utf8'));
  assert.ok(
    body.includes(
      '첫 커밋 전에 비밀(`.env`, `wp-config.php` 등)·로그·백업 파일을 `.gitignore`에 적는다',
    ),
    body,
  );
});

test('harness 스킬과 그 테스트는 대상에 복사되지 않는다(분류표가 건너뛴다)', () => {
  assert.equal(classify(SKILL), 'skip');
  // 스킬 파일이 없는 대상에서 이 테스트를 돌리면 실패한다(PR #303 원장 F2)
  assert.equal(classify('scripts/test/adopt-skill.test.ts'), 'skip');
});

test('도움말에 adopt 명령이 있다', () => {
  assert.match(sh('node', ['scripts/harness.ts', '--help'], HARNESS_ROOT), /adopt --repo/);
});
