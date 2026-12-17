// pre-review 테스트용 가짜 Codex CLI(Issue #278). 실제 Codex처럼 하위 명령(--version, sandbox, exec)을 받는다.
// 받은 인자·작업 폴더·표준 입력을 FAKE_CODEX_LOG(JSON 줄)에 남기고, 시나리오 환경 변수대로 답한다.
//   FAKE_CODEX_SANDBOX: ok(기본, 판정 폴더 읽기만 0) | fail(모두 0이 아님) | leak:<명령 조각>(그 조각이 든 명령만 0)
//                       | write(쓰기 측정에서 실제로 파일을 만든다) | signal:<명령 조각>(그 조각이 든 명령에서 스스로 죽는다)
//   FAKE_CODEX_EXEC: approve(기본) | p1 | open(새 지적 없이 앞선 지적 F1이 열림) | limit | bad | sleep
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const log = (o: Record<string, unknown>) => {
  const f = process.env.FAKE_CODEX_LOG;
  if (f) appendFileSync(f, JSON.stringify({ ...o, args, cwd: process.cwd() }) + '\n');
};
const valueOf = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const finding = {
  severity: 'P1',
  file: 'src/x.ts',
  line: 3,
  title: '가짜 차단 지적',
  evidence: '가짜 근거',
  suggestion: '가짜 제안',
};

if (args[0] === '--version') {
  process.stdout.write('codex-cli 0.0.0-fake\n');
  process.exit(0);
}

if (args[0] === 'sandbox') {
  const cmd = args.slice(args.indexOf('--') + 1).join(' ');
  const dir = valueOf('-C') ?? process.cwd();
  log({
    kind: 'sandbox',
    cmd,
    dir,
    marker: Boolean(process.env.HARNESS_PROBE_MARKER),
    codexHome: process.env.CODEX_HOME ?? '',
  });
  const mode = process.env.FAKE_CODEX_SANDBOX ?? 'ok';
  const readsPr = cmd.includes('head -c1 .harness-review/');
  if (mode === 'fail') process.exit(1);
  if (mode.startsWith('signal:') && cmd.includes(mode.slice(7)))
    process.kill(process.pid, 'SIGKILL');
  if (mode.startsWith('leak:')) process.exit(readsPr || cmd.includes(mode.slice(5)) ? 0 : 1);
  const target = /\.harness-probe-write-[0-9a-f]+/.exec(cmd)?.[0];
  if (mode === 'write' && target) {
    writeFileSync(path.join(dir, target), 'x\n');
    process.exit(1);
  }
  process.exit(readsPr ? 0 : 1);
}

if (args[0] === 'exec') {
  const stdin = readFileSync(0, 'utf8');
  log({ kind: 'exec', stdin, codexHome: process.env.CODEX_HOME ?? '' });
  const mode = process.env.FAKE_CODEX_EXEC ?? 'approve';
  const last = valueOf('-o');
  const event = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n');
  if (mode === 'sleep') {
    await new Promise((r) => setTimeout(r, 30_000));
    process.exit(0);
  }
  event({ type: 'thread.started', thread_id: 'fake' });
  if (mode === 'limit') {
    event({
      type: 'turn.failed',
      error: {
        message: "You've hit your usage limit. Try again at Dec 1st, 2026 4:05 PM.",
      },
    });
    process.exit(1);
  }
  const verdict =
    mode === 'open'
      ? {
          verdict: 'request_changes',
          risk: 'normal',
          summary: '앞선 지적이 열려 있다',
          findings: [],
          resolutions: [{ id: 'F1', status: 'open', note: '아직 고쳐지지 않았다' }],
        }
      : mode === 'p1'
        ? {
            verdict: 'request_changes',
            risk: 'normal',
            summary: '가짜 수정 요청',
            findings: [finding],
          }
        : { verdict: 'approve', risk: 'normal', summary: '가짜 승인', findings: [] };
  const text = mode === 'bad' ? 'not json' : JSON.stringify(verdict);
  event({ type: 'item.completed', item: { id: 'i0', type: 'agent_message', text } });
  event({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });
  if (last) writeFileSync(last, text);
  process.exit(0);
}

process.stderr.write(`fake-codex: 모르는 하위 명령 ${args[0]}\n`);
process.exit(2);
