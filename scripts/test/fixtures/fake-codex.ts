// pre-review 테스트용 가짜 Codex CLI(Issue #278). 실제 Codex처럼 하위 명령(--version, sandbox, exec)을 받는다.
// 받은 인자·작업 폴더·표준 입력을 FAKE_CODEX_LOG(JSON 줄)에 남기고, 시나리오 환경 변수대로 답한다.
//   FAKE_CODEX_SANDBOX: ok(기본, 판정 폴더 읽기만 0) | fail(모두 0이 아님) | leak:<명령 조각>(그 조각이 든 명령만 0)
//                       | write(쓰기 측정에서 실제로 파일을 만든다) | signal:<명령 조각>(그 조각이 든 명령에서 스스로 죽는다)
//                       | exit:<n>:<명령 조각>(그 조각이 든 명령만 종료 코드 n, 나머지는 ok)
//   FAKE_CODEX_EXEC: approve(기본) | p1 | p0 | open(새 지적 없이 앞선 지적 F1이 열림)
//                    | fixed·rejected(승인하고 F1을 고쳤다거나 기각한다고 답한다)
//                    | token(승인의 요약에 토큰처럼 보이는 문자열이 있다) | limit | bad | sleep
//                    | tool:<이름>[,<이름>](승인 앞에 그 도구의 tool_call 항목을 남긴다)
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const log = (o: Record<string, unknown>) => {
  const f = process.env.FAKE_CODEX_LOG;
  if (f)
    appendFileSync(
      f,
      JSON.stringify({ ...o, args, cwd: process.cwd(), exe: process.execPath }) + '\n',
    );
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
  const argv = args.slice(args.indexOf('--') + 1);
  // Windows의 측정은 PowerShell의 인코딩한 명령이다. 풀어서 본다
  const enc = argv.indexOf('-EncodedCommand');
  const cmd = enc >= 0 ? Buffer.from(argv[enc + 1], 'base64').toString('utf16le') : argv.join(' ');
  // 막혔을 때의 종료 코드. Windows 측정은 5만 막힌 것으로 센다(pre-review.ts의 WIN_DENIED)
  const denied = enc >= 0 ? 5 : 1;
  const dir = valueOf('-C') ?? process.cwd();
  log({
    kind: 'sandbox',
    cmd,
    dir,
    marker: Boolean(process.env.HARNESS_PROBE_MARKER),
    codexHome: process.env.CODEX_HOME ?? '',
  });
  const mode = process.env.FAKE_CODEX_SANDBOX ?? 'ok';
  const readsPr = /head -c1 \.harness-review\/|\.harness-review\\context\.md/.test(cmd);
  if (mode === 'fail') process.exit(1);
  if (mode.startsWith('signal:') && cmd.includes(mode.slice(7)))
    process.kill(process.pid, 'SIGKILL');
  if (mode.startsWith('leak:')) process.exit(readsPr || cmd.includes(mode.slice(5)) ? 0 : denied);
  if (mode.startsWith('exit:')) {
    const [n, ...part] = mode.slice(5).split(':');
    if (cmd.includes(part.join(':'))) process.exit(Number(n));
  }
  const target = /\.harness-probe-write-[0-9a-f]+/.exec(cmd)?.[0];
  if (mode === 'write' && target) {
    writeFileSync(path.join(dir, target), 'x\n');
    process.exit(denied);
  }
  process.exit(readsPr ? 0 : denied);
}

if (args[0] === 'exec') {
  const stdin = readFileSync(0, 'utf8');
  // 판정 때 판정 폴더(작업 폴더)에 있던 라운드 입력(없으면 null)
  const round = (f: string) => {
    const p = path.join('.harness-review', f);
    return existsSync(p) ? readFileSync(p, 'utf8') : null;
  };
  log({
    kind: 'exec',
    stdin,
    codexHome: process.env.CODEX_HOME ?? '',
    ledgerMd: round('ledger.md'),
    roundChanged: round('round-changed.txt'),
  });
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
      : mode === 'p1' || mode === 'p0'
        ? {
            verdict: 'request_changes',
            risk: 'normal',
            summary: '가짜 수정 요청',
            findings: [{ ...finding, severity: mode.toUpperCase() }],
          }
        : {
            verdict: 'approve',
            risk: 'normal',
            summary:
              mode === 'token'
                ? Buffer.from(Array.from({ length: 48 }, (_, i) => (i * 37 + 11) % 251)).toString(
                    'base64url',
                  )
                : '가짜 승인',
            findings: [],
            ...(mode === 'fixed' || mode === 'rejected'
              ? { resolutions: [{ id: 'F1', status: mode, note: '확인했다' }] }
              : {}),
          };
  if (mode.startsWith('tool:'))
    for (const tool of mode.slice(5).split(','))
      event({ type: 'item.completed', item: { id: 't', type: 'tool_call', tool } });
  const text = mode === 'bad' ? 'not json' : JSON.stringify(verdict);
  event({ type: 'item.completed', item: { id: 'i0', type: 'agent_message', text } });
  event({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });
  if (last) writeFileSync(last, text);
  process.exit(0);
}

process.stderr.write(`fake-codex: 모르는 하위 명령 ${args[0]}\n`);
process.exit(2);
