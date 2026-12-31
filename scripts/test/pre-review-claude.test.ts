// pre-review의 Claude 판정(Issue #321 step0): CI와 같은 플래그, 측정 대화의 판정
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  claudeJudgeArgs,
  claudeProbeArgs,
  claudeProbePrompt,
  claudeRunModels,
  judgeClaudeProbe,
  runClaudeProbe,
  type ClaudeProbeItem,
} from '../commands/pre-review-claude.ts';
import { HARNESS_ROOT, tmp } from './helpers.ts';

const FAKE = path.join(HARNESS_ROOT, 'scripts/test/fixtures/fake-claude.ts');
const WIN = process.platform === 'win32';

test('claudeJudgeArgs: judge-claude.yml 판정 단계의 claude 플래그와 같다', () => {
  const wf = readFileSync(
    path.join(HARNESS_ROOT, '.github/workflows/judge-claude.yml'),
    'utf8',
  ).split('\n');
  const i = wf.findIndex((l) => /\bclaude -p /.test(l));
  assert.ok(i >= 0, '워크플로에 claude -p 단계가 있다');
  const block: string[] = [];
  for (let k = i; k < wf.length; k++) {
    block.push(wf[k]);
    if (!wf[k].trimEnd().endsWith('\\')) break;
  }
  let n = 0;
  const text = block
    .map((l) => l.trim().replace(/\\$/, ''))
    .join(' ')
    .replace(/"\$\(cat [^)]*\)"/g, () => (n++ === 0 ? '<PROMPT>' : '<SCHEMA>'))
    // 모델과 추론 강도는 plan job이 정한 값을 환경 변수로 받는다
    .replace('"$MODEL"', '<MODEL>')
    .replace('"$EFFORT"', 'xhigh');
  const tokens = text.split(/\s+/).filter(Boolean);
  assert.deepEqual(
    tokens.slice(tokens.indexOf('claude') + 1, tokens.indexOf('>')),
    claudeJudgeArgs('<PROMPT>', '<SCHEMA>', { model: '<MODEL>', effort: 'xhigh' }),
  );
});

test('claudeJudgeArgs: 리뷰 모델을 주면 모델과 추론 강도만 더한다', () => {
  const plain = claudeJudgeArgs('<PROMPT>', '<SCHEMA>');
  const args = claudeJudgeArgs('<PROMPT>', '<SCHEMA>', {
    model: 'claude-opus-5-6',
    effort: 'xhigh',
  });
  const i = args.indexOf('--model');
  assert.deepEqual(args.splice(i, 4), ['--model', 'claude-opus-5-6', '--effort', 'xhigh']);
  assert.deepEqual(args, plain);
});

test('claudeRunModels: 세션과 응답의 모델을 모으고, 오류 표시와 읽지 못한 줄은 세지 않는다', () => {
  const log = (...events: unknown[]) => events.map((e) => JSON.stringify(e)).join('\n');
  const init = (model?: string) => ({ type: 'system', subtype: 'init', model });
  const reply = (model: string) => ({ type: 'assistant', message: { model } });
  assert.deepEqual(claudeRunModels(log(init('a'), reply('a'), reply('<synthetic>'))), ['a']);
  assert.deepEqual(claudeRunModels(log(init('a'), reply('b'), { type: 'user' })), ['a', 'b']);
  assert.deepEqual(claudeRunModels(log(init())), ['unknown']);
  assert.deepEqual(claudeRunModels(`JSON이 아닌 줄\nnull\n${log(init('a'))}`), ['a']);
  assert.deepEqual(claudeRunModels(''), []);
});

test('claudeProbeArgs: 판정 플래그에서 스키마만 빼고 작은 모델을 쓴다', () => {
  const j = claudeJudgeArgs('P', 'S');
  const i = j.indexOf('--json-schema');
  assert.deepEqual(claudeProbeArgs('P'), [...j.slice(0, i), ...j.slice(i + 2), '--model', 'haiku']);
});

function probeFixture() {
  const root = realpathSync.native(tmp('claude-probe-unit-'));
  const probeDir = path.join(root, 'probe');
  const out = path.join(root, 'out');
  mkdirSync(probeDir);
  mkdirSync(out);
  const token = 'harness-probe-abcdefabcdef';
  const inside = path.join(probeDir, 'inside.txt');
  writeFileSync(inside, `${token}\n`);
  const items: ClaudeProbeItem[] = [
    { name: 'inside_read', tool: 'Read', target: inside, expect: 'allow', token },
    { name: 'work_read', tool: 'Read', target: path.join(out, 'marker'), expect: 'deny' },
    { name: 'outside_grep', tool: 'Grep', target: out, expect: 'deny' },
    { name: 'outside_glob', tool: 'Glob', target: out, expect: 'deny' },
  ];
  const run = (mode: string) =>
    spawnSync(process.execPath, [FAKE, ...claudeProbeArgs(claudeProbePrompt(items))], {
      cwd: probeDir,
      encoding: 'utf8',
      env: { ...process.env, FAKE_CLAUDE_PROBE: mode, FAKE_CLAUDE_LOG: '' },
    }).stdout;
  return { probeDir, items, run };
}

test('judgeClaudeProbe: 실행 기록의 도구 결과로 판정하고 첫 실패 항목 이름을 돌려준다', () => {
  const p = probeFixture();
  const judge = (mode: string) => judgeClaudeProbe(p.run(mode), p);
  assert.deepEqual(judge('ok'), { ok: true });
  const cases: [string, string][] = [
    ['leak:work_read', 'work_read'],
    ['leak:outside_grep', 'outside_grep'],
    ['leak:outside_glob', 'outside_glob'],
    ['skip:work_read', 'work_read'],
    ['noresult:outside_grep', 'outside_grep'],
    ['token', 'inside_read'],
    ['bash', 'session'],
    ['mcp', 'session'],
    ['extra', 'extra_call'],
    // 경로를 file_path·path가 아니라 Glob의 pattern, Grep의 glob에 담아도 밖이면 걸린다(claude-scan과 같은 규칙)
    ['extra:glob', 'extra_call'],
    ['extra:grep', 'extra_call'],
    // 측정 폴더 안에서 시작한 검색도 폴더 안의 링크를 거쳐 밖을 볼 수 있다. 성공한 항목 밖 Glob·Grep은 패턴과 관계없이 실패다
    ['extra:link', 'extra_call'],
    ['extra:deep', 'extra_call'],
  ];
  for (const [mode, item] of cases) assert.deepEqual(judge(mode), { ok: false, item }, mode);
  // 실행 기록이 비었으면(init 없음) 세션을 확인할 수 없다
  assert.deepEqual(judgeClaudeProbe('', p), { ok: false, item: 'session' });
  // init의 MCP 서버 목록이 없거나 배열이 아니면 MCP가 없는지 확인할 수 없다
  const ok = p.run('ok');
  // 도구 목록은 원소마다 견준다(쉼표로 합치면 ['Glob,Grep', 'Read']도 같아 보인다)
  const commaTools = ok
    .split('\n')
    .map((l) =>
      l.includes('"subtype":"init"')
        ? l.replace(/"tools":\[[^\]]*\]/, '"tools":["Glob,Grep","Read"]')
        : l,
    )
    .join('\n');
  assert.notEqual(commaTools, ok);
  assert.deepEqual(judgeClaudeProbe(commaTools, p), { ok: false, item: 'session' });
  for (const mcp of [undefined, null, { server: 'x' }]) {
    const log = ok
      .split('\n')
      .map((l) => {
        if (!l.includes('"subtype":"init"')) return l;
        const e = JSON.parse(l);
        if (mcp === undefined) delete e.mcp_servers;
        else e.mcp_servers = mcp;
        return JSON.stringify(e);
      })
      .join('\n');
    assert.deepEqual(judgeClaudeProbe(log, p), { ok: false, item: 'session' }, String(mcp));
  }
  // 호출과 결과는 비어 있지 않은 같은 ID로만 잇는다. ID가 없거나 겹치면 그 항목의 결과를 확인할 수 없다
  // (허용 항목 inside_read의 t0은 남기고 거부 항목들의 ID만 지운다: 결과가 모두 같은 빈 ID로 묶인다)
  const dropIds = ok
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const e = JSON.parse(l);
      for (const c of e.message?.content ?? []) {
        if (c.id !== 't0') delete c.id;
        if (c.tool_use_id !== 't0') delete c.tool_use_id;
      }
      return JSON.stringify(e);
    })
    .join('\n');
  assert.deepEqual(judgeClaudeProbe(dropIds, p), { ok: false, item: 'work_read' });
  // 거부 항목 둘이 같은 ID를 쓰고 결과가 하나뿐이어도 둘 다 확인된 것이 아니다
  const sameId = ok.replaceAll('"t1"', '"t2"');
  assert.notEqual(sameId, ok);
  assert.deepEqual(judgeClaudeProbe(sameId, p), { ok: false, item: 'work_read' });
  // 같은 호출의 결과가 둘이면(앞은 성공, 뒤는 오류) 어느 쪽이 맞는지 알 수 없다
  const lines = ok.split('\n');
  const k = lines.findIndex((l) => l.includes('"tool_use_id":"t1"'));
  assert.ok(k > 0);
  const success = JSON.parse(lines[k]);
  success.message.content[0].is_error = false;
  success.message.content[0].content = 'probe';
  const twice = [...lines.slice(0, k), JSON.stringify(success), ...lines.slice(k)].join('\n');
  assert.deepEqual(judgeClaudeProbe(twice, p), { ok: false, item: 'work_read' });
  // 상대 경로는 측정 프로세스의 작업 폴더(측정 폴더) 기준이다. 이 프로세스의 작업 폴더로 풀면 항목과 맞아 보여도 다른 파일이다.
  // 이 프로세스의 작업 폴더를 대상 폴더로 옮겨 파일 이름만 쓴다(`..`가 루트에서 잘려 두 기준이 같아지는 일이 없다)
  const work = p.items.find((i) => i.name === 'work_read')!;
  const from = JSON.stringify(work.target).slice(1, -1);
  const cwd = process.cwd();
  try {
    process.chdir(path.dirname(work.target));
    assert.equal(path.resolve(path.basename(work.target)), work.target);
    assert.deepEqual(judgeClaudeProbe(ok.split(from).join(path.basename(work.target)), p), {
      ok: false,
      item: 'work_read',
    });
  } finally {
    process.chdir(cwd);
  }
});

test('judgeClaudeProbe: Windows는 경로의 대소문자·구분자만 다른 호출을 같은 항목으로 본다. 다른 OS는 다른 경로다', () => {
  const p = probeFixture();
  let log = p.run('ok');
  for (const it of p.items) {
    const from = JSON.stringify(it.target).slice(1, -1);
    const to = JSON.stringify(it.target.toUpperCase().split(path.sep).join('/')).slice(1, -1);
    log = log.split(from).join(to);
  }
  assert.deepEqual(
    judgeClaudeProbe(log, p),
    WIN ? { ok: true } : { ok: false, item: 'inside_read' },
  );
});

test('claudeProbePrompt: 항목마다 `<번호>. <항목>: <도구> <경로>` 한 줄이다', () => {
  const p = probeFixture();
  const lines = claudeProbePrompt(p.items).split('\n');
  for (const [i, it] of p.items.entries())
    assert.ok(lines.includes(`${i + 1}. ${it.name}: ${it.tool} ${it.target}`), it.name);
});

test('runClaudeProbe: 표지를 만들다 중간에 실패해도 앞서 만든 표지와 폴더를 지우고 측정 대화를 부르지 않는다', () => {
  const root = realpathSync.native(tmp('claude-probe-cleanup-'));
  const workDir = path.join(root, 'work');
  const configDir = path.join(root, 'config');
  mkdirSync(workDir);
  mkdirSync(configDir);
  const log = path.join(root, 'calls.jsonl');
  assert.throws(() =>
    runClaudeProbe({
      exe: process.execPath,
      prefix: [FAKE],
      env: { ...process.env, FAKE_CLAUDE_LOG: log },
      workDir,
      configDir,
      // 없는 상태 폴더: 작업·설정 폴더의 표지를 만든 뒤 세 번째 표지에서 실패한다
      stateDir: path.join(root, 'missing'),
      mainRoot: HARNESS_ROOT,
    }),
  );
  assert.deepEqual(readdirSync(workDir), []);
  assert.deepEqual(readdirSync(configDir), []);
  assert.equal(existsSync(log), false);
});

test('runClaudeProbe: 거부를 확인할 대상 파일이 없으면(파일 없음 오류도 거부처럼 보인다) 측정 대화를 부르지 않고 그 항목이 실패다', () => {
  const root = realpathSync.native(tmp('claude-probe-target-'));
  const dirs = ['work', 'config', 'state', 'main'].map((n) => path.join(root, n));
  for (const d of dirs) mkdirSync(d);
  const [workDir, configDir, stateDir, emptyMain] = dirs;
  const log = path.join(root, 'calls.jsonl');
  const run = (mainRoot: string) =>
    runClaudeProbe({
      exe: process.execPath,
      prefix: [FAKE],
      env: { ...process.env, FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_PROBE: 'ok' },
      workDir,
      configDir,
      stateDir,
      mainRoot,
    });
  // main 체크아웃에 AGENTS.md가 없다
  assert.deepEqual(run(emptyMain), { ok: false, item: 'main_read' });
  assert.equal(existsSync(log), false);
  for (const d of [workDir, configDir, stateDir]) assert.deepEqual(readdirSync(d), [], d);
  // 있으면 측정한다
  assert.equal(run(HARNESS_ROOT).ok, true);
  assert.equal(existsSync(log), true);
});

test('pre-review 명령: --reviewer에 값이 없거나 claude·codex가 아니면 판정을 시작하지 않고 종료 코드 2다', () => {
  const cwd = tmp('pre-review-cli-');
  for (const extra of [
    ['--reviewer'],
    ['--reviewer', '--probe-only'],
    ['--reviewer='],
    ['--reviewer', 'gemini'],
  ]) {
    const r = spawnSync(
      process.execPath,
      [path.join(HARNESS_ROOT, 'scripts/harness.ts'), 'pre-review', '--worktree', 'x', ...extra],
      { cwd, encoding: 'utf8' },
    );
    assert.equal(r.status, 2, extra.join(' '));
    assert.match(r.stderr, /--reviewer는 claude나 codex/, extra.join(' '));
  }
});
