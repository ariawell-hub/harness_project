// adopt 적용: 템플릿 HEAD의 하네스 파일을 기존 프로젝트에 복사·병합·생성한다(Issue #295, 계획 20261201-harness-adopt step2).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { WriteStop, adopt, planAdoption, writePlan, type AdoptOptions } from '../adopt/apply.ts';
import { adoptConfig, type WebProfile } from '../adopt/config.ts';
import { detectProject } from '../adopt/detect.ts';
import { classify } from '../adopt/manifest.ts';
import { codeownersText } from '../gates/codeowners.ts';
import { loadConfig } from '../lib/config.ts';
import { runSync } from '../lib/exec.ts';
import { showPath } from '../lib/util.ts';
import { HARNESS_ROOT, commitAll, gitInit, sh, tmp, write } from './helpers.ts';

const cli = (args: string[], cwd: string) =>
  runSync(process.execPath, [path.join(HARNESS_ROOT, 'scripts/harness.ts'), ...args], { cwd });

/** 템플릿(이 리포) HEAD의 파일 목록 */
const HEAD_FILES = sh('git', ['ls-tree', '-r', '-z', 'HEAD'], HARNESS_ROOT)
  .split('\0')
  .filter(Boolean)
  .map((e) => {
    const tab = e.indexOf('\t');
    const [mode] = e.slice(0, tab).split(' ');
    return { mode, path: e.slice(tab + 1) };
  });

/** 템플릿 HEAD의 파일 내용(바이트) */
function blob(rel: string): Buffer {
  const r = spawnSync('git', ['cat-file', 'blob', `HEAD:${rel}`], {
    cwd: HARNESS_ROOT,
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
}
const headJson = (rel: string) => JSON.parse(blob(rel).toString('utf8'));

const pkg = (o: Record<string, unknown>) => JSON.stringify(o, null, 2) + '\n';

/** pnpm·Prettier·Vitest를 쓰는 ESM 프로젝트(문서·하네스 없음) */
const NODE_FILES: Record<string, string> = {
  'package.json': pkg({
    name: 'shop',
    type: 'module',
    scripts: { test: 'vitest run', build: 'vite build' },
    devDependencies: { prettier: '3.0.0', vitest: '3.0.0' },
  }),
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'src/a.ts': 'export const a = 1;\n',
  'src/a.test.ts': "import { test } from 'vitest';\ntest('a', () => {});\n",
  '.gitignore': 'dist/\n',
};

const without = (files: Record<string, string>, rel: string) =>
  Object.fromEntries(Object.entries(files).filter(([k]) => k !== rel));

/** 파일을 쓰고(prepare로 링크 등을 더 만들고) 모두 커밋한 대상 리포. 작업 트리가 깨끗하다 */
function target(files: Record<string, string> = NODE_FILES, prepare?: (root: string) => void) {
  const root = path.join(tmp('adopt-apply-'), 'shop');
  gitInit(root);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  prepare?.(root);
  commitAll(root);
  return root;
}

/** 대상이 그대로인지 견줄 값: `.git` 밖의 모든 항목(파일은 바이트, 링크는 가리키는 곳)과 `.git/index`·`.git/config`의 바이트 */
function state(root: string): string {
  const items: string[] = [];
  for (const d of readdirSync(root, { recursive: true, withFileTypes: true }) as Dirent[]) {
    const f = path.join(d.parentPath, d.name);
    const rel = path.relative(root, f).split(path.sep).join('/');
    if (rel === '.git' || rel.startsWith('.git/')) continue;
    const what = d.isSymbolicLink()
      ? `link:${readlinkSync(f)}`
      : d.isFile()
        ? readFileSync(f).toString('base64')
        : 'dir';
    items.push(`${rel} ${what}`);
  }
  for (const g of ['.git/index', '.git/config']) {
    const f = path.join(root, g);
    items.push(`${g} ${existsSync(f) ? readFileSync(f).toString('base64') : '(없음)'}`);
  }
  return items.sort().join('\n');
}

/** adopt를 이 프로세스에서 부르고 표준 출력·오류를 모은다 */
function run(tgt: string, opts: AdoptOptions = {}, tpl = HARNESS_ROOT) {
  let out = '';
  let err = '';
  const o = process.stdout.write;
  const e = process.stderr.write;
  process.stdout.write = ((x: string) => ((out += x), true)) as typeof process.stdout.write;
  process.stderr.write = ((x: string) => ((err += x), true)) as typeof process.stderr.write;
  try {
    const code = adopt(tpl, tgt, opts);
    return { code, out, err };
  } finally {
    process.stdout.write = o;
    process.stderr.write = e;
  }
}

/** dry-run과 적용이 모두 거절(종료 1)되고 대상(root, 기본은 tgt)이 그대로다. 마지막 표준 오류를 돌려준다 */
function refused(tgt: string, why: RegExp, o: { tpl?: string; root?: string } = {}): string {
  const root = o.root ?? tgt;
  const before = state(root);
  let err = '';
  for (const dryRun of [true, false]) {
    const r = run(tgt, { dryRun }, o.tpl);
    assert.equal(r.code, 1, `dryRun=${dryRun}: ${r.out}${r.err}`);
    assert.equal(r.out, '');
    assert.match(r.err, /^adopt: /);
    assert.match(r.err, why);
    assert.match(r.err, /^고치는 법: /m);
    assert.match(r.err, /^아무것도 쓰지 않았다\. 대상: /m);
    assert.equal(state(root), before, `dryRun=${dryRun}: 대상이 바뀌었다`);
    err = r.err;
  }
  return err;
}

/** git이 부르면 표식 파일을 만드는 셸 스크립트(대상 밖). cat이면 필터처럼 입력을 그대로 낸다 */
function marker(cat: boolean): { cmd: string; file: string } {
  const dir = tmp('adopt-marker-');
  const posix = (p: string) => p.split(path.sep).join('/');
  const file = path.join(dir, 'ran');
  const script = path.join(dir, 'mark.sh');
  writeFileSync(script, `#!/bin/sh\necho ran > '${posix(file)}'\n${cat ? 'cat\n' : ''}`);
  chmodSync(script, 0o755);
  return { cmd: posix(script), file };
}

let bumps = 0;
/** 추적 파일의 수정 시각만 바꾼다(내용은 같다). git status가 그 파일을 다시 읽게 한다 */
function touch(f: string): void {
  const t = new Date(Date.now() + 3_600_000 + ++bumps * 1000);
  utimesSync(f, t, t);
}

/** 심볼릭 링크를 만들 수 있는 환경인가(개발자 모드가 꺼진 Windows는 못 만든다, ADR-0005) */
function canSymlink(): boolean {
  const d = tmp('adopt-probe-');
  try {
    symlinkSync(path.join(d, 'none'), path.join(d, 'probe'));
    return true;
  } catch {
    return false;
  }
}

/** 역슬래시·`*`·`?`가 든 경로를 인덱스에 넣을 수 있는 환경인가(Windows의 git은 `Invalid path`로 거부한다) */
function canTrackOddPaths(): boolean {
  const d = tmp('adopt-probe-');
  gitInit(d);
  const sha = runSync('git', ['hash-object', '-w', '--stdin'], { cwd: d, input: '' }).stdout.trim();
  return ['x\\y/a', '*/b', 'q?/c'].every(
    (p) =>
      runSync('git', ['update-index', '--add', '--cacheinfo', `100644,${sha},${p}`], { cwd: d })
        .code === 0,
  );
}

test('분류표: 템플릿 HEAD의 모든 파일이 분류돼 있고, 복사·병합·생성 대상은 일반 파일이다', () => {
  assert.deepEqual(
    HEAD_FILES.filter((f) => classify(f.path) === null).map((f) => f.path),
    [],
    '분류되지 않은 템플릿 파일이 있다. scripts/adopt/manifest.ts에 분류를 더한다',
  );
  const kinds: Record<string, string | null> = {
    'scripts/harness.ts': 'copy',
    'scripts/ci/codex-probe.sh': 'copy',
    '.github/workflows/check.yml': 'copy',
    'docs/exec-plans/TEMPLATE-step.md': 'copy',
    'docs/SECURITY.md': 'copy',
    '.claude/skills/harness/SKILL.md': 'skip',
    // 템플릿 전용 스킬은 Codex용 사본도 복사하지 않는다. 다른 스킬의 사본은 복사한다(Issue #324)
    '.agents/skills/harness/SKILL.md': 'skip',
    '.agents/skills/web-verify/SKILL.md': 'copy',
    'scripts/test/adopt-skill.test.ts': 'skip',
    'scripts/test/adopt-detect.test.ts': 'copy',
    'docs/exec-plans/active/x/plan.md': 'skip',
    '.github/workflows/q10-trial.yml': 'skip',
    'README.md': 'skip',
    'package.json': 'skip',
    'harness.config.json': 'generate',
    'AGENTS.md': 'generate',
    '.github/CODEOWNERS': 'generate',
    '.gitignore': 'merge',
    '.prettierignore': 'merge',
    'src/x.ts': null,
  };
  for (const [p, k] of Object.entries(kinds)) assert.equal(classify(p), k, p);
  const odd = HEAD_FILES.filter(
    (f) => classify(f.path) !== 'skip' && f.mode !== '100644' && f.mode !== '100755',
  );
  assert.deepEqual(
    odd.map((f) => `${f.mode} ${f.path}`),
    [],
  );
});

test('적용: 하네스 파일을 HEAD의 바이트로 복사하고 설정·CODEOWNERS를 만들고 .gitignore·.prettierignore에 덧붙인다', () => {
  const root = target();
  const facts = detectProject(root);
  const r = run(root, { owner: 'maker-x', bot: 'bot-x' });
  assert.equal(r.code, 0, r.err);
  // 복사: 템플릿 HEAD의 copy 대상이 모두 생기고, 출력에 경로마다 한 줄
  const copies = HEAD_FILES.filter((f) => classify(f.path) === 'copy');
  assert.equal(r.out.split('\n').filter((l) => l.startsWith('- 복사: ')).length, copies.length);
  for (const f of copies) assert.ok(existsSync(path.join(root, f.path)), f.path);
  for (const rel of [
    'scripts/harness.ts',
    '.github/workflows/check.yml',
    'docs/SECURITY.md',
    'profiles/web/profile.json',
    'scripts/ci/codex-probe.sh',
  ])
    assert.deepEqual(readFileSync(path.join(root, rel)), blob(rel), rel);
  if (process.platform !== 'win32') {
    assert.ok(statSync(path.join(root, 'scripts/ci/codex-probe.sh')).mode & 0o100, '100755');
    assert.equal(statSync(path.join(root, 'scripts/harness.ts')).mode & 0o111, 0);
  }
  // 생성: adoptConfig의 결과 글, loadConfig 통과, CODEOWNERS는 그 설정에서 만든 글
  const web = headJson('profiles/web/profile.json') as WebProfile;
  const want = adoptConfig({
    template: headJson('harness.config.json'),
    web,
    facts,
    owner: 'maker-x',
    bot: 'bot-x',
  });
  assert.equal(
    readFileSync(path.join(root, 'harness.config.json'), 'utf8'),
    JSON.stringify(want, null, 2) + '\n',
  );
  const cfg = loadConfig(root);
  assert.equal(cfg.github.owner, 'maker-x');
  assert.equal(readFileSync(path.join(root, '.github/CODEOWNERS'), 'utf8'), codeownersText(cfg));
  // 병합: 원래 바이트로 시작하고 템플릿의 주석 아닌 줄이 한 번씩
  const gi = readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.ok(gi.startsWith('dist/\n'), gi);
  const giLines = gi.split('\n').map((l) => l.trim());
  const tplLines = blob('.gitignore')
    .toString('utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  for (const l of tplLines) assert.equal(giLines.filter((x) => x === l).length, 1, l);
  // .prettierignore: 대상에 없던 가장 바깥 폴더를 루트 기준으로 적는다. 원래 있던 소스는 계속 검사받는다
  const pi = readFileSync(path.join(root, '.prettierignore'), 'utf8').split('\n');
  for (const l of ['/scripts/', '/lab/', '/profiles/', '/docs/', '/harness.config.json'])
    assert.ok(pi.includes(l), `${l}: ${pi.join(' | ')}`);
  assert.ok(!pi.some((l) => l.startsWith('/src')), pi.join(' | '));
  for (const l of [
    '- 생성: harness.config.json',
    '- 생성: .github/CODEOWNERS',
    '- 병합: .gitignore',
    '- 병합: .prettierignore',
  ])
    assert.ok(r.out.split('\n').includes(l), l);
  // 문서 골격(step3, 내용은 adopt-docs.test.ts가 본다)
  for (const rel of ['AGENTS.md', 'CLAUDE.md', 'ARCHITECTURE.md', 'docs/index.md'])
    assert.ok(r.out.split('\n').includes(`- 생성: ${rel}`), rel);
  assert.equal(readFileSync(path.join(root, 'src/a.ts'), 'utf8'), NODE_FILES['src/a.ts']);
});

test('적용: 템플릿 리포의 작업 트리는 그대로고, prettier가 없으면 .prettierignore를 만들지 않는다', () => {
  const root = target({
    'package.json': pkg({ name: 'plain', type: 'module' }),
    'lib/a.js': 'export {};\n',
  });
  const status = () => sh('git', ['status', '--porcelain'], HARNESS_ROOT);
  const before = status();
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  assert.equal(status(), before);
  assert.equal(existsSync(path.join(root, '.prettierignore')), false);
  // .gitignore가 없던 대상에는 템플릿의 것을 그대로 만든다
  assert.deepEqual(readFileSync(path.join(root, '.gitignore')), blob('.gitignore'));
  assert.ok(existsSync(path.join(root, 'scripts/harness.ts')));
});

test('적용: 대상에 이미 있는 파일은 덮어쓰지 않고 건너뛴다. .prettierignore는 원래 있던 폴더 아래를 따로 적는다', () => {
  const security = '# 우리 보안 정책\n';
  const build = 'console.log("build");\n';
  const root = target({ ...NODE_FILES, 'docs/SECURITY.md': security, 'scripts/build.js': build });
  const r = run(root);
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(path.join(root, 'docs/SECURITY.md'), 'utf8'), security);
  assert.equal(readFileSync(path.join(root, 'scripts/build.js'), 'utf8'), build);
  assert.match(r.out, /^- 건너뜀\(이미 있음\): docs\/SECURITY\.md$/m);
  assert.ok(existsSync(path.join(root, 'scripts/harness.ts')));
  const pi = readFileSync(path.join(root, '.prettierignore'), 'utf8').split('\n');
  for (const l of [
    '/scripts/harness.ts',
    '/scripts/ci/',
    '/docs/harness/',
    '/docs/core-beliefs.md',
  ])
    assert.ok(pi.includes(l), `${l}: ${pi.join(' | ')}`);
  for (const l of ['/scripts/', '/docs/', '/docs/SECURITY.md']) assert.ok(!pi.includes(l), l);
});

test('병합: 원래 바이트를 앞에 두고 빠진 줄만 덧붙인다. 더할 줄이 없으면 할 일이 없다', () => {
  const op = (text: string) =>
    planAdoption(HARNESS_ROOT, target({ ...NODE_FILES, '.gitignore': text }), {}).ops.find(
      (o) => o.path === '.gitignore',
    );
  const added = op('dist/');
  assert.equal(added?.action, 'modify');
  assert.equal(added?.kind, 'merge');
  const s = added!.content!.toString('utf8');
  assert.ok(s.startsWith('dist/\n# 하네스(adopt)가 더한 줄\n'), s);
  assert.equal(op(blob('.gitignore').toString('utf8')), undefined);
});

test('dry-run: 대상을 바꾸지 않고 분석 결과와 파일별 할 일을 출력한다', () => {
  const root = target();
  const before = state(root);
  const r = run(root, { dryRun: true });
  assert.equal(r.code, 0, r.err);
  assert.equal(state(root), before);
  const head = sh('git', ['rev-parse', 'HEAD'], HARNESS_ROOT);
  assert.match(r.out, /^\[dry-run\] 파일을 쓰지 않는다\. 대상: /);
  assert.ok(r.out.includes(`템플릿 커밋: ${head.slice(0, 12)}`), r.out);
  for (const l of [
    '- 생성: harness.config.json',
    '- 복사: .github/workflows/check.yml',
    '- 병합: .gitignore',
  ])
    assert.ok(r.out.split('\n').includes(l), l);
  assert.match(r.out, /setup = pnpm install --frozen-lockfile/);
  assert.match(r.out, /dev = \(없음\)/);
  const ops = planAdoption(HARNESS_ROOT, root, { dryRun: true }).ops.map((o) => o.path);
  assert.deepEqual(ops, [...ops].sort());
});

test('dry-run은 인덱스를 다시 쓰지 않는다(수정 시각만 바뀐 추적 파일)', () => {
  const root = target();
  touch(path.join(root, 'src/a.ts'));
  const index = readFileSync(path.join(root, '.git/index'));
  assert.equal(run(root, { dryRun: true }).code, 0);
  assert.deepEqual(readFileSync(path.join(root, '.git/index')), index);
});

test('거절: 리포 설정의 core.fsmonitor가 프로그램이면 거절한다. 참·거짓 값(내장 데몬)은 이 검사로 거절하지 않는다', () => {
  const root = target();
  sh('git', ['config', 'core.fsmonitor', marker(false).cmd], root);
  refused(root, /core\.fsmonitor/);
  const builtin = target();
  sh('git', ['config', 'core.fsmonitor', 'true'], builtin);
  const r = run(builtin, { dryRun: true });
  assert.equal(r.code, 0, r.err);
});

test('fsmonitor 프로그램을 실행하지 않는다(대조: 보통의 git status는 실행한다)', (t) => {
  const m = marker(false);
  const root = target();
  sh('git', ['config', 'core.fsmonitor', m.cmd], root);
  runSync('git', ['status', '--porcelain'], { cwd: root });
  if (!existsSync(m.file))
    return t.skip('이 git은 core.fsmonitor 프로그램을 실행하지 않는다(대조)');
  unlinkSync(m.file);
  assert.equal(run(root, { dryRun: true }).code, 1);
  assert.equal(existsSync(m.file), false);
});

test('거절: 리포 설정의 필터·include는 거절하고 필터를 실행하지 않는다', () => {
  const m = marker(true);
  const root = target({ ...NODE_FILES, '.gitattributes': '* filter=x\n' });
  sh('git', ['config', 'filter.x.clean', m.cmd], root);
  touch(path.join(root, 'src/a.ts'));
  refused(root, /filter\.x\.clean/);
  assert.equal(existsSync(m.file), false);
  const inc = target();
  sh('git', ['config', 'include.path', 'extra.cfg'], inc);
  refused(inc, /include\.path/);
  const incIf = target();
  sh('git', ['config', 'includeIf.gitdir:/nowhere/.path', 'extra.cfg'], incIf);
  refused(incIf, /includeif\.gitdir:\/nowhere\/\.path/);
});

test('거절: extensions.worktreeConfig가 켜져 있으면 worktree별 설정의 필터도 본다. 꺼져 있으면 --worktree를 읽지 않는다', () => {
  const m = marker(true);
  const root = target({ ...NODE_FILES, '.gitattributes': '* filter=x\n' });
  sh('git', ['config', 'extensions.worktreeConfig', 'true'], root);
  sh('git', ['config', '--worktree', 'filter.x.clean', m.cmd], root);
  touch(path.join(root, 'src/a.ts'));
  refused(root, /filter\.x\.clean/);
  assert.equal(existsSync(m.file), false);
  // 대조: 꺼져 있고 worktree가 둘인 깨끗한 대상(그때 --worktree는 종료 128로 실패한다)
  const two = target();
  sh('git', ['worktree', 'add', '-q', path.join(path.dirname(two), 'wt2'), '-b', 'other'], two);
  const r = run(two, { dryRun: true });
  assert.equal(r.code, 0, r.err);
  // 켜져 있어도 config.worktree 파일이 없으면 git이 읽을 설정이 없다(그때도 --worktree는 128로 실패한다)
  const on = target();
  sh('git', ['config', 'extensions.worktreeConfig', 'true'], on);
  const r2 = run(on, { dryRun: true });
  assert.equal(r2.code, 0, r2.err);
});

/** 다른 임시 리포를 서브모듈로 넣고 커밋한 깨끗한 대상 */
function withSubmodule(): { root: string; sub: string } {
  const lib = path.join(tmp('adopt-sub-'), 'lib');
  gitInit(lib);
  write(lib, 'a.txt', 'a\n');
  commitAll(lib);
  const root = target();
  const posix = lib.split(path.sep).join('/');
  sh(
    'git',
    ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', posix, 'vendor/lib'],
    root,
  );
  commitAll(root, 'submodule');
  return { root, sub: path.join(root, 'vendor/lib') };
}

test('거절: 인덱스에 서브모듈이 있으면 거절한다', () => {
  refused(withSubmodule().root, /서브모듈/);
});

test('서브모듈 설정의 필터를 실행하지 않는다(대조: 보통의 git status는 실행한다)', (t) => {
  const m = marker(true);
  const { root, sub } = withSubmodule();
  sh('git', ['config', 'user.email', 'test@example.invalid'], sub);
  sh('git', ['config', 'user.name', 'test'], sub);
  sh('git', ['config', 'commit.gpgsign', 'false'], sub);
  write(sub, '.gitattributes', '* filter=x\n');
  commitAll(sub, 'attr');
  commitAll(root, 'bump');
  sh('git', ['config', 'filter.x.clean', m.cmd], sub);
  touch(path.join(sub, 'a.txt'));
  runSync('git', ['status', '--porcelain'], { cwd: root });
  if (!existsSync(m.file))
    return t.skip('이 git의 git status는 서브모듈 설정의 필터를 실행하지 않는다(대조)');
  unlinkSync(m.file);
  touch(path.join(sub, 'a.txt'));
  assert.equal(run(root, { dryRun: true }).code, 1);
  assert.equal(existsSync(m.file), false);
});

test('거절: 역슬래시·*·?가 든 경로를 추적하는 대상(이유의 경로는 showPath로 적는다)', (t) => {
  if (!canTrackOddPaths())
    return t.skip('그런 경로를 인덱스에 넣을 수 없는 환경(Windows의 git: Invalid path)');
  const cases: Record<string, string>[] = [
    { 'x\\y/a.test.ts': '' },
    { '*/cart.test.ts': '', 'e2e/smoke.test.ts': '' },
    { 'q?/b.test.ts': '' },
  ];
  for (const files of cases) {
    const err = refused(target({ ...NODE_FILES, ...files }), /역슬래시·\*·\?/);
    assert.ok(err.includes(showPath(Object.keys(files)[0])), err);
  }
});

test('거절 이유의 경로는 한 줄로 적는다(역슬래시와 줄바꿈이 든 경로)', (t) => {
  if (!canTrackOddPaths())
    return t.skip('그런 경로를 인덱스에 넣을 수 없는 환경(Windows의 git: Invalid path)');
  const odd = 'x\\y\n고치는 법: 가짜/a.test.ts';
  const err = refused(target({ ...NODE_FILES, [odd]: '' }), /역슬래시/);
  const why = err.split('\n').find((l) => l.startsWith('adopt: '));
  assert.ok(why?.includes(showPath(odd)), err);
  assert.equal(err.split('\n').filter((l) => l.startsWith('고치는 법:')).length, 1, err);
});

test('거절: 깨끗하지 않은 작업 트리, 하위 폴더, git 리포가 아닌 폴더, 없는 폴더, 이미 있는 하네스, 깨진 package.json', () => {
  const untracked = target();
  write(untracked, 'new.txt', 'x\n');
  refused(untracked, /깨끗하지 않다/);
  const modified = target();
  write(modified, 'src/a.ts', 'changed\n');
  refused(modified, /깨끗하지 않다/);
  const sub = target();
  refused(path.join(sub, 'src'), /최상위가 아니다/, { root: sub });
  const plain = tmp('adopt-plain-');
  write(plain, 'a.txt', 'a\n');
  // 임시 폴더의 상위가 git 리포인 PC에서도 같은 이유로 거절되게 상위를 찾지 않게 한다
  const ceiling = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = path.dirname(plain);
  try {
    const err = refused(plain, /git 리포가 아니다/);
    // 고치는 법이 첫 커밋에 비밀이 들어가지 않게 안내한다(Issue #305)
    assert.match(
      err,
      /^고치는 법: .*첫 커밋 전에 비밀\(\.env, wp-config\.php 등\)·로그·백업 파일을 \.gitignore에 적는다/m,
    );
  } finally {
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
  }
  const missing = path.join(tmp('adopt-missing-'), 'none');
  for (const dryRun of [true, false]) {
    const r = run(missing, { dryRun });
    assert.equal(r.code, 1);
    assert.match(r.err, /^adopt: 대상 폴더가 없거나 폴더가 아니다/);
  }
  assert.equal(existsSync(missing), false);
  refused(target({ ...NODE_FILES, 'scripts/harness.ts': '// 우리 것\n' }), /scripts\/harness\.ts/);
  refused(target({ ...NODE_FILES, 'harness.config.json': '{}\n' }), /harness\.config\.json/);
  refused(target({ ...NODE_FILES, 'package.json': '{' }), /package\.json/);
});

test('거절: 대상이 템플릿 리포 자신이거나, 그 안이거나, 그 다른 worktree다', () => {
  const status = () => sh('git', ['status', '--porcelain'], HARNESS_ROOT);
  const before = status();
  for (const dryRun of [true, false]) {
    const r = run(HARNESS_ROOT, { dryRun });
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /^adopt: .*템플릿/);
  }
  assert.equal(status(), before);
  // 하네스 파일이 없는 작은 템플릿 리포: 그 안에 든 다른 리포, 그 리포의 다른 worktree
  const tpl = path.join(tmp('adopt-tpl-'), 'tpl');
  gitInit(tpl);
  write(tpl, 'README.md', '# t\n');
  commitAll(tpl);
  const inner = path.join(tpl, 'inner');
  gitInit(inner);
  write(inner, 'a.txt', 'a\n');
  commitAll(inner);
  refused(inner, /템플릿/, { tpl });
  const wt = path.join(path.dirname(tpl), 'wt');
  sh('git', ['worktree', 'add', '-q', wt, '-b', 'other'], tpl);
  refused(wt, /공용 git 디렉터리/, { tpl });
});

test('거절: 하네스 스크립트가 CommonJS 범위에 들거나 가장 가까운 package.json을 읽을 수 없다', () => {
  refused(
    target({ ...NODE_FILES, 'package.json': pkg({ name: 'c', type: 'commonjs' }) }),
    /commonjs/,
  );
  const nested = refused(
    target({ ...NODE_FILES, 'scripts/package.json': pkg({ type: 'commonjs' }) }),
    /commonjs/,
  );
  assert.match(nested, /scripts\/package\.json/);
  const lab = refused(target({ ...NODE_FILES, 'lab/package.json': '[]\n' }), /JSON 객체/);
  assert.match(lab, /lab\/package\.json/);
});

test('거절: 쓸 경로나 그 상위 경로가 심볼릭 링크다(대상 안을 가리켜도)', (t) => {
  if (!canSymlink()) return t.skip('심볼릭 링크를 만들 수 없는 환경');
  const a = target(without(NODE_FILES, '.gitignore'), (r) =>
    symlinkSync('.git/config', path.join(r, '.gitignore')),
  );
  const config = readFileSync(path.join(a, '.git/config'));
  refused(a, /심볼릭 링크/);
  assert.deepEqual(readFileSync(path.join(a, '.git/config')), config);
  const b = target(NODE_FILES, (r) => {
    write(r, 'manual/x.md', '# x\n');
    symlinkSync(path.join(r, 'manual'), path.join(r, 'docs'), 'junction');
  });
  refused(b, /심볼릭 링크/);
  const away = tmp('adopt-away-');
  const c = target(NODE_FILES, (r) => symlinkSync(away, path.join(r, 'docs'), 'junction'));
  refused(c, /심볼릭 링크/);
  assert.deepEqual(readdirSync(away), []);
});

test('거절: 쓸 파일의 상위 경로가 파일이거나 놓일 자리가 폴더다', () => {
  refused(target({ ...NODE_FILES, scripts: '#!/bin/sh\n' }), /상위 경로\(scripts\)가 파일이다/);
  refused(
    target({ ...without(NODE_FILES, '.gitignore'), '.gitignore/keep.txt': '' }),
    /놓일 자리가 폴더이거나 일반 파일이 아니다: \.gitignore/,
  );
});

test('거절: 아직 없는 두 목적지가 대소문자만 다르다(PR #301 원장 F2)', () => {
  // 작은 템플릿: 설정·웹 프로파일·문서 골격의 원본과, 대소문자만 다른 두 파일(git 인덱스에는 둘 다 넣을 수 있다)
  const tpl = path.join(tmp('adopt-tpl-'), 'tpl');
  gitInit(tpl);
  for (const rel of [
    'harness.config.json',
    'profiles/web/profile.json',
    'profiles/web/templates/PRD.md',
    'profiles/web/templates/ADR.md',
    'AGENTS.md',
    'CLAUDE.md',
    'docs/exec-plans/tech-debt-tracker.md',
  ])
    write(tpl, rel, blob(rel).toString('utf8'));
  write(tpl, 'scripts/example.ts', 'export {};\n');
  commitAll(tpl);
  const id = sh('git', ['rev-parse', 'HEAD:scripts/example.ts'], tpl);
  sh('git', ['update-index', '--add', '--cacheinfo', `100644,${id},scripts/Example.ts`], tpl);
  sh('git', ['commit', '-q', '-m', 'both spellings'], tpl);
  const err = refused(target(), /같은 자리에 쓰인다/, { tpl });
  assert.ok(err.includes('scripts/Example.ts') && err.includes('scripts/example.ts'), err);
});

test('거절: 가장 가까운 package.json이 일반 파일이 아니다(폴더, PR #301 원장 F3)', () => {
  refused(
    target({ ...NODE_FILES, 'lab/package.json/keep.txt': '' }),
    /lab\/package\.json이 일반 파일이 아니다/,
  );
});

test('거절: 가장 가까운 package.json이 FIFO여도 멈추지 않는다(PR #301 원장 F3)', (t) => {
  const root = target({ ...NODE_FILES, '.gitignore': 'dist/\nscripts/package.json\n' });
  mkdirSync(path.join(root, 'scripts'));
  const fifo = path.join(root, 'scripts/package.json');
  // Windows의 Git Bash mkfifo는 성공으로 끝나도 FIFO를 만들지 않는다
  if (
    spawnSync('mkfifo', [fifo]).status !== 0 ||
    !lstatSync(fifo, { throwIfNoEntry: false })?.isFIFO()
  )
    return t.skip('FIFO를 만들 수 없는 환경');
  // 읽기가 멈추면 이 프로세스도 멈추므로 시간 제한이 있는 자식 프로세스로 부른다
  for (const extra of [['--dry-run'], []]) {
    const r = runSync(
      process.execPath,
      [path.join(HARNESS_ROOT, 'scripts/harness.ts'), 'adopt', '--repo', root, ...extra],
      { cwd: root, timeoutMs: 60_000 },
    );
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /scripts\/package\.json이 일반 파일이 아니다/);
  }
});

test('쓰는 중에 검사한 경로나 파일이 바뀌면 그 자리에서 멈추고 바뀐 곳에 쓰지 않는다(PR #301 원장 F1)', () => {
  // 고칠 .gitignore가 계획 뒤 다른 파일로 바뀌었다(같은 내용, 다른 정체)
  const a = target();
  const planA = planAdoption(HARNESS_ROOT, a, {});
  renameSync(path.join(a, '.gitignore'), path.join(a, 'old.gitignore'));
  writeFileSync(path.join(a, '.gitignore'), 'dist/\n');
  assert.throws(
    () => writePlan(planA),
    (e: unknown) =>
      e instanceof WriteStop && /^\.gitignore: 고칠 파일이 계획한 뒤 바뀌었다/.test(e.message),
  );
  assert.equal(readFileSync(path.join(a, '.gitignore'), 'utf8'), 'dist/\n');
  assert.equal(readFileSync(path.join(a, 'old.gitignore'), 'utf8'), 'dist/\n');
  // 만들 파일의 상위 폴더가 계획 뒤 대상 밖을 가리키는 링크(junction)가 됐다
  const b = target();
  const planB = planAdoption(HARNESS_ROOT, b, {});
  const away = tmp('adopt-away-');
  symlinkSync(away, path.join(b, 'scripts'), 'junction');
  assert.throws(
    () => writePlan(planB),
    (e: unknown) => e instanceof WriteStop && /^scripts\/.*심볼릭 링크/.test(e.message),
  );
  assert.deepEqual(readdirSync(away), []);
  // 고칠 .gitignore가 계획 뒤 대상 밖 파일을 가리키는 심볼릭 링크가 됐다
  if (!canSymlink()) return;
  const c = target();
  const planC = planAdoption(HARNESS_ROOT, c, {});
  const outside = path.join(tmp('adopt-away-'), 'victim');
  writeFileSync(outside, 'dist/\n');
  unlinkSync(path.join(c, '.gitignore'));
  symlinkSync(outside, path.join(c, '.gitignore'));
  assert.throws(() => writePlan(planC), WriteStop);
  assert.equal(readFileSync(outside, 'utf8'), 'dist/\n');
});

test('상위 폴더가 확인과 들어가기 사이에 대상 밖 링크로 바뀌어도 밖에 아무것도 만들지 않는다(PR #301 원장 F1)', () => {
  const root = target();
  const plan = planAdoption(HARNESS_ROOT, root, {});
  const away = tmp('adopt-away-');
  const real = process.chdir;
  let swapped = false;
  // writePlan이 막 만들고 lstat으로 확인한 scripts 폴더를, 그 안으로 들어가기 직전에 대상 밖 junction으로 바꾼다
  process.chdir = ((dir: string) => {
    if (dir === 'scripts' && !swapped) {
      swapped = true;
      rmdirSync(path.join(root, 'scripts'));
      symlinkSync(away, path.join(root, 'scripts'), 'junction');
    }
    real.call(process, dir);
  }) as typeof process.chdir;
  try {
    assert.throws(
      () => writePlan(plan),
      (e: unknown) =>
        e instanceof WriteStop && /상위 폴더\(scripts\)가 그 사이 바뀌었다/.test(e.message),
    );
  } finally {
    process.chdir = real;
  }
  assert.ok(swapped);
  assert.deepEqual(readdirSync(away), []);
});

test('확인한 상위 폴더가 들어가기 직전에 대상 밖으로 옮겨지고 그 자리에 링크가 놓여도 밖에 쓰지 않는다(PR #301 원장 F1 3라운드)', () => {
  const root = target();
  const plan = planAdoption(HARNESS_ROOT, root, {});
  const moved = path.join(tmp('adopt-away-'), 'moved');
  const real = process.chdir;
  let swapped = false;
  // 막 만들고 lstat으로 확인한 scripts 폴더를 그대로 대상 밖으로 옮기고, 원래 자리에 그 폴더를 가리키는 링크를 둔다(정체가 같다)
  process.chdir = ((dir: string) => {
    if (dir === 'scripts' && !swapped) {
      swapped = true;
      renameSync(path.join(root, 'scripts'), moved);
      symlinkSync(moved, path.join(root, 'scripts'), 'junction');
    }
    real.call(process, dir);
  }) as typeof process.chdir;
  try {
    assert.throws(
      () => writePlan(plan),
      (e: unknown) =>
        e instanceof WriteStop && /상위 폴더\(scripts\)가 그 사이 바뀌었다/.test(e.message),
    );
  } finally {
    process.chdir = real;
  }
  assert.ok(swapped);
  assert.deepEqual(readdirSync(moved), []);
});

test('병합 대상의 내용이 계획 뒤 같은 크기로 바뀌면 덧붙이지 않고 멈춘다(PR #301 원장 F4)', () => {
  const root = target({ ...NODE_FILES, '.gitignore': '#abc\n' });
  const plan = planAdoption(HARNESS_ROOT, root, {});
  writeFileSync(path.join(root, '.gitignore'), '.env\n');
  assert.throws(
    () => writePlan(plan),
    (e: unknown) => e instanceof WriteStop && /내용이 계획한 뒤 바뀌었다/.test(e.message),
  );
  assert.equal(readFileSync(path.join(root, '.gitignore'), 'utf8'), '.env\n');
});

test('거절: 고칠 .gitignore가 대상 밖 파일과 하드 링크로 이어져 있다', () => {
  const away = path.join(tmp('adopt-away-'), 'shared.gitignore');
  writeFileSync(away, 'dist/\n');
  const root = target(without(NODE_FILES, '.gitignore'), (r) =>
    linkSync(away, path.join(r, '.gitignore')),
  );
  refused(root, /하드 링크/);
  assert.equal(readFileSync(away, 'utf8'), 'dist/\n');
});

test('명령줄: adopt에는 --repo가 필요하고, --dry-run은 init·adopt에서만 받는다', () => {
  const cwd = tmp('adopt-cli-');
  const none = cli(['adopt'], cwd);
  assert.equal(none.code, 2);
  assert.match(none.stderr, /adopt에는 --repo <대상 폴더>가 필요하다/);
  const root = target();
  const before = state(root);
  const dry = cli(['adopt', '--repo', root, '--dry-run'], cwd);
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /^\[dry-run\] /);
  assert.equal(state(root), before);
  const start = cli(['start', '--dry-run'], cwd);
  assert.equal(start.code, 2);
  assert.match(start.stderr, /--dry-run은 init·adopt에서만 쓴다\(start은 받지 않는다\)/);
  const help = cli(['--help'], cwd);
  assert.match(
    help.stdout,
    /adopt --repo <대상 폴더> \[--owner <제작자 계정>\] \[--bot <봇 계정>\] \[--dry-run\]/,
  );
});
