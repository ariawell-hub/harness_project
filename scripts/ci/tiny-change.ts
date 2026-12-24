// 오타 기준(계획 20261223-tiny-pr step0, ADR-0009): 소규모 계획의 문서 PR이 있던 줄의 몇 글자만 고쳤는가.
// planReview가 부른다. 위험도 high(제작자 승인이 걸린다)이고 이 기준을 채우면 LLM 판정을 생략한다(설계서 10.1절).
// 계산하지 못하거나 애매한 꼴은 불충족이다(fail-closed). 작업 트리는 보지 않고 git의 커밋만 본다(계획만 작업 트리에서 읽는다).
import { CHANGES_DIR, fragmentPathFor } from '../lib/changes.ts';
import { git, LITERAL_PATHSPECS } from '../lib/git.ts';
import { parseBranch, parseDoc, PLANS_DIR } from '../lib/plan.ts';
import { planReader } from '../lib/plan-read.ts';

/** 상한. 설정으로 열지 않는다(판정 생략 범위를 넓히는 설정은 검사 완화다) */
const MAX_FILES = 3;
const MAX_LINES = 5;
const MAX_EDIT = 10;
const REASON_MAX = 200;

/** 경로 조건에서 빼는 docs/ 아래 폴더 */
const EXCLUDED = [
  'docs/decisions/',
  `${PLANS_DIR}/`,
  'docs/references/',
  'docs/generated/',
  `${CHANGES_DIR}/`,
];

/** 사용자 git 설정의 영향을 받지 않게 부르는 공통 앞부분 */
const GIT = ['-c', 'core.quotePath=false', LITERAL_PATHSPECS];
const DIFF = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];

export interface TinyChange {
  ok: boolean;
  /** 충족이면 `파일 N개, 줄 M개`, 아니면 첫 불충족 이유(경로·줄 번호 포함, 200자 이내) */
  reason: string;
  files: number;
  lines: number;
}

class Miss extends Error {}
const miss = (why: string): never => {
  throw new Miss(why);
};

export function tinyChange(o: { root: string; base: string; branch: string }): TinyChange {
  try {
    return compute(o);
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split('\n')[0];
    const reason = e instanceof Miss ? msg : `오타 기준을 계산하지 못했다: ${msg}`;
    return { ok: false, reason: reason.slice(0, REASON_MAX), files: 0, lines: 0 };
  }
}

interface Raw {
  path: string;
  status: string;
  from: string;
  to: string;
}

function compute(o: { root: string; base: string; branch: string }): TinyChange {
  const b = parseBranch(o.branch);
  if (!b) miss(`계획 브랜치가 아니다: ${o.branch.slice(0, 80)}`);
  const id = b!.id;
  const reader = planReader(o.root);
  const ref = reader.find(id);
  const text = ref ? reader.read(ref.file) : null;
  if (text === null) miss(`계획이 없다: ${id}`);
  const size = parseDoc(text!).frontmatter?.size;
  if (size !== 'small') miss(`소규모 계획이 아니다(size: ${String(size).slice(0, 20)})`);

  const mb = git(['merge-base', o.base, 'HEAD'], o.root).trim();
  const exempt = new Set(
    [
      `${PLANS_DIR}/active/${id}.md`,
      `${PLANS_DIR}/completed/${id}.md`,
      fragmentPathFor(o.branch) ?? '',
    ].filter(Boolean),
  );
  const targets: Raw[] = [];
  for (const f of rawDiff(o.root, mb)) {
    // 면제: 그 계획 자신의 파일과 그 PR의 변경 조각을 새로 더한 경우(일반 파일)만
    if (exempt.has(f.path) && f.status === 'A' && f.to === '100644') continue;
    if (f.status === 'A') miss(`추가된 파일: ${f.path}`);
    if (f.status === 'D') miss(`삭제된 파일: ${f.path}`);
    if (f.status !== 'M' || f.from !== '100644' || f.to !== '100644')
      miss(
        `모드가 일반 파일(100644)이 아니거나 바뀌었다(${f.from}→${f.to}, ${f.status}): ${f.path}`,
      );
    if (!docPath(f.path)) miss(`대상 경로가 아니다: ${f.path}`);
    targets.push(f);
  }
  if (targets.length === 0) miss('고친 문서가 없다');
  if (targets.length > MAX_FILES) miss(`바뀐 파일 ${targets.length}개(상한 ${MAX_FILES})`);

  let lines = 0;
  for (const f of targets) {
    const before = classify(git([...GIT, 'cat-file', 'blob', `${mb}:${f.path}`], o.root));
    const after = classify(git([...GIT, 'cat-file', 'blob', `HEAD:${f.path}`], o.root));
    const defs = new Set([...before.defs, ...after.defs]);
    for (const p of pairs(o.root, mb, f.path)) {
      const at = `${f.path}:${p.oldNo}`;
      // 형식은 base와 head 모두에서 본다
      const was = before.kinds[p.oldNo - 1];
      const now = after.kinds[p.newNo - 1];
      if (was) miss(`${KIND_TEXT[was]}: ${at}`);
      if (now) miss(`${KIND_TEXT[now]}: ${f.path}:${p.newNo}`);
      const a = structure(p.old, defs);
      const c = structure(p.new, defs);
      if (a.code !== c.code) miss(`인라인 코드가 바뀌었다: ${at}`);
      if (a.links !== c.links) miss(`링크 대상이 바뀌었다: ${at}`);
      if (a.urls !== c.urls) miss(`URL이 바뀌었다: ${at}`);
      const d = editDistance(p.old, p.new);
      if (d > MAX_EDIT) miss(`편집 거리 ${d}(상한 ${MAX_EDIT}): ${at}`);
      if (!koreanEdit(p.old, p.new)) miss(`한글 밖의 글자가 바뀌었다: ${at}`);
      lines++;
    }
  }
  if (lines > MAX_LINES) miss(`바뀐 줄 ${lines}개(상한 ${MAX_LINES})`);
  return {
    ok: true,
    reason: `파일 ${targets.length}개, 줄 ${lines}개`,
    files: targets.length,
    lines,
  };
}

/** 루트의 *.md이거나 docs/ 아래 *.md(결정 기록·계획·외부 원문·생성 파일·변경 조각 제외) */
function docPath(p: string): boolean {
  if (/^[^/]+\.md$/.test(p)) return true;
  return /^docs\/.+\.md$/.test(p) && !EXCLUDED.some((d) => p.startsWith(d));
}

/** base(merge-base)와 HEAD의 바뀐 파일. `git diff --raw -z`의 기록: `:<옛 모드> <새 모드> <옛> <새> <상태>\0<경로>\0` */
function rawDiff(root: string, mb: string): Raw[] {
  const out = git([...GIT, 'diff', '--raw', '-z', '--no-abbrev', ...DIFF, mb, 'HEAD'], root);
  const parts = out.split('\0');
  const files: Raw[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(parts[i]);
    if (!m) miss('바뀐 파일 목록을 읽지 못했다');
    files.push({ from: m![1], to: m![2], status: m![3], path: parts[i + 1] });
  }
  return files;
}

interface Pair {
  oldNo: number;
  newNo: number;
  old: string;
  new: string;
}

/** 한 파일의 바뀐 줄을 덩어리마다 짝짓는다. 지운 줄과 더한 줄의 수가 다르거나 끝 줄바꿈이 바뀌면 불충족이다 */
function pairs(root: string, mb: string, file: string): Pair[] {
  const out = git(
    // --inter-hunk-context=0: 사용자 설정(diff.interHunkContext)이 떨어진 덩어리를 문맥 줄을 끼고 합치지 않게 한다
    [
      ...GIT,
      'diff',
      '--unified=0',
      '--inter-hunk-context=0',
      '--diff-algorithm=myers',
      ...DIFF,
      mb,
      'HEAD',
      '--',
      file,
    ],
    root,
  );
  const lines = out.split('\n');
  const all: Pair[] = [];
  let i = lines.findIndex((l) => l.startsWith('@@'));
  if (i < 0) miss(`바뀐 줄을 읽지 못했다: ${file}`);
  while (i < lines.length && i >= 0) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(lines[i]);
    if (!h) miss(`diff 덩어리를 읽지 못했다: ${file}`);
    const dels: string[] = [];
    const adds: string[] = [];
    let eofOld = false;
    let eofNew = false;
    let last: '-' | '+' | null = null;
    for (i++; i < lines.length && !lines[i].startsWith('@@'); i++) {
      const l = lines[i];
      if (l.startsWith('-')) {
        dels.push(l.slice(1));
        last = '-';
      } else if (l.startsWith('+')) {
        adds.push(l.slice(1));
        last = '+';
      } else if (l.startsWith('\\')) {
        if (last === '-') eofOld = true;
        else if (last === '+') eofNew = true;
      } else if (l !== '') miss(`diff 덩어리에 문맥 줄이 있다: ${file}`);
    }
    const at = `${file}:${h![1]}`;
    if (eofOld !== eofNew) miss(`끝 줄바꿈이 바뀌었다: ${at}`);
    if (adds.length > dels.length) miss(`줄 추가: ${at}`);
    if (dels.length > adds.length) miss(`줄 삭제: ${at}`);
    const oldStart = Number(h![1]);
    const newStart = Number(h![2]);
    dels.forEach((d, k) =>
      all.push({ oldNo: oldStart + k, newNo: newStart + k, old: d, new: adds[k] }),
    );
  }
  return all;
}

type Kind = 'frontmatter' | 'code' | 'unsure' | 'indented' | 'heading' | 'html' | 'quote' | 'span';
const KIND_TEXT: Record<Kind, string> = {
  frontmatter: 'frontmatter 안의 줄',
  code: '코드 블록 안의 줄',
  unsure: '울타리 짝이 불확실한 곳 뒤라 코드로 보는 줄',
  indented: '들여쓴 코드 줄',
  heading: '제목 줄',
  html: 'HTML 블록이나 HTML이 든 문단의 줄',
  quote: '인용문 줄',
  span: '여러 줄에 걸칠 수 있는 인라인 코드·링크·참조 정의가 든 문단의 줄',
};

/** 여는 울타리: 공백과 인용문·목록 표시 뒤의 ```·~~~. 목록 표시는 뒤에 공백이 있어야 목록이다(`-~~~`는 문장이다) */
const FENCE_OPEN = /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*)([ \t]*)(`{3,}|~{3,})/;
/** 닫는 울타리: 인용문 표시와 공백 뒤에 울타리 글자만 있는 줄. 들여쓰기는 classify가 엄격하게 본다 */
const FENCE_CLOSE = /^((?:[ \t]*>)*)([ \t]*)(`{3,}|~{3,})[ \t]*$/;
/** 빈 줄로 끝나지 않는 HTML 영역: 여는 꼴과 닫는 꼴. 원문 HTML 블록은 연 태그로 닫는다 */
const HTML_SPANS: [RegExp, (m: RegExpExecArray) => RegExp][] = [
  [/<!--/g, () => /-->/],
  [/<\?/g, () => /\?>/],
  [/<!\[CDATA\[/g, () => /\]\]>/],
  [/<![A-Za-z]/g, () => />/],
  [/<(script|pre|style|textarea)(?=[\s>]|$)/gi, (m) => new RegExp(`</${m[1]}>`, 'i')],
];
/** 수평선(`***`·`---`·`___`, 사이에 공백 가능) */
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
/**
 * 줄 앞의 인용문·목록 표시(목록 표시는 뒤에 공백이 있거나 줄 끝일 때)를 하나씩 뗀다. 표시 뒤가 5열 이상 들여썼으면
 * 그 뒤는 표시 뒤 한 칸 + 들여쓴 코드다(`code`): 코드가 목록 표시로 시작해도 더 떼지 않는다
 */
function container(l: string): { rest: string; code: boolean } {
  let rest = l;
  let col = 0; // rest가 시작하는 열(표시 뒤의 탭은 이 열에서 센다)
  let marked = false;
  for (let m; (m = /^([ \t]*)(>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))/.exec(rest)); marked = true) {
    if (marked && indentOf(m[1], col) >= 5) break;
    col += indentOf(m[0], col);
    rest = rest.slice(m[0].length);
  }
  return { rest, code: rest.trim() !== '' && indentOf(/^[ \t]*/.exec(rest)![0], col) >= 5 };
}
/** 문단을 열거나 잇는 줄인가: 인용문·목록 표시를 뗀 내용이 비지 않았고 제목·수평선이 아니다(들여쓴 코드는 classify가 먼저 분류한다) */
const opensParagraph = (l: string) => {
  const t = container(l).rest.trim();
  return t !== '' && !THEMATIC_BREAK.test(t) && !/^#{1,6}(?:[ \t]|$)/.test(t);
};
/** 줄 앞부분의 인용문 표시(`>`) 수 */
const quoteDepth = (prefix: string) => prefix.split('>').length - 1;
/** start열에서 시작한 prefix의 열 수. 탭은 다음 탭 정지점(4열 단위)까지 간다(공백과 탭을 섞어도 Markdown처럼 센다) */
const indentOf = (prefix: string, start = 0) => {
  let col = start;
  for (const ch of prefix) col = ch === '\t' ? col + 4 - (col % 4) : col + 1;
  return col - start;
};

/** 줄마다 판정에서 빼는 꼴. 애매하면 뺀다(불충족 쪽) */
function classify(text: string): { kinds: (Kind | null)[]; defs: Set<string> } {
  // CRLF로 저장된 blob도 같은 꼴로 본다(줄 끝 CR이 남으면 `---` 구분 줄을 알아보지 못한다)
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const kinds: (Kind | null)[] = lines.map(() => null);
  let i = 0;
  if (lines[0] === '---') {
    let j = 1;
    while (j < lines.length && lines[j] !== '---') j++;
    for (let k = 0; k <= Math.min(j, lines.length - 1); k++) kinds[k] = 'frontmatter';
    i = j + 1;
  }
  // 참조 정의(`[x]: …`)의 레이블. 줄 안의 `[x]`가 이 레이블이면 링크다(대소문자·공백 무시)
  const defs = new Set<string>();
  for (const l of lines) {
    const d = /^ {0,3}\[([^\]]+)\]:/.exec(l);
    if (d) defs.add(label(d[1]));
  }
  // 1) 여러 줄 영역: 울타리 코드, HTML 주석, 원문 HTML 블록. 닫는 줄이 없으면 문서 끝까지다(불충족 쪽).
  // 컨테이너(목록·인용문)를 따라가지 않으므로, 울타리 짝이 Markdown과 다를 수 있는 꼴을 만나면 그 줄부터 문서 끝까지를
  // 코드로 본다(stuck). 짝 하나를 놓치면 뒤의 블록이 모두 뒤집히기 때문이다
  let fence: { ch: string; len: number; indent: number; quote: number } | null = null;
  let htmlEnd: RegExp | null = null;
  // 빈 줄 뒤로 HTML 꼴이 든 줄이 있었나. HTML 블록은 빈 줄까지라 그 안의 울타리 꼴은 Markdown이 울타리로 읽지 않는다
  let paraHtml = false;
  // Markdown은 frontmatter를 모른다: 그 안의 울타리 꼴은 울타리를 연다
  let stuck = lines.slice(0, i).some((l) => FENCE_OPEN.test(l)) ? 0 : -1;
  for (let k = i; k < lines.length && stuck < 0; k++) {
    const l = lines[k];
    const blank = l.trim() === '';
    if (fence) {
      kinds[k] = 'code';
      if (blank) continue;
      // 여는 줄보다 덜 들여쓴 줄은 목록·인용문을 끝내 울타리도 끝낼 수 있다
      const lead = /^((?:[ \t]*>)*)([ \t]*)/.exec(l)!;
      if (indentOf(lead[1] + lead[2]) < fence.indent) stuck = k;
      const c = FENCE_CLOSE.exec(l);
      // 닫는 줄은 들여쓰기·인용문 깊이가 여는 줄과 같은 꼴만 인정한다(그 꼴은 Markdown에서도 닫는 울타리다).
      // 들여쓰기만 다른 꼴은 컨테이너에 따라 닫기도 하고 코드의 글자이기도 하다. 인용문 깊이가 다른 꼴은 코드의 글자다
      if (
        c &&
        c[3][0] === fence.ch &&
        c[3].length >= fence.len &&
        quoteDepth(c[1]) === fence.quote
      ) {
        if (indentOf(c[1] + c[2]) === fence.indent) fence = null;
        else stuck = k;
      }
      continue;
    }
    const open = FENCE_OPEN.exec(l);
    if (htmlEnd) {
      kinds[k] = 'html';
      // 영역의 끝이 Markdown과 다를 수 있다(줄 가운데서 연 주석, 다른 원문 태그로 끝나는 블록): 그 안의 울타리 꼴은 울타리일 수 있다
      if (open) stuck = k;
      else if (htmlEnd.test(l)) htmlEnd = null;
      continue;
    }
    if (blank) {
      paraHtml = false;
      continue;
    }
    if (open) {
      // 백틱 울타리의 정보 문자열에 백틱이 있으면 울타리가 아니다(인라인 코드다).
      // 1이 아닌 번호 목록은 문단 바로 뒤에서 목록을 시작하지 못한다(문단의 이어진 줄이다)
      const ordered = [...open[1].matchAll(/(\d+)[.)]/g)].some((m) => Number(m[1]) !== 1);
      if (
        paraHtml ||
        (open[3][0] === '`' && l.slice(open[0].length).includes('`')) ||
        (ordered && k > 0 && lines[k - 1].trim() !== '')
      ) {
        stuck = k;
        continue;
      }
      fence = {
        ch: open[3][0],
        len: open[3].length,
        indent: indentOf(open[1] + open[2]),
        quote: quoteDepth(open[1]),
      };
      kinds[k] = 'code';
      continue;
    }
    // 인라인 코드 안의 `<!--`·`<pre>`는 글자다
    const t = withoutCode(l);
    if (/<[A-Za-z/!?]/.test(t)) paraHtml = true;
    for (const [re, end] of HTML_SPANS) {
      const m = [...t.matchAll(re)].pop();
      if (!m || htmlEnd) continue;
      const close = end(m);
      if (!close.test(t.slice(m.index + m[0].length))) htmlEnd = close;
    }
    if (htmlEnd) kinds[k] = 'html';
  }
  if (stuck >= 0) for (let k = stuck; k < lines.length; k++) kinds[k] = 'unsure';
  // 2) 줄 단위: 들여쓴 코드(목록 항목 제외), # 제목
  for (let k = i; k < lines.length; k++) {
    const l = lines[k];
    if (kinds[k]) continue;
    const ws = /^[ \t]*/.exec(l)![0];
    // 4칸 이상 들여쓴 목록 꼴은 바로 앞 줄이 문단을 열거나 이을 때만 목록이다(들여쓴 코드는 문단을 끊지 못한다).
    // 빈 줄·제목·코드·수평선·빈 목록 항목 뒤면 목록 밖(또는 목록 안)의 들여쓴 코드일 수 있다
    const listItem =
      /^\s*(?:[-*+]|\d+\.)(?:\s|$)/.test(l) &&
      k > 0 &&
      kinds[k - 1] === null &&
      opensParagraph(lines[k - 1]);
    if ((indentOf(ws) >= 4 && l.trim() !== '' && !listItem) || container(l).code)
      kinds[k] = 'indented';
    else if (/^ {0,3}#/.test(l)) kinds[k] = 'heading';
  }
  // 3) 문단(빈 줄이나 위의 꼴로 나뉜 줄 묶음) 단위: Setext 밑줄·인용문·HTML·여러 줄 인라인 구조가 든 문단은
  // 문단 전체를 뺀다. 여러 줄 Setext 제목, 인용문의 이어진 줄, 빈 줄로 끝나는 HTML 블록 안의 줄, 다른 줄에서 닫히는
  // 코드 스팬·링크 대상·레이블, 다음 줄에 대상이 오는 참조 정의가 그렇다
  for (let k = i; k < lines.length;) {
    if (kinds[k] || lines[k].trim() === '') {
      k++;
      continue;
    }
    let e = k;
    while (e < lines.length && !kinds[e] && lines[e].trim() !== '') e++;
    let kind: Kind | null = null;
    for (let m = k; m < e && !kind; m++) {
      if (m > k && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[m])) kind = 'heading';
      else if (/^ {0,3}>/.test(lines[m])) kind = 'quote';
      else if (/<[A-Za-z/!?]/.test(withoutCode(lines[m]))) kind = 'html';
      else if (spansLines(lines[m])) kind = 'span';
    }
    if (kind) for (let m = k; m < e; m++) kinds[m] = kind;
    k = e;
  }
  return { kinds, defs };
}

const label = (x: string) => x.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * 코드 스팬의 [시작, 끝) 위치. 백틱 n개로 열고 다음의 정확히 n개짜리 묶음에서 닫는다(안의 다른 길이 백틱은 코드의 글자).
 * 이스케이프한 백틱(\\`)이 있으면 스팬을 확실히 가릴 수 없어 null이다(부르는 쪽이 불충족 쪽으로 다룬다)
 */
function codeSpans(l: string): [number, number][] | null {
  if (l.includes('\\`')) return null;
  const spans: [number, number][] = [];
  const runs = [...l.matchAll(/`+/g)];
  for (let i = 0; i < runs.length; i++) {
    const j = runs.findIndex((r, k) => k > i && r[0].length === runs[i][0].length);
    if (j < 0) continue;
    spans.push([runs[i].index, runs[j].index + runs[j][0].length]);
    i = j;
  }
  return spans;
}

/**
 * 다른 줄로 이어질 수 있는 인라인 구조가 있는가: 줄 안에서 짝을 찾지 못한 백틱(코드 스팬을 가릴 수 없는 줄 포함),
 * 참조 정의 표시(`]:`), 수가 맞지 않는 대괄호, 줄 안에서 닫히지 않은 링크 괄호. 줄만 보고 판정할 수 없다(불충족 쪽)
 */
function spansLines(l: string): boolean {
  const spans = codeSpans(l);
  if (!spans) return true;
  if ([...l.matchAll(/`+/g)].some((r) => !spans.some(([a, b]) => r.index >= a && r.index < b)))
    return true;
  const t = withoutCode(l);
  const count = (re: RegExp) => t.match(re)?.length ?? 0;
  return /\]:/.test(t) || count(/\[/g) !== count(/\]/g) || linkTargets(t).open;
}

/** `](` 뒤의 링크·이미지 대상. 괄호 짝을 맞추고 이스케이프한 글자는 세지 않는다. open: 줄 끝까지 닫히지 않았다 */
function linkTargets(l: string): { targets: string[]; open: boolean } {
  const targets: string[] = [];
  let open = false;
  for (let at = l.indexOf(']('); at >= 0; at = l.indexOf('](', at + 2)) {
    let depth = 1;
    let k = at + 2;
    for (; k < l.length && depth > 0; k++) {
      if (l[k] === '\\') {
        k++;
        continue;
      }
      depth += l[k] === '(' ? 1 : l[k] === ')' ? -1 : 0;
    }
    if (depth > 0) open = true;
    targets.push(l.slice(at + 2, depth > 0 ? k : k - 1));
  }
  return { targets, open };
}

/** 코드 스팬을 공백 하나로 바꾼 줄. 스팬을 가릴 수 없으면 그대로(HTML을 더 찾는 쪽) */
function withoutCode(l: string): string {
  let out = '';
  let at = 0;
  for (const [a, b] of codeSpans(l) ?? []) {
    out += l.slice(at, a) + ' ';
    at = b;
  }
  return out + l.slice(at);
}

/**
 * 줄의 인라인 코드, 링크·이미지·참조 정의의 대상과 참조식 링크의 레이블, 맨 URL(차례를 지킨 문자열).
 * defs는 base와 head 문서에 정의된 참조 레이블이다
 */
function structure(l: string, defs: Set<string>): { code: string; links: string; urls: string } {
  // 코드 스팬을 가릴 수 없으면 줄 전체를 코드로 본다(줄이 바뀌면 불충족)
  const spans = codeSpans(l);
  const code = spans ? spans.map(([a, b]) => l.slice(a, b)) : [l];
  // 링크·이미지 대상(닫히지 않으면 줄 끝까지)
  const links = linkTargets(l).targets;
  const ref = /^ {0,3}\[[^\]]+\]:\s*(\S+)/.exec(l);
  if (ref) links.push(`ref:${ref[1]}`);
  // 참조식 링크: `[글][레이블]`의 레이블은 늘, `[레이블]`·`[레이블][]`은 문서에 정의된 레이블일 때 링크다
  for (const m of l.matchAll(/\]\[([^\]]*)\]/g)) links.push(`label:${m[1]}`);
  for (const m of l.matchAll(/\[([^[\]]+)\]/g))
    if (defs.has(label(m[1]))) links.push(`label:${label(m[1])}`);
  // 맨 URL: 스킴은 대소문자를 가리지 않고, GFM의 www. 자동 링크도 센다
  const urls = [...l.matchAll(/(?:https?:\/\/|www\.)\S+/gi)].map((m) => m[0]);
  return {
    code: JSON.stringify(code),
    links: JSON.stringify(links),
    urls: JSON.stringify(urls),
  };
}

const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]/u;
const PUNCT = new Set(['.', ',', '?', '!']);

/**
 * 바뀐 글자가 한글뿐인가(ADR-0009). 두 줄의 공통 앞·뒤를 잘라 낸 가운데(코드 포인트 단위)의 글자를 본다.
 * 한글은 늘, 띄어쓰기는 양옆이 한글일 때, 문장 부호(. , ? !)는 한쪽 옆이 한글일 때만 허용한다. 옆은 그 글자가 있는 줄에서 본다.
 * 코드·명령·링크·숫자의 변경은 이 조건에서 막히므로, 형식 판정이 코드 블록 등을 잘못 읽어도 생기는 위험은 한글 글 수정에 그친다
 */
function koreanEdit(a: string, b: string): boolean {
  const x = Array.from(a);
  const y = Array.from(b);
  let pre = 0;
  while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
  let suf = 0;
  while (
    suf < x.length - pre &&
    suf < y.length - pre &&
    x[x.length - 1 - suf] === y[y.length - 1 - suf]
  )
    suf++;
  const ok = (cs: string[], from: number, to: number) => {
    const hangul = (i: number) => i >= 0 && i < cs.length && HANGUL.test(cs[i]);
    for (let i = from; i < to; i++) {
      const c = cs[i];
      if (HANGUL.test(c)) continue;
      if (c === ' ' && hangul(i - 1) && hangul(i + 1)) continue;
      if (PUNCT.has(c) && (hangul(i - 1) || hangul(i + 1))) continue;
      return false;
    }
    return true;
  };
  return ok(x, pre, x.length - suf) && ok(y, pre, y.length - suf);
}

/** 유니코드 코드 포인트 단위 Levenshtein 거리. 상한을 넘는 것이 길이 차로 보이면 상한 + 1 */
function editDistance(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (Math.abs(x.length - y.length) > MAX_EDIT) return MAX_EDIT + 1;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
}
