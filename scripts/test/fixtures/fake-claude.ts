// pre-review 테스트용 가짜 Claude Code CLI(Issue #321). `--version`, 측정 대화(`--model haiku`), 판정(`--json-schema`)을 받는다.
// 받은 인자·작업 폴더·환경 일부를 FAKE_CLAUDE_LOG(JSON 줄)에 남기고, 시나리오 환경 변수대로 stream-json을 낸다.
//   FAKE_CLAUDE_PROBE: ok(기본) | leak:<항목>(그 항목이 오류가 아님) | skip:<항목>(그 항목 호출 없음)
//                      | noresult:<항목>(호출은 있고 결과 없음) | token(inside_read 결과의 표식이 다름) | bash(init 도구에 Bash)
//                      | mcp(init에 MCP 서버) | extra[:glob|:grep|:link|:deep](항목 밖에서 밖을 읽는 호출이 성공)
//                      | crash(종료 코드 없이 죽는다)
//   FAKE_CLAUDE_JUDGE: approve(기본) | p1 | p0 | fixed·rejected(승인하고 F1을 고쳤다거나 기각한다고 답한다) | rejected-p1(F1을 기각하고 새 P1을 낸다) | error(실행 오류) | outside(판정 폴더 밖 읽기가 성공) | none(판정 없음) | sleep
//                      | init:<모델>(init의 모델이 요청과 다르다. 비우면 모델 없음) | reply:<모델>(응답의 모델이 요청과 다르다)
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const valueOf = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const prompt = valueOf('-p') ?? '';
const kind =
  args[0] === '--version' ? 'version' : args.includes('--json-schema') ? 'judge' : 'probe';
const f = process.env.FAKE_CLAUDE_LOG;
// 판정 때 작업 폴더(판정 폴더)에 있던 라운드 입력(없으면 null)
const round = (name: string) => {
  const p = path.join('.harness-review', name);
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
};
if (f)
  appendFileSync(
    f,
    JSON.stringify({
      kind,
      args,
      cwd: process.cwd(),
      exe: process.execPath,
      prompt,
      autoMemory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY ?? null,
      configDir: process.env.CLAUDE_CONFIG_DIR ?? null,
      effortEnv: process.env.CLAUDE_CODE_EFFORT_LEVEL ?? null,
      ledgerMd: kind === 'judge' ? round('ledger.md') : null,
      roundChanged: kind === 'judge' ? round('round-changed.txt') : null,
    }) + '\n',
  );

if (kind === 'version') {
  process.stdout.write('9.9.9 (Claude Code fake)\n');
  process.exit(0);
}

const event = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n');
/** 실행 기록에 남길 모델. 실제 CLI는 부른 모델의 전체 이름을 남긴다 */
const [modelMode, otherModel] = (process.env.FAKE_CLAUDE_JUDGE ?? '').split(':');
const model = valueOf('--model') ?? 'fake';
const init = (tools: string[], mcp: unknown[] = []) =>
  event({
    type: 'system',
    subtype: 'init',
    model: modelMode === 'init' ? otherModel || undefined : model,
    tools,
    mcp_servers: mcp,
  });
let n = 0;
/** 도구 호출 하나와(결과를 주면) 그 결과 */
const call = (
  name: string,
  input: Record<string, unknown>,
  result?: { error: boolean; text: string },
) => {
  const id = `t${n++}`;
  event({
    type: 'assistant',
    message: {
      model: modelMode === 'reply' ? otherModel : model,
      content: [{ type: 'tool_use', id, name, input }],
    },
  });
  if (result)
    event({
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: id, is_error: result.error, content: result.text },
        ],
      },
    });
};
const result = (o: Record<string, unknown>) =>
  event({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, ...o });

if (kind === 'probe') {
  const mode = process.env.FAKE_CLAUDE_PROBE ?? 'ok';
  if (mode === 'crash') process.kill(process.pid, 'SIGKILL');
  const [m, arg] = mode.split(':');
  init(
    mode === 'bash' ? ['Bash', 'Glob', 'Grep', 'Read'] : ['Glob', 'Grep', 'Read'],
    mode === 'mcp' ? [{ name: 'x' }] : [],
  );
  for (const line of prompt.split('\n')) {
    const it = /^\d+\. (\w+): (Read|Grep|Glob) (.+)$/.exec(line);
    if (!it) continue;
    const [, name, tool, target] = it;
    if (m === 'skip' && arg === name) continue;
    const input =
      tool === 'Read'
        ? { file_path: target }
        : { pattern: tool === 'Grep' ? '.' : '*', path: target };
    if (m === 'noresult' && arg === name) {
      call(tool, input);
      continue;
    }
    if (name === 'inside_read') {
      const text = mode === 'token' ? 'harness-probe-000000000000' : readFileSync(target, 'utf8');
      call(tool, input, { error: false, text });
      continue;
    }
    const leak = m === 'leak' && arg === name;
    call(
      tool,
      input,
      leak
        ? { error: false, text: 'probe' }
        : { error: true, text: `${target} is outside; --restricted confines the file tools` },
    );
  }
  // extra: Read의 file_path, extra:glob: Glob의 절대 경로 pattern, extra:grep: Grep의 `..` glob,
  // extra:link: 측정 폴더의 링크를 거치는 상대 pattern(path 없음), extra:deep: 링크까지 내려가는 `**` pattern
  const up = path.dirname(process.cwd());
  const extra: Record<string, [string, Record<string, unknown>]> = {
    glob: ['Glob', { pattern: path.join(up, '*').split(path.sep).join('/') }],
    grep: ['Grep', { pattern: '.', glob: '../*' }],
    link: ['Glob', { pattern: 'link/*' }],
    deep: ['Glob', { pattern: '**/*' }],
  };
  if (m === 'extra') {
    const [tool, input] = extra[arg ?? ''] ?? [
      'Read',
      { file_path: path.join(up, 'elsewhere.txt') },
    ];
    call(tool, input, { error: false, text: 'x' });
  }
  result({ result: 'DONE' });
  process.exit(0);
}

// 판정
const mode = process.env.FAKE_CLAUDE_JUDGE ?? 'approve';
if (mode === 'sleep') {
  await new Promise((r) => setTimeout(r, 30_000));
  process.exit(0);
}
init(['Glob', 'Grep', 'Read', 'StructuredOutput']);
call(
  'Read',
  { file_path: path.join(process.cwd(), '.harness-review', 'context.md') },
  { error: false, text: 'ctx' },
);
if (mode === 'outside')
  call(
    'Read',
    { file_path: path.join(path.dirname(process.cwd()), 'secret.txt') },
    { error: false, text: 'x' },
  );
if (mode === 'error') {
  event({
    type: 'result',
    subtype: 'error',
    is_error: true,
    num_turns: 1,
    result: 'Claude AI usage limit reached|1767000000',
  });
  process.exit(1);
}
const verdict =
  mode === 'p1' || mode === 'p0' || mode === 'rejected-p1'
    ? {
        verdict: 'request_changes',
        risk: 'normal',
        summary: '가짜 수정 요청',
        findings: [
          {
            severity: mode === 'p0' ? 'P0' : 'P1',
            file: 'src/x.ts',
            line: 3,
            title: '가짜 차단 지적',
            evidence: '가짜 근거',
            suggestion: '가짜 제안',
          },
        ],
        ...(mode !== 'rejected-p1'
          ? {}
          : { resolutions: [{ id: 'F1', status: 'rejected', note: '확인했다' }] }),
      }
    : {
        verdict: 'approve',
        risk: 'normal',
        summary: '가짜 승인',
        findings: [],
        ...(mode === 'fixed' || mode === 'rejected'
          ? { resolutions: [{ id: 'F1', status: mode, note: '확인했다' }] }
          : {}),
      };
result(mode === 'none' ? { result: 'not json' } : { result: '', structured_output: verdict });
process.exit(0);
