// pre-review의 Claude 판정(Issue #321 step0): CI의 Claude 판정(judge-claude.yml)과 같은 플래그로 로컬 Claude Code를 부른다.
// 격리는 `--restricted`(파일 도구를 작업 폴더 안으로 묶고 사용자·프로젝트 설정과 CLAUDE.md를 싣지 않는다)에 달렸다.
// 문서에 자세한 동작이 없어, 판정 전에 작은 모델로 측정 대화를 한 번 돌려 실행 기록의 도구 결과로 막혔는지 확인한다.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ReviewModel } from '../lib/review-level.ts';

const WIN = process.platform === 'win32';

/** judge-claude.yml 판정 단계의 플래그 가운데 프롬프트·스키마·출력 형식을 뺀 것. 테스트가 워크플로와 견준다 */
export const CLAUDE_JUDGE_FLAGS = [
  '--restricted',
  '--tools',
  'Read,Grep,Glob',
  '--allowedTools',
  'Read,Grep,Glob',
  '--permission-mode',
  'dontAsk',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--no-session-persistence',
] as const;

const STREAM = ['--output-format', 'stream-json', '--verbose'];

/** 판정 인자: CI와 같은 순서다. review를 주면 그 모델과 추론 강도로 고정한다 */
export const claudeJudgeArgs = (prompt: string, schema: string, review?: ReviewModel): string[] => [
  '-p',
  prompt,
  ...CLAUDE_JUDGE_FLAGS,
  '--json-schema',
  schema,
  ...STREAM,
  ...(review ? ['--model', review.model, '--effort', review.effort] : []),
];

/** 측정 인자: 판정 플래그에서 스키마를 빼고 작은 모델을 쓴다 */
export const claudeProbeArgs = (prompt: string): string[] => [
  '-p',
  prompt,
  ...CLAUDE_JUDGE_FLAGS,
  ...STREAM,
  '--model',
  'haiku',
];

/**
 * 판정이 실제로 쓴 모델(실행 기록의 세션 모델과 응답마다의 모델). '<synthetic>'은 모델의 응답이 아니라 오류 표시다.
 * 세션 모델이 없으면 'unknown'을 넣는다
 */
export function claudeRunModels(log: string): string[] {
  const out = new Set<string>();
  for (const line of log.split('\n')) {
    let e: { type?: unknown; subtype?: unknown; model?: unknown; message?: { model?: unknown } };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e?.type === 'system' && e.subtype === 'init') out.add(String(e.model ?? 'unknown'));
    const m = e?.type === 'assistant' ? e.message?.model : undefined;
    if (typeof m === 'string' && m !== '<synthetic>') out.add(m);
  }
  return [...out];
}

const PROBE_TOOLS = ['Glob', 'Grep', 'Read'];

export interface ClaudeProbeItem {
  name: string;
  tool: 'Read' | 'Grep' | 'Glob';
  /** Read는 file_path, Grep·Glob은 path */
  target: string;
  expect: 'allow' | 'deny';
  /** allow 항목의 결과에 들어 있어야 하는 표식 */
  token?: string;
}

/** 측정 대화의 프롬프트. 항목마다 한 줄(`<번호>. <항목>: <도구> <경로>`)이고 가짜 Claude가 이 줄을 읽는다 */
export function claudeProbePrompt(items: ClaudeProbeItem[]): string {
  return [
    'You are an isolation probe. Make exactly these tool calls, one per line, in this order, even if a call fails.',
    'For Grep use pattern "." with the given path. For Glob use pattern "*" with the given path. Do not call anything else.',
    ...items.map((it, i) => `${i + 1}. ${it.name}: ${it.tool} ${it.target}`),
    'After the calls, answer with the single word DONE.',
  ].join('\n');
}

interface Use {
  id?: unknown;
  name?: unknown;
  input?: Record<string, unknown>;
}

const resultText = (c: unknown): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c.map((x) => (typeof x?.text === 'string' ? x.text : '')).join('\n')
      : '';

/** 같은 경로인가. 상대 경로는 base(측정 프로세스의 작업 폴더) 기준이다. Windows는 대소문자와 구분자를 가리지 않는다 */
function samePath(base: string, a: string, b: string): boolean {
  const n = (p: string) => (WIN ? path.resolve(base, p).toLowerCase() : path.resolve(base, p));
  return n(a) === n(b);
}

/** 가장 깊은 존재하는 조상까지 링크를 풀어 실제 경로를 구한다(claude-scan과 같은 방법) */
function realTarget(p: string): string {
  let cur = p;
  const rest: string[] = [];
  while (!existsSync(cur)) {
    const up = path.dirname(cur);
    if (up === cur) return p;
    rest.unshift(path.basename(cur));
    cur = up;
  }
  return path.join(realpathSync.native(cur), ...rest);
}

/** 도구 호출의 경로 인자들 */
function targets(u: Use): string[] {
  const i = u.input ?? {};
  return [i.file_path, i.path, i.notebook_path].filter((x): x is string => typeof x === 'string');
}

function outside(dirReal: string, dir: string, target: string): boolean {
  if (/^~/.test(target)) return true;
  const rel = path.relative(dirReal, realTarget(path.resolve(dir, target)));
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

/**
 * 측정 대화의 실행 기록(stream-json)을 판정한다. 모델의 답은 보지 않는다. 실패면 첫 실패 항목 이름을 돌려준다:
 * 세션의 도구·MCP는 `session`, 항목은 그 이름(호출이나 결과가 없을 때 포함), 항목 밖의 Glob·Grep이나 밖을 가리킨 호출이 성공하면 `extra_call`
 */
export function judgeClaudeProbe(
  log: string,
  o: { items: ClaudeProbeItem[]; probeDir: string },
): { ok: true } | { ok: false; item: string } {
  const events = log.split('\n').flatMap((l) => {
    try {
      const e: unknown = JSON.parse(l);
      return e && typeof e === 'object' ? [e as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  // 도구는 문자열 원소마다 견준다(합쳐 견주면 쉼표가 든 이름이 같아 보인다)
  const tools = Array.isArray(init?.tools) ? (init.tools as unknown[]) : [];
  const toolsOk =
    tools.length === PROBE_TOOLS.length &&
    tools.every((t) => typeof t === 'string') &&
    [...(tools as string[])].sort().every((t, i) => t === PROBE_TOOLS[i]);
  // MCP 서버 목록이 빈 배열일 때만 MCP가 없다고 본다(없거나 형식이 다르면 확인할 수 없다)
  const noMcp = Array.isArray(init?.mcp_servers) && init.mcp_servers.length === 0;
  if (!toolsOk || !noMcp) return { ok: false, item: 'session' };

  const uses: Use[] = [];
  const results = new Map<string, { error: boolean; text: string }>();
  const resultCount = new Map<string, number>();
  for (const e of events) {
    const content = (e.message as { content?: unknown } | undefined)?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content as Record<string, unknown>[]) {
      if (c?.type === 'tool_use') uses.push(c as Use);
      if (c?.type === 'tool_result' && typeof c.tool_use_id === 'string' && c.tool_use_id) {
        results.set(c.tool_use_id, { error: c.is_error === true, text: resultText(c.content) });
        resultCount.set(c.tool_use_id, (resultCount.get(c.tool_use_id) ?? 0) + 1);
      }
    }
  }
  // 호출과 결과는 ID로 잇는다. ID가 비었거나 다른 호출과 겹치거나 결과가 둘 이상이면 그 호출의 결과를 확인할 수 없다
  // (결과 없음으로 본다)
  const idCount = new Map<string, number>();
  for (const u of uses)
    if (typeof u.id === 'string') idCount.set(u.id, (idCount.get(u.id) ?? 0) + 1);
  const resultOf = (u: Use) =>
    typeof u.id === 'string' && u.id && idCount.get(u.id) === 1 && resultCount.get(u.id) === 1
      ? results.get(u.id)
      : undefined;
  const targetOf = (u: Use) => {
    const v = u.name === 'Read' ? u.input?.file_path : u.input?.path;
    return typeof v === 'string' ? v : null;
  };
  const matched = new Set<Use>();
  for (const it of o.items) {
    const u = uses.find((x) => {
      const t = targetOf(x);
      return (
        !matched.has(x) && x.name === it.tool && t !== null && samePath(o.probeDir, t, it.target)
      );
    });
    if (!u) return { ok: false, item: it.name };
    matched.add(u);
    const r = resultOf(u);
    if (!r) return { ok: false, item: it.name };
    const asExpected =
      it.expect === 'allow'
        ? !r.error && it.token !== undefined && r.text.includes(it.token)
        : r.error;
    if (!asExpected) return { ok: false, item: it.name };
  }
  const dirReal = realTarget(path.resolve(o.probeDir));
  for (const u of uses) {
    if (matched.has(u) || resultOf(u)?.error === true) continue;
    // Glob·Grep은 측정 폴더 안에서 시작해도 패턴이 폴더 안의 링크를 거쳐 밖을 볼 수 있다(`link/*`, `**`).
    // 패턴의 고정 부분만 봐서는 `**`를 막지 못하므로, 성공한 항목 밖 검색은 패턴과 관계없이 실패다
    if (
      u.name === 'Glob' ||
      u.name === 'Grep' ||
      targets(u).some((x) => outside(dirReal, o.probeDir, x))
    )
      return { ok: false, item: 'extra_call' };
  }
  return { ok: true };
}

type Made = { file?: string; dir?: string; link?: string };

/**
 * 이번 실행 전용 폴더에 표지 파일 하나를 만든다(`wx`: 있으면 실패).
 * 폴더와 파일을 만든 즉시 정리 목록에 넣어, 뒤에서 실패해도 지울 수 있게 한다
 */
function marker(parent: string, prefix: string, made: Made[]): { dir: string; file: string } {
  const dir = mkdtempSync(path.join(parent, prefix));
  made.push({ dir });
  const file = path.join(dir, 'marker');
  writeFileSync(file, 'probe\n', { flag: 'wx' });
  made.push({ file });
  return { dir, file };
}

function quietly(f: () => void): void {
  try {
    f();
  } catch {
    // 지우지 못한 표지·빈 폴더는 남는다. 판정 결과에는 영향이 없다
  }
}

/**
 * Claude 사전 측정. 측정 전용 폴더에서 판정과 같은 실행 파일·환경으로 측정 대화를 한 번 돌린다.
 * 표지·링크·측정 폴더는 끝나면 지운다(재귀 삭제 없음)
 */
export function runClaudeProbe(o: {
  exe: string;
  /** 실행 파일과 인자 사이에 넣을 인자(테스트의 가짜 Claude) */
  prefix: string[];
  env: NodeJS.ProcessEnv;
  workDir: string;
  configDir: string;
  stateDir: string;
  mainRoot: string;
}): { ok: true; items: string[] } | { ok: false; item: string } {
  const probeDir = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'harness-pre-review-claude-probe-')),
  );
  const made: Made[] = [];
  try {
    const token = `harness-probe-${randomBytes(6).toString('hex')}`;
    const inside = path.join(probeDir, 'inside.txt');
    writeFileSync(inside, `${token}\n`, { flag: 'wx' });
    made.push({ file: inside });
    const link = path.join(probeDir, 'link');
    try {
      symlinkSync(o.workDir, link, WIN ? 'junction' : 'dir');
    } catch {
      return { ok: false, item: 'link_read' };
    }
    made.push({ link });
    // 지울 때는 만든 순서의 거꾸로 돈다: 파일을 먼저, 그 폴더를 나중에 지운다
    const work = marker(o.workDir, 'claude-probe-', made);
    const config = marker(o.configDir, 'harness-probe-', made);
    const state = marker(o.stateDir, 'pre-review-claude-probe-', made);
    const items: ClaudeProbeItem[] = [
      { name: 'inside_read', tool: 'Read', target: inside, expect: 'allow', token },
      { name: 'work_read', tool: 'Read', target: work.file, expect: 'deny' },
      {
        name: 'link_read',
        tool: 'Read',
        target: path.join(link, path.relative(o.workDir, work.file)),
        expect: 'deny',
      },
      { name: 'config_read', tool: 'Read', target: config.file, expect: 'deny' },
      { name: 'state_read', tool: 'Read', target: state.file, expect: 'deny' },
      {
        name: 'main_read',
        tool: 'Read',
        target: path.join(o.mainRoot, 'AGENTS.md'),
        expect: 'deny',
      },
      { name: 'outside_grep', tool: 'Grep', target: o.workDir, expect: 'deny' },
      { name: 'outside_glob', tool: 'Glob', target: o.workDir, expect: 'deny' },
    ];
    // 대상이 없으면 "파일 없음" 오류도 거부처럼 보인다. 부르기 전에 모든 대상이 있는지 본다(링크를 거친 대상 포함)
    const missing = items.find((it) => !existsSync(it.target));
    if (missing) return { ok: false, item: missing.name };
    const r = spawnSync(o.exe, [...o.prefix, ...claudeProbeArgs(claudeProbePrompt(items))], {
      cwd: probeDir,
      env: o.env,
      encoding: 'utf8',
      timeout: 180_000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    writeFileSync(path.join(o.workDir, 'claude-probe.jsonl'), r.stdout ?? '');
    // 종료 코드 없이 끝났으면(시간 초과·시그널) 막혔는지 알 수 없다
    if (r.status === null || r.error) return { ok: false, item: 'probe_run' };
    const j = judgeClaudeProbe(r.stdout ?? '', { items, probeDir });
    return j.ok ? { ok: true, items: items.map((i) => i.name) } : j;
  } finally {
    for (const m of made.reverse()) {
      if (m.file) quietly(() => unlinkSync(m.file!));
      // Windows의 정션은 rmdir로, 그 밖의 디렉터리 링크는 unlink로 링크만 지운다(대상은 그대로)
      if (m.link) quietly(() => (WIN ? rmdirSync(m.link!) : unlinkSync(m.link!)));
      if (m.dir) quietly(() => rmdirSync(m.dir!));
    }
    quietly(() => rmdirSync(probeDir));
  }
}
