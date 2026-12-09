// adopt 문서 골격·사람 할 일·적용 뒤 점검(Issue #295, 계획 20261201-harness-adopt step3).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  WriteStop,
  adopt,
  planAdoption,
  postCheck,
  writePlan,
  type AdoptOptions,
} from '../adopt/apply.ts';
import { todoItems } from '../adopt/todo.ts';
import { codeownersProblems } from '../gates/codeowners.ts';
import { docLint, extractLinks } from '../gates/doc-lint.ts';
import { loadConfig } from '../lib/config.ts';
import { formatProblem } from '../lib/util.ts';
import { HARNESS_ROOT, commitAll, gitInit, sh, tmp, write } from './helpers.ts';

/** 템플릿(이 리포) HEAD의 파일 내용 */
function blob(rel: string): string {
  const r = spawnSync('git', ['cat-file', 'blob', `HEAD:${rel}`], {
    cwd: HARNESS_ROOT,
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout.toString('utf8');
}

const pkg = (o: Record<string, unknown>) => JSON.stringify(o, null, 2) + '\n';

/** 문서가 없던 pnpm 프로젝트(Prettier·Vitest·ESLint·tsconfig) */
const PNPM_FILES: Record<string, string> = {
  'package.json': pkg({
    name: 'shop',
    type: 'module',
    scripts: { test: 'vitest run', build: 'vite build', lint: 'eslint .' },
    devDependencies: { eslint: '9.0.0', prettier: '3.0.0', vitest: '3.0.0' },
  }),
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'eslint.config.js': 'export default [];\n',
  'tsconfig.json': '{ "include": ["src"] }\n',
  'src/a.ts': 'export const a = 1;\n',
  'src/a.test.ts': "import { test } from 'vitest';\ntest('a', () => {});\n",
  '.gitignore': 'dist/\n',
};

/** 파일을 쓰고(prepare로 더 손보고) 모두 커밋한 대상 리포. 작업 트리가 깨끗하다 */
function target(files: Record<string, string>, prepare?: (root: string) => void): string {
  const root = path.join(tmp('adopt-docs-'), 'shop');
  gitInit(root);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  prepare?.(root);
  commitAll(root);
  return root;
}

/** `.git` 밖 모든 파일의 바이트와 `.git/index` */
function state(root: string): string {
  const items: string[] = [];
  for (const d of readdirSync(root, { recursive: true, withFileTypes: true }) as Dirent[]) {
    const f = path.join(d.parentPath, d.name);
    const rel = path.relative(root, f).split(path.sep).join('/');
    if (rel === '.git' || rel.startsWith('.git/')) continue;
    items.push(`${rel} ${d.isFile() ? readFileSync(f).toString('base64') : 'dir'}`);
  }
  items.push(readFileSync(path.join(root, '.git/index')).toString('base64'));
  return items.sort().join('\n');
}

/** adopt를 이 프로세스에서 부르고 표준 출력·오류를 모은다 */
function run(tgt: string, opts: AdoptOptions = {}) {
  let out = '';
  let err = '';
  const o = process.stdout.write;
  const e = process.stderr.write;
  process.stdout.write = ((x: string) => ((out += x), true)) as typeof process.stdout.write;
  process.stderr.write = ((x: string) => ((err += x), true)) as typeof process.stderr.write;
  try {
    return { code: adopt(HARNESS_ROOT, tgt, opts), out, err };
  } finally {
    process.stdout.write = o;
    process.stderr.write = e;
  }
}

const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8');
const SETUP = 'docs/harness-setup.md';
const SECTIONS = [
  '1. 도입 내용 확인',
  '2. 프로젝트 도구',
  '3. GitHub 준비',
  '4. 도입 PR과 운영 전환',
];

/** 사람 할 일 항목의 글(계획만 하고 쓰지 않는다) */
const todo = (root: string) =>
  todoItems(planAdoption(HARNESS_ROOT, root, { dryRun: true })).map((i) => i.text);

/** 출력에 섹션 1~4의 머리 줄과 항목이 있다 */
function assertTodoOutput(out: string): void {
  for (const s of SECTIONS)
    assert.match(out, new RegExp(`^${s.replace('.', '\\.')}[^\\n]*\\(\\d+개\\)$`, 'm'), s);
  assert.match(out, /^ {2}- \S/m);
}

test('문서가 없던 pnpm 프로젝트: 문서 골격을 만들고 대상에서 doc-lint·설정·CODEOWNERS 검사가 통과한다', () => {
  const root = target(PNPM_FILES);
  const r = run(root, { owner: 'maker-x', bot: 'bot-x' });
  assert.equal(r.code, 0, r.err);
  const cfg = loadConfig(root);
  assert.deepEqual(docLint(root, cfg).errors.map(formatProblem), []);
  assert.deepEqual(codeownersProblems(root, cfg, { missingOk: true }).map(formatProblem), []);
  // AGENTS.md: 상한 안, 프로젝트 이름과 템플릿의 절
  const agents = read(root, 'AGENTS.md');
  assert.ok(agents.trimEnd().split('\n').length <= cfg.docLint.agentsMdMaxLines);
  assert.match(agents, /shop/);
  assert.match(agents, /^## 세션 시작 절차/m);
  assert.match(agents, /\[docs\/harness-setup\.md\]\(docs\/harness-setup\.md\)/);
  assert.equal(read(root, 'CLAUDE.md'), blob('CLAUDE.md'));
  assert.match(read(root, 'ARCHITECTURE.md'), /`src\/`/);
  assert.ok(extractLinks(read(root, 'docs/index.md')).includes('harness-setup.md'));
  // 기술 부채 표: 머리 줄과 구분 줄이 템플릿과 같고 행이 없다
  const td = read(root, 'docs/exec-plans/tech-debt-tracker.md').split('\n');
  const tplTd = blob('docs/exec-plans/tech-debt-tracker.md').split('\n');
  const head = tplTd.findIndex((l) => l.startsWith('|'));
  assert.ok(td.includes(tplTd[head]) && td.includes(tplTd[head + 1]));
  assert.equal(td.filter((l) => l.startsWith('|')).length, 2);
  assert.equal(read(root, 'docs/product/TEMPLATE.md'), blob('profiles/web/templates/PRD.md'));
  assert.equal(read(root, 'docs/decisions/TEMPLATE.md'), blob('profiles/web/templates/ADR.md'));
  // 사람 할 일 문서
  const setup = read(root, SETUP);
  assert.match(setup, /^---\nstatus: active\nrelated_code: \[harness\.config\.json\]\n/);
  for (const s of SECTIONS) assert.match(setup, new RegExp(`^## ${s.replace('.', '\\.')}`, 'm'), s);
  assert.match(setup, /^- \[ \] .*ESLint/m);
  assert.match(setup, /^- \[ \] .*Vitest/m);
  assert.match(setup, /^- \[ \] .*tsconfig\.json/m);
  assert.match(setup, /^- \[ \] .*minimumReleaseAge/m);
  // 이메일 주소를 적지 않는다(대상 리포에 커밋되는 문서다)
  assert.doesNotMatch(setup, /[\w.+-]+@[\w-]+\.[a-z]/i);
  const check = setup.slice(setup.indexOf('## 적용 직후 점검'));
  assert.ok(setup.indexOf('## 적용 직후 점검') > setup.indexOf('## 4.'), '점검은 끝에 있다');
  assert.match(check, /doc-lint: 통과/);
  // 출력: 섹션별 항목, 사람 할 일 문서의 경로, 점검 요약
  assertTodoOutput(r.out);
  assert.match(r.out, /^사람 할 일: .*harness-setup\.md$/m);
  assert.match(r.out, /doc-lint: 통과/);
});

test('이미 있는 문서: 원래 바이트를 그대로 남기고 하네스 내용을 앞이나 뒤에 붙인다', () => {
  const agents = '# 우리 지침\n\n- 커밋 전에 테스트한다\n';
  const claude = '# Claude 메모\n\n한국어로 답한다.\n';
  const index = '# 우리 문서\n\n- [보안](SECURITY.md)\n';
  const arch = '# 구조\n';
  const root = target({
    ...PNPM_FILES,
    'AGENTS.md': agents,
    'CLAUDE.md': claude,
    'ARCHITECTURE.md': arch,
    'docs/index.md': index,
  });
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  const a = read(root, 'AGENTS.md');
  assert.ok(a.startsWith('# AGENTS.md'), a.slice(0, 80));
  assert.ok(
    a.endsWith(`\n## 프로젝트 지침 (하네스 도입 전 AGENTS.md)\n\n${agents}`),
    a.slice(-200),
  );
  const c = read(root, 'CLAUDE.md');
  assert.ok(c.startsWith(blob('CLAUDE.md')));
  assert.ok(c.endsWith(`\n${claude}`));
  assert.equal(read(root, 'ARCHITECTURE.md'), arch);
  const i = read(root, 'docs/index.md');
  assert.ok(i.startsWith(index));
  assert.match(i, /^## 하네스$/m);
  // 원래 색인이 이미 링크한 문서는 다시 적지 않는다
  assert.equal(extractLinks(i).filter((l) => l === 'SECURITY.md').length, 1);
  assert.ok(extractLinks(i).includes('harness-setup.md'));
  assert.match(r.out, /^- 병합: AGENTS\.md$/m);
  // @AGENTS.md가 있는 CLAUDE.md는 그대로 두고 사람 할 일에 적는다
  const withRef = '@AGENTS.md\n\n# 우리 것\n';
  const root2 = target({ ...PNPM_FILES, 'CLAUDE.md': withRef });
  assert.equal(run(root2).code, 0);
  assert.equal(read(root2, 'CLAUDE.md'), withRef);
  assert.match(read(root2, SETUP), /^- \[ \] .*CLAUDE\.md.*Claude Code 전용 사항/m);
  // 이미 있는 색인이 하네스 문서를 모두 링크하면 할 일이 없다
  const full = read(root, 'docs/index.md');
  const root3 = target({ ...PNPM_FILES, 'docs/index.md': full });
  const op = planAdoption(HARNESS_ROOT, root3, {}).ops.find((o) => o.path === 'docs/index.md');
  assert.equal(op, undefined);
});

test('줄 수 상한을 넘는 AGENTS.md는 사람 할 일에 옮기라고 적는다', () => {
  const long = Array.from({ length: 200 }, (_, n) => `- 규칙 ${n}`).join('\n') + '\n';
  const items = todo(target({ ...PNPM_FILES, 'AGENTS.md': long }));
  assert.ok(
    items.some((t) => /AGENTS\.md.*상한/.test(t)),
    items.join('\n'),
  );
  assert.ok(!todo(target(PNPM_FILES)).some((t) => /AGENTS\.md.*상한/.test(t)));
});

test('프로젝트 문서가 doc-lint를 어기면 적용은 성공하고 점검 결과에 그 파일이 나온다', () => {
  const root = target({ ...PNPM_FILES, 'docs/guide.md': '# 가이드\n' });
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  const setup = read(root, SETUP);
  const check = setup.slice(setup.indexOf('## 적용 직후 점검'));
  assert.match(check, /doc-lint: 오류 \d+건\(.*`R8 색인 누락` 1건/);
  // 문서에는 규칙과 건수만, 원문(그 파일의 경로가 든 문구)은 출력에만 나온다(PR #302 원장 F2)
  assert.match(r.out, /doc-lint: 오류 \d+건/);
  assert.match(r.out, /docs\/guide\.md가 docs\/index\.md에도/);
});

test('점검 오류의 원문(링크의 값·이메일)을 사람 할 일 문서에 옮기지 않는다(PR #302 원장 F2)', () => {
  const href = 'missing.md?token=SECRET-F2&to=someone@example.com';
  const root = target({ ...PNPM_FILES, 'README.md': `# shop\n\n[설치](${href})\n` });
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  const setup = read(root, SETUP);
  assert.match(setup, /^- doc-lint: 오류 1건\(`R8 깨진 링크` 1건\)$/m);
  assert.ok(!setup.includes('SECRET-F2'), setup);
  assert.doesNotMatch(setup, /[\w.+-]+@[\w-]+\.[a-z]/i);
  assert.ok(r.out.includes(href), '원문은 출력에 나온다');
});

test('적용 뒤 점검은 대상 밖을 가리키는 링크를 따라 읽지 않고, 문서에는 그 경로 대신 건수만 적는다(PR #302 원장 F1·F6)', () => {
  // 문서 목록(`*.md`)과 확장자를 가리지 않는 변경 조각 폴더. 파일 이름에 이메일 꼴을 넣는다(F6)
  for (const [dir, file] of [
    ['docs', 'a@example.com.md'],
    ['docs/harness/changes', 'leak.txt'],
  ]) {
    const away = tmp('adopt-away-');
    writeFileSync(path.join(away, file), '[x](none.md?k=SECRET-F1)\n');
    // Windows: git이 junction 안의 파일을 일반 파일로 추적한다(상위 경로가 링크). 그 밖: 추적된 파일 심볼릭 링크
    const root = target(PNPM_FILES, (r) => {
      mkdirSync(path.join(r, dir), { recursive: true });
      if (process.platform === 'win32') symlinkSync(away, path.join(r, dir, 'ext'), 'junction');
      else symlinkSync(path.join(away, file), path.join(r, dir, file));
    });
    const r = run(root);
    assert.equal(r.code, 0, r.err);
    const setup = read(root, SETUP);
    const check = setup.slice(setup.indexOf('## 적용 직후 점검'));
    assert.match(
      check,
      /^- doc-lint: 건너뜀\(대상 안의 일반 파일이 아닌 것 1개를 읽지 않았다\)$/m,
      `${dir}\n${check}`,
    );
    assert.match(check, /CODEOWNERS: 통과/);
    assert.ok(!(r.out + r.err + setup).includes('SECRET-F1'), dir);
    assert.ok(!setup.includes(file), dir);
    assert.ok(r.out.includes(file), '경로는 출력에 나온다');
  }
});

test('이미 있는 파일은 같은 폴더의 새 파일에 쓴 뒤 바꿔 넣는다(원래 파일에 쓰지 않는다, PR #302 원장 F3)', () => {
  const agents = '# 우리 지침\n';
  const root = target({ ...PNPM_FILES, 'AGENTS.md': agents });
  const ino = (rel: string) => statSync(path.join(root, rel), { bigint: true }).ino;
  const before = { agents: ino('AGENTS.md'), ignore: ino('.gitignore') };
  assert.equal(run(root).code, 0);
  assert.ok(read(root, 'AGENTS.md').endsWith(`\n${agents}`));
  assert.notEqual(ino('AGENTS.md'), before.agents);
  assert.notEqual(ino('.gitignore'), before.ignore);
  assert.deepEqual(
    readdirSync(root).filter((f) => f.includes('.adopt-')),
    [],
    '새 파일이 남지 않는다',
  );
});

test('새 파일을 쓰는 사이 고칠 파일이 제자리에서 편집되면 바꿔 넣지 않는다(편집을 덮지 않는다, PR #302 원장 F5)', () => {
  const root = target(PNPM_FILES);
  const plan = planAdoption(HARNESS_ROOT, root, {});
  const edited = 'dist/\n# 방금 사용자가 고친 줄\n';
  // 고칠 파일을 처음 확인한 뒤 새 파일의 이름을 지을 때(`randomBytes(…).toString('hex')`) 첫 고칠 파일(.gitignore)을
  // 같은 파일 그대로 다시 쓴다(편집기의 제자리 저장). 정체는 같고 바이트만 다르다
  const toString = Buffer.prototype.toString;
  let fired = false;
  Buffer.prototype.toString = function (
    this: Buffer,
    enc?: BufferEncoding,
    s?: number,
    e?: number,
  ) {
    if (!fired && enc === 'hex' && process.cwd() === plan.target.root) {
      fired = true;
      writeFileSync(path.join(root, '.gitignore'), edited);
    }
    return toString.call(this, enc, s, e);
  };
  try {
    assert.throws(
      () => writePlan(plan),
      (e: unknown) =>
        e instanceof WriteStop &&
        /^\.gitignore: 고칠 파일의 내용이 계획한 뒤 바뀌었다/.test(e.message),
    );
  } finally {
    Buffer.prototype.toString = toString;
  }
  assert.ok(fired);
  assert.equal(read(root, '.gitignore'), edited);
  assert.deepEqual(
    readdirSync(root).filter((f) => f.includes('.adopt-')),
    [],
  );
});

test('검사 함수가 예외를 던져도 사람 할 일 문서를 끝까지 쓰고 종료 코드는 0이다(원장 F8)', () => {
  const root = target({ ...PNPM_FILES, 'notes.md': '[x](a%E0%A4%A.md)\n' });
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  const setup = read(root, SETUP);
  for (const s of SECTIONS) assert.match(setup, new RegExp(`^## ${s.replace('.', '\\.')}`, 'm'), s);
  const check = setup.slice(setup.indexOf('## 적용 직후 점검'));
  assert.match(check, /^- doc-lint: 예외\(`URIError`\)$/m);
  assert.match(check, /설정\(harness\.config\.json\): 통과/);
  assert.match(check, /CODEOWNERS: 통과/);
  // 예외 메시지는 출력에만 나온다(PR #302 원장 F2)
  assert.doesNotMatch(check, /URI malformed/);
  assert.match(r.out, /URIError: URI malformed/);
});

test('Node가 아닌 프로젝트: 감지한 스택과 표준 명령 채우기를 적고 Node 도구 항목은 없다', () => {
  const items = todo(
    target({ 'pyproject.toml': '[project]\nname = "svc"\n', 'app/main.py': 'print(1)\n' }),
  );
  assert.ok(
    items.some((t) => /python/.test(t) && /표준 명령/.test(t)),
    items.join('\n'),
  );
  assert.ok(!items.some((t) => /ESLint|minimumReleaseAge|R17/.test(t)), items.join('\n'));
});

/** 작은 WordPress 꼴의 대상. 플러그인 문서의 링크가 깨져 있다(이름은 지어냈다) */
const WP_FILES: Record<string, string> = {
  'wp-includes/version.php': '<?php\n',
  'wp-includes/Http/Auth/Basic.php': '<?php\n',
  'wp-admin/index.php': '<?php\n',
  'wp-content/plugins/seo-kit/vendor/acme/queue/migration/Run.php': '<?php\n',
  'wp-content/plugins/block-kit/README.md': '# block-kit\n\n![화면](images/none.png)\n',
  'wp-content/themes/mine/functions.php': '<?php\n',
  'wp-content/themes/mine/auth/login.php': '<?php\n',
  '.gitignore': 'wp-config.php\n',
};
const THEME_README = 'wp-content/themes/mine/README.md';
const BROKEN = '# mine\n\n[설치](none.md)\n';

const isRiskItem = (t: string) => /서드파티/.test(t) && /riskPaths/.test(t);
const isDocItem = (t: string) => /서드파티/.test(t) && /docLint\.exclude/.test(t);

/** 파일 심볼릭 링크를 만든다. 만들 수 없는 환경(개발자 모드가 꺼진 Windows)이면 false */
function link(to: string, at: string): boolean {
  mkdirSync(path.dirname(at), { recursive: true });
  try {
    symlinkSync(to, at);
    return true;
  } catch {
    return false;
  }
}

/** 대상 밖에 있는 파일 */
function outside(text: string): string {
  const f = path.join(tmp('adopt-away-'), 'away.md');
  writeFileSync(f, text);
  return f;
}

/** 적용한 대상의 docLint.exclude에 glob을 더한다 */
function excludeMore(root: string, glob: string): void {
  const cfg = JSON.parse(read(root, 'harness.config.json'));
  cfg.docLint.exclude.push(glob);
  write(root, 'harness.config.json', JSON.stringify(cfg, null, 2) + '\n');
}

const docLintOf = (root: string) => postCheck(root).find((c) => c.name === 'doc-lint')!;

test('WordPress: 스택을 보이고, 서드파티 문서를 doc-lint에서 빼고, 높은 위험 경로는 두고 사람 할 일로 알린다(Issue #305)', () => {
  const root = target(WP_FILES);
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  const thirdParty = ['wp-admin', 'wp-content/plugins', 'wp-includes'];
  const risky = [
    'wp-content/plugins/seo-kit/vendor/acme/queue/migration/**',
    'wp-includes/Http/Auth/**',
  ];
  const own = 'wp-content/themes/mine/auth/**';
  // 출력과 사람 할 일 문서의 분석
  assert.match(r.out, /^ {2}스택: php, wordpress$/m);
  assert.ok(r.out.includes(`  서드파티로 보이는 폴더: ${thirdParty.join(', ')}\n`), r.out);
  const setup = read(root, SETUP);
  assert.match(setup, /^- 분석: 스택 `php`, `wordpress`.*서드파티로 보이는 폴더 `wp-admin\/`/m);
  // 사람 할 일: 2절에 하나씩. 서드파티 밖의 높은 위험 경로는 적지 않는다
  const section = setup.slice(setup.indexOf('## 2.'), setup.indexOf('## 3.')).split('\n');
  const riskItems = section.filter(isRiskItem);
  const docItems = section.filter(isDocItem);
  assert.equal(riskItems.length, 1, setup);
  assert.equal(docItems.length, 1, setup);
  for (const g of risky) assert.ok(riskItems[0].includes(`\`${g}\``), riskItems[0]);
  assert.ok(!riskItems[0].includes(own), riskItems[0]);
  for (const d of thirdParty) assert.ok(docItems[0].includes(`\`${d}/**\``), docItems[0]);
  // 설정: 위험 등급은 낮추지 않는다
  const cfg = loadConfig(root);
  for (const g of [...risky, own])
    assert.ok(
      cfg.riskPaths.some((p) => p.glob === g && p.risk === 'high'),
      g,
    );
  for (const d of thirdParty) assert.ok(cfg.docLint.exclude.includes(`${d}/**`), d);
  // 플러그인 문서의 깨진 링크 때문에 점검이 실패하지 않는다
  assert.match(r.out, /doc-lint: 통과/);
  assert.match(setup, /^- doc-lint: 통과$/m);
});

test('WordPress: 테마 문서의 깨진 링크는 적용 직후 점검에 나온다(Issue #305)', () => {
  const r = run(target({ ...WP_FILES, [THEME_README]: BROKEN }));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /doc-lint: 오류 1건\(`R8 깨진 링크` 1건\)/);
  assert.ok(r.out.includes(THEME_README), r.out);
});

test('서드파티로 보이는 폴더가 없으면 두 항목이 없고, 그 아래 높은 위험 경로가 없으면 doc-lint 항목만 있다(Issue #305)', () => {
  const none = todo(target({ ...PNPM_FILES, 'src/auth/login.ts': 'export {};\n' }));
  assert.ok(!none.some((t) => /서드파티/.test(t)), none.join('\n'));
  const plain = todo(
    target({ ...PNPM_FILES, 'src/auth/login.ts': 'export {};\n', 'vendor/acme/a.js': '\n' }),
  );
  assert.equal(plain.filter(isDocItem).length, 1, plain.join('\n'));
  assert.equal(plain.filter(isRiskItem).length, 0, plain.join('\n'));
});

test('적용 직후 점검: doc-lint에서 뺀 문서가 링크여도 건너뛰지 않고, 검사할 문서가 링크면 건너뛴다(Issue #305)', (t) => {
  const away = outside('# 밖\n');
  const plugin = 'wp-content/plugins/link-kit/README.md';
  let linked = true;
  const root = target({ ...WP_FILES, [THEME_README]: BROKEN }, (r) => {
    linked = link(away, path.join(r, plugin));
  });
  if (!linked) return t.skip('심볼릭 링크를 만들 수 없다');
  assert.match(sh('git', ['ls-files', '-s', plugin], root), /^120000 /, '전제: 추적된 링크다');
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /doc-lint: 오류 1건\(`R8 깨진 링크` 1건\)/);
  assert.ok(r.out.includes(THEME_README), r.out);

  const theme = target(WP_FILES, (x) => void link(away, path.join(x, THEME_README)));
  assert.match(run(theme).out, /doc-lint: 건너뜀\(대상 안의 일반 파일이 아닌 것 1개를/);
});

test('적용 직후 점검: 뺀 변경 조각이 링크여도 건너뛰지 않는다. AGENTS.md는 뺄 수 없다(Issue #305)', (t) => {
  const root = target({ ...WP_FILES, [THEME_README]: BROKEN });
  assert.equal(run(root).code, 0);
  const fragment = 'docs/harness/changes/legacy/old.txt';
  if (!link(outside('밖\n'), path.join(root, fragment)))
    return t.skip('심볼릭 링크를 만들 수 없다');
  sh('git', ['add', fragment], root);
  // 대조: 빼지 않은 변경 조각이면 링크를 따라 읽지 않으려고 doc-lint를 건너뛴다
  assert.equal(docLintOf(root).status, 'skipped');
  excludeMore(root, 'docs/harness/changes/legacy/**');
  const c = docLintOf(root);
  assert.equal(c.status, 'error', JSON.stringify(c));
  assert.ok(
    c.lines.some((l) => l.includes(THEME_README)),
    JSON.stringify(c),
  );
  // doc-lint는 제외 설정과 상관없이 AGENTS.md를 읽는다
  const agents = outside(read(root, 'AGENTS.md'));
  unlinkSync(path.join(root, 'AGENTS.md'));
  link(agents, path.join(root, 'AGENTS.md'));
  excludeMore(root, 'AGENTS.md');
  assert.equal(docLintOf(root).status, 'skipped');
});

test('npm 프로젝트: 의존성 통제·Node 경고·기본 브랜치·원래 scripts/ 항목', () => {
  const npm = {
    'package.json': pkg({ name: 'web', scripts: { test: 'node --test' } }),
    'package-lock.json': '{}\n',
    'lib/a.js': 'export {};\n',
  };
  const items = todo(target(npm));
  assert.ok(
    items.some((t) => /R17/.test(t)),
    items.join('\n'),
  );
  assert.ok(!items.some((t) => /minimumReleaseAge/.test(t)));
  assert.ok(items.some((t) => /MODULE_TYPELESS_PACKAGE_JSON/.test(t)));
  assert.ok(!items.some((t) => /기본 브랜치/.test(t)));
  assert.ok(!items.some((t) => /원래 `scripts\/`/.test(t)));
  const typed = { ...npm, 'package.json': pkg({ name: 'web', type: 'module' }) };
  assert.ok(!todo(target(typed)).some((t) => /MODULE_TYPELESS_PACKAGE_JSON/.test(t)));
  const trunk = target(npm, (root) =>
    sh('git', ['symbolic-ref', 'HEAD', 'refs/heads/trunk'], root),
  );
  assert.ok(todo(trunk).some((t) => /기본 브랜치.*`trunk`/.test(t)));
  const scripts = target({ ...npm, 'scripts/build.mjs': 'export {};\n' });
  assert.ok(todo(scripts).some((t) => /원래 `scripts\/`/.test(t)));
});

test('테스트 러너마다 하네스 경로를 빼는 설정을 안내한다: Vitest는 test.exclude, Jest는 testPathIgnorePatterns(PR #302 원장 F4·F7)', () => {
  const vitest = todo(target(PNPM_FILES));
  // Vitest의 glob은 폴더 아래 파일까지 `**`로 적고, 파일은 그대로 적는다(F7)
  const vi = vitest.find((t) => /^Vitest[^\n]*`test\.exclude`/.test(t)) ?? '';
  assert.ok(vi.includes('`scripts/**`') && vi.includes('`harness.config.json`'), vitest.join('\n'));
  assert.ok(!vitest.some((t) => /testPathIgnorePatterns/.test(t)));
  const jest = todo(
    target({
      'package.json': pkg({
        name: 'api',
        type: 'module',
        scripts: { test: 'jest' },
        devDependencies: { jest: '29.7.0' },
      }),
      'jest.config.js': 'export default {};\n',
    }),
  );
  assert.ok(
    jest.some((t) => /Jest[^\n]*`testPathIgnorePatterns`[^\n]*`<rootDir>\/scripts\/`/.test(t)),
    jest.join('\n'),
  );
  assert.ok(!jest.some((t) => /exclude/.test(t)), jest.join('\n'));
});

test('dry-run: 대상의 파일을 바꾸지 않고 사람 할 일을 출력한다', () => {
  const root = target(PNPM_FILES);
  const before = state(root);
  const r = run(root, { dryRun: true });
  assert.equal(r.code, 0, r.err);
  assert.equal(state(root), before);
  assertTodoOutput(r.out);
  assert.match(r.out, /^적용하면 docs\/harness-setup\.md에 적는다$/m);
  assert.doesNotMatch(r.out, /^적용 직후 점검:$/m);
});

test('이미 추적된 docs/harness-setup.md는 바이트를 그대로 두고 사람 할 일과 점검 결과를 출력으로만 낸다(원장 F10)', () => {
  const mine = '# 우리 설정 메모\n';
  const root = target({ ...PNPM_FILES, [SETUP]: mine });
  const dry = run(root, { dryRun: true });
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /docs\/harness-setup\.md가 이미 있어 바꾸지 않는다/);
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, SETUP), mine);
  assertTodoOutput(r.out);
  assert.match(
    r.out,
    /docs\/harness-setup\.md가 이미 있어 바꾸지 않는다\. 사람 할 일은 이 출력에만 있다/,
  );
  assert.match(r.out, /^적용 직후 점검:$/m);
  for (const c of [/설정\(harness\.config\.json\): /, /doc-lint: /, /CODEOWNERS: /])
    assert.match(r.out, c);
  assert.ok(!existsSync(path.join(root, 'docs/harness-setup-2.md')));
});
