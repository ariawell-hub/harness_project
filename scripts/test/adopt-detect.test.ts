// adopt 분석: 대상 프로젝트를 읽기만 하고 사실을 모은다(Issue #295, 계획 20261201-harness-adopt step0).
import assert from 'node:assert/strict';
import { readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DetectError, detectProject, targetGit } from '../adopt/detect.ts';
import { commitAll, gitInit, sh, tmp, write } from './helpers.ts';

/** 파일을 쓰고 모두 커밋한 임시 리포 */
function repo(files: Record<string, string>): string {
  const root = tmp('adopt-detect-');
  gitInit(root);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  commitAll(root);
  return root;
}

const pkg = (o: Record<string, unknown>) => JSON.stringify(o);

test('pnpm 프로젝트: 패키지 관리자, scripts, 의존성, 소스·테스트 위치, 도구 설정', () => {
  const root = repo({
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'package.json': pkg({
      name: 'shop-web',
      type: 'module',
      scripts: { test: 'vitest run', build: 'vite build' },
      dependencies: { react: '19.0.0' },
      devDependencies: { vitest: '3.0.0', prettier: '3.0.0', react: '19.0.0' },
    }),
    'src/a.ts': 'export {};\n',
    'src/a.test.ts': '',
    'src/ui/b.spec.tsx': '',
    'e2e/smoke.spec.ts': '',
    'docs/x.md': '# x\n',
    'eslint.config.js': 'export default [];\n',
    'tsconfig.json': '{}\n',
    'README.md': '# r\n',
  });
  const f = detectProject(root);
  assert.equal(f.name, 'shop-web');
  assert.deepEqual(f.stacks, ['node']);
  assert.deepEqual(f.node, {
    pm: 'pnpm',
    lockfile: 'pnpm-lock.yaml',
    yarnBerry: false,
    moduleType: 'module',
    scripts: { test: 'vitest run', build: 'vite build' },
    deps: ['prettier', 'react', 'vitest'],
  });
  assert.deepEqual(f.sourceDirs, ['src']);
  assert.deepEqual(f.testGlobs, ['src/**/*.spec.tsx', 'src/**/*.test.ts']);
  assert.deepEqual(f.toolConfigs, ['eslint.config.js', 'tsconfig.json']);
  assert.deepEqual(f.highRiskGlobs, []);
});

test('패키지 관리자: lockfile 차례, packageManager 필드, yarn berry, 추적하지 않는 lockfile', () => {
  const pmOf = (files: Record<string, string>) => {
    const f = detectProject(repo({ 'package.json': pkg({ name: 'x' }), ...files })).node;
    return f && { pm: f.pm, lockfile: f.lockfile, yarnBerry: f.yarnBerry };
  };
  assert.deepEqual(pmOf({ 'package-lock.json': '{}' }), {
    pm: 'npm',
    lockfile: 'package-lock.json',
    yarnBerry: false,
  });
  assert.deepEqual(pmOf({ 'yarn.lock': '' }), {
    pm: 'yarn',
    lockfile: 'yarn.lock',
    yarnBerry: false,
  });
  assert.deepEqual(pmOf({ 'yarn.lock': '', '.yarnrc.yml': 'nodeLinker: node-modules\n' }), {
    pm: 'yarn',
    lockfile: 'yarn.lock',
    yarnBerry: true,
  });
  assert.deepEqual(pmOf({ 'pnpm-lock.yaml': '', 'yarn.lock': '', 'package-lock.json': '{}' }), {
    pm: 'pnpm',
    lockfile: 'pnpm-lock.yaml',
    yarnBerry: false,
  });
  // lockfile이 없으면 packageManager 필드, 그것도 없으면 npm
  const byField = detectProject(repo({ 'package.json': pkg({ packageManager: 'pnpm@10.0.0' }) }));
  assert.equal(byField.node?.pm, 'pnpm');
  assert.equal(byField.node?.lockfile, null);
  const berry = detectProject(repo({ 'package.json': pkg({ packageManager: 'yarn@4.5.0' }) }));
  assert.deepEqual([berry.node?.pm, berry.node?.yarnBerry], ['yarn', true]);
  const none = detectProject(repo({ 'package.json': pkg({}) }));
  assert.deepEqual([none.node?.pm, none.node?.lockfile], ['npm', null]);
  // 커밋하지 않은 lockfile은 없는 것이다
  const root = repo({ 'package.json': pkg({ name: 'x' }) });
  write(root, 'pnpm-lock.yaml', '');
  assert.deepEqual(
    [detectProject(root).node?.pm, detectProject(root).node?.lockfile],
    ['npm', null],
  );
});

test('package.json의 type과 이름', () => {
  assert.equal(detectProject(repo({ 'package.json': pkg({ name: 'a' }) })).node?.moduleType, null);
  assert.equal(
    detectProject(repo({ 'package.json': pkg({ type: 'commonjs' }) })).node?.moduleType,
    'commonjs',
  );
  // name이 없으면 폴더 이름
  const root = repo({ 'package.json': pkg({}) });
  assert.equal(detectProject(root).name, root.split(/[\\/]/).pop());
});

test('Node가 아닌 프로젝트와 여러 스택', () => {
  const py = detectProject(
    repo({ 'pyproject.toml': '', 'app/main.py': '', 'app/test_main.py': '' }),
  );
  assert.deepEqual(py.stacks, ['python']);
  assert.equal(py.node, null);
  assert.deepEqual(py.sourceDirs, ['app']);
  assert.deepEqual(py.testGlobs, []);
  const multi = detectProject(
    repo({ 'go.mod': '', 'package.json': pkg({}), Gemfile: '', 'App.csproj': '' }),
  );
  assert.deepEqual(multi.stacks, ['node', 'go', 'dotnet', 'ruby']);
  // 이름이 확장자뿐인 루트 파일도 같다(PR #310 원장 F8)
  for (const f of ['.sln', '.csproj', 'App.sln'])
    assert.deepEqual(detectProject(repo({ [f]: '' })).stacks, ['dotnet'], f);
});

test('소스 폴더: 코드가 든 최상위 폴더만, 문서·테스트·숨은 폴더는 뺀다', () => {
  const f = detectProject(
    repo({
      'package.json': pkg({}),
      'src/a.ts': '',
      'packages/core/index.js': '',
      'scripts/build.mjs': '',
      'assets/logo.svg': '',
      'docs/gen.ts': '',
      'test/a.test.js': '',
      'tests/b.js': '',
      '__tests__/c.js': '',
      'e2e/d.spec.ts': '',
      '.storybook/main.ts': '',
      'index.js': '',
    }),
  );
  assert.deepEqual(f.sourceDirs, ['packages', 'scripts', 'src']);
  assert.deepEqual(f.testGlobs, ['test/**/*.test.js']);
});

test('테스트 glob: 루트 파일, 여러 확장자, e2e 제외', () => {
  const f = detectProject(
    repo({
      'package.json': pkg({}),
      'a.test.mjs': '',
      'lib/x.test.cts': '',
      'lib/y/z.spec.js': '',
      'e2e/login.spec.ts': '',
      'src/x.test.py': '',
    }),
  );
  assert.deepEqual(f.testGlobs, ['*.test.mjs', 'lib/**/*.spec.js', 'lib/**/*.test.cts']);
});

test('높은 위험 경로: 폴더 구간으로 찾고, 겹치지 않게, 대소문자 그대로', () => {
  const f = detectProject(
    repo({
      'src/server/auth/login.ts': '',
      'src/server/auth/oauth/google.ts': '',
      'db/migrations/001.sql': '',
      'prisma/schema.prisma': '',
      'src/Security/x.ts': '',
      'src/authors/list.ts': '',
      'auth.ts': '',
    }),
  );
  assert.deepEqual(f.highRiskGlobs, [
    'db/migrations/**',
    'prisma/**',
    'src/Security/**',
    'src/server/auth/**',
  ]);
});

test('WordPress: 코어·플러그인·테마 가운데 하나라도 추적하면 php와 wordpress다(Issue #305)', () => {
  for (const f of [
    'wp-includes/version.php',
    'wp-content/plugins/shop-kit/shop-kit.php',
    'wp-content/themes/mine/functions.php',
  ])
    assert.deepEqual(detectProject(repo({ [f]: '<?php\n' })).stacks, ['php', 'wordpress'], f);
  // 차례: dotnet 뒤, ruby 앞
  assert.deepEqual(
    detectProject(
      repo({ 'App.sln': '', Gemfile: '', 'composer.json': '{}', 'wp-includes/version.php': '' }),
    ).stacks,
    ['dotnet', 'php', 'wordpress', 'ruby'],
  );
  assert.deepEqual(detectProject(repo({ 'composer.json': '{}' })).stacks, ['php']);
  // 아닌 것: 하위 폴더의 같은 경로, 이름이 비슷한 파일·폴더, 업로드만 있는 폴더, 하위 폴더의 manifest
  for (const f of [
    'site/wp-includes/version.php',
    'wp-includes/version.php.bak',
    'wp-includes/load.php',
    'wp-content/uploads/a.php',
    'wp-content/plugins.php',
    'sub/composer.json',
    'sub/App.csproj',
  ])
    assert.deepEqual(detectProject(repo({ [f]: '' })).stacks, [], f);
});

test('서드파티로 보이는 폴더: vendor·node_modules와 WordPress의 코어·플러그인(Issue #305)', () => {
  const dirs = (...files: string[]) =>
    detectProject(repo(Object.fromEntries(files.map((f) => [f, ''])))).thirdPartyDirs;
  assert.deepEqual(dirs('src/a.ts'), []);
  // 첫 vendor·node_modules까지의 경로, 이름순, 겹치지 않게
  assert.deepEqual(
    dirs(
      'vendor/acme/vendor/x.php',
      'vendor/acme/node_modules/y.js',
      'packages/ui/node_modules/z/i.js',
      'lib/a/vendor/b/c/d.go',
      'lib/a/own.go',
    ),
    ['lib/a/vendor', 'packages/ui/node_modules', 'vendor'],
  );
  // 이름이 비슷한 폴더, 파일 이름, docs/ 아래는 아니다
  assert.deepEqual(
    dirs('vendors/a.php', 'src/Vendor/a.php', 'lib/vendor', 'my-vendor/a.php', 'docs/vendor/a.md'),
    [],
  );
  // WordPress가 아니면 이름이 같은 폴더도 아니다
  assert.deepEqual(dirs('wp-admin/a.php', 'wp-includes/load.php'), []);
  assert.deepEqual(
    dirs(
      'wp-includes/version.php',
      'wp-admin/index.php',
      'wp-content/plugins/shop-kit/vendor/acme/x.php',
      'wp-content/plugins.php',
      'wp-content/themes/mine/functions.php',
      'wp-content/themes/mine/vendor/acme/x.php',
      'wp-content/uploads/a.jpg',
    ),
    ['wp-admin', 'wp-content/plugins', 'wp-content/themes/mine/vendor', 'wp-includes'],
  );
  // 추적 파일이 있는 폴더만
  assert.deepEqual(dirs('wp-content/themes/mine/functions.php'), []);
});

test('높은 위험 경로: 서드파티로 보이는 폴더 아래의 것도 그대로 남는다(Issue #305)', () => {
  const f = detectProject(
    repo({
      'wp-includes/version.php': '',
      'wp-includes/Http/Auth/Basic.php': '',
      'wp-content/plugins/seo-kit/vendor/acme/migration/Run.php': '',
      'src/auth/login.php': '',
    }),
  );
  assert.deepEqual(f.highRiskGlobs, [
    'src/auth/**',
    'wp-content/plugins/seo-kit/vendor/acme/migration/**',
    'wp-includes/Http/Auth/**',
  ]);
});

test('추적하지 않는 파일은 보지 않는다', () => {
  const root = repo({ 'package.json': pkg({}), 'src/a.ts': '' });
  write(root, 'node_modules/pkg/index.js', '');
  write(root, 'lib/auth/x.ts', '');
  write(root, 'untracked.test.ts', '');
  write(root, 'vitest.config.ts', '');
  const f = detectProject(root);
  assert.deepEqual(f.sourceDirs, ['src']);
  assert.deepEqual(f.highRiskGlobs, []);
  assert.deepEqual(f.testGlobs, []);
  assert.deepEqual(f.toolConfigs, []);
});

test('도구 설정 파일: 루트의 정한 이름만', () => {
  const f = detectProject(
    repo({
      '.eslintrc.cjs': '',
      '.eslintrc': '',
      'prettier.config.mjs': '',
      '.prettierrc': '',
      '.prettierrc.json': '',
      'vitest.config.ts': '',
      'vitest.workspace.ts': '',
      'vite.config.ts': '',
      'jest.config.js': '',
      'tsconfig.json': '',
      'tsconfig.build.json': '',
      'playwright.config.ts': '',
      'biome.json': '',
      'apps/web/eslint.config.js': '',
      'webpack.config.js': '',
    }),
  );
  assert.deepEqual(f.toolConfigs, [
    '.eslintrc',
    '.eslintrc.cjs',
    '.prettierrc',
    '.prettierrc.json',
    'biome.json',
    'jest.config.js',
    'playwright.config.ts',
    'prettier.config.mjs',
    'tsconfig.build.json',
    'tsconfig.json',
    'vite.config.ts',
    'vitest.config.ts',
    'vitest.workspace.ts',
  ]);
});

test('원격: GitHub URL의 꼴들, 다른 호스트와 원격 없음은 null', () => {
  const remoteOf = (url: string | null) => {
    const root = repo({ 'a.txt': '' });
    if (url) sh('git', ['remote', 'add', 'origin', url], root);
    return detectProject(root).git.remote;
  };
  const want = { owner: 'acme', repo: 'shop' };
  assert.deepEqual(remoteOf('https://github.com/acme/shop.git'), want);
  assert.deepEqual(remoteOf('https://github.com/acme/shop'), want);
  assert.deepEqual(remoteOf('git@github.com:acme/shop.git'), want);
  assert.deepEqual(remoteOf('ssh://git@github.com/acme/shop'), want);
  assert.equal(remoteOf('https://gitlab.com/acme/shop.git'), null);
  assert.equal(remoteOf(null), null);
  // 쿼리·프래그먼트가 붙은 값은 정한 꼴이 아니다(원장 F15)
  assert.equal(remoteOf('https://github.com/acme/shop?view=summary'), null);
  assert.equal(remoteOf('https://github.com/acme/shop#readme'), null);
  assert.deepEqual(remoteOf('https://github.com/acme-co/my.repo_name-1.git'), {
    owner: 'acme-co',
    repo: 'my.repo_name-1',
  });
});

test('기본 브랜치: 원격이 없으면 현재 브랜치', () => {
  const root = repo({ 'a.txt': '' });
  assert.equal(detectProject(root).git.defaultBranch, 'main');
  sh('git', ['checkout', '-q', '-b', 'trunk'], root);
  assert.equal(detectProject(root).git.defaultBranch, 'trunk');
});

test('기본 브랜치: 로컬 브랜치 이름이 origin/<이름>과 겹쳐도 origin/HEAD를 따른다', () => {
  const root = repo({ 'a.txt': '' });
  sh('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], root);
  sh('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], root);
  sh('git', ['checkout', '-q', '-b', 'trunk'], root);
  assert.equal(detectProject(root).git.defaultBranch, 'main');
  // 이 이름의 로컬 브랜치가 있으면 git은 --short 출력을 remotes/origin/main으로 바꾼다(원장 F14)
  sh('git', ['branch', 'origin/main'], root);
  assert.equal(detectProject(root).git.defaultBranch, 'main');
});

test('package.json이 심볼릭 링크면 따라가지 않고 DetectError', (t) => {
  const outside = tmp('adopt-detect-outside-');
  writeFileSync(path.join(outside, 'p.json'), pkg({ name: 'leak', scripts: { test: 'x' } }));
  const root = repo({ 'a.txt': '' });
  try {
    symlinkSync(path.join(outside, 'p.json'), path.join(root, 'package.json'));
  } catch {
    return t.skip('심볼릭 링크를 만들 수 없는 환경');
  }
  commitAll(root);
  // 링크가 가리키는 파일은 추적 파일이 아니다(원장 F13)
  assert.throws(
    () => detectProject(root),
    (e: unknown) => {
      assert.ok(e instanceof DetectError);
      assert.match(e.message, /package\.json/);
      return true;
    },
  );
});

test('대상에 아무것도 쓰지 않는다', () => {
  const root = repo({ 'package.json': pkg({ name: 'x' }), 'src/a.ts': '' });
  const before = sh('git', ['status', '--porcelain', '--ignored'], root);
  const files = readdirSync(root).sort();
  detectProject(root);
  assert.equal(sh('git', ['status', '--porcelain', '--ignored'], root), before);
  assert.deepEqual(readdirSync(root).sort(), files);
});

test('targetGit: 대상 리포 설정의 fsmonitor를 명령줄 설정으로 끈다', () => {
  const root = repo({ 'a.txt': '' });
  sh('git', ['config', 'core.fsmonitor', 'node fsmonitor-hook.js'], root);
  const r = targetGit(['config', 'core.fsmonitor'], root);
  assert.equal(r.ok, true);
  assert.equal(r.stdout.trim(), 'false');
  assert.equal(targetGit(['no-such-command'], root).ok, false);
});

test('잘못된 package.json과 git 리포가 아닌 폴더는 DetectError', () => {
  assert.throws(() => detectProject(repo({ 'package.json': '[]' })), DetectError);
  assert.throws(() => detectProject(repo({ 'package.json': '{ "name": ' })), DetectError);
  assert.throws(() => detectProject(tmp('adopt-detect-norepo-')), DetectError);
});
