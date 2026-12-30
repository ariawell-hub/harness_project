// 로컬 판정 방식(ci.reviewMode: local, ADR-0010)의 L1 규칙: 판정의 증거 댓글과 로컬 원장을 손으로 쓰는 명령을 막는다.
// 빠른 피드백이지 보장이 아니다(B9): 셸로 쓰는 모든 길을 알 수는 없다. 증거의 내용은 gates가 git으로 다시 확인한다.
import { readFileSync, statSync } from 'node:fs';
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
    `판정의 증거 댓글을 쓰거나 고칠 수 있는 명령이다(${why})`,
    '댓글은 본문을 먼저 파일에 쓰고, 다음 호출에서 `gh pr comment <번호> --body-file <절대 경로>`로만 달아라(Windows에서는 `C:/…`, 번호는 글자 그대로). 댓글이 아니면 주소를 글자 그대로 적거나, 변수 하나면 큰따옴표로 묶거나, gh의 하위 명령을 써라',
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
 * 셸이 바꿔 넣는 글이 있는가: 변수, 명령 치환(분석기는 `$(…)`, `` `…` ``, `<(…)`로 남긴다), `$'…'`, 중괄호 전개.
 * 따옴표 안의 글자도 같은 꼴이라 구별하지 못한다. 그때도 막는다
 */
const isOpaque = (s: string): boolean => /\$|`…`|[<>]\(…\)|\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(s);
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
  /** 리포의 원격이 있는 호스트. 모르면 null */
  remoteHost: () => string | null;
}

/** 그 셸이 읽는 글이 호출에 있는가 */
const speaks = (o: Call, dialect: Dialect, names: RegExp): boolean =>
  o.dialect === dialect || o.commands.some((c) => names.test(commandName(c.argv[0] ?? '')));
const isSplat = (s: string, o: Call): boolean =>
  SPLAT.test(s) && speaks(o, 'powershell', /^(pwsh|powershell)$/i);
const hasCmdVar = (s: string, o: Call): boolean => CMD_VAR.test(s) && speaks(o, 'cmd', /^cmd$/i);
/** 이 호출에서 셸이 바꿔 넣는 글인가 */
const isDynamic = (s: string, o: Call): boolean => isOpaque(s) || hasCmdVar(s, o);

// ---------- 파일을 쓸 수 있는 명령 ----------

/** 인자로 받은 파일을 읽기만 하는 명령(POSIX, PowerShell, cmd) */
const READERS = new Set(
  (
    'cat head tail less more nl grep egrep fgrep rg jq cut wc ls stat file diff cmp cksum md5sum sha1sum sha256sum ' +
    'sed find git cd pushd popd sleep true ' +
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
  gh: /^(-O|--output)|^(alias|checkout|clone|download|ext|extension)$/,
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

/** 쓰기 리다이렉션의 대상 */
function writeTargets(c: SimpleCommand): string[] {
  const args = c.args ?? c.argv;
  // argv에서 셸이 넘기는 인자를 뺀 나머지가 리다이렉션이다(따옴표로 묶은 `>`는 인자다)
  let k = 0;
  const redirects = c.argv.flatMap((w) => {
    const rest = w.startsWith(args[k] ?? '\0') ? w.slice(args[k].length) : null;
    if (rest === null || !/^$|^&?[<>]/.test(rest)) return [w];
    k++;
    return rest ? [rest] : []; // 인자에 붙은 리다이렉션(`a>out`)
  });
  return redirects.flatMap((w, i) =>
    [...w.matchAll(REDIRECT)].flatMap(([, op, to]) =>
      op.includes('>') ? [to || (redirects[i + 1] ?? '')] : [],
    ),
  );
}

/** 이 명령이 그 파일을 쓸 수 있는가: 쓰기 리다이렉션의 대상이거나, 읽기만 하는 명령이 아닌데 인자에 그 이름이 있다 */
function mayWrite(c: SimpleCommand, file: string, commands: readonly SimpleCommand[]): boolean {
  const args = c.args ?? c.argv;
  const name = named(file);
  // 같은 호출에서 그 이름을 담은 변수(`F=….json; mv x "$F"`)도 그 파일이다
  const vars = commands
    .flatMap((x) => Object.entries(x.assigns))
    .flatMap(([v, value]) => (name.test(value) ? [new RegExp(`\\$(${v}\\b|\\{${v}\\b)`)] : []));
  const hit = (w: string) => name.test(w) || vars.some((v) => v.test(w));
  const others = /^curl$/i.test(commandName(args[0] ?? '')) ? curlOthers(args) : args;
  return (
    writeTargets(c).some(hit) ||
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

// 통과시킬 꼴을 정하고 나머지를 막는다. 셸·curl·JSON이 본문을 바꾸는 길은 다 알 수 없다

/**
 * 요청 주소가 가리키는 것. maybe: 셸이나 curl이 넣는 부분이 있어 댓글일 수 있다. 다른 자원의 이름이
 * 있으면(`…/$N/labels`, `…/git/refs/$B`) 댓글이 아니다
 */
function target(url: string, dynamic: boolean): 'comment' | 'graphql' | 'maybe' | 'other' {
  const p = url
    .replace(/[?#].*$/s, '')
    .replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (/(?:^|\/)graphql\/*$/i.test(p)) return 'graphql';
  if (/(?:^|\/)issues\/.*comments/i.test(p)) return 'comment';
  const other =
    /\/(?!comments\b)[a-z][a-z-]*\/?$|\/(actions|branches|commits|contents|git|pulls|releases|statuses)\//;
  return dynamic && !other.test(p) ? 'maybe' : 'other';
}

/** 댓글을 쓰는 명령의 본문 */
interface Post {
  texts: string[];
  files: string[];
  /** 본문과 관계없이 막는 이유 */
  other?: string;
}
const deny = (other: string): Post => ({ texts: [], files: [], other });
/** 쓰는 요청이지만 댓글은 아니다. 표식이 명령에 보일 때만 막는다 */
const CLEAR: Post = { texts: [], files: [] };

/** 원문에서 그 이름부터 명령의 끝까지. 따옴표로 묶거나 이스케이프한 구분 글자(`-d ';'`)는 지난다 */
const pieces = (o: Call, name: string): string[] =>
  o.command.match(
    new RegExp(
      `\\b(?:${name})\\b(?:'[^']*'|"(?:\\\\[\\s\\S]|[^"\\\\])*"|\\\\[\\s\\S]|[^'"\\\\|;&\\n])*`,
      'gi',
    ),
  ) ?? [];

/**
 * 글에 없는 인자가 더해지는가: PowerShell의 펼치기와 괄호식(분석기는 괄호에서 명령을 나눈다), xargs(분석기는 벗긴다),
 * 옵션이 될 수 있는 변수. 변수로 시작하는 주소는 따옴표로 묶은 하나뿐일 때만 주소로 본다(옵션이면 주소가 없어 실패한다).
 * 낱말 가운데의 따옴표 없는 변수(`issues/3$X`)가 공백에서 나뉘는 것은 보지 못한다: 막으면 평범한 읽기도 막힌다
 */
function hiddenArgs(
  args: readonly string[],
  a: Args,
  urls: readonly string[],
  o: Call,
): string | undefined {
  if (args.some((x) => isSplat(x, o))) return '펼친 인자';
  if (pieces(o, 'xargs').some((x) => /\b(gh|curl)\b/i.test(x))) return 'xargs가 넣는 인자';
  const bare = (x: string) => x.replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, '');
  if (pieces(o, 'gh|curl').some((x) => /[^$<>]\(/.test(bare(x)))) return '괄호식';
  const quoted = (x: string) => o.command.includes(`"${x.replace(/…[)`].*$/s, '')}`);
  const loose =
    [...a.flags, ...a.opts.map(([n]) => n)].find((n) => isDynamic(n, o)) ??
    urls.find((x) => /^[$`{%!]/.test(x) && isDynamic(x, o) && (urls.length > 1 || !quoted(x)));
  return loose && `옵션이 될 수 있는 변수: ${loose}`;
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

/**
 * `gh`의 하위 명령 두 낱말. gh(cobra)는 하위 명령보다 앞에 온 옵션을 값과 함께 건너뛴다(`gh -R o/r pr --body x comment`):
 * `=`가 없는 `--이름`과 한 글자 옵션은 다음 인자를 값으로 본다
 */
export function ghWords(args: readonly string[]): string[] {
  const words: string[] = [];
  for (let i = 0; i < args.length && words.length < 2; i++) {
    const x = args[i];
    if (!x.startsWith('-')) words.push(x);
    else if (/^(--[^=]+|-[^-])$/.test(x)) i++;
  }
  return words;
}

function ghPost(args: string[], o: Call): Post | null {
  const [g1, g2] = ghWords(args);
  if (g1 === 'api') return ghApiPost(args, o);
  if (!(g1 === 'pr' || g1 === 'issue') || !/^(comment|close|reopen)$/.test(g2 ?? '')) return null;
  const inline = g2 === 'comment' ? ['-b', '--body'] : ['-c', '--comment'];
  const file = g2 === 'comment' ? ['-F', '--body-file'] : [];
  const a = readArgs(args, [...GH_REPO, ...inline, ...file, '-r', '--reason']);
  if (a.flags.includes('--help') || a.flags.includes('-h')) return null;
  const of = (names: string[]) => a.opts.filter(([n]) => names.includes(n)).map(([, v]) => v);
  const texts = of(inline);
  const files = of(file);
  // 본문이 글에 없거나(편집기), 마지막 댓글을 바꾼다. 그 댓글이 증거일 수 있다
  const other = [...a.flags, ...a.opts.map(([n]) => n)].find((f) =>
    ['-e', '--editor', '-w', '--web', '--edit-last', '--delete-last'].includes(f),
  );
  const none = g2 === 'comment' && !texts.length && !files.length ? '본문이 없다' : undefined;
  // 번호는 없어도 되므로 그 자리의 변수는 옵션일 수 있다
  const number = a.rest.find((x) => isDynamic(x, o));
  const loose = number && `옵션이 될 수 있는 변수: ${number}`;
  return { texts, files, other: hiddenArgs(args, a, [], o) ?? loose ?? other ?? none };
}

const GH_API_VALUED = (
  '-X --method -f --raw-field -F --field --input -H --header -q --jq -t --template --hostname --cache ' +
  '-p --preview'
).split(' ');

/** `gh api`로 쓰는 요청. 댓글이면 본문과 관계없이 막는다: `gh pr comment`로 달 수 있다 */
function ghApiPost(args: string[], o: Call): Post | null {
  const a = readArgs(args, GH_API_VALUED);
  const of = (...names: string[]) => a.opts.filter(([n]) => names.includes(n)).map(([, v]) => v);
  const hidden = hiddenArgs(args, a, a.rest.slice(1), o);
  const url = a.rest[1] ?? '';
  const to = target(url, isDynamic(url, o) || (!url && hidden !== undefined));
  const method = of('-X', '--method').at(-1)?.toUpperCase();
  const fields = of('-f', '--raw-field', '-F', '--field');
  const input = of('--input').length > 0;
  const writes = method ? !/^(GET|HEAD)$/.test(method) : fields.length > 0 || input;
  if (!(writes || hidden)) return null;
  const key = (f: string) => f.split('=')[0];
  const loose = hidden !== undefined || input || fields.some((f) => isDynamic(key(f), o));
  // 댓글일 수 있는 주소면 본문을 보내거나 지울 때만 막는다
  const body = loose || fields.some((f) => /^body/.test(key(f)));
  if (to === 'comment' || (to === 'maybe' && (body || method === 'DELETE')))
    return deny(hidden ?? 'gh api로 댓글을 쓰는 요청');
  const queries = a.opts.filter(
    ([n, v]) => /^(-f|-F|--(raw-)?field)$/.test(n) && key(v) === 'query',
  );
  if (to === 'graphql' || queries.length) {
    const safe = queries.every(([n, v]) => {
      const text = v.slice(v.indexOf('=') + 1);
      if (!text.startsWith('@') || !/^(-F|--field)$/.test(n))
        return !hasCmdVar(text, o) && writesNoComment(text);
      const read = readBody(text.slice(1), o);
      return 'text' in read && writesNoComment(read.text);
    });
    return queries.length && safe && !loose
      ? null
      : deny(hidden ?? 'GraphQL 질의를 읽지 못했거나 댓글을 쓴다');
  }
  return CLEAR;
}

/** 댓글을 쓰지 않는 GraphQL 질의인가. 질의가 선언하지 않은 `$이름`은 셸의 변수다 */
const writesNoComment = (query: string): boolean =>
  !(/\bmutation\b/.test(query) && /comment/i.test(query)) &&
  !/`…`|[<>]\(…\)/.test(query) &&
  [...query.matchAll(/\$(\w*)/g)].every(
    ([, name]) => name !== '' && new RegExp(`\\$${name}\\s*:`).test(query),
  );

const CURL_VALUED = [
  ...'AbcCdDeEFHKmoPQrtTuUwxXyYz'.split('').map((x) => `-${x}`),
  ...(
    '--data --data-ascii --data-binary --data-raw --data-urlencode --json --form --form-string --upload-file ' +
    '--config --url --request --header --user --output --connect-timeout --max-time --retry --retry-delay ' +
    '--user-agent --write-out'
  ).split(' '),
];
/** 쓰는 요청을 만들지 않는 curl 옵션. 줄여 쓴 이름(`--reques`)은 여기에 없어 쓰는 요청으로 본다 */
const CURL_READS =
  /^(-[#046AbcDfgGHiIjkLmnNoOqrRsSuUvwxX]|--(compressed|connect-timeout|fail|get|head|header|include|location|max-time|output|remote-name|request|retry|retry-delay|show-error|silent|url|user|user-agent|verbose|write-out))$/;
const CURL_DATA = /^(-d|--data(-ascii|-binary|-raw|-urlencode)?)$/;
/** 본문을 보내는 다른 옵션. 셋 어디에도 없는 옵션은 요청의 경로를 바꿀 수 있다(`--request-target`) */
const CURL_SENDS = /^(-F|-T|--json|--form|--form-string|--upload-file)$/;

/**
 * 증거가 있는 서버의 API 호스트인가. 증거는 리포의 원격이 있는 서버에만 있다: Enterprise는 이름이 무엇이든 될 수 있다.
 * github.com의 API는 `api.` 호스트에만 있다(원격은 `ssh.github.com`일 수도 있다)
 */
function isApiHost(host: string, remote: string | null): boolean {
  if (/^api\.github\./i.test(host)) return true;
  const name = host.toLowerCase().replace(/:\d*$/, '').replace(/\.$/, '');
  return name === `api.${remote}` || (name === remote && remote !== 'github.com');
}

const UNKNOWN_SERVER =
  '리포의 원격 주소로 GitHub 서버를 알 수 없어 그 서버로 보내는 요청인지 확인하지 못했다. 원격 주소에 로컬 경로나 ssh 별칭 대신 실제 호스트가 있어야 한다';

/** curl로 GitHub에 쓰는 요청. 읽는 요청으로 확인되지 않으면 막는다 */
function curlPost(args: string[], o: Call): Post | null {
  const a = readArgs(args, CURL_VALUED);
  const of = (...names: string[]) => a.opts.filter(([n]) => names.includes(n)).map(([, v]) => v);
  const urls = [...a.rest, ...of('--url')];
  const hidden = hiddenArgs(args, a, urls, o);
  const names = [...a.flags, ...a.opts.map(([n]) => n)];
  const methods = of('-X', '--request');
  const isKnown = (n: string) => [CURL_READS, CURL_DATA, CURL_SENDS].some((x) => x.test(n));
  // `--` 뒤는 모두 주소다. readArgs는 옵션으로 읽는다
  const odd = args.includes('--') ? '--' : names.find((n) => !isKnown(n));
  const get = methods.length > 0 || a.flags.includes('-G') || a.flags.includes('--get');
  if (
    !hidden &&
    !odd &&
    methods.every((m) => /^(GET|HEAD)$/i.test(m)) &&
    names.every((n) => CURL_READS.test(n) || (get && CURL_DATA.test(n)))
  )
    return null;
  const write = odd ? `확인하지 못한 curl 옵션: ${odd}` : 'curl로 GitHub에 쓰는 요청';
  // 이름을 모르는 긴 옵션의 값도 주소일 수 있다(`--request-target=/…`). 공백 뒤에 온 값은 rest에 있다
  const values = a.opts.flatMap(([n, v]) => (!n.startsWith('--') || isKnown(n) ? [] : [v]));
  const whys = [...urls, ...values].map((u) => {
    // curl도 주소의 `{a,b}`와 `[a-b]`를 펼치고, 스킴 뒤의 슬래시는 몇 개든 받는다
    const inserted = (x: string) => isDynamic(x, o) || /\{|\[/.test(x);
    const host = u
      .replace(/^\w+:\/+/, '')
      .split(/[/?#]/)[0]
      .replace(/^.*@/s, '');
    if (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(host)) return undefined;
    const to = target(u, inserted(u));
    if (to === 'comment') return write;
    if (to === 'other' && !odd) return undefined;
    const remote = o.remoteHost();
    if (inserted(host) || host.includes('%') || isApiHost(host, remote)) return write;
    return to === 'other' || remote ? undefined : UNKNOWN_SERVER;
  });
  const why = whys.find((x) => x !== undefined);
  // 주소가 글에 없다(설정 파일, PowerShell의 `(명령)`)
  const unknown = of('-K', '--config').length > 0 || (!urls.length && a.opts.length > 0);
  if (!hidden && !why && !unknown) return CLEAR;
  return deny(hidden ?? why ?? write);
}

/** 본문 파일의 내용. 정할 수 없으면 이유 */
function readBody(file: string, o: Call): { text: string } | { why: string } {
  if (file === '-') return { why: '표준 입력' };
  if (isDynamic(file, o)) return { why: `파일 이름: ${file}` };
  // 상대 경로의 기준은 cd, `env -C`, 감싼 셸이 바꾼다. Git Bash의 `/c/…`와 `/tmp/…`도 여기서 보는 경로와 다르다
  if (!(process.platform === 'win32' ? /^[a-z]:[\\/]/i : /^\//).test(file))
    return { why: `절대 경로가 아니다: ${file || '없음'}` };
  const base = file.split(/[\\/]/).pop()!;
  for (const c of o.commands) {
    const args = c.args ?? c.argv;
    const writes = mayWrite(c, base, o.commands) || writeTargets(c).some((t) => isDynamic(t, o));
    if (writes || (args.length && !readsOnly(args)))
      return { why: `같은 호출에 파일을 바꿀 수 있는 명령이 있다: ${args[0] ?? '>'}` };
  }
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size > MAX_BODY_BYTES)
      return { why: `보통 파일이 아니거나 크다: ${file}` };
    return { text: readFileSync(file, 'utf8') };
  } catch {
    return { why: `파일이 없거나 열리지 않는다: ${file}` };
  }
}

function commentRule(c: SimpleCommand, o: Call): Problem | null {
  const [name, ...args] = c.args ?? c.argv;
  const head = commandName(name ?? '').toLowerCase();
  const post = head === 'gh' ? ghPost(args, o) : head === 'curl' ? curlPost(args, o) : null;
  if (!post) return null;
  const read = post.files.map((f) => readBody(f, o));
  const texts = [...post.texts, ...read.flatMap((r) => ('text' in r ? [r.text] : []))];
  // heredoc의 본문은 인자에 없으므로 명령의 원문도 본다
  if ([o.command, ...texts].some((t) => t.includes(MARK))) return written();
  const [why] = [
    ...(post.other ? [post.other] : []),
    ...post.texts.filter((t) => isDynamic(t, o)).map((t) => `셸이 바꾸는 글: ${t.slice(0, 80)}`),
    ...read.flatMap((r) => ('why' in r ? [r.why] : [])),
  ];
  return why ? unread(why) : null;
}

/** 로컬 판정 방식에서 명령 하나를 본다 */
export function localReviewRules(c: SimpleCommand, o: Call): Problem | null {
  return (mayWrite(c, LEDGER, o.commands) ? ledgerProblem() : null) ?? commentRule(c, o);
}
