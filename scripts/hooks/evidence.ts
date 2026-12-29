// 로컬 판정 방식(ci.reviewMode: local, ADR-0010)의 L1 규칙: 판정의 증거 댓글과 로컬 원장을 손으로 쓰는 명령을 막는다.
// 빠른 피드백이지 보장이 아니다(B9): 셸로 쓰는 모든 길을 알 수는 없다. 증거의 내용은 gates가 git으로 다시 확인한다.
import { readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Problem } from '../lib/util.ts';
import { commandName, type Dialect, type SimpleCommand } from './shell.ts';

const DOC = 'docs/decisions/ADR-0010-local-first-review.md, 설계서 R12';
/** 증거 댓글의 표식과 숨은 자료의 표식에 함께 있는 글(scripts/ci/local-review.ts) */
const MARK = 'harness-local-review';
/** 본문 파일을 읽는 상한. GitHub 댓글은 65,536자까지다 */
const MAX_BODY_BYTES = 1_000_000;

const evidence = (what: string, how: string): Problem => ({
  rule: 'R12 교차 검증',
  what,
  how,
  doc: DOC,
});
const written = (): Problem =>
  evidence(
    '로컬 판정의 증거 댓글을 직접 쓰거나 고치려 했다',
    `증거 댓글은 \`node scripts/harness.ts pr-ready\`가 로컬 원장으로 쓴다. 작업 worktree 안에서 그 명령을 써라. 증거가 아닌 댓글이면 본문에서 표식(${MARK})을 빼라`,
  );
const unread = (why: string): Problem =>
  evidence(
    `댓글의 본문을 읽지 못해 판정의 증거인지 알 수 없다(${why})`,
    '본문을 먼저 파일에 쓰고, 다음 호출에서 그 파일의 절대 경로를 넘겨라: `gh pr comment <번호> --body-file <절대 경로>`. 그 파일을 만들거나 지우는 명령은 다른 호출로 나눈다',
  );

// ---------- 인자 ----------

interface Args {
  /** 값을 받은 옵션: [이름, 값] */
  opts: [string, string][];
  /** 값이 없는 옵션 */
  flags: string[];
  rest: string[];
}

/** 명령 치환이 있던 자리(분석기가 남기는 꼴) */
const HOLE = '$(…)';

/**
 * `-x 값`, `-x값`, `-abx 값`, `--이름 값`, `--이름=값`을 읽는다. valued는 값을 받는 옵션의 이름이다. 값이 보이지 않으면
 * (PowerShell의 `(명령)`, `xargs`가 넣는 값) 셸이 넣는 값으로 본다
 */
export function readArgs(args: readonly string[], valued: readonly string[]): Args {
  const out: Args = { opts: [], flags: [], rest: [] };
  for (let i = 0; i < args.length; i++) {
    const x = args[i];
    if (x.startsWith('--') && x !== '--') {
      const eq = x.indexOf('=');
      if (eq > 0) out.opts.push([x.slice(0, eq), x.slice(eq + 1)]);
      else if (valued.includes(x)) out.opts.push([x, args[++i] ?? HOLE]);
      else out.flags.push(x);
    } else if (/^-[^-]/.test(x)) {
      for (let k = 1; k < x.length; k++) {
        const name = `-${x[k]}`;
        if (!valued.includes(name)) {
          out.flags.push(name);
          continue;
        }
        out.opts.push([name, x.slice(k + 1).replace(/^=/, '') || (args[++i] ?? HOLE)]);
        break;
      }
    } else if (x !== '--') out.rest.push(x);
  }
  return out;
}

/**
 * 셸이 바꿔 넣는 글이 있는가: 변수, 명령 치환(분석기는 `$(…)`, `` `…` ``, `<(…)`로 남긴다). 작은따옴표 안의 `$x`도 같은
 * 꼴이라 구별하지 못한다. 그때도 막는다
 */
const isOpaque = (s: string): boolean => /\$[\w{(@*#?!$-]|`…`|[<>]\(…\)/.test(s);
/** cmd가 바꿔 넣는 글: `%이름%`, `%1`, 지연 확장 `!이름!` */
const CMD_VAR = /%[^%\s]+%|%~?\w*\d|![^!\s]+!/;
/** PowerShell의 인자 펼치기: `@이름` */
const SPLAT = /^@[A-Za-z_][\w:]*$/;

/** 명령이 든 호출 */
export interface Call {
  /** 원문 */
  command: string;
  /** 그 안의 모든 명령 */
  commands: readonly SimpleCommand[];
  dialect: Dialect;
  cwd: string;
  home: string;
}

/** 그 셸이 읽는 글이 호출에 있는가 */
const speaks = (o: Call, dialect: Dialect, names: RegExp): boolean =>
  o.dialect === dialect || o.commands.some((c) => names.test(commandName(c.argv[0] ?? '')));
const isSplat = (s: string, o: Call): boolean =>
  SPLAT.test(s) && speaks(o, 'powershell', /^(pwsh|powershell)$/i);
/** 이 호출에서 셸이 바꿔 넣는 글인가 */
const isDynamic = (s: string, o: Call): boolean =>
  isOpaque(s) || (CMD_VAR.test(s) && speaks(o, 'cmd', /^cmd$/i));

// ---------- 파일을 쓸 수 있는 명령 ----------

/** 인자로 받은 파일을 읽기만 하는 명령(POSIX, PowerShell, cmd) */
const READERS = new Set(
  (
    'cat head tail less more nl grep egrep fgrep rg jq cut wc ls stat file diff cmp cksum md5sum sha1sum sha256sum ' +
    'sed find git ' +
    'test [ [[ echo printf gh ' +
    'get-content gc type select-string sls get-item gi get-childitem gci dir test-path get-filehash write-output write-host'
  ).split(' '),
);

/** 그 명령이 파일을 쓰게 하는 옵션 */
const WRITE_OPTIONS: Record<string, RegExp> = {
  sed: /^(-[a-zA-Z]*i|--i)/,
  find: /^-(delete|exec|ok|fprint|fls)/,
  git: /^--output/,
  less: /^(-[a-zA-Z]*[oO]|--log-file)/i,
  gh: /^(-O|--output)/,
};
/** 작업 트리의 파일을 바꾸지 않는 git 하위 명령 */
const GIT_READERS = new Set(
  (
    'add blame cat-file check-ignore commit diff fetch grep hash-object log ls-files ls-tree merge-base push ' +
    'rev-list rev-parse shortlog show status tag'
  ).split(' '),
);

function readsOnly(args: readonly string[]): boolean {
  const head = commandName(args[0]).toLowerCase();
  if (!READERS.has(head) || args.some((a) => WRITE_OPTIONS[head]?.test(a))) return false;
  if (head !== 'git') return true;
  const valued = ['-C', '-c', '--git-dir', '--work-tree', '--namespace'];
  return GIT_READERS.has(readArgs(args.slice(1), valued).rest[0] ?? '');
}

/** sed 프로그램 안에 그 이름이 있는가(`w 파일`, 치환의 w 플래그). w와 이름 사이에는 구분 글자가 없어도 된다 */
function inSedProgram(args: readonly string[], file: string): boolean {
  if (commandName(args[0] ?? '').toLowerCase() !== 'sed') return false;
  const a = readArgs(args.slice(1), ['-e', '--expression', '-f', '--file', '-l', '--line-length']);
  const programs = a.opts.map(([, v]) => v);
  if (!a.opts.some(([n]) => /^--?[ef]/.test(n))) programs.push(a.rest[0] ?? '');
  const base = file.split(/[\\/]/).pop()!.toLowerCase();
  return programs.some((p) => p.toLowerCase().includes(base));
}

/** curl이 읽는 자료의 옵션을 뺀 인자. 파일을 쓰는 옵션이 많아(`-o`, `--trace`, `--stderr`) 읽는 쪽을 적는다 */
function curlOthers(args: readonly string[]): string[] {
  const a = readArgs(args.slice(1), CURL_VALUED);
  const reads = /^(-[dFTKH]|--(data.*|json|form.*|upload-file|config|header))$/;
  return [...a.rest, ...a.opts.flatMap(([n, v]) => (reads.test(n) ? [] : [v]))];
}

/** 낱말 안의 파일 이름(경로의 끝, 따옴표·`=`·`@` 뒤). 이름 뒤에 글자가 이어지면(`<이름>.lock`) 다른 파일이다 */
const named = (file: string): RegExp =>
  new RegExp(
    `(?:^|[\\\\/'"\`=:,({\\s@])${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|['"\`,;:)\\]\\s*?[{}])`,
    'i',
  );

/** 리다이렉션 하나. 한 낱말에 여럿이 붙을 수 있다(`>a<b`) */
const REDIRECT = /(&>>?|>>|>\||>&|<>|>|<+)([^<>]*)/g;

/** 이 명령이 그 파일을 쓸 수 있는가: 쓰기 리다이렉션의 대상이거나, 읽기만 하는 명령이 아닌데 인자에 그 이름이 있다 */
function mayWrite(c: SimpleCommand, file: string, commands: readonly SimpleCommand[]): boolean {
  const args = c.args ?? c.argv;
  const name = named(file);
  // 같은 호출에서 그 이름을 담은 변수(`F=….json; mv x "$F"`)도 그 파일이다
  const vars = commands
    .flatMap((x) => Object.entries(x.assigns))
    .flatMap(([v, value]) => (name.test(value) ? [new RegExp(`\\$(${v}\\b|\\{${v}\\b)`)] : []));
  const hit = (w: string) => name.test(w) || vars.some((v) => v.test(w));
  // argv에서 셸이 넘기는 인자를 뺀 나머지가 리다이렉션이다(따옴표로 묶은 `>`는 인자다)
  let k = 0;
  const redirects = c.argv.flatMap((w) => {
    const rest = w.startsWith(args[k] ?? '\0') ? w.slice(args[k].length) : null;
    if (rest === null || !/^$|^&?[<>]/.test(rest)) return [w];
    k++;
    return rest ? [rest] : []; // 인자에 붙은 리다이렉션(`a>out`)
  });
  const redirected = redirects.some((w, i) =>
    [...w.matchAll(REDIRECT)].some(
      ([, op, to]) => op.includes('>') && hit(to || (redirects[i + 1] ?? '')),
    ),
  );
  const others = /^curl$/i.test(commandName(args[0] ?? '')) ? curlOthers(args) : args;
  return (
    redirected ||
    inSedProgram(args, file) ||
    (args.length > 0 && !readsOnly(args) && others.some(hit))
  );
}

// ---------- 로컬 원장 ----------

const LEDGER = 'review-ledger.json';
const ledgerProblem = (): Problem =>
  evidence(
    '로컬 원장(review-ledger.json)을 직접 고치려 했다',
    '원장은 `node scripts/harness.ts pre-review`만 쓴다. 지적을 닫으려면 코드를 고치고 다시 판정받아라. 읽을 때는 cat이나 jq를 써라. PR의 증거와 갈라져 지워야 하면 제작자에게 요청하라',
  );

/** 쓰려는 파일이 로컬 원장이면 막는다 */
export const ledgerFileRule = (abs: string): Problem | null =>
  named(LEDGER).test(abs) ? ledgerProblem() : null;

// ---------- 증거 댓글 ----------

/** 이슈 댓글을 쓰는 REST 경로: `issues/<N>/comments`, `issues/comments/<id>`. 번호가 변수여도 맞는다 */
const COMMENT_PATH = /(?:^|\/)issues\/.*comments/i;
/** 변수가 든 주소의 끝이 다른 자원의 이름으로 보이는가(`…/$N/labels`). 끝이 변수나 번호면 댓글일 수 있다 */
const OTHER_PATH = /\/(?!comments\b)[a-z][a-z-]*\/?(?:\?.*)?$/;

interface Post {
  /** comment: 댓글을 쓰는 주소다. unknown: 주소를 모른다(표식이 보일 때만 막는다) */
  to: 'comment' | 'unknown' | 'graphql';
  texts: string[];
  /** 본문을 담은 파일. 표준 입력은 `-` */
  files: string[];
  /** 본문을 정하는 다른 길이 있으면 그 이름(편집기, 설정 파일) */
  other?: string;
}

const GH_REPO = ['-R', '--repo'];

const PR_CREATE_VALUED = (
  '-a --assignee -B --base -b --body -F --body-file -H --head -l --label -m --milestone -p --project --recover ' +
  '-r --reviewer -T --template -t --title'
).split(' ');

/** `gh pr create`가 초안만 만드는가. 거짓 값(`--draft=false`, `-d=false`)이 하나라도 있으면 아니다(마지막 값이 이긴다) */
export function createsDraft(args: readonly string[]): boolean {
  const a = readArgs(args, [...GH_REPO, ...PR_CREATE_VALUED]);
  const values = a.opts.filter(([n]) => n === '--draft').map(([, v]) => /^(1|t|true)$/i.test(v));
  if (a.flags.includes('--draft') || a.flags.includes('-d')) values.push(!a.flags.includes('-='));
  return a.flags.includes('--help') || (values.length > 0 && values.every(Boolean));
}

/** `gh`의 하위 명령 두 낱말. 앞뒤의 `-R <리포>`는 건너뛴다 */
export const ghWords = (args: readonly string[]): string[] =>
  readArgs(args, GH_REPO).rest.slice(0, 2);

function ghPost(args: string[], o: Call): Post | null {
  // 펼친 인자에 본문이 있을 수 있다
  const splat = args.some((x) => isSplat(x, o)) ? '펼친 인자' : undefined;
  const [g1, g2] = ghWords(args);
  if ((g1 === 'pr' || g1 === 'issue') && g2 === 'comment') {
    const a = readArgs(args, [...GH_REPO, '-b', '--body', '-F', '--body-file']);
    const of = (...names: string[]) => a.opts.filter(([n]) => names.includes(n)).map(([, v]) => v);
    const texts = of('-b', '--body');
    const files = of('-F', '--body-file');
    const editor = a.flags.find((f) => ['-e', '--editor', '-w', '--web'].includes(f));
    // PowerShell의 `@args`, `xargs`가 붙이는 인자처럼 본문이 글에 없다
    const none =
      !texts.length && !files.length && !a.flags.some((f) => /^(-h|--help|--delete-last)$/.test(f));
    return {
      to: 'comment',
      texts,
      files,
      other: editor ?? splat ?? (none ? '본문이 없다' : undefined),
    };
  }
  if (g1 !== 'api') return null;
  const a = readArgs(
    args,
    (
      '-X --method -f --raw-field -F --field --input -H --header -q --jq -t --template --hostname --cache ' +
      '-p --preview'
    ).split(' '),
  );
  const post: Post = { to: 'unknown', texts: [], files: [], other: splat };
  let method = '';
  for (const [name, value] of a.opts) {
    const field = value.slice(value.indexOf('=') + 1);
    if (name === '-X' || name === '--method') method = value.toUpperCase();
    else if (name === '--input') post.files.push(value);
    else if (name === '-f' || name === '--raw-field') post.texts.push(field);
    else if (name === '-F' || name === '--field')
      (field.startsWith('@') ? post.files : post.texts).push(field.replace(/^@/, ''));
  }
  if (method === 'GET' || method === 'HEAD') return null;
  const endpoint = a.rest[1] ?? '';
  if (!post.texts.length && !post.files.length && !splat)
    // 쓰는 요청인데 본문이 글에 없다(xargs가 붙이는 인자)
    return /^(POST|PATCH)$/.test(method) && COMMENT_PATH.test(endpoint)
      ? { ...post, to: 'comment', other: '본문이 없다' }
      : null;
  // 주소 전체를 줄 수도 있다(`https://api.github.com/graphql`)
  if (/(?:^|\/)graphql\/?(?:\?|$)/i.test(endpoint)) return { ...post, to: 'graphql' };
  if (COMMENT_PATH.test(endpoint) || (isOpaque(endpoint) && !OTHER_PATH.test(endpoint)))
    return { ...post, to: 'comment' };
  return null;
}

const CURL_VALUED = [
  ...'AbcCdDeEFHKmoPQrtTuUwxXyYz'.split('').map((x) => `-${x}`),
  ...(
    '--data --data-ascii --data-binary --data-raw --data-urlencode --json --form --form-string --upload-file ' +
    '--config --url --request --header --user --output'
  ).split(' '),
];

function curlPost(args: string[], o: Call): Post | null {
  const a = readArgs(args, CURL_VALUED);
  const post: Post = { to: 'unknown', texts: [], files: [] };
  if (args.some((x) => isSplat(x, o))) post.other = '펼친 인자';
  // `-G`는 자료를 주소에 붙여 읽는다. `--next`(`-:`)로 요청이 여럿이면 다른 요청이 쓸 수 있다
  const many = a.flags.some((f) => f === '--next' || f === '-:');
  const reads = (n: string, v: string) => /^(-X|--request)$/.test(n) && /^(GET|HEAD)$/i.test(v);
  const get =
    a.flags.some((f) => f === '-G' || f === '--get') || a.opts.some(([n, v]) => reads(n, v));
  if (get && !many) return null;
  const urls = [...a.rest];
  for (const [name, value] of a.opts) {
    const put = (file: RegExp) => {
      const m = file.exec(value);
      if (m) post.files.push(m[1]);
      else post.texts.push(value);
    };
    if (/^(-d|--data|--data-ascii|--data-binary|--json)$/.test(name)) put(/^@(.*)$/s);
    else if (name === '--data-urlencode') put(/^[^=]*?@(.*)$/s);
    else if (name === '-F' || name === '--form') put(/^[^=]*=[@<]([^;]*)/s);
    else if (name === '--data-raw' || name === '--form-string') post.texts.push(value);
    else if (name === '-T' || name === '--upload-file') post.files.push(value);
    else if (name === '-K' || name === '--config') post.other = name;
    else if (name === '--url') urls.push(value);
  }
  if (!post.texts.length && !post.files.length && !post.other) return null;
  if (urls.some((u) => COMMENT_PATH.test(u))) return { ...post, to: 'comment' };
  if (urls.some((u) => /github[^/]*\/(?:api\/)?graphql/i.test(u)))
    return { ...post, to: 'graphql' };
  return post;
}

/** 본문 파일의 내용. 정할 수 없으면 이유 */
function readBody(file: string, o: Call): { text: string } | { why: string } {
  if (file === '-') return { why: '표준 입력' };
  if (file === '' || isDynamic(file, o)) return { why: `파일 이름: ${file || '없음'}` };
  let name = file.replace(/^~(?=[\\/])/, o.home);
  if (process.platform === 'win32')
    // Git Bash의 경로
    name = name
      .replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:')
      .replace(/^\/tmp(?=\/)/, tmpdir().replaceAll('\\', '/'));
  const moves = o.commands.some((c) =>
    /^(cd|pushd|popd|set-location|sl)$/i.test(commandName(c.argv[0] ?? '')),
  );
  if (!path.isAbsolute(name) && moves) return { why: `폴더를 옮긴 뒤의 상대 경로: ${file}` };
  // 같은 파일을 달리 적을 수 있다(`./a.md`, 절대 경로). 이름만 견준다
  if (o.commands.some((c) => mayWrite(c, file.split(/[\\/]/).pop()!, o.commands)))
    return { why: `같은 호출에서 쓰는 파일: ${file}` };
  try {
    const abs = path.resolve(o.cwd, name);
    const st = statSync(abs);
    if (!st.isFile() || st.size > MAX_BODY_BYTES)
      return { why: `보통 파일이 아니거나 크다: ${file}` };
    return { text: readFileSync(abs, 'utf8') };
  } catch {
    return { why: `파일이 없거나 열리지 않는다: ${file}` };
  }
}

/** 글에 GraphQL 읽기 질의가 보이는가(`query … {`, `{ 필드`) */
const READ_QUERY = /\bquery\b[^{]*\{|^\s*\{\s*\w/;

function commentRule(c: SimpleCommand, o: Call): Problem | null {
  const [name, ...args] = c.args ?? c.argv;
  const head = commandName(name ?? '');
  const post = head === 'gh' ? ghPost(args, o) : head === 'curl' ? curlPost(args, o) : null;
  if (!post) return null;
  const read = post.files.map((f) => readBody(f, o));
  const texts = [...post.texts, ...read.flatMap((r) => ('text' in r ? [r.text] : []))];
  const why = [
    ...(post.other ? [post.other] : []),
    ...post.texts.filter((t) => isDynamic(t, o)).map((t) => `셸이 바꾸는 글: ${t.slice(0, 80)}`),
    ...read.flatMap((r) => ('why' in r ? [r.why] : [])),
    // 분석기는 xargs를 벗긴다. 어느 인자에 무엇을 넣는지(`-I`, 끝에 붙이기) 알 수 없다
    ...(/\bxargs\b/.test(o.command) ? ['xargs가 넣는 글'] : []),
  ];
  let to = post.to;
  if (to === 'graphql') {
    const all = texts.join('\n');
    // GraphQL의 `$이름`은 셸의 변수와 꼴이 같다. 읽기 질의가 보이고 mutation이 없으면 막지 않는다
    if (/\bmutation\b/.test(all) ? !/comment/i.test(all) : texts.some((t) => READ_QUERY.test(t)))
      return null;
    to = 'comment';
  }
  // heredoc의 본문은 인자에 없으므로 명령의 원문도 본다
  if ([o.command, ...texts].some((t) => t.includes(MARK))) return written();
  return to === 'comment' && why.length ? unread(why[0]) : null;
}

/** 로컬 판정 방식에서 명령 하나를 본다 */
export function localReviewRules(c: SimpleCommand, o: Call): Problem | null {
  return (mayWrite(c, LEDGER, o.commands) ? ledgerProblem() : null) ?? commentRule(c, o);
}
