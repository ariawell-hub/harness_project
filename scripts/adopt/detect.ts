// adopt 분석(Issue #295): 기존 프로젝트를 읽기만 하고 사실을 모은다. 대상 폴더에 아무것도 쓰지 않는다.
// 파일 목록은 git이 추적하는 파일로만 얻는다(node_modules·빌드 산출물·.env를 보지 않고, 큰 리포에서도 시간이 정해진다).
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gitTry } from '../lib/git.ts';

export type PackageManager = 'pnpm' | 'npm' | 'yarn';
type Lockfile = 'pnpm-lock.yaml' | 'package-lock.json' | 'yarn.lock';

export interface NodeFacts {
  pm: PackageManager;
  /** 대상 루트의 lockfile 이름. 없으면 null */
  lockfile: Lockfile | null;
  /** Yarn 2 이상(.yarnrc.yml이 있거나 packageManager가 yarn@2 이상) */
  yarnBerry: boolean;
  /** package.json의 type. 없으면 null */
  moduleType: 'module' | 'commonjs' | null;
  scripts: Record<string, string>;
  /** dependencies·devDependencies의 패키지 이름, 이름순, 중복 없음 */
  deps: string[];
}

export interface ProjectFacts {
  /** package.json의 name, 없으면 폴더 이름 */
  name: string;
  /** 추적 파일의 경로로 감지한 스택(루트의 manifest, WordPress의 폴더). 차례: node, python, go, rust, java, dotnet, php, wordpress, ruby */
  stacks: string[];
  node: NodeFacts | null;
  /** 코드 파일이 든 최상위 폴더, 이름순 */
  sourceDirs: string[];
  /** 테스트 파일 glob, 이름순 */
  testGlobs: string[];
  /** 인증·보안·마이그레이션·데이터 폴더의 glob(`<폴더 경로>/**`), 이름순 */
  highRiskGlobs: string[];
  /**
   * 서드파티 코드로 보이는 폴더, 이름순: `vendor`·`node_modules`, WordPress의 코어와 플러그인(Issue #305).
   * 이름으로 어림한 것이라 위험 등급을 낮추는 데 쓰지 않는다
   */
  thirdPartyDirs: string[];
  /** 루트의 검사 도구 설정 파일 이름, 이름순 */
  toolConfigs: string[];
  git: {
    /** origin이 GitHub이면 소유자와 리포 이름 */
    remote: { owner: string; repo: string } | null;
    /** origin/HEAD가 가리키는 브랜치, 없으면 현재 브랜치 이름, 둘 다 없으면 null */
    defaultBranch: string | null;
  };
}

export class DetectError extends Error {}

/**
 * 대상 리포에서 git을 부른다: `git --no-optional-locks -c core.fsmonitor=false <args>`.
 * 조회 명령이 인덱스를 다시 쓰지 않게 하고, 대상의 리포 설정이 정한 fsmonitor 프로그램을 실행하지 않는다.
 */
export function targetGit(args: string[], root: string) {
  return gitTry(['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], root);
}

/** WordPress 대상의 표지: 코어의 버전 파일, 플러그인·테마 폴더의 파일 */
const WORDPRESS = /^wp-(includes\/version\.php$|content\/(plugins|themes)\/)/;

// 추적 파일 하나라도 맞으면 그 스택이다. manifest는 루트의 것만 본다(경로에 `/`가 없다)
const STACKS: [string, (f: string) => boolean][] = [
  ['node', (f) => f === 'package.json'],
  ['python', (f) => ['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile'].includes(f)],
  ['go', (f) => f === 'go.mod'],
  ['rust', (f) => f === 'Cargo.toml'],
  ['java', (f) => ['pom.xml', 'build.gradle', 'build.gradle.kts'].includes(f)],
  ['dotnet', (f) => /^[^/]+\.(csproj|sln)$/.test(f)],
  ['php', (f) => f === 'composer.json' || WORDPRESS.test(f)],
  ['wordpress', (f) => WORDPRESS.test(f)],
  ['ruby', (f) => f === 'Gemfile'],
];

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|astro|py|go|rs|java|kt|cs|php|rb|swift)$/;
const NOT_SOURCE = new Set(['docs', 'doc', 'test', 'tests', '__tests__', 'e2e', 'node_modules']);
const TEST_FILE = /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
const HIGH_RISK = new Set([
  'auth',
  'authentication',
  'authorization',
  'security',
  'migrations',
  'migration',
  'prisma',
  'drizzle',
  'seeds',
  'seed',
]);
const THIRD_PARTY = new Set(['vendor', 'node_modules']);
const WORDPRESS_THIRD_PARTY = ['wp-admin', 'wp-content/plugins', 'wp-includes'];
const TOOL_CONFIG =
  /^(eslint\.config\..+|\.eslintrc(\..+)?|prettier\.config\..+|\.prettierrc(\..+)?|vitest\.config\..+|vitest\.workspace\..+|vite\.config\..+|jest\.config\..+|tsconfig(\..+)?\.json|playwright\.config\..+|biome\.jsonc?)$/;
const LOCKFILES: Lockfile[] = ['pnpm-lock.yaml', 'yarn.lock', 'package-lock.json'];
const PM_OF: Record<Lockfile, PackageManager> = {
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'package-lock.json': 'npm',
};

const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();

function trackedFiles(root: string): string[] {
  // -z: 경로를 따옴표로 감싸거나 이스케이프하지 않는다(한글 파일 이름)
  const r = targetGit(['ls-files', '-z'], root);
  if (!r.ok) throw new DetectError(`git 리포가 아니다: ${root}`);
  return r.stdout.split('\0').filter(Boolean);
}

function readPackageJson(root: string): Record<string, unknown> {
  const file = path.join(root, 'package.json');
  let v: unknown;
  try {
    // 링크를 따라가면 추적하지 않는 파일이나 리포 밖 파일을 읽게 된다
    if (!lstatSync(file).isFile())
      throw new Error('일반 파일이 아니다(심볼릭 링크를 따라가지 않는다)');
    v = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new DetectError(`package.json을 읽지 못했다: ${(e as Error).message}`);
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    throw new DetectError('package.json이 JSON 객체가 아니다');
  return v as Record<string, unknown>;
}

const strRecord = (v: unknown): Record<string, string> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? Object.fromEntries(
        Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'),
      )
    : {};

function nodeFacts(pj: Record<string, unknown>, rootFiles: Set<string>): NodeFacts {
  const lockfile = LOCKFILES.find((f) => rootFiles.has(f)) ?? null;
  const field = typeof pj.packageManager === 'string' ? pj.packageManager : '';
  const byField = /^(pnpm|npm|yarn)@/.exec(field)?.[1] as PackageManager | undefined;
  const pm = lockfile ? PM_OF[lockfile] : (byField ?? 'npm');
  const yarnMajor = Number(/^yarn@(\d+)/.exec(field)?.[1] ?? 0);
  return {
    pm,
    lockfile,
    yarnBerry: pm === 'yarn' && (rootFiles.has('.yarnrc.yml') || yarnMajor >= 2),
    moduleType: pj.type === 'module' || pj.type === 'commonjs' ? pj.type : null,
    scripts: strRecord(pj.scripts),
    deps: sorted([
      ...Object.keys(strRecord(pj.dependencies)),
      ...Object.keys(strRecord(pj.devDependencies)),
    ]),
  };
}

/** 이름순. 이미 든 폴더 아래의 폴더는 뺀다 */
function outermost(dirs: Iterable<string>): string[] {
  const all = sorted(dirs);
  return all.filter((d) => !all.some((o) => d.startsWith(o + '/')));
}

function highRiskGlobs(files: string[]): string[] {
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split('/').slice(0, -1);
    const i = parts.findIndex((p) => HIGH_RISK.has(p.toLowerCase()));
    if (i >= 0) dirs.add(parts.slice(0, i + 1).join('/'));
  }
  return outermost(dirs).map((d) => `${d}/**`);
}

function thirdPartyDirs(files: string[], wordpress: boolean): string[] {
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split('/').slice(0, -1);
    const i = parts[0] === 'docs' ? -1 : parts.findIndex((p) => THIRD_PARTY.has(p));
    if (i >= 0) dirs.add(parts.slice(0, i + 1).join('/'));
    const wp = wordpress && WORDPRESS_THIRD_PARTY.find((d) => f.startsWith(d + '/'));
    if (wp) dirs.add(wp);
  }
  return outermost(dirs);
}

function testGlobs(files: string[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    const m = TEST_FILE.exec(f);
    if (!m) continue;
    const parts = f.split('/');
    const name = `*.${m[1]}.${m[2]}`;
    if (parts.length === 1) out.push(name);
    else if (parts[0] !== 'e2e') out.push(`${parts[0]}/**/${name}`);
  }
  return sorted(out);
}

function githubRemote(root: string): ProjectFacts['git']['remote'] {
  const r = targetGit(['remote', 'get-url', 'origin'], root);
  if (!r.ok) return null;
  // 계정·리포 이름에 쓸 수 있는 글자만 받는다(쿼리·프래그먼트가 붙은 값은 null)
  const m =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(
      r.stdout.trim(),
    );
  return m ? { owner: m[1], repo: m[2] } : null;
}

function defaultBranch(root: string): string | null {
  // --short는 같은 이름의 로컬 브랜치가 있으면 remotes/origin/…으로 바뀌므로 전체 ref에서 접두사를 뗀다
  const strip = (args: string[], prefix: string) => {
    const r = targetGit(['symbolic-ref', ...args], root);
    const ref = r.stdout.trim();
    return r.ok && ref.startsWith(prefix) && ref.length > prefix.length
      ? ref.slice(prefix.length)
      : null;
  };
  return (
    strip(['refs/remotes/origin/HEAD'], 'refs/remotes/origin/') ?? strip(['HEAD'], 'refs/heads/')
  );
}

export function detectProject(root: string): ProjectFacts {
  const files = trackedFiles(root);
  const rootFiles = new Set(files.filter((f) => !f.includes('/')));
  const stacks = STACKS.filter(([, is]) => files.some(is)).map(([s]) => s);
  const pj = rootFiles.has('package.json') ? readPackageJson(root) : null;
  const sourceDirs = sorted(
    files
      .filter((f) => f.includes('/') && CODE_EXT.test(f))
      .map((f) => f.split('/')[0])
      .filter((d) => !d.startsWith('.') && !NOT_SOURCE.has(d)),
  );
  return {
    name: typeof pj?.name === 'string' && pj.name ? pj.name : path.basename(path.resolve(root)),
    stacks,
    node: pj ? nodeFacts(pj, rootFiles) : null,
    sourceDirs,
    testGlobs: testGlobs(files),
    highRiskGlobs: highRiskGlobs(files),
    thirdPartyDirs: thirdPartyDirs(files, stacks.includes('wordpress')),
    toolConfigs: sorted([...rootFiles].filter((f) => TOOL_CONFIG.test(f))),
    git: { remote: githubRemote(root), defaultBranch: defaultBranch(root) },
  };
}
