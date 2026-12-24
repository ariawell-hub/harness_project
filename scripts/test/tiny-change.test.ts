// 오타 기준(tinyChange)과 판정 생략(planReview)의 시험(계획 20261223-tiny-pr step0)
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { planReview, reviewersFor } from '../ci/review-plan.ts';
import { recordReview } from '../ci/record.ts';
import { tinyChange } from '../ci/tiny-change.ts';
import { loadConfig } from '../lib/config.ts';
import { commitAll, fixtureConfig, gitInit, sh, tmp, write } from './helpers.ts';

const ID = '20261223-typo';
const BRANCH = `docs/${ID}`;
const SMALL = (risk = 'high', size = 'small') => `---
id: ${ID}
issue: 9
type: docs
status: active
size: ${size}
risk: ${risk}
author: claude-code
owner: win-session
claimed_at: 2026-12-23T09:00:00+09:00
---

# 오타 고치기

- 목표: 오타를 고친다.
`;
const FRAGMENT = `# 변경 조각: ${ID}\n\n## CHANGELOG\n\n- 오타를 고쳤다\n`;

const GUIDE = [
  '# 안내',
  '',
  '이 문서는 하네스를 쓰는 방법을 설명한다.',
  '두 번째 줄은 평범한 문장이다.',
  '세 번째 줄도 평범한 문장이다.',
  '네 번째 줄도 평범한 문장이다.',
  '다섯 번째 줄도 평범한 문장이다.',
  '여섯 번째 줄도 평범한 문장이다.',
  '',
].join('\n');

interface Repo {
  root: string;
  base: string;
}

/** base 커밋에 files를 두고 브랜치를 만든다. config는 harness.config.json에 덮어쓴다 */
function repo(files: Record<string, string>, config: Record<string, unknown> = {}): Repo {
  const root = path.join(tmp(), 'pr');
  gitInit(root);
  write(root, 'harness.config.json', JSON.stringify(fixtureConfig(config)));
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  const base = commitAll(root, 'init');
  sh('git', ['checkout', '-q', '-b', BRANCH], root);
  return { root, base };
}

/** 소규모 계획 파일(그리고 원하면 변경 조각)을 더하고 edits를 적용해 커밋한다 */
function head(
  r: Repo,
  edits: Record<string, string>,
  o: { plan?: string | null; fragment?: boolean } = {},
): void {
  if (o.plan !== null) write(r.root, `docs/exec-plans/active/${ID}.md`, o.plan ?? SMALL());
  if (o.fragment) write(r.root, `docs/harness/changes/${ID}.md`, FRAGMENT);
  for (const [rel, text] of Object.entries(edits)) write(r.root, rel, text);
  commitAll(r.root, 'head');
}

const run = (r: Repo, branch = BRANCH) => tinyChange({ root: r.root, base: r.base, branch });

/** text의 n번째 줄(1부터)을 바꾼다 */
const line = (text: string, n: number, to: string) => {
  const l = text.split('\n');
  l[n - 1] = to;
  return l.join('\n');
};

/** 실패이고 이유에 want가 든다 */
function fails(r: Repo, want: RegExp | string, branch = BRANCH): void {
  const t = run(r, branch);
  assert.equal(t.ok, false, JSON.stringify(t));
  if (typeof want === 'string') assert.ok(t.reason.includes(want), t.reason);
  else assert.match(t.reason, want);
  assert.ok(t.reason.length <= 200, t.reason);
}

// ---------- 통과 ----------

test('tinyChange: 일반 문서의 한 글자 오타는 충족이고 파일·줄 수를 돌려준다', () => {
  const r = repo({ 'docs/guide.md': GUIDE });
  head(r, { 'docs/guide.md': line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.') });
  const t = run(r);
  assert.equal(t.ok, true, t.reason);
  assert.deepEqual([t.files, t.lines], [1, 1]);
  assert.equal(t.reason, '파일 1개, 줄 1개');
});

test('tinyChange: 보호 문서(docs/harness/) 오타와 그 브랜치의 변경 조각, 루트 *.md도 충족이다', () => {
  const r = repo({ 'docs/harness/design.md': GUIDE, 'AGENTS.md': GUIDE });
  head(
    r,
    {
      'docs/harness/design.md': line(GUIDE, 4, '두 번째 줄은 평범한 문장 이다.'),
      'AGENTS.md': line(GUIDE, 5, '세 번재 줄도 평범한 문장이다.'),
    },
    { fragment: true },
  );
  const t = run(r);
  assert.equal(t.ok, true, t.reason);
  assert.deepEqual([t.files, t.lines], [2, 2]);
});

test('tinyChange: 경계(파일 3개, 줄 5개, 편집 거리 10)는 충족이다', () => {
  const r = repo({ 'a.md': GUIDE, 'docs/b.md': GUIDE, 'docs/c/d.md': GUIDE });
  head(r, {
    'a.md': line(
      line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.'),
      4,
      '두 번째 줄은 평범한 문장이당.',
    ),
    'docs/b.md': line(GUIDE, 5, '세 번째 줄도 평범한 문장이다!'),
    // 편집 거리 10: 끝에 열 글자를 바꾼다
    'docs/c/d.md': line(
      line(GUIDE, 6, '네 번째 줄도 평범한 문장이다.'.slice(0, -10) + '가나다라마바사아자차'),
      7,
      '다섯 번째 줄도 평범한 문장이다?',
    ),
  });
  const t = run(r);
  assert.equal(t.ok, true, t.reason);
  assert.deepEqual([t.files, t.lines], [3, 5]);
});

test('tinyChange: 4칸 들여쓴 목록 항목의 오타와 한글 이름 파일의 오타는 충족이다', () => {
  const list = ['# 목록', '', '- 위', '    - 아래 항목이다', '    1. 번호 항목이다', ''].join('\n');
  const r = repo({ 'docs/목록.md': list });
  head(r, {
    'docs/목록.md': line(line(list, 4, '    - 아래 항몫이다'), 5, '    1. 번호 항목이댜'),
  });
  const t = run(r);
  assert.equal(t.ok, true, t.reason);
  assert.deepEqual([t.files, t.lines], [1, 2]);
});

// ---------- 불충족 ----------

test('tinyChange: 줄 추가·삭제, 줄 6개, 편집 거리 11, 파일 4개는 불충족이다', () => {
  let r = repo({ 'docs/guide.md': GUIDE });
  head(r, { 'docs/guide.md': GUIDE.replace('두 번째 줄', '새 줄\n두 번째 줄') });
  fails(r, '줄 추가');

  r = repo({ 'docs/guide.md': GUIDE });
  head(r, { 'docs/guide.md': GUIDE.replace('두 번째 줄은 평범한 문장이다.\n', '') });
  fails(r, '줄 삭제');

  r = repo({ 'docs/guide.md': GUIDE });
  let six = GUIDE;
  // 줄마다 끝의 마침표를 느낌표로 바꾼다(한글 옆 문장 부호라 글자 조건은 지난다)
  for (const n of [3, 4, 5, 6, 7, 8])
    six = line(six, n, six.split('\n')[n - 1].replace(/\.$/, '!'));
  head(r, { 'docs/guide.md': six });
  fails(r, '줄 6개');

  r = repo({ 'docs/guide.md': GUIDE });
  head(r, {
    'docs/guide.md': line(
      GUIDE,
      6,
      '네 번째 줄도 평범한 문장이다.'.slice(0, -11) + '가나다라마바사아자차카',
    ),
  });
  fails(r, '편집 거리 11');

  r = repo({ 'a.md': GUIDE, 'b.md': GUIDE, 'c.md': GUIDE, 'd.md': GUIDE });
  const one = line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.');
  head(r, { 'a.md': one, 'b.md': one, 'c.md': one, 'd.md': one });
  fails(r, '파일 4개');
});

test('tinyChange: .md가 아닌 파일, 제외 경로, scripts/ 아래 .md, 다른 계획의 파일은 불충족이다', () => {
  const one = line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.');
  for (const rel of [
    'docs/guide.txt',
    'docs/decisions/ADR-0001-x.md',
    'docs/exec-plans/active/20261201-other.md',
    'docs/references/x.md',
    'docs/generated/x.md',
    'docs/harness/changes/20261201-other.md',
    'scripts/cross-review/prompt.md',
    '.claude/skills/x/SKILL.md',
  ]) {
    const r = repo({ [rel]: GUIDE });
    head(r, { [rel]: one });
    fails(r, rel);
  }
});

test('tinyChange: 새 문서, 이름 바꾸기, 실행 권한 변경, 심볼릭 링크, 끝 줄바꿈 변경은 불충족이다', () => {
  const one = line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.');
  let r = repo({});
  head(r, { 'docs/new.md': GUIDE });
  fails(r, '추가');

  r = repo({ 'docs/old.md': GUIDE });
  sh('git', ['mv', 'docs/old.md', 'docs/moved.md'], r.root);
  head(r, {});
  fails(r, /추가|삭제/);

  // 실행 권한은 색인에 직접 준다(core.fileMode와 관계없다). git add -A는 파일 시스템의 모드로 되돌릴 수 있어 쓰지 않는다
  r = repo({ 'docs/guide.md': GUIDE });
  write(r.root, 'docs/guide.md', one);
  write(r.root, `docs/exec-plans/active/${ID}.md`, SMALL());
  sh('git', ['add', 'docs/guide.md', `docs/exec-plans/active/${ID}.md`], r.root);
  sh('git', ['update-index', '--chmod=+x', 'docs/guide.md'], r.root);
  sh('git', ['commit', '-q', '-m', 'chmod'], r.root);
  fails(r, '모드');

  // 심볼릭 링크는 파일 시스템 대신 색인에 모드 120000으로 넣는다(OS와 관계없다)
  r = repo({ 'docs/link.md': GUIDE });
  const target = sh('git', ['hash-object', '-w', 'docs/link.md'], r.root);
  sh('git', ['update-index', '--cacheinfo', `120000,${target},docs/link.md`], r.root);
  write(r.root, `docs/exec-plans/active/${ID}.md`, SMALL());
  sh('git', ['add', `docs/exec-plans/active/${ID}.md`], r.root);
  sh('git', ['commit', '-q', '-m', 'link'], r.root);
  fails(r, '모드');

  r = repo({ 'docs/guide.md': GUIDE });
  head(r, { 'docs/guide.md': GUIDE.replace(/\n$/, '') });
  fails(r, '끝 줄바꿈');
});

test('tinyChange: 제목·Setext 제목·frontmatter·코드 블록·들여쓴 코드·HTML 줄은 불충족이다', () => {
  const doc = [
    '---',
    'title: 문서',
    '---',
    '# 제목이다',
    '',
    '부제목 글이다',
    '==========',
    '',
    '```bash',
    'echo 하나다',
    '```',
    '',
    '    들여쓴 코드다',
    '',
    '글 <b>굵게</b> 쓴다',
    '글 <!-- 주석이다 --> 쓴다',
    '',
  ].join('\n');
  const cases: [number, string, string][] = [
    [4, '# 제목이댜', '제목'],
    [6, '부제묵 글이다', '제목'],
    [7, '===========', '제목'],
    [2, 'title: 문사', 'frontmatter'],
    [1, '----', 'frontmatter'],
    [10, 'echo 하나댜', '코드'],
    [9, '```sh', '코드'],
    [13, '    들여쓴 코드댜', '코드'],
    [15, '글 <b>굵게</b> 썼다', 'HTML'],
    [16, '글 <!-- 주석이댜 --> 쓴다', 'HTML'],
  ];
  for (const [n, to, want] of cases) {
    const r = repo({ 'docs/doc.md': doc });
    head(r, { 'docs/doc.md': line(doc, n, to) });
    fails(r, want);
  }
});

test('tinyChange: 여러 줄 구조(인용문·목록 안의 울타리, 여러 줄 Setext 제목, 여러 줄 HTML, 인용문)의 줄은 불충족이다', () => {
  const cases: [string, string, string][] = [
    ['> ~~~\n> echo 하나다\n> ~~~\n', '> ~~~\n> echo 하나댜\n> ~~~\n', '코드'],
    ['- ```\n  echo 하나다\n  ```\n', '- ```\n  echo 하나댜\n  ```\n', '코드'],
    // 여는 울타리보다 4칸 이상 들여쓴 울타리 꼴은 닫지 않는다(코드의 글자다)
    ['```\n    ```\nrm 하나다\n```\n', '```\n    ```\nrm 하나댜\n```\n', '코드'],
    ['첫 줄이다\n둘째 줄이다\n===\n', '첫 쥴이다\n둘째 줄이다\n===\n', '제목'],
    ['<!--\n숨긴 글이다\n-->\n', '<!--\n숨긴 긁이다\n-->\n', 'HTML'],
    [
      '<pre>\n첫 글이다\n\n둘째 글이다\n</pre>\n',
      '<pre>\n첫 글이다\n\n둘째 긁이다\n</pre>\n',
      'HTML',
    ],
    ['<div>\n안의 글이다\n</div>\n', '<div>\n안의 긁이다\n</div>\n', 'HTML'],
    ['> 인용한 글이다\n', '> 인용한 긁이다\n', '인용문'],
    ['> 인용 첫 줄이다\n이어진 글이다\n', '> 인용 첫 줄이다\n이어진 긁이다\n', '인용문'],
    // 인용문 밖에서 연 울타리는 인용문 안의 울타리 꼴(> ```)로 닫히지 않는다(F4)
    ['```\n> ```\nrm 하나다\n```\n', '```\n> ```\nrm 하나댜\n```\n', '코드'],
    // 들여쓰기가 여는 울타리와 다른 닫는 꼴은 짝이 불확실하다: 그 뒤는 모두 코드로 본다
    [' ```\n \t```\nrm 하나다\n ```\n', ' ```\n \t```\nrm 하나댜\n ```\n', '코드'],
    [
      '-   ```\n      ```\n  rm 하나다\n    ```\n',
      '-   ```\n      ```\n  rm 하나댜\n    ```\n',
      '코드',
    ],
    // 목록 안 울타리의 닫는 꼴(4칸)을 놓치면 뒤 블록의 짝이 뒤집힌다(사전 리뷰): 뒤 블록의 한글 인수도 코드다
    [
      '- ```\n  echo zero\n    ```\n\n```\necho 하나다\n```\n',
      '- ```\n  echo zero\n    ```\n\n```\necho 하나댜\n```\n',
      '코드',
    ],
    // 여는 울타리보다 덜 들여쓴 줄은 목록을 끝내 울타리도 끝낼 수 있다(그 뒤의 울타리 꼴이 새로 연다)
    [
      '- 항목이다\n\n  ```\n  code\n끝이다\n```\necho 하나다\n```\n',
      '- 항목이다\n\n  ```\n  code\n끝이다\n```\necho 하나댜\n```\n',
      '코드',
    ],
    // 같은 들여쓰기의 울타리 꼴이라도 그 앞에서 목록이 끝났으면 Markdown은 새로 연다
    [
      '- 항목이다\n\n  ```\n  code\n끝이다\n  ```\n  echo 하나다\n  ```\n',
      '- 항목이다\n\n  ```\n  code\n끝이다\n  ```\n  echo 하나댜\n  ```\n',
      '코드',
    ],
    // 더 들여쓴 닫는 꼴(목록 안에서는 닫는다) 뒤의 같은 들여쓰기 울타리 꼴은 Markdown에서 새로 연다
    [
      '- ```\n  echo zero\n    ```\n  ```\n  echo 하나다\n  ```\n',
      '- ```\n  echo zero\n    ```\n  ```\n  echo 하나댜\n  ```\n',
      '코드',
    ],
    // 공백 없는 목록 표시(-~~~)는 목록이 아니라 문장이다: 울타리로 열면 뒤의 진짜 여는 줄을 닫는 줄로 쓴다(F6)
    ['-~~~\n ~~~\necho 하나다\n ~~~\n', '-~~~\n ~~~\necho 하나댜\n ~~~\n', '코드'],
    // 1이 아닌 번호 목록은 문단 바로 뒤에서 목록을 시작하지 못한다(문단의 이어진 줄이다)
    [
      '글이다\n2. ```\n   ```\n   echo 하나다\n   ```\n',
      '글이다\n2. ```\n   ```\n   echo 하나댜\n   ```\n',
      '코드',
    ],
    // HTML 블록·HTML 주석 안의 울타리 꼴, 정보 문자열에 백틱이 든 꼴, frontmatter 안의 울타리 꼴은 Markdown이
    // 울타리로 읽지 않을 수 있다: 그 뒤는 모두 코드로 본다
    [
      '<div>\n```\n</div>\n\n말이다\n```\necho 하나다\n```\n',
      '<div>\n```\n</div>\n\n말이다\n```\necho 하나댜\n```\n',
      '코드',
    ],
    [
      '글이다 <!--\n```\n-->\necho 하나다\n```\n',
      '글이다 <!--\n```\n-->\necho 하나댜\n```\n',
      '코드',
    ],
    [
      '``` a`b\n글이다\n```\necho 하나다\n```\n',
      '``` a`b\n글이다\n```\necho 하나댜\n```\n',
      '코드',
    ],
    // 빈 줄로 끝나지 않는 HTML 블록(<?·<!X·<![CDATA[) 안의 울타리 꼴도 그렇다
    ...['<?', '<!X', '<![CDATA['].map((tag): [string, string, string] => {
      const doc = `${tag} 머리\n\n\`\`\`\n끝 ?>]]>\n\n\`\`\`\necho 하나다\n\`\`\`\n`;
      return [doc, doc.replace('하나다', '하나댜'), '코드'];
    }),
    ['---\n```\n---\necho 하나다\n```\n', '---\n```\n---\necho 하나댜\n```\n', '코드'],
    // 공백과 탭을 섞은 들여쓰기도 탭 정지점(4열)으로 센다(F5)
    [' \techo 하나다\n', ' \techo 하나댜\n', '들여쓴 코드'],
    ['  \t\techo 하나다\n', '  \t\techo 하나댜\n', '들여쓴 코드'],
    // 4칸 들여쓴 목록 꼴도 빈 줄·제목 뒤면 목록이 아니라 들여쓴 코드일 수 있다
    ['글이다\n\n    - echo 하나다\n', '글이다\n\n    - echo 하나댜\n', '들여쓴 코드'],
    ['# 제목\n    - echo 하나다\n', '# 제목\n    - echo 하나댜\n', '들여쓴 코드'],
    // 목록 항목 안의 제목·빈 목록 항목·표시 뒤 5칸(들여쓴 코드) 뒤도 문단이 아니다. 표시 뒤 5칸 줄 자체도 들여쓴 코드다
    ...['- # 제목', '-', '-     code'].map((prev): [string, string, string] => [
      `${prev}\n      - echo 하나다\n`,
      `${prev}\n      - echo 하나댜\n`,
      '들여쓴 코드',
    ]),
    ['-     echo 하나다\n', '-     echo 하나댜\n', '들여쓴 코드'],
    // 표시 뒤 5칸 들여쓴 코드가 목록 표시로 시작해도 들여쓴 코드다(F7)
    ['-     - echo 하나다\n', '-     - echo 하나댜\n', '들여쓴 코드'],
    // 표시 뒤의 탭은 표시까지의 실제 열에서 센다(`-   \t`는 7열이다)
    ['-   \t- echo 하나다\n', '-   \t- echo 하나댜\n', '들여쓴 코드'],
    ['-   \techo 하나다\n', '-   \techo 하나댜\n', '들여쓴 코드'],
    // 수평선 뒤도 문단이 아니다
    ...['***', '___', '- - -', '글이다\n\n---'].map((hr): [string, string, string] => [
      `${hr}\n    - echo 하나다\n`,
      `${hr}\n    - echo 하나댜\n`,
      '들여쓴 코드',
    ]),
    // 여러 줄에 걸친 인라인 코드, 참조 정의, 링크 대상, 레이블은 문단 전체를 뺀다
    ['실행 `git\nstatus` 명령이다\n', '실행 `git\nstatos` 명령이다\n', '여러 줄'],
    ['본문 [a]를 본다\n\n[a]:\n  docs/a.md\n', '본문 [a]를 본다\n\n[a]:\n  docs/b.md\n', '여러 줄'],
    ['[안내](\n  docs/a.md)를 본다\n', '[안내](\n  docs/b.md)를 본다\n', '여러 줄'],
    [
      '[긴\n레이블]을 본다\n\n[긴 레이블]: docs/a.md\n',
      '[긴\n레이불]을 본다\n\n[긴 레이블]: docs/a.md\n',
      '여러 줄',
    ],
    // 이스케이프한 백틱은 코드 스팬을 열지 않는다: 뒤의 태그는 HTML이다
    [
      '- 글 \\`<b>굵게</b>` 쓴다\n- 둘째 글이다\n',
      '- 글 \\`<b>굵게</b>` 쓴다\n- 둘째 긁이다\n',
      'HTML',
    ],
  ];
  for (const [before, after, want] of cases) {
    const r = repo({ 'docs/doc.md': before });
    head(r, { 'docs/doc.md': after });
    fails(r, want);
  }
  // 제목 바로 아래 줄, 닫힌 울타리 뒤의 평범한 줄, 인라인 코드 안의 `<…>`·`<!--`가 든 문단의 줄은 충족이다
  const doc = [
    '# 제목',
    '본문 첫 줄이다',
    '',
    '```',
    'echo 하나',
    '```',
    '',
    '뒤의 글이다',
    '',
    '- 명령 `new-task --issue <N>`을 부른다',
    '- 둘째 항목이다',
    '',
    '주석은 `<!--`로 연다',
    '',
    '마지막 글이다',
    '',
  ].join('\n');
  for (const [from, to] of [
    ['본문 첫 줄이다', '본문 첫 쥴이다'],
    ['뒤의 글이다', '뒤의 긁이다'],
    ['둘째 항목이다', '둘째 항묵이다'],
    ['마지막 글이다', '마지막 긁이다'],
  ]) {
    const r = repo({ 'docs/doc.md': doc });
    head(r, { 'docs/doc.md': doc.replace(from, to) });
    const t = run(r);
    assert.equal(t.ok, true, t.reason);
  }
});

test('tinyChange: 바뀐 글자는 한글과 한글 옆의 띄어쓰기·문장 부호뿐이어야 한다', () => {
  const doc = [
    '# 문서',
    '',
    '이 문서는 harness를 쓴다',
    '',
    '설계서 10.1절을 본다',
    '',
    '명령 rm -rf /tmp 를 적는다',
    '',
    '값은 1.5다',
    '',
    '방법을설명한다',
    '',
    '문장이 끝난다',
    '',
  ].join('\n');
  const fail: [string, string][] = [
    ['harness를', 'harnes를'],
    ['10.1절', '10.2절'],
    ['rm -rf /tmp', 'rm -rf / tmp'],
    ['1.5다', '1,5다'],
  ];
  for (const [from, to] of fail) {
    const n = doc.split('\n').findIndex((l) => l.includes(from)) + 1;
    const r = repo({ 'docs/doc.md': doc });
    head(r, { 'docs/doc.md': doc.replace(from, to) });
    fails(r, `한글 밖의 글자가 바뀌었다: docs/doc.md:${n}`);
  }
  // 한글 사이 띄어쓰기와 한글 옆 문장 부호는 충족이다
  for (const [from, to] of [
    ['방법을설명한다', '방법을 설명한다'],
    ['문장이 끝난다', '문장이 끝난다.'],
  ]) {
    const r = repo({ 'docs/doc.md': doc });
    head(r, { 'docs/doc.md': doc.replace(from, to) });
    const t = run(r);
    assert.equal(t.ok, true, t.reason);
  }
  // 코드 블록 경계를 잘못 읽어도 영문 명령의 변경은 바뀐 글자로 막힌다(사전 리뷰의 목록 안 울타리 사례)
  const fence = '- ```\n  echo zero\n    ```\n\n```\necho one\n```\n';
  const r = repo({ 'docs/doc.md': fence });
  head(r, { 'docs/doc.md': fence.replace('echo one', 'echo two') });
  fails(r, /한글 밖의 글자|코드/);
});

test('tinyChange: CRLF 줄바꿈으로 저장된 문서의 frontmatter 줄도 frontmatter로 보아 불충족이다', () => {
  // 줄바꿈 변환을 끈 리포(-text)에서는 blob에 CR이 남는다
  const crlf = (x: string) => x.replace(/\n/g, '\r\n');
  const doc = crlf('---\nstatus: active\nrelated_code: []\n---\n\n이 문서는 평범한 문장이다.\n');
  const files = { '.gitattributes': '*.md -text\n', 'docs/crlf.md': doc };
  let r = repo(files);
  head(r, { 'docs/crlf.md': doc.replace('status: active', 'status: actve') });
  fails(r, 'frontmatter 안의 줄: docs/crlf.md:2');
  // 같은 문서의 본문 오타는 충족이다(CR 때문에 불충족이 되는 것이 아니다)
  r = repo(files);
  head(r, { 'docs/crlf.md': doc.replace('평범한 문장', '평범한 문쟝') });
  const t = run(r);
  assert.equal(t.ok, true, t.reason);
});

test('tinyChange: 인라인 코드·링크 대상·참조 정의 대상·URL이 바뀐 줄은 불충족이다', () => {
  // 줄마다 따로 문단이다(참조 정의가 든 문단은 문단 전체를 뺀다)
  const body = [
    '명령 `node a.ts`를 부른다',
    '[안내](docs/a.md)를 본다',
    '[ref]: docs/a.md',
    '주소 https://example.com/a 를 본다',
    '겹 백틱 `` a`b `` 코드',
    '[괄호](docs/a(1).md)를 본다',
    '[안내][a] 참조식 링크',
    '[a] 짧은 참조식 링크',
    '주소 www.example.com/a 를 본다',
    '주소 HTTP://example.com/a 를 본다',
    '[이스케이프](docs/a\\)b.md)를 본다',
    '[a]: docs/a.md\n[b]: docs/b.md',
  ];
  const doc = ['# 문서', ...body].join('\n\n') + '\n';
  const SPAN = '여러 줄에 걸칠 수 있는 인라인 코드·링크·참조 정의가 든 문단의 줄';
  const cases: [string, string, string][] = [
    ['명령 `node a.ts`', '명령 `node b.ts`', '인라인 코드가 바뀌었다'],
    ['[안내](docs/a.md)', '[안내](docs/b.md)', '링크 대상이 바뀌었다'],
    ['[ref]: docs/a.md', '[ref]: docs/b.md', SPAN],
    ['https://example.com/a ', 'https://example.com/b ', 'URL이 바뀌었다'],
    // 백틱 두 개로 연 코드 스팬은 백틱 두 개에서 닫힌다(안의 백틱 하나는 코드의 글자다)
    ['`` a`b ``', '`` a`c ``', '인라인 코드가 바뀌었다'],
    // 링크 대상 안의 괄호는 짝을 맞춰 닫는 괄호까지 본다
    ['(docs/a(1).md)', '(docs/a(1).mx)', '링크 대상이 바뀌었다'],
    // 참조식 링크의 레이블은 링크 대상을 고른다(문서에 정의된 레이블이면 짧은 꼴도 같다)
    ['[안내][a]', '[안내][b]', '링크 대상이 바뀌었다'],
    ['[a] 짧은', '[b] 짧은', '링크 대상이 바뀌었다'],
    // www. 자동 링크와 대문자 스킴도 URL이다
    ['www.example.com/a', 'www.example.com/b', 'URL이 바뀌었다'],
    ['HTTP://example.com/a', 'HTTP://example.com/b', 'URL이 바뀌었다'],
    // 이스케이프한 괄호는 링크 대상을 닫지 않는다
    ['a\\)b.md', 'a\\)c.md', '링크 대상이 바뀌었다'],
  ];
  for (const [from, to, want] of cases) {
    const n = doc.split('\n').findIndex((l) => l.includes(from)) + 1;
    assert.ok(n > 0, from);
    const r = repo({ 'docs/doc.md': doc });
    head(r, { 'docs/doc.md': doc.replace(from, to) });
    fails(r, `${want}: docs/doc.md:${n}`);
  }
  // 둘레의 글만 고치면 충족이다
  const r = repo({ 'docs/doc.md': doc });
  head(r, { 'docs/doc.md': doc.replace('[안내](docs/a.md)를 본다', '[안내](docs/a.md)를 봔다') });
  assert.equal(run(r).ok, true, run(r).reason);
});

test('tinyChange: 중규모 계획, 폴더형 소규모 계획, 계획 없는 브랜치, 없는 base는 불충족이다', () => {
  const one = line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.');
  let r = repo({ 'docs/guide.md': GUIDE });
  head(r, { 'docs/guide.md': one }, { plan: SMALL('high', 'medium') });
  fails(r, '소규모');

  // size: small이어도 폴더형 계획은 면제가 없어 새 계획 파일이 걸린다(의도한 동작)
  r = repo({ 'docs/guide.md': GUIDE });
  write(r.root, `docs/exec-plans/active/${ID}/plan.md`, SMALL());
  head(r, { 'docs/guide.md': one }, { plan: null });
  fails(r, '추가');

  r = repo({ 'docs/guide.md': GUIDE });
  head(r, { 'docs/guide.md': one }, { plan: null });
  fails(r, '계획');

  r = repo({ 'docs/guide.md': GUIDE });
  head(r, { 'docs/guide.md': one });
  fails(r, '계획', 'main');

  r = repo({ 'docs/guide.md': GUIDE });
  head(r, { 'docs/guide.md': one });
  const t = tinyChange({ root: r.root, base: 'f'.repeat(40), branch: BRANCH });
  assert.equal(t.ok, false);
  assert.match(t.reason, /계산하지 못했다/);
});

test('tinyChange: 사용자 git 설정(diff.external, core.quotePath, diff.interHunkContext)에 흔들리지 않는다', () => {
  const one = line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.');
  const r = repo({ 'docs/한글.md': GUIDE });
  head(r, { 'docs/한글.md': one });
  sh('git', ['config', 'diff.external', 'false'], r.root);
  sh('git', ['config', 'core.quotePath', 'true'], r.root);
  sh('git', ['config', 'diff.noprefix', 'true'], r.root);
  const t = run(r);
  assert.equal(t.ok, true, t.reason);
  assert.deepEqual([t.files, t.lines], [1, 1]);
  // 덩어리 사이 문맥 설정이 떨어진 추가와 삭제를 한 덩어리로 합쳐도 줄 옮기기를 줄 수정으로 짝짓지 않는다
  const lines = GUIDE.split('\n');
  const moved = [...lines.slice(0, 3), lines[7], ...lines.slice(3, 7), ...lines.slice(8)].join(
    '\n',
  );
  const m = repo({ 'docs/guide.md': GUIDE });
  head(m, { 'docs/guide.md': moved });
  sh('git', ['config', 'diff.interHunkContext', '10'], m.root);
  fails(m, '줄 추가: docs/guide.md:3');
});

// ---------- 판정 생략(planReview) ----------

const OPERATION = {
  stage: 'operation',
  protectedPaths: ['docs/harness/**'],
  riskPaths: [{ glob: 'docs/**', risk: 'low' }],
};

test('planReview: 보호 문서 오타는 위험도 high이고 검증자 0명이며 이유에 오타 기준 충족이 든다', () => {
  const r = repo({ 'docs/harness/design.md': GUIDE }, OPERATION);
  head(
    r,
    { 'docs/harness/design.md': line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.') },
    { plan: SMALL('low'), fragment: true },
  );
  const p = planReview({ root: r.root, cfg: loadConfig(r.root), base: r.base, branch: BRANCH });
  assert.equal(p.risk, 'high');
  assert.deepEqual([p.claude, p.codex], [false, false]);
  assert.ok(
    p.reasons.some((x) => x.startsWith('오타 기준 충족: 파일 1개, 줄 1개')),
    p.reasons.join(' | '),
  );
});

test('planReview: 일반 문서 오타(위험도 low)는 검증자가 지금과 같고 이유에 제작자 승인 없음이 든다', () => {
  const r = repo({ 'docs/guide.md': GUIDE }, OPERATION);
  head(
    r,
    { 'docs/guide.md': line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.') },
    { plan: SMALL('low') },
  );
  const p = planReview({ root: r.root, cfg: loadConfig(r.root), base: r.base, branch: BRANCH });
  assert.equal(p.risk, 'low');
  assert.deepEqual({ claude: p.claude, codex: p.codex }, reviewersFor('low', 'claude-code'));
  assert.ok(
    p.reasons.some((x) => x.includes('제작자 승인 없음')),
    p.reasons.join(' | '),
  );
});

test('planReview: 줄을 더한 보호 문서 변경은 검증자가 지금과 같고 이유에 오타 기준 불충족이 든다', () => {
  const r = repo({ 'docs/harness/design.md': GUIDE }, OPERATION);
  head(
    r,
    { 'docs/harness/design.md': GUIDE.replace('두 번째 줄', '새 줄\n두 번째 줄') },
    { plan: SMALL('low'), fragment: true },
  );
  const p = planReview({ root: r.root, cfg: loadConfig(r.root), base: r.base, branch: BRANCH });
  assert.equal(p.risk, 'high');
  assert.deepEqual([p.claude, p.codex], [true, true]);
  assert.ok(
    p.reasons.some((x) => x.startsWith('오타 기준 불충족: ')),
    p.reasons.join(' | '),
  );
});

test('planReview: 오타 기준을 채워도 위험도를 정상 계산하지 못하면 두 검증자를 남긴다', () => {
  const r = repo({ 'docs/harness/design.md': GUIDE }, OPERATION);
  head(
    r,
    { 'docs/harness/design.md': line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.') },
    { plan: SMALL('low'), fragment: true },
  );
  assert.equal(tinyChange({ root: r.root, base: r.base, branch: BRANCH }).ok, true);
  // 설정 값을 잘못 줘서 던지게 한다(오타 기준은 설정을 읽지 않는다).
  // protectedPaths: null은 harnessGuard와 assessRisk가 모두 던지고, ci: null은 harnessGuard만 던진다(assessRisk는 끝난다)
  for (const [over, want] of [
    [{ protectedPaths: null }, '위험도를 계산하지 못했다'],
    [{ ci: null }, 'harness-guard가 판정하지 못했다'],
  ] as const) {
    const cfg = { ...loadConfig(r.root), ...over } as unknown as ReturnType<typeof loadConfig>;
    const p = planReview({ root: r.root, cfg, base: r.base, branch: BRANCH });
    const why = p.reasons.join(' | ');
    assert.equal(p.risk, 'high', why);
    assert.deepEqual([p.claude, p.codex], [true, true], why);
    assert.ok(
      p.reasons.some((x) => x.includes(want)),
      why,
    );
    assert.ok(
      p.reasons.some((x) => x.includes('정상 계산하지 못해')),
      why,
    );
  }
});

test('planReview: 확인된 revert PR은 revert 이유가 들고 오타 기준은 보지 않는다', () => {
  const r = repo({ 'docs/harness/design.md': GUIDE }, OPERATION);
  head(
    r,
    { 'docs/harness/design.md': line(GUIDE, 3, '이 문서는 하네스를 쓰는 방볍을 설명한다.') },
    { plan: SMALL('low'), fragment: true },
  );
  const p = planReview({
    root: r.root,
    cfg: loadConfig(r.root),
    base: r.base,
    branch: BRANCH,
    revert: { verified: true } as never,
  });
  assert.deepEqual([p.claude, p.codex], [false, false]);
  assert.ok(p.reasons.includes('revert-check가 확인한 revert PR'));
  assert.ok(!p.reasons.some((x) => x.includes('오타 기준')), p.reasons.join(' | '));
});

test('recordReview: 검증자가 필요 없을 때의 설명에 오타 기준이 든다', async () => {
  const posted: { description: string }[] = [];
  const p = await recordReview({
    context: 'review/claude',
    needed: false,
    raw: null,
    secrets: [],
    headSha: 'a'.repeat(40),
    repo: 'o/r',
    post: async (x) => void posted.push(x),
  });
  assert.equal(p.state, 'success');
  assert.match(p.description, /오타 기준/);
});
