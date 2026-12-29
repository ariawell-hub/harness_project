// 판정 방식(설정 `ci.reviewMode`, ADR-0010)에 따라 명령이 무엇을 쓰는가. 실제 명령을 가짜 GitHub API 서버로 구동한다.
// 계획 20261228-local-first-review step2.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { emptyLedger, renderLedger } from '../ci/ledger.ts';
import { renderEvidence } from '../ci/local-review.ts';
import { fingerprint } from '../ci/owner-accept.ts';
import { recordStatuses } from '../ci/record.ts';
import {
  LOCAL_CONTEXTS,
  RECORDED_CONTEXTS,
  RESULTS_MAX_BYTES,
  WARN_CONTEXTS,
  fitWarnings,
  recordedContexts,
  resultsBytes,
  type GateResults,
} from '../ci/results.ts';
import { ConfigError, loadConfig } from '../lib/config.ts';
import { HARNESS_ROOT, configRootWith, fixtureConfig, makeFixture, tmp, write } from './helpers.ts';
import { BOT, BRANCH, comment, entry, evidence, localRepo, ownerComment } from './local-fixture.ts';

const RECORDER = 'recorder[bot]';
const state = {
  comments: [] as unknown[],
  accepts: [] as unknown[],
  statuses: [] as { context: string; state: string; description: string }[],
  requests: [] as string[],
};
const requests = (): string[] => state.requests;
let server: Server;
let api = '';

before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const url = (req.url ?? '').split('?')[0];
      state.requests.push(`${req.method} ${url}`);
      const json = (code: number, v: unknown) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(v));
      };
      if (req.method === 'POST' && /^\/repos\/o\/r\/statuses\/[0-9a-f]{40}$/.test(url)) {
        state.statuses.push(JSON.parse(body));
        return json(201, {});
      }
      if (req.method === 'POST' && url === '/graphql') {
        const comments = {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: state.accepts,
        };
        return json(200, { data: { repository: { pullRequest: { comments } } } });
      }
      if (req.method === 'GET' && url === '/repos/o/r/issues/7/comments')
        return json(200, state.comments);
      json(404, { message: 'not found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

function reset(comments: unknown[] = [], accepts: unknown[] = []) {
  Object.assign(state, { comments, accepts, statuses: [], requests: [] });
}

/** 토큰은 빈 값이 기본이다. 쓰는 명령은 토큰이 없으면 2로 끝난다 */
function run(
  args: string[],
  env: Record<string, string> = {},
  root = HARNESS_ROOT,
): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(root, 'scripts/harness.ts'), ...args], {
      cwd: root,
      env: {
        ...process.env,
        GITHUB_API_URL: api,
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_OUTPUT: '',
        GH_TOKEN: '',
        LEDGER_TOKEN: '',
        ...env,
      },
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code: code ?? -1, out }));
  });
}

test('설정 ci.reviewMode: 없으면 ci다. ci와 local이 아니면 설정 오류다', () => {
  const load = (ci: Record<string, unknown>) => {
    const root = tmp();
    write(root, 'harness.config.json', JSON.stringify(fixtureConfig({ ci })));
    return loadConfig(root).ci.reviewMode;
  };
  assert.equal(load({}), 'ci');
  assert.equal(load({ reviewMode: 'ci' }), 'ci');
  assert.equal(load({ reviewMode: 'local' }), 'local');
  for (const reviewMode of ['LOCAL', '', true, 1, ['local'], null])
    assert.throws(
      () => load({ reviewMode }),
      (e: Error) => e instanceof ConfigError && /ci\.reviewMode는 ci \| local/.test(e.message),
      String(reviewMode),
    );
});

test('recordedContexts·fitWarnings: 세 상태는 local일 때만 기록 대상이고, 결과가 커도 상한 안에서 세 상태와 설명이 남는다', () => {
  assert.deepEqual([...recordedContexts('ci')], [...RECORDED_CONTEXTS]);
  assert.deepEqual(
    [...recordedContexts('local')],
    [...RECORDED_CONTEXTS, 'review/claude', 'review/codex', 'review-ledger'],
  );
  const big = (context: string) => ({
    context,
    state: 'failure' as const,
    description: '설명',
    details: Array.from({ length: 20 }, () => '가'.repeat(300)),
  });
  const names = [...WARN_CONTEXTS, ...LOCAL_CONTEXTS];
  const many: GateResults = {
    version: 1,
    headSha: '1'.repeat(40),
    results: [
      { ...big('check'), details: ['가'.repeat(Math.floor(RESULTS_MAX_BYTES / 3) - 3000)] },
      ...names.map(big),
    ],
  };
  assert.ok(resultsBytes(many) > RESULTS_MAX_BYTES);
  const fit = fitWarnings(many);
  assert.ok(resultsBytes(fit) <= RESULTS_MAX_BYTES);
  const local = fit.results.filter((r) =>
    (LOCAL_CONTEXTS as readonly string[]).includes(r.context),
  );
  assert.deepEqual(
    local.map((r) => [r.context, r.state, r.description, r.details.length]),
    LOCAL_CONTEXTS.map((c) => [c, 'failure', '설명', 1]),
  );
  // 필수 판정의 상세만으로 상한에 가까우면 그것도 뺀다. 상태와 설명은 모두 남는다
  const near: GateResults = {
    ...many,
    results: [
      { ...big('check'), details: ['가'.repeat(Math.floor(RESULTS_MAX_BYTES / 3) - 100)] },
      ...LOCAL_CONTEXTS.map((c) => ({ ...big(c), details: [] })),
    ],
  };
  assert.ok(resultsBytes({ ...near, results: near.results.slice(0, 1) }) <= RESULTS_MAX_BYTES);
  assert.ok(resultsBytes(near) > RESULTS_MAX_BYTES);
  const slim = fitWarnings(near);
  assert.ok(resultsBytes(slim) <= RESULTS_MAX_BYTES);
  assert.deepEqual(
    slim.results.map((r) => [r.context, r.state, r.description]),
    near.results.map((r) => [r.context, r.state, r.description]),
  );
  // 설명만으로 넘으면 커밋 상태에 쓰는 길이로 자른다. ci의 결과는 건드리지 않는다
  const long = {
    ...near,
    results: near.results.map((r) => ({ ...r, description: `F: ${'가'.repeat(40_000)}` })),
  };
  const cut = fitWarnings(long);
  assert.ok(resultsBytes(cut) <= RESULTS_MAX_BYTES);
  assert.ok(cut.results.every((r) => r.state === 'failure' && r.description.startsWith('F: 가')));
  const ci = { ...long, results: long.results.slice(0, 1) };
  assert.deepEqual(fitWarnings(ci), ci);
});

test('recordStatuses(local): 막는 상태를 먼저 쓰고, 그것을 쓰지 못하면 성공도 쓰지 않는다. ci는 판정 순서 그대로다', async () => {
  const headSha = '1'.repeat(40);
  const contexts = recordedContexts('local');
  const raw = JSON.stringify({
    version: 1,
    headSha,
    results: contexts.map((context) => ({
      context,
      state: context === 'review-ledger' ? 'failure' : 'success',
      description: '설명',
      details: [],
    })),
  });
  const posted: string[] = [];
  const rec = { raw, headSha, repo: 'o/r', targetUrl: 'https://example.invalid/run/1' };
  await recordStatuses({ ...rec, contexts, post: async (s) => void posted.push(s.context) });
  const rest = contexts.filter((c) => c !== 'review-ledger');
  assert.deepEqual(posted, ['review-ledger', ...rest]);
  posted.length = 0;
  const post = async (s: { context: string; state: string }) => {
    if (s.state !== 'success') throw new Error('API 오류');
    posted.push(s.context);
  };
  await assert.rejects(recordStatuses({ ...rec, contexts, post }), /API 오류/);
  assert.equal(posted.length, 0);
  const some = (state: (c: string) => string) =>
    JSON.stringify({
      ...{ version: 1, headSha },
      results: RECORDED_CONTEXTS.map((c) => ({
        context: c,
        state: state(c),
        description: '',
        details: [],
      })),
    });
  await recordStatuses({
    ...rec,
    raw: some((c) => (c === 'risk-gate' ? 'failure' : 'success')),
    post: async (s) => void posted.push(s.context),
  });
  assert.deepEqual(posted, [...RECORDED_CONTEXTS]);
});

test('review-plan: main의 설정이 local이면 두 검증자를 끄고 GitHub을 부르지 않는다. PR이 자기 설정을 local로 바꿔도 main이 ci면 지금과 같다', async () => {
  // PR 트리의 설정은 local이다
  const r = localRepo({ risk: 'high' });
  const plan = async (configRoot: string) => {
    reset();
    const output = path.join(tmp(), 'out');
    writeFileSync(output, '');
    const x = await run(
      [
        ...['review-plan', '--repo', r.root, '--config-root', configRoot, '--base', r.base],
        ...['--head-ref', BRANCH, '--pr-number', '7', '--reviewer', 'claude'],
      ],
      { GITHUB_OUTPUT: output, GH_TOKEN: 'read-token' },
    );
    assert.equal(x.code, 0, x.out);
    return readFileSync(output, 'utf8');
  };
  assert.equal(await plan(configRootWith('local')), 'claude=false\ncodex=false\n');
  assert.deepEqual(state.requests, []);
  const ci = await plan(configRootWith('ci'));
  assert.match(ci, /^claude=true$/m);
  assert.match(ci, /^codex=true$/m);
  assert.match(ci, /^mode=code$/m);
  assert.ok(requests().some((x) => x.endsWith('/issues/7/comments')));
});

test('record-review·ledger-ci-failure: main의 설정이 local이면 토큰이 있어도 아무것도 쓰지 않고 0이다. 설정을 읽지 못하면 쓰지 않고 실패한다. ci면 지금과 같다', async () => {
  const sha = '1'.repeat(40);
  const file = path.join(tmp(), 'verdict.json');
  writeFileSync(
    file,
    JSON.stringify({ verdict: 'approve', risk: 'normal', summary: '요약', findings: [] }),
  );
  const pr = ['--head-sha', sha, '--repo-slug', 'o/r', '--pr-number', '7'];
  const base = ['--prompt-base', 'a'.repeat(40)];
  const commands = [
    [
      ...['record-review', '--context', 'review/claude', '--needed', 'true', '--verdict', file],
      ...['--target-url', 'https://example.invalid/run/1', '--patch', '', '--carried-from', ''],
      ...[...pr, ...base],
    ],
    ['ledger-ci-failure', '--run-url', 'https://example.invalid/run/2', ...pr, ...base],
  ];
  const [local, ci] = [configRootWith('local'), configRootWith('ci')];
  for (const args of commands) {
    for (const env of [{}, { GH_TOKEN: 't', LEDGER_TOKEN: 't' }] as Record<string, string>[]) {
      reset();
      const r = await run([...args, '--config-root', local], env);
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /로컬 판정 방식이다/);
      assert.deepEqual(state.requests, [], args[0]);
    }
    // 방식을 모르면 gates가 막은 상태를 덮어쓸 수 있다. 필요 없는 검증자(성공으로 쓴다)여도 쓰지 않는다
    const broken = tmp();
    writeFileSync(path.join(broken, 'harness.config.json'), '{');
    for (const root of [tmp(), broken])
      for (const extra of [[], args[0] === 'record-review' ? ['--needed', 'false'] : []]) {
        reset();
        const tokens = { GH_TOKEN: 't', LEDGER_TOKEN: 't' };
        const r = await run([...args, ...extra, '--config-root', root], tokens);
        assert.equal(r.code, 1, r.out);
        assert.match(r.out, /판정 방식을 알 수 없어 쓰지 않는다/);
        assert.deepEqual(state.requests, [], args[0]);
      }
    // 토큰이 없으면 실패한다: 쓰는 길로 갔다
    const r = await run([...args, '--config-root', ci]);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /환경 변수 (GH|LEDGER)_TOKEN\(검증 App 토큰\)이 없다/);
  }
  reset();
  const r = await run([...commands[0], '--config-root', ci], { GH_TOKEN: 't', LEDGER_TOKEN: 't' });
  assert.match(r.out, /record-review: review\/claude = success/);
  assert.equal(state.statuses[0].context, 'review/claude');
});

test('gates → record-status: local이면 증거로 정한 세 상태를 함께 쓴다. ci면 증거를 보지 않고, 결과 파일에 들어 있어도 쓰지 않는다', async () => {
  const r = localRepo();
  const open = entry();
  const line = `/harness accept F1 ${fingerprint(open)}`;
  const body = renderEvidence(evidence(r, { findings: [open] }));
  // 검증 App의 원장에는 계획 승인이 없다. ci 방식의 G1은 이것을 본다
  const ledger = comment(renderLedger(emptyLedger(r.base)), RECORDER);
  const accept = { ...ownerComment(line), fullDatabaseId: '7027568658' };
  const gates = async (configRoot: string) => {
    const file = path.join(tmp(), 'gates.json');
    const x = await run(
      [
        ...['gates', '--repo', r.root, '--config-root', configRoot, '--base', r.base],
        ...['--head-ref', BRANCH, '--out', file, '--pr-number', '7'],
      ],
      { GH_TOKEN: 'read-token' },
    );
    const got = JSON.parse(readFileSync(file, 'utf8')) as GateResults;
    const of = (c: string) => got.results.find((y) => y.context === c);
    return { file, of, out: x.out };
  };
  const record = async (file: string, root: string, args: string[] = [], code = 0) => {
    state.statuses = [];
    const x = await run(
      [
        ...['record-status', '--results', file, '--head-sha', r.head, '--repo-slug', 'o/r'],
        ...['--target-url', 'https://example.invalid/run/1', ...args],
      ],
      { GH_TOKEN: 'app-token' },
      root,
    );
    assert.equal(x.code, code, x.out);
    return Object.fromEntries(state.statuses.map((s) => [s.context, s]));
  };
  // 작업 PC의 원격 이름이 달라도 CI 체크아웃의 원격은 origin이다
  const github = { ...(fixtureConfig().github as object), remote: 'upstream' };
  const over = { planReview: { required: true }, github };
  const ci = { recorderBot: RECORDER };
  const local = makeFixture({ ...over, ci: { ...ci, reviewMode: 'local' } });
  const remote = makeFixture({ ...over, ci });
  try {
    reset([comment(body, 'stranger'), ledger, comment(body, BOT)], [accept]);
    const g = await gates(local.root);
    // 계획 승인도 증거에서 본다
    assert.equal(g.of('plan-gate')?.state, 'success', g.out);
    // --config-root를 주지 않으면(지금 워크플로) 스크립트가 있는 체크아웃의 설정을 본다
    const s = await record(g.file, local.root);
    assert.deepEqual(Object.keys(s).sort(), [...recordedContexts('local')].sort());
    for (const c of LOCAL_CONTEXTS) assert.equal(s[c].state, 'success', s[c].description);
    assert.match(s['review/claude'].description, /^로컬 승인 \(claude-opus-5-6\/xhigh\) patch:/);
    assert.match(s['review-ledger'].description, /^로컬 원장: .*제작자 승인 1/);
    // 같은 결과 파일이라도 main의 설정이 ci면 세 상태를 쓰지 않는다. 모르는 context가 든 파일이라 나머지도 믿지 않는다
    const mixed = await record(g.file, remote.root, [], 1);
    assert.deepEqual(Object.keys(mixed), [...RECORDED_CONTEXTS]);
    assert.ok(Object.values(mixed).every((x) => x.state === 'error'));

    // 기록 명령도 --config-root를 생략하면 그 설정을 본다. PR 번호가 없는 호출도 쓰지 않는다
    reset();
    for (const args of [
      [
        ...['record-review', '--context', 'review/claude', '--needed', 'false', '--verdict', ''],
        ...['--patch', '', '--carried-from', '', '--target-url', 'https://example.invalid/run/1'],
      ],
      ['ledger-ci-failure', '--run-url', 'https://example.invalid/run/2', '--pr-number', '7'],
    ]) {
      const x = await run(
        [...args, '--head-sha', r.head, '--repo-slug', 'o/r'],
        { GH_TOKEN: 't', LEDGER_TOKEN: 't' },
        local.root,
      );
      assert.equal(x.code, 0, x.out);
      assert.deepEqual(state.requests, [], args[0]);
    }

    // 제작자 승인 댓글이 없으면 열린 지적이 막는다
    reset([comment(body)]);
    const blocked = await record((await gates(local.root)).file, local.root);
    assert.equal(blocked['review-ledger'].state, 'failure');
    assert.match(blocked['review-ledger'].description, /^open-blocking: /);
    assert.equal(blocked['review/codex'].state, 'success');

    // ci: 증거가 있어도 결과에 세 상태가 없고, 계획 승인은 검증 App의 원장에서 본다
    reset([ledger, comment(body)], [accept]);
    const c = await gates(remote.root);
    for (const x of LOCAL_CONTEXTS) assert.equal(c.of(x), undefined);
    assert.equal(c.of('plan-gate')?.state, 'failure');
    assert.ok(!state.requests.includes('POST /graphql'));
    assert.deepEqual(Object.keys(await record(c.file, remote.root)), [...RECORDED_CONTEXTS]);
    // 판정 job이 세 상태를 내지 못했는데 main의 설정이 local이면 비워 두지 않고 error로 쓴다
    const holes = await record(c.file, remote.root, ['--config-root', local.root]);
    for (const x of LOCAL_CONTEXTS) assert.equal(holes[x].state, 'error');
  } finally {
    local.cleanup();
    remote.cleanup();
  }
});
