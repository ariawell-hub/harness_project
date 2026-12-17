// adopt 적용(Issue #295): 템플릿 리포 HEAD의 하네스 파일을 기존 프로젝트(대상)에 복사·병합·생성한다.
// 대상을 모두 검사하고 할 일을 정한 뒤에만 쓴다. 대상의 git 상태(인덱스·설정·브랜치)는 바꾸지 않고,
// 대상의 git은 모두 targetGit으로 부른다(대상 설정이 정한 프로그램을 실행하지 않고 인덱스를 다시 쓰지 않는다).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type BigIntStats,
  type Stats,
} from 'node:fs';
import path from 'node:path';
import { fileKey, resolvesInside } from '../commands/init.ts';
import { CODEOWNERS_FILE, codeownersProblems, codeownersText } from '../gates/codeowners.ts';
import { docLintGate } from '../gates/doc-lint.ts';
import {
  CONFIG_FILE,
  ConfigError,
  STANDARD_COMMANDS,
  loadConfig,
  type CommandDef,
  type HarnessConfig,
} from '../lib/config.ts';
import { CHANGES_DIR } from '../lib/changes.ts';
import { git } from '../lib/git.ts';
import { formatProblem, log, matchesAny, showPath, type Problem } from '../lib/util.ts';
import { adoptConfig, type WebProfile } from './config.ts';
import { DetectError, detectProject, targetGit, type ProjectFacts } from './detect.ts';
import {
  AGENTS_HEADING,
  agentsMd,
  architectureMd,
  importsAgents,
  indexEntries,
  indexMd,
  indexSection,
  prepend,
  techDebtMd,
} from './docs.ts';
import { classify } from './manifest.ts';
import {
  SETUP_DOC,
  SETUP_TITLE,
  SKIPPED,
  checkLines,
  opLabel,
  renderCheck,
  renderSetupDoc,
  todoItems,
  todoLines,
  type CheckResult,
  type PostCheck,
} from './todo.ts';

export interface AdoptOptions {
  owner?: string;
  bot?: string;
  dryRun?: boolean;
}

export interface FileOp {
  /** 대상 리포 상대 */
  path: string;
  kind: 'copy' | 'merge' | 'generate';
  action: 'create' | 'modify' | 'skip-exists';
  /** create·modify일 때 쓸 내용 */
  content?: Buffer;
  /** 템플릿 모드 100755 */
  executable?: boolean;
  /**
   * modify일 때 계획하며 읽은 파일의 정체와 바이트. 쓰기 직전에 같은지 다시 본다.
   * content는 이 바이트로 시작하거나(덧붙이기) 이 바이트로 끝난다(앞에 붙이기, AGENTS.md·CLAUDE.md)
   */
  base?: { dev: bigint; ino: bigint; data: Buffer };
}

export interface Target {
  /** 대상의 실제 경로 */
  root: string;
  /** 대상의 git 디렉터리와 공용 git 디렉터리(실제 경로) */
  gitDirs: string[];
  /** 대상 루트 폴더의 정체(장치·아이노드 번호). 쓸 때 들어간 폴더가 그것인지 본다 */
  id: { dev: bigint; ino: bigint };
}

export interface AdoptPlan {
  templateSha: string;
  facts: ProjectFacts;
  config: Record<string, unknown>;
  /** 경로순 */
  ops: FileOp[];
  target: Target;
  /**
   * 이번에 만드는 하네스 파일을 대상에 원래 없던 가장 바깥 폴더로 묶은 루트 기준 경로(`/scripts/`, `/harness.config.json`).
   * `.prettierignore`에 더하는 줄이고, 사람 할 일에서 ESLint·테스트 러너·tsconfig가 뺄 경로다
   */
  harnessPaths: string[];
  /** 대상에 원래 `scripts/`가 있었다(보호 경로 `scripts/**` 아래에 프로젝트 스크립트가 든다) */
  hadScripts: boolean;
}

/** 적용하지 않는 이유와 고치는 법. 이것을 던지면 아무것도 쓰지 않은 것이다 */
export class AdoptRefusal extends Error {
  readonly how: string;
  constructor(why: string, how: string) {
    super(why);
    this.how = how;
  }
}

const GITIGNORE = '.gitignore';
const PRETTIERIGNORE = '.prettierignore';
const ADDED = '# 하네스(adopt)가 더한 줄';
/** git이 참·거짓으로 읽는 core.fsmonitor 값(내장 데몬을 켜고 끈다). 그 밖의 값은 실행할 프로그램이다 */
const BOOL_VALUES = new Set(['true', 'false', 'yes', 'no', 'on', 'off', '1', '0', '']);

const lstatOf = (p: string): Stats | null => {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
};

// 마지막 구간의 링크를 따라가지 않는 플래그와 FIFO를 열 때 기다리지 않는 플래그. Windows에는 없다
// (그곳에서는 연 뒤의 정체 확인이 링크로 바뀐 파일을 가린다)
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

/** 일반 파일을 열어 읽는다. 링크를 따라가지 않고 특수 파일에서 멈추지 않는다. 일반 파일이 아니거나 열 수 없으면 null */
function readRegular(p: string): { data: Buffer; st: BigIntStats } | null {
  let fd: number;
  try {
    fd = openSync(p, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch {
    return null;
  }
  try {
    const st = fstatSync(fd, { bigint: true });
    return st.isFile() ? { data: readFileSync(fd), st } : null;
  } finally {
    closeSync(fd);
  }
}

/**
 * 루트 기준 경로 가운데 대상 안의 일반 파일이 아닌 것(PR #302 원장 F1). 구간마다 lstat으로 보아 상위 경로나 파일 자체가
 * 링크(Windows의 junction 포함)이거나, 상위 경로가 폴더가 아니거나, 파일이 일반 파일이 아니면 고른다. 없는 파일은 고르지 않는다
 */
function notPlain(root: string, rels: string[]): string[] {
  return rels.filter((rel) => {
    let cur = root;
    const segs = rel.split('/');
    for (let i = 0; i < segs.length; i++) {
      cur = path.join(cur, segs[i]);
      const st = lstatOf(cur);
      if (!st) return false;
      if (st.isSymbolicLink() || !(i < segs.length - 1 ? st.isDirectory() : st.isFile()))
        return true;
    }
    return false;
  });
}

/** 실제 경로(Windows의 대소문자·짧은 이름까지 맞춘다). 경로를 견줄 때 쓴다 */
const canonical = (p: string) => realpathSync.native(p);

const firstLine = (s: string) => s.trim().split('\n')[0] || '(출력 없음)';

/**
 * 이 PC의 폴더 경로를 한 줄로 보여 준다. Windows는 역슬래시가 구분자이고 경로에 제어 문자가 올 수 없어 그대로 적는다.
 * 그 밖에서는 showPath로 적는다(역슬래시는 이름의 글자이고 줄바꿈이 올 수 있다)
 */
const where = (p: string) => (path.sep === '\\' ? p : showPath(p));

interface TemplateFile {
  path: string;
  kind: 'copy' | 'merge' | 'generate';
  executable: boolean;
  content: Buffer;
}

/** blob들의 내용을 `git cat-file --batch` 한 번으로 읽는다(파일마다 프로세스를 띄우지 않는다) */
function readBlobs(root: string, ids: string[]): Map<string, Buffer> {
  const r = spawnSync('git', ['cat-file', '--batch'], {
    cwd: root,
    input: ids.join('\n') + '\n',
    maxBuffer: 512 * 1024 * 1024,
    timeout: 120_000,
    windowsHide: true,
  });
  if (r.status !== 0)
    throw new Error(`git cat-file --batch 실패: ${String(r.stderr ?? r.error?.message ?? '')}`);
  const out = r.stdout;
  const blobs = new Map<string, Buffer>();
  let pos = 0;
  for (const id of ids) {
    const nl = out.indexOf(0x0a, pos);
    const header = out.toString('utf8', pos, nl);
    const m = /^([0-9a-f]+) blob (\d+)$/.exec(header);
    if (!m || m[1] !== id)
      throw new Error(`git cat-file --batch의 출력이 예상과 다르다: ${header}`);
    const start = nl + 1;
    blobs.set(id, out.subarray(start, start + Number(m[2])));
    pos = start + Number(m[2]) + 1;
  }
  return blobs;
}

/** 템플릿 리포 HEAD 트리에서 복사·병합·생성할 파일. 작업 트리는 읽지 않는다 */
function readTemplate(root: string): { sha: string; files: TemplateFile[] } {
  const sha = git(['rev-parse', '--verify', 'HEAD^{commit}'], root);
  const picked: { path: string; kind: TemplateFile['kind']; mode: string; id: string }[] = [];
  for (const e of git(['ls-tree', '-r', '-z', sha], root).split('\0').filter(Boolean)) {
    const tab = e.indexOf('\t');
    const [mode, , id] = e.slice(0, tab).split(' ');
    const rel = e.slice(tab + 1);
    const kind = classify(rel);
    if (kind === null)
      throw new AdoptRefusal(
        `템플릿 HEAD의 ${showPath(rel)}에 분류가 없다`,
        '템플릿의 scripts/adopt/manifest.ts에 그 파일의 분류를 더한다',
      );
    if (kind === 'skip') continue;
    if (mode !== '100644' && mode !== '100755')
      throw new AdoptRefusal(
        `템플릿 HEAD의 ${showPath(rel)}가 일반 파일이 아니다(모드 ${mode}: 심볼릭 링크나 서브모듈)`,
        '템플릿에서 그 파일을 일반 파일로 바꾸거나 scripts/adopt/manifest.ts에서 제외한다',
      );
    picked.push({ path: rel, kind, mode, id });
  }
  const blobs = readBlobs(root, [...new Set(picked.map((p) => p.id))]);
  return {
    sha,
    files: picked.map((p) => ({
      path: p.path,
      kind: p.kind,
      executable: p.mode === '100755',
      content: blobs.get(p.id)!,
    })),
  };
}

/** `git config <scope> --list -z`의 키와 값(값이 없는 키는 null). include는 따라가지 않는다 */
function configEntries(root: string, scope: '--local' | '--worktree'): [string, string | null][] {
  const r = targetGit(['config', scope, '--no-includes', '--list', '-z'], root);
  if (!r.ok)
    throw new AdoptRefusal(
      `대상의 리포 설정을 읽지 못했다(git config ${scope} --list): ${firstLine(r.stderr)}`,
      `대상에서 git config ${scope} --list가 되는지 확인한 뒤 다시 실행한다(읽지 못하면 설정을 확인할 수 없어 적용하지 않는다)`,
    );
  return r.stdout
    .split('\0')
    .filter(Boolean)
    .map((e) => {
      const nl = e.indexOf('\n');
      return nl < 0 ? [e, null] : [e.slice(0, nl), e.slice(nl + 1)];
    });
}

/**
 * 거절 5의 리포 설정 검사: git이 조회 중에 프로그램을 실행하게 하거나 다른 설정 파일을 끌어오는 키.
 * `--list`는 구역·변수 이름을 소문자로 낸다(하위 구역 이름은 그대로)
 */
function checkRepoConfig(root: string, gitDir: string): void {
  const entries = configEntries(root, '--local');
  const wt = entries.findLast(([k]) => k === 'extensions.worktreeconfig');
  const wtOn =
    wt !== undefined &&
    (wt[1] === null || !['false', 'no', 'off', '0', ''].includes(wt[1].toLowerCase()));
  // 켜져 있어도 config.worktree 파일이 없으면 git이 읽을 설정이 없다(그때 --worktree는 종료 128로 실패한다)
  if (wtOn && lstatOf(path.join(gitDir, 'config.worktree')))
    entries.push(...configEntries(root, '--worktree'));
  for (const [key, value] of entries) {
    const bad =
      /^filter\..*\.(clean|smudge|process)$/s.test(key) ||
      (key === 'core.fsmonitor' && value !== null && !BOOL_VALUES.has(value.toLowerCase())) ||
      key === 'include.path' ||
      /^includeif\..*\.path$/s.test(key);
    if (bad)
      throw new AdoptRefusal(
        `대상의 리포 설정에 git이 조회 중에 프로그램을 실행하거나 다른 설정 파일을 끌어오는 키가 있다: ${showPath(key)}`,
        '대상에서 그 설정을 확인하고 지운 뒤 다시 실행한다(adopt는 대상의 설정을 바꾸지 않는다)',
      );
  }
}

/** 거절 1~6: 대상 폴더와 리포를 검사한다. 템플릿을 읽기 전에 한다 */
function inspectTarget(templateRoot: string, targetRoot: string): Target {
  // 1
  let isDir = false;
  try {
    isDir = statSync(targetRoot).isDirectory();
  } catch {
    // 없다
  }
  if (!isDir)
    throw new AdoptRefusal(
      `대상 폴더가 없거나 폴더가 아니다: ${where(targetRoot)}`,
      '기존 프로젝트 리포의 최상위 폴더를 --repo로 가리킨다',
    );
  const root = realpathSync(targetRoot);
  // 2
  const info = targetGit(
    ['rev-parse', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'],
    root,
  );
  const [top, gitDir, commonDir] = info.stdout.split('\n');
  if (!info.ok || !commonDir)
    throw new AdoptRefusal(
      `대상이 git 리포가 아니다(작업 트리가 있는 리포가 아니다): ${firstLine(info.stderr)}`,
      '기존 프로젝트 리포의 최상위 폴더를 가리킨다. 리포가 아니면 먼저 git init을 하고, 첫 커밋 전에 비밀(.env, wp-config.php 등)·로그·백업 파일을 .gitignore에 적는다(커밋한 비밀은 나중에 지워도 이력에 남는다). 그 뒤 첫 커밋을 하고 다시 실행한다',
    );
  if (canonical(top) !== canonical(root))
    throw new AdoptRefusal(
      `대상이 git 리포의 최상위가 아니다(리포의 최상위: ${showPath(top)})`,
      '리포의 최상위 폴더를 --repo로 가리킨다',
    );
  // 3
  const tpl = canonical(templateRoot);
  const tgt = canonical(root);
  const within = (a: string, b: string) => a === b || a.startsWith(b + path.sep);
  if (within(tgt, tpl) || within(tpl, tgt))
    throw new AdoptRefusal(
      `대상이 템플릿 리포이거나 템플릿 리포와 경로가 겹친다(템플릿: ${where(tpl)})`,
      '템플릿 리포 밖에 있는 다른 프로젝트 리포를 가리킨다',
    );
  const tplCommon = canonical(
    path.resolve(templateRoot, git(['rev-parse', '--git-common-dir'], templateRoot)),
  );
  const common = path.resolve(root, commonDir);
  if (canonical(common) === tplCommon)
    throw new AdoptRefusal(
      '대상이 템플릿 리포의 다른 worktree다(공용 git 디렉터리가 같다)',
      '템플릿과 다른 프로젝트 리포를 가리킨다',
    );
  // 4
  for (const f of ['scripts/harness.ts', CONFIG_FILE])
    if (lstatOf(path.join(root, f)))
      throw new AdoptRefusal(
        `대상에 이미 ${f}가 있다`,
        '이미 하네스가 있는 리포의 갱신은 지원하지 않는다. 하네스가 없는 리포를 가리킨다',
      );
  // 5: 리포 설정, 서브모듈, 하네스의 경로 판정이 다룰 수 없는 경로(이 조회들은 6의 git status보다 먼저 한다)
  checkRepoConfig(root, gitDir);
  const staged = targetGit(['ls-files', '-s', '-z'], root);
  if (!staged.ok)
    throw new AdoptRefusal(
      `대상의 인덱스를 읽지 못했다: ${firstLine(staged.stderr)}`,
      '대상에서 git ls-files가 되는지 확인한 뒤 다시 실행한다',
    );
  const index = staged.stdout
    .split('\0')
    .filter(Boolean)
    .map((e) => {
      const tab = e.indexOf('\t');
      return { mode: e.slice(0, tab).split(' ')[0], path: e.slice(tab + 1) };
    });
  const gitlink = index.find((e) => e.mode === '160000');
  if (gitlink)
    throw new AdoptRefusal(
      `대상의 인덱스에 서브모듈이 있다: ${showPath(gitlink.path)}`,
      '서브모듈이 있는 리포는 지원하지 않는다(adopt 비범위)',
    );
  const odd = index.find((e) => /[\\*?]/.test(e.path));
  if (odd)
    throw new AdoptRefusal(
      `대상이 추적하는 경로에 역슬래시·*·?가 있다: ${showPath(odd.path)}`,
      '그 파일의 이름에서 그 글자를 뺀다(하네스의 경로 판정은 역슬래시를 경로 구분자로, *·?를 와일드카드로 읽어 그런 경로를 추적하는 리포는 지원하지 않는다)',
    );
  // 6
  const status = targetGit(['status', '--porcelain', '--untracked-files=normal'], root);
  if (!status.ok)
    throw new AdoptRefusal(
      `대상의 git status가 실패했다: ${firstLine(status.stderr)}`,
      '대상에서 git status가 되는지 확인한 뒤 다시 실행한다',
    );
  if (status.stdout.trim() !== '')
    throw new AdoptRefusal(
      '대상의 작업 트리가 깨끗하지 않다(커밋하지 않은 변경이나 추적하지 않는 파일이 있다)',
      '대상의 변경을 커밋하거나 치운 뒤 다시 실행한다(adopt는 대상의 git 상태를 바꾸지 않는다)',
    );
  const { dev, ino } = statSync(root, { bigint: true });
  return { root, gitDirs: [realpathSync(gitDir), realpathSync(common)], id: { dev, ino } };
}

const abs = (t: Target, rel: string) => path.join(t.root, ...rel.split('/'));

/**
 * 거절 8의 경로 검사(쓸 경로 하나): `.git` 구간, 경로와 대상 루트 아래 상위 경로의 심볼릭 링크(링크가 대상 안을 가리켜도),
 * 상위 경로의 파일, 놓일 자리의 폴더, 대상 밖·git 디렉터리 안의 실제 위치
 */
function checkWritePath(t: Target, rel: string): void {
  const segs = rel.split('/');
  const refuse = (why: string, how: string) => {
    throw new AdoptRefusal(`${why}: ${showPath(rel)}`, how);
  };
  if (segs.some((s) => s.toLowerCase() === '.git'))
    refuse('쓸 경로에 .git 구간이 있다', '템플릿의 분류표를 확인한다');
  let cur = t.root;
  for (let i = 0; i < segs.length; i++) {
    cur = path.join(cur, segs[i]);
    const st = lstatOf(cur);
    if (!st) break;
    const at = segs.slice(0, i + 1).join('/');
    if (st.isSymbolicLink())
      refuse(
        `쓸 경로나 그 상위 경로(${showPath(at)})가 심볼릭 링크다`,
        '링크를 따라 쓰지 않는다(바뀐 곳이 diff에 보이지 않는다). 그 링크를 일반 폴더·파일로 바꾸거나 치운 뒤 다시 실행한다',
      );
    if (i < segs.length - 1 && !st.isDirectory())
      refuse(`쓸 파일의 상위 경로(${showPath(at)})가 파일이다`, '그 파일을 옮긴 뒤 다시 실행한다');
    if (i === segs.length - 1 && !st.isFile())
      refuse(
        '쓸 파일이 놓일 자리가 폴더이거나 일반 파일이 아니다',
        '그 자리의 폴더·특수 파일을 옮긴 뒤 다시 실행한다',
      );
  }
  const p = abs(t, rel);
  if (!resolvesInside(t.root, p))
    refuse('쓸 경로의 실제 위치가 대상 밖이다', '대상 폴더 안의 링크·상위 경로를 확인한다');
  if (t.gitDirs.some((g) => resolvesInside(g, p)))
    refuse('쓸 경로의 실제 위치가 대상의 git 디렉터리 안이다', '대상 폴더의 구조를 확인한다');
}

const plainLines = (b: Buffer) =>
  b
    .toString('utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

/** 고칠 수 있는 대상 파일을 읽는다. 읽기 전에 경로를 검사한다(링크를 따라 읽고 쓰지 않는다). 없으면 null */
function readExisting(t: Target, rel: string): { data: Buffer; st: BigIntStats } | null {
  checkWritePath(t, rel);
  if (!lstatOf(abs(t, rel))) return null;
  const r = readRegular(abs(t, rel));
  if (!r)
    throw new AdoptRefusal(
      `고칠 파일을 일반 파일로 열지 못했다: ${showPath(rel)}`,
      '그 자리의 파일을 확인한 뒤 다시 실행한다',
    );
  return r;
}

/** 읽은 파일을 content로 바꾸는 할 일. content는 원래 바이트로 시작하거나 끝난다 */
const modifyOp = (
  rel: string,
  kind: FileOp['kind'],
  r: { data: Buffer; st: BigIntStats },
  content: Buffer,
): FileOp => ({
  path: rel,
  kind,
  action: 'modify',
  content,
  base: { dev: r.st.dev, ino: r.st.ino, data: r.data },
});

/**
 * 병합 대상 하나의 할 일. 없으면 create(fresh), 있으면 빠진 줄을 원래 바이트 뒤에 덧붙인 modify, 더할 줄이 없으면 null
 */
function mergeOp(t: Target, rel: string, lines: string[], fresh: Buffer): FileOp | null {
  const r = readExisting(t, rel);
  if (!r) return { path: rel, kind: 'merge', action: 'create', content: fresh };
  const orig = r.data;
  const have = new Set(
    orig
      .toString('utf8')
      .split('\n')
      .map((l) => l.trim()),
  );
  const add = [...new Set(lines)].filter((l) => !have.has(l));
  if (!add.length) return null;
  const sep = orig.length && orig[orig.length - 1] !== 0x0a ? '\n' : '';
  const tail = `${sep}${ADDED}\n${add.join('\n')}\n`;
  return modifyOp(rel, 'merge', r, Buffer.concat([orig, Buffer.from(tail)]));
}

/**
 * 문서 골격(step3)의 할 일: AGENTS.md·CLAUDE.md는 하네스 내용을 앞에 두고 원래 바이트를 뒤에 그대로 둔다.
 * ARCHITECTURE.md·기술 부채 표·문서 템플릿·사람 할 일 문서는 없을 때만 만든다(사람 할 일 문서의 내용은 계획 끝에 채운다)
 */
function docOps(
  t: Target,
  text: (rel: string) => string,
  facts: ProjectFacts,
  web: WebProfile,
  sha: string,
): FileOp[] {
  const ops: FileOp[] = [];
  const gen = (rel: string, content: string): FileOp => ({
    path: rel,
    kind: 'generate',
    action: 'create',
    content: Buffer.from(content),
  });
  const skip = (rel: string): FileOp => ({ path: rel, kind: 'generate', action: 'skip-exists' });
  const agents = agentsMd(text('AGENTS.md'), facts.name, sha);
  const a = readExisting(t, 'AGENTS.md');
  ops.push(
    a
      ? modifyOp('AGENTS.md', 'generate', a, prepend(agents, a.data, AGENTS_HEADING))
      : gen('AGENTS.md', agents),
  );
  const claude = text('CLAUDE.md');
  const c = readExisting(t, 'CLAUDE.md');
  ops.push(
    !c
      ? gen('CLAUDE.md', claude)
      : importsAgents(c.data)
        ? skip('CLAUDE.md')
        : modifyOp('CLAUDE.md', 'generate', c, prepend(claude, c.data)),
  );
  const once = (rel: string, content: () => string) =>
    ops.push(lstatOf(abs(t, rel)) ? skip(rel) : gen(rel, content()));
  once('ARCHITECTURE.md', () => architectureMd(facts, String(web.config.architecture ?? '')));
  once('docs/exec-plans/tech-debt-tracker.md', () =>
    techDebtMd(text('docs/exec-plans/tech-debt-tracker.md')),
  );
  once('docs/product/TEMPLATE.md', () => text('profiles/web/templates/PRD.md'));
  once('docs/decisions/TEMPLATE.md', () => text('profiles/web/templates/ADR.md'));
  once(SETUP_DOC, () => `# ${SETUP_TITLE}\n`);
  return ops;
}

/**
 * docs/index.md의 할 일: 이번에 만드는 docs/ 문서 가운데 색인 규칙(doc-lint 2)이 docs/index.md에 요구하는 것을 링크한다.
 * 없으면 만들고, 있으면 원래 바이트 뒤에 `## 하네스` 절을 덧붙인다(이미 링크한 문서는 빼고, 남는 줄이 없으면 null)
 */
function indexOp(t: Target, ops: FileOp[]): FileOp | null {
  const entries = indexEntries(
    ops
      .filter((o) => o.action === 'create' && o.path.startsWith('docs/'))
      .map((o) => ({ path: o.path, text: o.content!.toString('utf8') })),
  );
  const r = readExisting(t, 'docs/index.md');
  if (!r)
    return {
      path: 'docs/index.md',
      kind: 'generate',
      action: 'create',
      content: Buffer.from(indexMd(entries)),
    };
  const sec = indexSection(r.data.toString('utf8'), entries);
  if (!sec) return null;
  const sep = r.data.length && r.data[r.data.length - 1] !== 0x0a ? '\n' : '';
  return modifyOp(
    'docs/index.md',
    'generate',
    r,
    Buffer.concat([r.data, Buffer.from(`${sep}\n${sec}`)]),
  );
}

/**
 * `.prettierignore`에 더할 줄: 이번에 만드는 copy·generate 파일을 대상에 원래 없던 가장 바깥 폴더로 묶는다.
 * 루트 기준(`/`로 시작)으로 적는다. 앞에 `/`가 없는 한 구간 패턴(`scripts/`)은 어느 깊이의 같은 이름 폴더에도 맞아
 * 대상의 `src/scripts/` 같은 원래 파일까지 검사에서 빠진다
 */
function prettierLines(t: Target, ops: FileOp[]): string[] {
  const exists = new Map<string, boolean>();
  const has = (dir: string) => {
    if (!exists.has(dir)) exists.set(dir, lstatOf(abs(t, dir)) !== null);
    return exists.get(dir)!;
  };
  const out: string[] = [];
  for (const o of ops) {
    if (o.action !== 'create' || o.kind === 'merge') continue;
    const segs = o.path.split('/');
    let line = `/${o.path}`;
    for (let i = 1; i < segs.length; i++) {
      const dir = segs.slice(0, i).join('/');
      if (!has(dir)) {
        line = `/${dir}/`;
        break;
      }
    }
    out.push(line);
  }
  return [...new Set(out)];
}

/** 거절 9: 만들 `.ts`·`.js` 파일마다 가장 가까운 package.json이 CommonJS 범위가 아니고 JSON 객체로 읽혀야 한다 */
function checkPackageScope(t: Target, ops: FileOp[]): void {
  const seen = new Set<string>();
  for (const o of ops) {
    if (o.action !== 'create' || !/\.(ts|js)$/.test(o.path)) continue;
    for (let dir = path.posix.dirname(o.path); ; dir = path.posix.dirname(dir)) {
      const pj = dir === '.' ? 'package.json' : `${dir}/package.json`;
      const st = lstatOf(abs(t, pj));
      if (st) {
        if (seen.has(pj)) break;
        seen.add(pj);
        // 링크·FIFO 같은 특수 파일은 읽지 않는다(FIFO를 읽으면 명령이 끝나지 않는다, PR #301 원장 F3)
        const r = st.isFile() ? readRegular(abs(t, pj)) : null;
        if (!r)
          throw new AdoptRefusal(
            `${showPath(pj)}이 일반 파일이 아니다(심볼릭 링크·폴더·특수 파일)`,
            `${showPath(pj)}을 일반 파일로 바꾸거나 치운 뒤 다시 실행한다(adopt는 package.json을 고치지 않는다)`,
          );
        let v: unknown;
        try {
          v = JSON.parse(r.data.toString('utf8'));
        } catch {
          v = null;
        }
        if (typeof v !== 'object' || v === null || Array.isArray(v))
          throw new AdoptRefusal(
            `${showPath(pj)}을 JSON 객체로 읽지 못했다(그 아래에 둘 하네스 스크립트를 Node가 실행하지 못한다)`,
            `${showPath(pj)}을 고친 뒤 다시 실행한다(adopt는 package.json을 고치지 않는다)`,
          );
        if ((v as Record<string, unknown>).type === 'commonjs')
          throw new AdoptRefusal(
            `${showPath(pj)}의 type이 commonjs다(그 아래에 둘 하네스 스크립트는 ESM이라 실행되지 않고 L1 훅이 아무것도 막지 못한다)`,
            `${showPath(pj)}의 type을 지우거나 module로 바꾼 뒤 다시 실행한다(adopt는 package.json을 고치지 않는다)`,
          );
        break;
      }
      if (dir === '.') break;
    }
  }
}

/** 검사하고 할 일을 정한다. 아무것도 쓰지 않는다. 거절이면 AdoptRefusal을 던진다 */
export function planAdoption(
  templateRoot: string,
  targetRoot: string,
  opts: AdoptOptions,
): AdoptPlan {
  const t = inspectTarget(templateRoot, targetRoot);
  // 7
  let facts: ProjectFacts;
  try {
    facts = detectProject(t.root);
  } catch (e) {
    if (e instanceof DetectError)
      throw new AdoptRefusal(
        `대상을 분석하지 못했다: ${e.message}`,
        '그 문제를 고친 뒤 다시 실행한다',
      );
    throw e;
  }
  const tpl = readTemplate(templateRoot);
  const text = (rel: string) => {
    const f = tpl.files.find((x) => x.path === rel);
    if (!f)
      throw new AdoptRefusal(
        `템플릿 HEAD에 ${rel}이 없다`,
        '하네스 템플릿 리포에서 실행하는지 확인한다',
      );
    return f.content.toString('utf8');
  };
  const json = (rel: string) => JSON.parse(text(rel));
  const web = json('profiles/web/profile.json') as WebProfile;
  const config = adoptConfig({
    template: json(CONFIG_FILE),
    web,
    facts,
    owner: opts.owner,
    bot: opts.bot,
  });
  const ops: FileOp[] = [];
  for (const f of tpl.files) {
    if (f.kind === 'copy') {
      ops.push(
        lstatOf(abs(t, f.path))
          ? { path: f.path, kind: 'copy', action: 'skip-exists' }
          : {
              path: f.path,
              kind: 'copy',
              action: 'create',
              content: f.content,
              ...(f.executable ? { executable: true } : {}),
            },
      );
    } else if (f.path === GITIGNORE) {
      const op = mergeOp(t, GITIGNORE, plainLines(f.content), f.content);
      if (op) ops.push(op);
    } else if (f.path === CONFIG_FILE) {
      const content = Buffer.from(JSON.stringify(config, null, 2) + '\n');
      ops.push({ path: CONFIG_FILE, kind: 'generate', action: 'create', content });
    } else if (f.path === CODEOWNERS_FILE) {
      const text = codeownersText(config as unknown as HarnessConfig);
      ops.push(
        lstatOf(abs(t, CODEOWNERS_FILE))
          ? { path: CODEOWNERS_FILE, kind: 'generate', action: 'skip-exists' }
          : {
              path: CODEOWNERS_FILE,
              kind: 'generate',
              action: 'create',
              content: Buffer.from(text),
            },
      );
    }
    // .prettierignore와 문서 골격(AGENTS.md·CLAUDE.md·ARCHITECTURE.md·docs/index.md·기술 부채 표)은 아래에서 정한다
  }
  ops.push(...docOps(t, text, facts, web, tpl.sha));
  const index = indexOp(t, ops);
  if (index) ops.push(index);
  const harnessPaths = prettierLines(t, ops);
  if (facts.node?.deps.includes('prettier') && harnessPaths.length) {
    const op = mergeOp(
      t,
      PRETTIERIGNORE,
      harnessPaths,
      Buffer.from(harnessPaths.join('\n') + '\n'),
    );
    if (op) ops.push(op);
  }
  ops.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  // 8
  const writes = ops.filter((o) => o.action !== 'skip-exists');
  for (const o of writes) checkWritePath(t, o.path);
  // 아직 없는 경로는 fileKey가 원래 철자를 붙이므로 소문자로 견준다. 대소문자를 가리지 않는 파일 시스템에서
  // 같은 파일이 되는 두 새 경로도 쓰기 전에 거절한다(PR #301 원장 F2)
  const keys = new Map<string, string>();
  for (const o of writes) {
    const k = fileKey(abs(t, o.path)).toLowerCase();
    const prev = keys.get(k);
    if (prev !== undefined)
      throw new AdoptRefusal(
        `두 파일이 같은 자리에 쓰인다(대소문자만 다르거나 같은 파일을 가리킨다): ${showPath(prev)}, ${showPath(o.path)}`,
        '템플릿의 파일 이름과 대상 폴더 이름의 대소문자를 확인한다',
      );
    keys.set(k, o.path);
  }
  for (const o of writes)
    if (o.action === 'modify' && lstatSync(abs(t, o.path)).nlink > 1)
      throw new AdoptRefusal(
        `고칠 파일이 다른 이름과 이어져 있다(하드 링크): ${showPath(o.path)}`,
        '그 자리에 쓰면 다른 이름으로 보이는 파일도 바뀐다. 링크를 끊은 일반 파일로 바꾼 뒤 다시 실행한다',
      );
  // 9
  checkPackageScope(t, ops);
  const plan: AdoptPlan = {
    templateSha: tpl.sha,
    facts,
    config,
    ops,
    target: t,
    harnessPaths,
    hadScripts: lstatOf(abs(t, 'scripts')) !== null,
  };
  // 사람 할 일 문서는 다른 할 일이 모두 정해진 뒤에 채운다(병합·건너뛴 파일 목록이 들어간다)
  const setup = ops.find((o) => o.path === SETUP_DOC && o.action === 'create');
  if (setup)
    setup.content = Buffer.from(
      renderSetupDoc(plan, todoItems(plan), new Date().toLocaleDateString('sv-SE')),
    );
  return plan;
}

/** 쓰는 중에 멈췄다(검사한 경로나 파일이 그 사이 바뀌었거나 쓰지 못했다). written은 그때까지 쓴 파일 수 */
export class WriteStop extends Error {
  readonly written: number;
  constructor(message: string, written: number) {
    super(message);
    this.written = written;
  }
}

type Id = { dev: bigint; ino: bigint };
const sameId = (a: Id, b: Id) => a.dev === b.dev && a.ino === b.ino;

/**
 * 현재 폴더가 확인한 폴더 체인(첫째가 대상 루트, 마지막이 현재 폴더) 그대로인지 본다(PR #301 원장 F1).
 * `.`은 링크가 아닌 폴더이고 정체가 마지막과 같아야 한다. Windows는 상대 경로를 현재 폴더의 경로 문자열로 풀므로
 * 그 자리가 링크인지를 본다. 들어간 뒤에는 그 폴더와 상위 폴더를 다른 프로세스가 옮기지 못한다(EBUSY·EPERM).
 * `..`을 하나씩 올라가며 정체가 체인과 같아야 한다. Linux 등은 현재 폴더가 폴더 자체에 묶여, 폴더가 대상 밖으로
 * 옮겨졌으면 `..`이 달라진다
 */
function inChain(ids: Id[]): boolean {
  const here = lstatSync('.', { bigint: true });
  if (!here.isDirectory() || !sameId(here, ids.at(-1)!)) return false;
  for (let k = 1; k < ids.length; k++)
    if (!sameId(statSync('../'.repeat(k), { bigint: true }), ids.at(-1 - k)!)) return false;
  return true;
}

/**
 * 대상 루트에서 상위 폴더로 한 구간씩 들어간다(없으면 만든다). 현재 폴더를 폴더 핸들처럼 쓴다(Node에는 openat이 없다).
 * 구간마다 lstat으로 링크가 아닌 폴더인지 보고, 들어간 뒤 현재 폴더가 확인한 체인 그대로일 때만 나아간다.
 * 그 사이 구간이 다른 폴더나 링크로 바뀌거나 대상 밖으로 옮겨지면 아무것도 만들기 전에 멈춘다(PR #301 원장 F1)
 */
function enterParent(t: Target, rel: string): Id[] {
  process.chdir(t.root);
  const ids: Id[] = [t.id];
  if (!inChain(ids)) throw new Error('대상 루트가 그 사이 바뀌었다(아무것도 쓰지 않았다)');
  for (const s of rel.split('/').slice(0, -1)) {
    // 한 구간 이름이라 현재 폴더(확인한 폴더) 안에만 만든다. 그 자리가 링크면 mkdir은 따라가지 않고 EEXIST다
    if (!lstatOf(s)) {
      try {
        mkdirSync(s);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    const st = lstatSync(s, { bigint: true });
    if (!st.isDirectory())
      throw new Error(
        `상위 경로(${showPath(s)})가 링크가 아닌 폴더가 아니다(아무것도 쓰지 않았다)`,
      );
    process.chdir(s);
    ids.push(st);
    if (!inChain(ids))
      throw new Error(
        `상위 폴더(${showPath(s)})가 그 사이 바뀌었다(다른 폴더·링크가 놓였거나 대상 밖으로 옮겨졌다. 아무것도 쓰지 않았다)`,
      );
  }
  return ids;
}

/** 현재 폴더 안의 그 이름이 계획 때 읽은 파일 그대로인지(정체·링크 수 1·바이트) 본다. 아니면 던진다. 그 파일의 권한을 돌려준다 */
function unchanged(name: string, b: NonNullable<FileOp['base']>): number {
  const fd = openSync(name, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  try {
    const st = fstatSync(fd, { bigint: true });
    if (!st.isFile() || !sameId(st, b) || st.nlink !== 1n)
      throw new Error('고칠 파일이 계획한 뒤 바뀌었다(정체·링크 수가 다르다. 쓰지 않았다)');
    if (!readFileSync(fd).equals(b.data))
      throw new Error(
        '고칠 파일의 내용이 계획한 뒤 바뀌었다(쓰지 않았다. 다시 실행해 새로 계획한다)',
      );
    return Number(st.mode & 0o777n);
  } finally {
    closeSync(fd);
  }
}

/**
 * 고칠 파일(현재 폴더 안의 이름 하나)을 새 내용으로 바꿔 넣는다(PR #302 원장 F3). 그 파일이 계획 때 그대로인지 본 뒤,
 * 같은 폴더의 새 파일에 새 내용 전체를 원래 권한으로 쓰고, 바꿔 넣기 직전에 그 파일이 여전히 계획 때 그대로(바이트까지)이고
 * 현재 폴더가 확인한 체인 그대로인지 다시 본다(쓰는 사이 같은 파일에 저장한 편집을 덮지 않는다, 원장 F5).
 * 원래 파일에는 쓰지 않아 쓰다 멈춰도 원래 바이트가 남는다(git이 무시하는 파일은 git으로 되돌릴 수 없다). 멈추면 만든 새 파일을 지운다
 */
function replaceFile(name: string, b: NonNullable<FileOp['base']>, c: Buffer, ids: Id[]): void {
  const mode = unchanged(name, b);
  const tmp = `.${name}.adopt-${randomBytes(6).toString('hex')}`;
  const out = openSync(
    tmp,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW,
    0o600,
  );
  try {
    try {
      writeFileSync(out, c);
      fchmodSync(out, mode);
      fsyncSync(out);
    } finally {
      closeSync(out);
    }
    unchanged(name, b);
    if (!inChain(ids))
      throw new Error('고칠 파일의 폴더가 쓰는 사이 바뀌었다(원래 파일은 그대로다)');
    renameSync(tmp, name);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // 지우지 못한 새 파일은 대상의 git status에 보인다. 원래 파일은 그대로다
    }
    throw e;
  }
}

/**
 * 할 일 하나를 쓴다(검사와 쓰기 사이에 경로가 바뀌는 경우, PR #301 원장 F1·F4). 경로를 다시 검사한 뒤,
 * 확인하며 들어간 상위 폴더 안에서 파일을 한 구간 이름으로만 연다.
 * 새 파일은 O_EXCL로 만든다. 고칠 파일은 replaceFile로 바꿔 넣는다
 */
function writeOp(t: Target, o: FileOp): void {
  checkWritePath(t, o.path);
  const name = o.path.split('/').at(-1)!;
  const back = process.cwd();
  try {
    const ids = enterParent(t, o.path);
    if (o.action === 'create') {
      const fd = openSync(
        name,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW,
      );
      try {
        writeFileSync(fd, o.content!);
        if (o.executable) fchmodSync(fd, 0o755);
      } finally {
        closeSync(fd);
      }
      return;
    }
    replaceFile(name, o.base!, o.content!, ids);
  } finally {
    process.chdir(back);
  }
}

/** 계획의 할 일을 차례로 쓴다. 쓴 파일 수를 돌려준다. 하나라도 못 쓰면 거기서 멈추고 WriteStop을 던진다 */
export function writePlan(plan: AdoptPlan): number {
  let n = 0;
  for (const o of plan.ops) {
    if (o.action === 'skip-exists') continue;
    try {
      writeOp(plan.target, o);
    } catch (e) {
      throw new WriteStop(`${showPath(o.path)}: ${(e as Error).message}`, n);
    }
    n++;
  }
  return n;
}

/** 분석 요약, 표준 명령, 계정, 파일 수, 할 일마다 한 줄 */
function describe(plan: AdoptPlan): string[] {
  const { facts: f, config: c, ops } = plan;
  const list = (xs: string[]) => (xs.length ? xs.map(showPath).join(', ') : '(없음)');
  const node = f.node
    ? `${f.node.pm}, lockfile ${f.node.lockfile ?? '(없음)'}`
    : '(Node 프로젝트가 아니다)';
  const cmds = c.commands as Record<string, CommandDef | null>;
  const gh = c.github as { owner: string; bot: string };
  const count = (name: string) => ops.filter((o) => opLabel(o) === name).length;
  return [
    `템플릿 커밋: ${plan.templateSha.slice(0, 12)}`,
    '분석:',
    `  스택: ${list(f.stacks)}`,
    `  패키지 관리자: ${node}`,
    `  소스 폴더: ${list(f.sourceDirs)}`,
    `  테스트 glob: ${f.testGlobs.length}개`,
    `  높은 위험 경로: ${list(f.highRiskGlobs)}`,
    `  서드파티로 보이는 폴더: ${list(f.thirdPartyDirs)}`,
    '표준 명령:',
    ...STANDARD_COMMANDS.map((n) => `  ${n} = ${cmds[n]?.run ?? '(없음)'}`),
    `계정: owner ${gh.owner}, bot ${gh.bot}`,
    `파일: 복사 ${count('복사')} · 생성 ${count('생성')} · 병합 ${count('병합')} · 건너뜀(이미 있음) ${count('건너뜀(이미 있음)')}`,
    ...ops.map((o) => `- ${opLabel(o)}: ${showPath(o.path)}`),
  ];
}

/**
 * doc-lint가 내용을 읽는 파일: 늘 읽는 AGENTS.md, 문서 목록(`*.md`), 확장자를 가리지 않는 변경 조각 폴더의 목록(PR #302 원장 F1).
 * 목록은 doc-lint와 같은 git 명령이고, 제외 설정(`docLint.exclude`)도 doc-lint처럼 두 목록에 적용한다(AGENTS.md는 늘 읽는다, Issue #305).
 * 목록을 읽지 못하면 doc-lint가 그 실패를 낸다
 */
function docLintReads(root: string, exclude: string[]): string[] {
  const list = (spec: string) => {
    const r = targetGit(
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', spec],
      root,
    );
    return r.ok ? r.stdout.split('\0').filter(Boolean) : [];
  };
  const docs = [...list('*.md'), ...list(CHANGES_DIR)].filter((f) => !matchesAny(f, exclude));
  return [...new Set(['AGENTS.md', ...docs])];
}

/**
 * 적용 뒤 점검(step3): 대상에서 설정·doc-lint·CODEOWNERS 검사를 함수로 부른다(대상의 명령은 실행하지 않는다).
 * - 검사가 읽을 파일이 대상 안의 일반 파일이 아니면 그 검사를 부르지 않고 건너뛴다(링크를 따라 대상 밖이나 FIFO를 읽지 않는다, PR #302 원장 F1)
 * - 검사마다 따로 예외를 잡아 그 검사의 예외로 모은다. 설정을 읽지 못하면 나머지 둘은 건너뛴다(원장 F8)
 * - doc-lint는 `check`와 같은 진입점(docLintGate)을 쓴다: 커밋이 없는 대상은 커밋 시각 검사만 건너뛰고, git 읽기 실패를 오류 한 건으로 낸다
 */
export function postCheck(root: string): PostCheck {
  const out: CheckResult[] = [];
  const found = (ps: Problem[]) => ps.map((p) => ({ label: p.rule, line: formatProblem(p) }));
  const run = (
    name: CheckResult['name'],
    reads: string[],
    f: () => { label: string; line: string }[],
  ) => {
    // 문서에는 건수만 적는다. 경로(대상의 파일 이름)는 출력에만 낸다(원장 F6)
    const bad = notPlain(root, reads);
    if (bad.length)
      return out.push({
        name,
        status: 'skipped',
        labels: [`대상 안의 일반 파일이 아닌 것 ${bad.length}개를 읽지 않았다`],
        lines: bad.map((p) => `읽지 않은 파일(링크이거나 일반 파일이 아니다): ${showPath(p)}`),
      });
    try {
      const xs = f();
      out.push({
        name,
        status: xs.length ? 'error' : 'pass',
        labels: xs.map((x) => x.label),
        lines: xs.map((x) => x.line),
      });
    } catch (e) {
      out.push({
        name,
        status: 'threw',
        labels: [e instanceof Error ? e.name : typeof e],
        lines: [e instanceof Error ? `${e.name}: ${e.message}` : String(e)],
      });
    }
  };
  const loaded: { cfg?: HarnessConfig } = {};
  run('config', [CONFIG_FILE], () => {
    try {
      loaded.cfg = loadConfig(root);
      return [];
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      return [{ label: e.name, line: e.message }];
    }
  });
  const cfg = loaded.cfg;
  const needsConfig = (
    name: CheckResult['name'],
    reads: (c: HarnessConfig) => string[],
    f: (c: HarnessConfig) => Problem[],
  ) => {
    if (!cfg) return out.push({ name, status: 'skipped', labels: [SKIPPED], lines: [] });
    run(name, reads(cfg), () => found(f(cfg)));
  };
  needsConfig(
    'doc-lint',
    (c) => docLintReads(root, c.docLint.exclude ?? []),
    (c) => docLintGate(root, c).errors,
  );
  needsConfig(
    'codeowners',
    () => [CODEOWNERS_FILE],
    (c) => codeownersProblems(root, c, { missingOk: true }),
  );
  return out;
}

/** 이번 실행이 만든 사람 할 일 문서 끝에 점검 결과를 덧붙인다. 만든 뒤 바뀌었으면 쓰지 않고 멈춘다 */
function appendSetup(t: Target, wrote: Buffer, tail: string): void {
  const r = readExisting(t, SETUP_DOC);
  if (!r || !r.data.equals(wrote))
    throw new Error('사람 할 일 문서가 쓴 뒤 바뀌었다(점검 결과를 덧붙이지 않았다)');
  writeOp(t, modifyOp(SETUP_DOC, 'generate', r, Buffer.concat([wrote, Buffer.from(`\n${tail}`)])));
}

const EXISTS = `${SETUP_DOC}가 이미 있어 바꾸지 않는다. 사람 할 일은 이 출력에만 있다`;

/** 명령 본체. 종료 코드를 돌려준다(0 성공·dry-run, 1 거절·쓰는 중에 멈춤). 적용 뒤 점검의 오류는 종료 코드를 바꾸지 않는다 */
export function adopt(templateRoot: string, targetRoot: string, opts: AdoptOptions): number {
  let plan: AdoptPlan;
  try {
    plan = planAdoption(templateRoot, targetRoot, opts);
  } catch (e) {
    if (!(e instanceof AdoptRefusal)) throw e;
    process.stderr.write(
      `adopt: ${e.message}\n고치는 법: ${e.how}\n아무것도 쓰지 않았다. 대상: ${where(targetRoot)}\n`,
    );
    return 1;
  }
  const dry = opts.dryRun === true;
  const setup = plan.ops.find((o) => o.path === SETUP_DOC);
  const fresh = setup?.action === 'create';
  const items = todoItems(plan);
  if (dry) log(`[dry-run] 파일을 쓰지 않는다. 대상: ${where(targetRoot)}`);
  for (const line of describe(plan)) log(line);
  if (dry) {
    for (const line of todoLines(items)) log(line);
    log(fresh ? `적용하면 ${SETUP_DOC}에 적는다` : EXISTS);
    return 0;
  }
  let n = 0;
  let checks: PostCheck;
  try {
    n = writePlan(plan);
    checks = postCheck(plan.target.root);
    if (fresh) {
      try {
        appendSetup(plan.target, setup!.content!, renderCheck(checks));
      } catch (e) {
        throw new WriteStop(`${showPath(SETUP_DOC)}: ${(e as Error).message}`, n);
      }
    }
  } catch (e) {
    if (!(e instanceof WriteStop)) throw e;
    process.stderr.write(
      `adopt: 쓰는 중에 멈췄다: ${e.message}\n` +
        '고치는 법: 대상 폴더를 바꾸는 다른 프로세스가 없는지, 쓸 권한이 있는지 확인한다. 이미 쓴 파일은 대상에서 git status로 확인해 치운 뒤 다시 실행한다\n' +
        `이미 쓴 파일: ${e.written}개(새로 만들던 파일은 일부만 쓴 채 남았을 수 있다. 고치던 파일은 원래대로다). 대상: ${where(targetRoot)}\n`,
    );
    return 1;
  }
  log(`파일 ${n}개를 썼다. 대상: ${where(targetRoot)}`);
  log(
    '대상의 git 상태(인덱스·브랜치·설정)는 바꾸지 않았다. 바뀐 파일을 검토하고 브랜치에 커밋한다.',
  );
  for (const line of todoLines(items)) log(line);
  log(
    fresh ? `사람 할 일: ${where(path.join(plan.target.root, ...SETUP_DOC.split('/')))}` : EXISTS,
  );
  log('적용 직후 점검:');
  for (const line of checkLines(checks)) log(`  ${line}`);
  return 0;
}
