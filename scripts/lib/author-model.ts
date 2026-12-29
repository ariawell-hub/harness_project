// 작성 모델 기록(ADR-0010 결정 7). 커밋 메시지 훅이 세션 기록에서 모델과 추론 강도를 읽어 커밋 트레일러
// `Harness-Author: <모델>/<추론 강도>`로 남기고, 판정이 PR의 커밋에서 다시 읽는다. 모르면 unknown이다(top 등급으로 본다).
// 세션 기록에서는 시각, 모델, 강도만 꺼낸다. 대화 내용은 돌려주지도, 출력하지도, 저장하지도 않는다.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { runSync } from './exec.ts';
import { git, gitTry, revParse } from './git.ts';
import {
  MODEL_RE,
  authorText,
  highestAuthor,
  type Author,
  type ReviewLevel,
} from './review-level.ts';

export const TRAILER = 'Harness-Author';
const UNKNOWN: Author = { model: 'unknown', effort: 'unknown' };
const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** 트레일러 값. 형식이 틀리면 unknown이다 */
export function parseAuthor(value: string): Author {
  const [model, effort, ...rest] = value.trim().split('/');
  return rest.length === 0 && MODEL_RE.test(model) && MODEL_RE.test(effort ?? '')
    ? { model, effort }
    : UNKNOWN;
}

const uniq = (authors: Author[]): Author[] => [
  ...new Map(authors.map((a) => [authorText(a), a])).values(),
];

/** 세션 기록의 한 줄에서 꺼낸 값. at은 밀리초(읽지 못하면 NaN) */
type Seen = Author & { at: number };

/** JSON 줄 파일에서 `hint`가 든 줄만 풀어 pick에 넘긴다. 깨진 줄은 건너뛴다 */
function readSeen(
  file: string,
  hint: string,
  pick: (e: Record<string, unknown>) => { model: unknown; effort: unknown } | null,
): Seen[] {
  const out: Seen[] = [];
  const clean = (v: unknown) => (typeof v === 'string' && MODEL_RE.test(v) ? v : 'unknown');
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes(hint)) continue;
    try {
      const e = JSON.parse(line) as Record<string, unknown>;
      const v = pick(e);
      if (v)
        out.push({
          at: Date.parse(String(e.timestamp)),
          model: clean(v.model),
          effort: clean(v.effort),
        });
    } catch {
      // 쓰는 중이던 줄이나 깨진 줄
    }
  }
  return out;
}

const listDir = (dir: string): string[] =>
  existsSync(dir) ? (readdirSync(dir, { recursive: true }) as string[]) : [];

/** Claude Code: 응답마다 모델과 강도가 남는다. 서브에이전트의 기록은 세션 폴더 아래에 따로 있다 */
function claudeSeen(dir: string, id: string): Seen[] {
  const pick = (e: Record<string, unknown>) => {
    const model = (e.message as { model?: unknown } | undefined)?.model;
    // '<synthetic>'은 모델의 응답이 아니라 Claude Code가 넣은 오류 표시다
    return e.type === 'assistant' && model !== '<synthetic>' ? { model, effort: e.effort } : null;
  };
  const projects = path.join(dir, 'projects');
  return (existsSync(projects) ? readdirSync(projects) : []).flatMap((p) => {
    const main = path.join(projects, p, `${id}.jsonl`);
    const sub = path.join(projects, p, id, 'subagents');
    const subs = listDir(sub).filter((f) => /^agent-.*\.jsonl$/.test(path.basename(f)));
    return [main, ...subs.map((f) => path.join(sub, f))]
      .filter((f) => existsSync(f))
      .flatMap((f) => readSeen(f, '"assistant"', pick));
  });
}

/** Codex: 턴마다 `turn_context`에 모델과 강도가 남는다 */
function codexSeen(dir: string, id: string): Seen[] {
  const sessions = path.join(dir, 'sessions');
  return listDir(sessions)
    .filter((f) => f.endsWith(`-${id}.jsonl`))
    .flatMap((f) =>
      readSeen(path.join(sessions, f), '"turn_context"', (e) =>
        e.type === 'turn_context' && e.payload
          ? (e.payload as { model: unknown; effort: unknown })
          : null,
      ),
    );
}

/**
 * 지금 세션이 `since`(밀리초, `lastCommitAt`) 뒤에 쓴 모델들. 그 커밋 때 쓰던 모델(그 앞의 마지막 기록)도 넣는다:
 * 커밋한 응답이 이어서 쓴 것일 수 있다. 세션이 없거나 기록을 읽지 못하면 unknown을 넣는다. 던지지 않는다
 */
export function sessionAuthors(o: {
  env: NodeJS.ProcessEnv;
  home: string;
  since: number;
}): Author[] {
  const sessions: [id: string | undefined, dir: string, read: typeof claudeSeen][] = [
    [
      o.env.CLAUDE_CODE_SESSION_ID,
      o.env.CLAUDE_CONFIG_DIR || path.join(o.home, '.claude'),
      claudeSeen,
    ],
    [o.env.CODEX_THREAD_ID, o.env.CODEX_HOME || path.join(o.home, '.codex'), codexSeen],
  ];
  const out = sessions
    .filter(([id]) => id)
    .flatMap(([id, dir, read]): Author[] => {
      let seen: Seen[] = [];
      try {
        if (SESSION_ID.test(id!)) seen = read(dir, id!);
      } catch {
        // 읽지 못한 기록은 모르는 모델이다
      }
      const before = seen.filter((s) => s.at < o.since).sort((a, b) => b.at - a.at);
      const used = [...before.slice(0, 1), ...seen.filter((s) => !(s.at < o.since))];
      return used.length ? used.map(({ model, effort }) => ({ model, effort })) : [UNKNOWN];
    });
  return out.length ? uniq(out) : [UNKNOWN];
}

/** 두 부모를 충돌 없이 자동으로 병합한 결과와 같은 트리인가. 확인하지 못하면 아니라고 본다 */
function isAutoMerge(cwd: string, parents: string[], tree: string): boolean {
  if (parents.length !== 2) return false;
  const r = gitTry(['merge-tree', '--write-tree', '--no-messages', ...parents], cwd);
  return r.ok && r.stdout.trim() === tree;
}

/** 커밋들(`git log`의 인자)을 쓴 모델들. 트레일러가 없는 커밋은 unknown이고, 자동으로 병합된 커밋은 세지 않는다 */
function commitAuthors(root: string, revs: string[]): Author[] {
  // 커밋 메시지에 들어갈 수 없는 NUL로 나눈다: 커밋마다 부모, 트리, 트레일러 값들(값마다 한 줄)
  const format = `%P%x00%T%x00%(trailers:key=${TRAILER},valueonly,unfold)`;
  const fields = git(['log', '-z', `--format=${format}`, ...revs], root).split('\0');
  const out: Author[] = [];
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [parents, tree, values] = fields.slice(i, i + 3);
    if (isAutoMerge(root, parents.split(' '), tree)) continue;
    out.push(...(values ? values.replace(/\n$/, '').split('\n').map(parseAuthor) : [UNKNOWN]));
  }
  return uniq(out);
}

/** PR의 커밋(base..head)을 쓴 모델들 */
export const prAuthors = (root: string, base: string, head = 'HEAD'): Author[] =>
  commitAuthors(root, [`${base}..${head}`]);

/**
 * 고쳐 쓰는(amend) 커밋을 전에 쓴 모델들. 메시지를 새로 주면(`--amend -m`) 메시지 파일에 옛 트레일러가 없어 HEAD에서 읽는다.
 * git은 훅에 작성 시각을 GIT_AUTHOR_DATE로 넘기고, amend는 HEAD의 작성 시각을 그대로 쓴다. 시각을 새로 정한 amend
 * (`--reset-author`, `--date`)는 알아보지 못한다
 */
function amendedAuthors(cwd: string, env: NodeJS.ProcessEnv): Author[] {
  const head = gitTry(['log', '-1', '--format=%ad', '--date=raw'], cwd);
  return head.ok && env.GIT_AUTHOR_DATE === `@${head.stdout.trim()}`
    ? commitAuthors(cwd, ['--no-walk', 'HEAD'])
    : [];
}

/**
 * 이 worktree에서 마지막으로 커밋한 시각(밀리초). 커밋한 적이 없으면 worktree를 만든 때다. HEAD의 커밋 시각을 쓰지 않는다:
 * 커밋하지 않은 변경을 둔 채 병합하면 HEAD가 그 변경보다 나중이 된다. 기록이 없으면 0(세션의 모델을 모두 센다)
 */
function lastCommitAt(cwd: string): number {
  const r = gitTry(['log', '-g', '--format=%gd %gs', '--date=raw', 'HEAD'], cwd);
  const moves = r.stdout.split('\n').filter((l) => l.startsWith('HEAD@{'));
  const move = moves.find((l) => /^HEAD@\{[^}]*\} commit\b/.test(l)) ?? moves.at(-1);
  return Number(/^HEAD@\{(\d+)/.exec(move ?? '')?.[1] ?? 0) * 1000;
}

/** `git commit -v`가 메시지 아래에 diff를 붙일 때 긋는 줄. git은 여기부터 버린다 */
const SCISSORS = /^.+ -{24} >8 -{24}$/m;

/**
 * 커밋 메시지 파일에 작성 모델 트레일러를 넣는다(commit-msg 훅). 이미 있으면(amend, cherry-pick) 더 높은 등급의 값일
 * 때만 더한다. 어느 줄이 트레일러인지는 git이 정한다(본문에 적은 예시는 트레일러가 아니다). 자동으로 병합된 커밋과 내용이
 * 없는 메시지(git이 커밋을 취소한다)는 건드리지 않는다
 */
export function stampAuthor(o: {
  file: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  home: string;
  levels: ReviewLevel[];
}): void {
  const text = readFileSync(o.file, 'utf8');
  const message = text.slice(0, SCISSORS.exec(text)?.index);
  // 주석 글자는 설정마다 다르므로 git으로 걷어 낸다
  const bare = runSync('git', ['stripspace', '--strip-comments'], { cwd: o.cwd, input: message });
  if (bare.code === 0 && !bare.stdout) return;
  const merging = revParse('MERGE_HEAD', o.cwd);
  if (merging) {
    const tree = gitTry(['write-tree'], o.cwd);
    if (tree.ok && isAutoMerge(o.cwd, ['HEAD', merging], tree.stdout.trim())) return;
  }
  // `--no-divider`: 본문의 `---` 줄을 패치의 시작으로 읽지 않게 한다
  const trailers = (...args: string[]) =>
    git(['interpret-trailers', '--no-divider', ...args, o.file], o.cwd);
  const old = trailers('--parse')
    .split('\n')
    .filter((l) => l.toLowerCase().startsWith(`${TRAILER.toLowerCase()}:`))
    .map((l) => parseAuthor(l.slice(TRAILER.length + 1)));
  const amended = amendedAuthors(o.cwd, o.env);
  const now = sessionAuthors({ env: o.env, home: o.home, since: lastCommitAt(o.cwd) });
  const author = highestAuthor([...old, ...amended, ...now], o.levels) ?? UNKNOWN;
  const trailer = `${TRAILER}: ${authorText(author)}`;
  // 있던 줄을 지우는 replace는 쓰지 않는다: git은 키의 앞부분만 같아도(`Harness:`) 같은 트레일러로 보고 지운다
  trailers('--in-place', '--if-exists', 'addIfDifferent', '--trailer', trailer);
}

const HOOK_MARK = 'harness-author-hook';
/** 공유 훅 폴더(`.git/hooks`)에 두는 연결 스크립트. main 체크아웃의 코드를 부른다 */
const HOOK = `#!/bin/sh
# ${HOOK_MARK}: 커밋 메시지에 작성 모델(${TRAILER})을 적는다(ADR-0010). \`harness.ts start\`가 이 파일을 둔다.
# 적지 못해도 커밋을 막지 않는다. 트레일러가 없는 커밋은 모르는 모델이 쓴 것으로 본다.
f="$(dirname "$0")/../../scripts/hooks/commit-msg.ts"
if [ -f "$f" ]; then node "$f" "$1" || :; fi
`;

/**
 * commit-msg 훅을 둔다. 다른 훅 폴더를 쓰도록 설정된 리포(`elsewhere`)와 남의 commit-msg 훅이 있는 리포(`foreign`)에는
 * 두지 않는다. 그 리포의 커밋은 작성 모델을 모르는 것으로 남는다
 */
export function installCommitHook(main: string): 'installed' | 'ok' | 'foreign' | 'elsewhere' {
  const dir = path.join(main, '.git', 'hooks');
  if (path.resolve(main, git(['rev-parse', '--git-path', 'hooks'], main)) !== path.resolve(dir))
    return 'elsewhere';
  const file = path.join(dir, 'commit-msg');
  const cur = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (cur === HOOK) return 'ok';
  if (cur !== null && !cur.includes(HOOK_MARK)) return 'foreign';
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, HOOK);
  chmodSync(file, 0o755);
  return 'installed';
}
