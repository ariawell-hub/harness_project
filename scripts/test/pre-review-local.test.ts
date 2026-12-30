// pre-review의 로컬 판정 방식: 판정을 로컬 원장에 남긴다
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { emptyLedger, renderLedger, type Ledger } from '../ci/ledger.ts';
import { LOCAL_LEDGER, localReview, promptHash, readLocalLedger } from '../ci/local-evidence.ts';
import { renderEvidence, type Evidence } from '../ci/local-review.ts';
import { fingerprint } from '../ci/owner-accept.ts';
import { loadConfig } from '../lib/config.ts';
import { commitAll, sh, write } from './helpers.ts';
import { ROUND_ID, comments, entry, ownerComment } from './local-fixture.ts';
import { BOT, setup, judgeDirOf, stateDirOf } from './pre-review-fixture.ts';

// ---------- 로컬 판정 방식(ci.reviewMode: local, ADR-0010) ----------

const LOCAL = { configOver: { ci: { recorderBot: BOT, reviewMode: 'local' } } };
const ledgerFileOf = (wt: string) => path.join(stateDirOf(wt), LOCAL_LEDGER);
const both = { reviewer: undefined };
const statusesOf = (wt: string) =>
  readLocalLedger(ledgerFileOf(wt))!.ledger.findings.map((e) => [e.id, e.status]);

test('pre-review(local): 위험도 normal·규모 medium이어도 두 검증자를 모두 부르고 로컬 원장에 라운드를 남긴다. push하지 않고 고쳐 쓴 앞선 head로도 바뀐 파일을 가려 동결한다', async () => {
  const s = await setup(LOCAL);
  try {
    const r = await s.run({}, both);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(
      r.lines.includes(
        'pre-review: 리뷰어: claude, codex — 로컬 판정 방식, 위험도 normal의 검증자 모두',
      ),
      r.lines.join('\n'),
    );
    assert.equal(r.lines.at(-1), 'pre-review: 결과 — claude 차단 지적 없음, codex 차단 지적 없음');
    const first = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    const main = sh('git', ['rev-parse', 'origin/main'], s.fx.root);
    const one = readLocalLedger(ledgerFileOf(s.t.worktree))!;
    assert.equal(one.ledger.promptBase, main);
    assert.deepEqual(one.ledger.rounds, [
      { reviewer: 'claude', head: first, id: one.ledger.rounds[0].id },
      { reviewer: 'codex', head: first, id: one.ledger.rounds[1].id },
    ]);
    // 증거에는 요청한 모델과 실제로 준 프롬프트의 해시가 남는다
    const judge = s.claudeCalls().find((c) => c.kind === 'judge')!;
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.deepEqual(
      one.reviews.map((x) => [x.reviewer, x.mode, x.verdict, x.headSha, x.model, x.promptHash]),
      [
        ['claude', 'code', 'approve', first, 'claude-opus-5-6', promptHash(judge.prompt)],
        ['codex', 'code', 'approve', first, 'gpt-6.3-astra', promptHash(exec.stdin!)],
      ],
    );

    // 판정한 커밋을 고쳐 써서 브랜치에서 닿지 않게 한다. 새로 바뀐 파일은 src/y.ts뿐이다
    write(s.t.worktree, 'src/y.ts', 'export const y = 1;\n');
    sh('git', ['add', '-A'], s.t.worktree);
    sh('git', ['commit', '-q', '--amend', '--no-edit'], s.t.worktree);
    s.env.FAKE_CODEX_EXEC = 'p1';
    const r2 = await s.run();
    const out = r2.lines.join('\n');
    // src/x.ts의 새 P1은 동결된다: CI의 기록 job과 같은 규칙이다
    assert.equal(r2.code, 0, out);
    assert.match(out, /\[codex\] 구현 판정, codex 2라운드/);
    assert.match(out, /로컬 원장 — 차단 지적 없음 \(전체 1, 미룸 1, 그중 동결 P1 1\)/);
    const second = s.calls().findLast((c) => c.kind === 'exec')!;
    assert.match(second.ledgerMd ?? '', new RegExp(`네 직전 판정 head: ${first}`));
    assert.equal(second.roundChanged, 'src/y.ts\n');
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'deferred']]);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 열린 P1은 그 검증자가 고쳤다고 할 때까지 남아 이번 판정이 승인이어도 종료 코드 1이다', async () => {
  const s = await setup(LOCAL);
  try {
    s.env.FAKE_CODEX_EXEC = 'p1';
    const r = await s.run();
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'open']]);
    write(s.t.worktree, 'src/x.ts', 'export const x = 2;\n');
    commitAll(s.t.worktree, '수정');
    // 새 지적 없이 승인했지만 F1에 답하지 않았다
    s.env.FAKE_CODEX_EXEC = 'approve';
    const r2 = await s.run();
    assert.equal(r2.code, 1, r2.lines.join('\n'));
    assert.match(r2.lines.join('\n'), /로컬 원장 — 열린 차단 지적 1건: F1/);
    const [f1] = readLocalLedger(ledgerFileOf(s.t.worktree))!.ledger.findings;
    assert.ok(
      r2.lines.some((l) => l.endsWith(`: /harness accept F1 ${fingerprint(f1)}`)),
      r2.lines.join('\n'),
    );
    assert.equal(r2.lines.at(-1), 'pre-review: 결과 — codex 차단 지적 없음');
    // 측정만 하는 실행은 원장을 쓰지도 보지도 않는다
    const before = readFileSync(ledgerFileOf(s.t.worktree), 'utf8');
    assert.equal((await s.run({}, { probeOnly: true })).code, 0);
    assert.equal(readFileSync(ledgerFileOf(s.t.worktree), 'utf8'), before);
    s.env.FAKE_CODEX_EXEC = 'fixed';
    const r3 = await s.run();
    assert.equal(r3.code, 0, r3.lines.join('\n'));
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'fixed']]);
    assert.equal(readLocalLedger(ledgerFileOf(s.t.worktree))!.ledger.rounds.length, 3);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): PR의 원장 댓글 대신 로컬 원장을 쓰고, 제작자 승인은 지문이 맞을 때만 인정한다. 댓글을 읽지 못하거나 원장이 깨졌으면 판정하지 않는다', async () => {
  const s = await setup(LOCAL);
  try {
    s.env.FAKE_CODEX_EXEC = 'p1';
    assert.equal((await s.run()).code, 1);
    const [f1] = readLocalLedger(ledgerFileOf(s.t.worktree))!.ledger.findings;
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const head = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    // 검증 App의 원장에는 다섯 번 판정한 것으로 적혀 있다
    const ci: Ledger = {
      ...emptyLedger(head),
      rounds: Array.from({ length: 5 }, () => ({ reviewer: 'codex' as const, head })),
    };
    const get = async (p: string) =>
      p.includes(`/issues/${pr.number}/comments`)
        ? [{ id: 1, user: { login: BOT }, body: renderLedger(ci) }]
        : { user: { login: 'bot' } };
    const graphql = (body: string) => async () => ({
      repository: {
        pullRequest: {
          comments: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                fullDatabaseId: '7027568658',
                author: { login: 'maker' },
                body,
                createdAt: '2026-11-29T00:00:00Z',
                lastEditedAt: null,
                editor: null,
                userContentEdits: { totalCount: 0 },
              },
            ],
          },
        },
      },
    });
    s.env.FAKE_CODEX_EXEC = 'approve';
    const r = await s.run({ get, graphql: graphql('/harness accept F1') });
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /codex 2라운드/);
    assert.match(r.lines.join('\n'), /인정하지 않은 제작자 승인 F1: 지문이 없다/);
    const ok = await s.run({ get, graphql: graphql(`/harness accept F1 ${fingerprint(f1)}`) });
    assert.equal(ok.code, 0, ok.lines.join('\n'));
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'accepted']]);

    const saved = readFileSync(ledgerFileOf(s.t.worktree), 'utf8');
    const judged = () => s.calls().filter((c) => c.kind === 'exec').length;
    const n = judged();
    // 기본 graphql은 던진다
    const fail = await s.run({ get });
    assert.equal(fail.code, 2);
    assert.match(fail.lines.join('\n'), /로컬 원장이나 PR 댓글을 읽지 못했다/);
    writeFileSync(ledgerFileOf(s.t.worktree), saved.slice(0, -20));
    const broken = await s.run({ get, graphql: graphql('') });
    assert.equal(broken.code, 2);
    assert.match(broken.lines.join('\n'), /로컬 원장이 깨졌다/);
    assert.equal(judged(), n, '검증자를 부르지 않는다');
    assert.equal(readFileSync(ledgerFileOf(s.t.worktree), 'utf8'), saved.slice(0, -20));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 판정하는 동안 같은 검증자의 다른 판정이 원장에 들어오면 저장하지 않고 판정하지 못한 것(2)이다', async () => {
  const s = await setup(LOCAL);
  try {
    const file = ledgerFileOf(s.t.worktree);
    assert.equal((await s.run()).code, 0);
    const late = readFileSync(file, 'utf8');
    s.env.FAKE_CODEX_EXEC = 'p1';
    // 시각을 묻는 것은 판정이 끝나고 저장하기 직전이다. 그 사이에 다른 실행의 판정이 저장됐다
    unlinkSync(file);
    const now = () => {
      writeFileSync(file, late);
      return new Date('2026-12-29T00:00:00Z');
    };
    const r = await s.run({ now });
    assert.equal(r.code, 2, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /같은 검증자의 다른 판정이 원장에 들어왔다/);
    assert.equal(readFileSync(file, 'utf8'), late);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 로컬 원장이 없으면 PR의 증거 댓글에서 이어받는다. 증거가 깨졌으면 판정하지 않고, 남이 단 증거는 쓰지 않는다', async () => {
  const s = await setup(LOCAL);
  try {
    const file = ledgerFileOf(s.t.worktree);
    s.env.FAKE_CODEX_EXEC = 'p1';
    assert.equal((await s.run()).code, 1);
    const body = renderEvidence(readLocalLedger(file)!);
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const get = (login: string, text: string) => async (p: string) =>
      p.includes(`/issues/${pr.number}/comments`)
        ? [{ id: 1, user: { login }, body: text }]
        : { user: { login: 'bot' } };
    const graphql = async () => ({
      repository: {
        pullRequest: { comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } },
      },
    });
    s.env.FAKE_CODEX_EXEC = 'approve';
    // worktree를 지웠다 다시 만든 것처럼 원장 파일이 없다
    unlinkSync(file);
    const broken = await s.run({ get: get('harness-bot', body.slice(0, 400)), graphql });
    assert.equal(broken.code, 2, broken.lines.join('\n'));
    assert.match(broken.lines.join('\n'), /증거 댓글의 형식이 다르다/);
    assert.ok(!existsSync(file));
    const r = await s.run({ get: get('harness-bot', body), graphql });
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /PR의 증거 댓글에서 로컬 원장을 이어받는다/);
    assert.match(r.lines.join('\n'), /codex 2라운드/);
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'open']]);
    unlinkSync(file);
    const other = await s.run({ get: get('stranger', body), graphql });
    assert.equal(other.code, 0, other.lines.join('\n'));
    assert.match(other.lines.join('\n'), /codex 1라운드/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 게시한 증거가 로컬 원장보다 앞서면(다른 작업 PC에서 판정했다) 증거에서 잇고, 서로 갈라졌으면 판정하지 않는다', async () => {
  const s = await setup(LOCAL);
  try {
    const file = ledgerFileOf(s.t.worktree);
    const saved = () => readLocalLedger(file)!;
    assert.equal((await s.run()).code, 0);
    const mine = saved();
    // 다른 PC: 같은 원장에서 이어 판정해 새 P1을 냈다
    write(s.t.worktree, 'src/x.ts', 'export const x = 2;\n');
    commitAll(s.t.worktree, '둘째');
    s.env.FAKE_CODEX_EXEC = 'p1';
    assert.equal((await s.run()).code, 1);
    const theirs = saved();
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const from = (e: Evidence) => ({
      get: async (p: string) =>
        p.includes(`/issues/${pr.number}/comments`)
          ? [{ id: 1, user: { login: 'harness-bot' }, body: renderEvidence(e) }]
          : { user: { login: 'bot' } },
      graphql: async () => ({
        repository: {
          pullRequest: {
            comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          },
        },
      }),
    });
    s.env.FAKE_CODEX_EXEC = 'approve';
    const put = (e: Evidence) => writeFileSync(file, JSON.stringify(e));
    // 게시한 증거가 로컬 원장과 같으면(평소의 흐름) 로컬 원장을 쓴다
    const equal = await s.run(from(theirs), { probeOnly: true });
    assert.equal(equal.code, 0, equal.lines.join('\n'));
    assert.doesNotMatch(equal.lines.join('\n'), /이어받는다/);
    put(mine);
    const r = await s.run(from(theirs));
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /증거가 로컬 원장보다 앞서/);
    assert.match(r.lines.join('\n'), /codex 3라운드/);
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'open']]);
    // 로컬 원장이 앞섰으면 그대로 쓴다
    const ahead = await s.run(from(theirs));
    assert.match(ahead.lines.join('\n'), /codex 4라운드/);
    assert.doesNotMatch(ahead.lines.join('\n'), /이어받는다/);
    // 두 PC가 따로 판정했다
    const n = s.calls().length;
    const fork = { ...mine, ledger: { ...mine.ledger, rounds: [...mine.ledger.rounds] } };
    fork.ledger.rounds.push({ ...mine.ledger.rounds[0], reviewer: 'claude' });
    put(fork);
    const before = readFileSync(file, 'utf8');
    const split = await s.run(from(theirs));
    assert.equal(split.code, 2, split.lines.join('\n'));
    assert.match(split.lines.join('\n'), /서로 다른 판정을 담고 있다/);
    assert.equal(s.calls().filter((c) => c.kind === 'exec').length, 4);
    assert.ok(s.calls().length === n);
    assert.equal(readFileSync(file, 'utf8'), before);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 위험도가 내려가 필요 없어진 검증자도 자기가 낸 차단 지적이 열려 있으면 부른다. 닫히면 부르지 않는다', async () => {
  // 위험도 low, 작성 도구 claude-code: 필요한 검증자는 Codex 하나다
  const s = await setup({ ...LOCAL, task: { risk: 'low' } });
  try {
    const file = ledgerFileOf(s.t.worktree);
    const first = await s.run({}, both);
    assert.equal(first.code, 0, first.lines.join('\n'));
    assert.equal(s.claudeCalls().length, 0);
    const e = readLocalLedger(file)!;
    e.ledger.findings.push(entry({ reviewer: 'claude', file: 'src/x.ts' }));
    writeFileSync(file, JSON.stringify(e));
    s.env.FAKE_CLAUDE_JUDGE = 'fixed';
    // 이름으로 불러도 "해당 없음"이 아니다
    const r = await s.run({}, both);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(
      r.lines.join('\n'),
      /리뷰어: claude, codex — .*병합을 막는 판정이나 지적을 풀 claude/,
    );
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'fixed']]);
    writeFileSync(file, JSON.stringify(e));
    const named = await s.run({}, { reviewer: 'claude' });
    assert.equal(named.code, 0, named.lines.join('\n'));
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'fixed']]);
    const done = await s.run({}, { reviewer: 'claude' });
    assert.match(done.lines.join('\n'), /해당 없음/);
    assert.equal(done.code, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 한 검증자가 기각하자고 한 P0은 다른 검증자도 불러 동의를 받는다. 위험도로는 필요 없는 검증자여도 부르고, 닫히면 부르지 않는다', async () => {
  // 위험도 low, 작성 도구 claude-code: 필요한 검증자는 Codex 하나다
  const s = await setup({ ...LOCAL, task: { risk: 'low' } });
  try {
    const file = ledgerFileOf(s.t.worktree);
    const agreed = () =>
      readLocalLedger(file)!.ledger.findings.map((e) => [e.status, e.rejectedBy]);
    s.env.FAKE_CODEX_EXEC = 'p0';
    assert.equal((await s.run({}, both)).code, 1);
    // 아직 아무도 기각하자고 하지 않았다: 낸 검증자만 부른다
    s.env.FAKE_CODEX_EXEC = 'rejected';
    const one = await s.run({}, both);
    assert.equal(one.code, 1, one.lines.join('\n'));
    assert.equal(s.claudeCalls().length, 0);
    assert.deepEqual(agreed(), [['open', ['codex']]]);
    s.env.FAKE_CLAUDE_JUDGE = 'rejected';
    const two = await s.run({}, both);
    assert.equal(two.code, 0, two.lines.join('\n'));
    assert.match(
      two.lines.join('\n'),
      /리뷰어: claude, codex — .*병합을 막는 판정이나 지적을 풀 claude/,
    );
    assert.deepEqual(agreed(), [['rejected', ['codex', 'claude']]]);
    const done = await s.run({}, both);
    assert.match(done.lines.join('\n'), /리뷰어: codex — /);
    // 이미 동의한 검증자는 다시 부르지 않는다. 낸 검증자의 동의만 남았다
    const e = readLocalLedger(file)!;
    Object.assign(e.ledger.findings[0], { status: 'open', rejectedBy: ['claude'] });
    writeFileSync(file, JSON.stringify(e));
    const named = await s.run({}, { reviewer: 'claude' });
    assert.match(named.lines.join('\n'), /해당 없음/);
    // 다른 검증자의 지적이 열려 있으면 리뷰가 끝난 것으로 보이지 않게 한다
    assert.match(named.lines.join('\n'), /로컬 원장 — 열린 차단 지적 1건: F1/);
    assert.equal(named.code, 1);
    assert.equal((await s.run({}, { reviewer: 'claude', probeOnly: true })).code, 0);
    // 한 실행에서 Claude가 자기 P0의 근거를 바꾸면, 앞선 근거를 보고 낸 Codex의 동의는 남지 않는다
    e.ledger.findings = [
      entry({
        severity: 'P0',
        reviewer: 'claude',
        file: 'src/x.ts',
        line: 3,
        title: '가짜 차단 지적',
        evidenceHash: ROUND_ID,
        rejectedBy: ['claude'],
      }),
    ];
    writeFileSync(file, JSON.stringify(e));
    s.env.FAKE_CLAUDE_JUDGE = 'p0';
    const moved = await s.run({}, both);
    assert.equal(moved.code, 1, moved.lines.join('\n'));
    assert.match(moved.lines.join('\n'), /리뷰어: claude, codex — /);
    assert.deepEqual(agreed(), [['open', []]]);
    s.env.FAKE_CLAUDE_JUDGE = 'rejected';
    assert.equal((await s.run({}, both)).code, 0);
    assert.deepEqual(agreed(), [['rejected', ['claude', 'codex']]]);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local) → gates: 위험도로는 필요 없는 검증자가 계획에 수정 요청을 냈으면, 그 지적을 제작자가 승인한 뒤에도 불러 다시 판정한다', async () => {
  // 위험도 low, 작성 도구 claude-code: 필요한 검증자는 Codex 하나다. head는 계획 폴더만 바꿨다
  const s = await setup({
    ...LOCAL,
    task: { risk: 'low' },
    code: (wt) => write(wt, 'docs/exec-plans/active/20261129-pre/note.md', '메모\n'),
  });
  try {
    const wt = s.t.worktree;
    const saved = () => readLocalLedger(ledgerFileOf(wt))!;
    s.env.FAKE_CODEX_EXEC = 'p0';
    assert.equal((await s.run({}, both)).code, 1);
    s.env.FAKE_CODEX_EXEC = 'rejected';
    assert.equal((await s.run({}, both)).code, 1);
    // Claude는 P0의 기각에 동의하면서 다른 P1을 냈다
    s.env.FAKE_CLAUDE_JUDGE = 'rejected-p1';
    assert.equal((await s.run({}, both)).code, 1);
    assert.deepEqual(statusesOf(wt), [
      ['F1', 'rejected'],
      ['F2', 'open'],
    ]);
    const accept = ownerComment(`/harness accept F2 ${fingerprint(saved().ledger.findings[1])}`);
    const approvals = async () => {
      const r = await localReview({
        root: wt,
        cfg: loadConfig(s.fx.root),
        base: sh('git', ['merge-base', 'origin/main', 'HEAD'], wt),
        branch: s.t.branch,
        headSha: sh('git', ['rev-parse', 'HEAD'], wt),
        comments: comments(saved(), [accept]),
      });
      assert.equal(r.results.at(-1)!.state, 'success', JSON.stringify(r.results));
      return r.planReview?.approvals;
    };
    assert.deepEqual(await approvals(), ['codex']);
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const over = {
      get: async (p: string) =>
        p.includes(`/issues/${pr.number}/comments`) ? [] : { user: { login: 'bot' } },
      graphql: async () => ({
        repository: {
          pullRequest: {
            comments: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [{ ...accept, fullDatabaseId: '9' }],
            },
          },
        },
      }),
    };
    s.env.FAKE_CLAUDE_JUDGE = 'approve';
    const r = await s.run(over, both);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /리뷰어: claude, codex — /);
    assert.deepEqual(await approvals(), ['claude', 'codex']);
    // 승인했거나, 구현이나 다른 계획에 낸 수정 요청이면 부르지 않는다
    const e = saved();
    const reviews = (x: object) =>
      e.reviews.map((y) => (y.reviewer === 'claude' ? { ...y, ...x } : y));
    for (const x of [
      {},
      { verdict: 'request_changes', mode: 'code' },
      { verdict: 'request_changes', planHash: 'f'.repeat(64) },
    ]) {
      writeFileSync(ledgerFileOf(wt), JSON.stringify({ ...e, reviews: reviews(x) }));
      const probe = await s.run(over, { ...both, probeOnly: true });
      assert.match(probe.lines.join('\n'), /리뷰어: codex — /, JSON.stringify(x));
    }
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review(local): 이어받은 증거의 앞선 head는 이 worktree가 거친 커밋만 로컬 저장소에서 받고, 없으면 바뀐 파일을 모르는 채 판정한다. 프롬프트가 main의 것이 아니면 판정하지 않는다', async () => {
  const s = await setup(LOCAL);
  try {
    const file = ledgerFileOf(s.t.worktree);
    const git = (...a: string[]) => sh('git', a, s.t.worktree);
    // push하지 않은 다른 로컬 작업
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
    const head = git('rev-parse', 'HEAD');
    const other = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', '다른 작업');
    git('branch', 'other-work', other);
    assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), branch);
    const main = git('rev-parse', 'origin/main');
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const from = (promptBase: string, heads: string[]) => ({
      get: async (p: string) =>
        p.includes(`/issues/${pr.number}/comments`)
          ? [
              {
                id: 1,
                user: { login: 'harness-bot' },
                body: renderEvidence({
                  version: 1,
                  reviews: [],
                  ledger: {
                    ...emptyLedger(promptBase),
                    rounds: heads.map((h) => ({
                      reviewer: 'codex' as const,
                      head: h,
                      id: ROUND_ID,
                    })),
                  },
                }),
              },
            ]
          : { user: { login: 'bot' } },
      graphql: async () => ({
        repository: {
          pullRequest: {
            comments: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
          },
        },
      }),
    });
    const judged = () => s.calls().filter((c) => c.kind === 'exec');
    const run = async (heads: string[], code = 0) => {
      if (existsSync(file)) unlinkSync(file);
      const r = await s.run(from(main, heads));
      assert.equal(r.code, code, r.lines.join('\n'));
      assert.match(r.lines.join('\n'), new RegExp(`codex ${heads.length + 1}라운드`));
      const { pr: dir } = judgeDirOf(r.lines);
      return { r, dir, call: judged().at(-1)! };
    };
    // 직전 판정 head만 쓴다. 그 앞의 고쳐 쓴 커밋은 다른 PC에 없어도 된다
    const gone = 'e'.repeat(40);
    const a = await run([gone, head]);
    assert.equal(a.call.roundChanged, '');
    assert.doesNotMatch(a.r.lines.join('\n'), /앞선 판정 head/);
    for (const last of [gone, other]) {
      const b = await run([head, last]);
      assert.match(b.r.lines.join('\n'), new RegExp(`앞선 판정 head ${last.slice(0, 12)}`));
      assert.match(b.call.ledgerMd ?? '', /바뀐 파일을 알 수 없다/);
      assert.notEqual(spawnSync('git', ['cat-file', '-e', last], { cwd: b.dir }).status, 0);
    }
    // 이때 나온 새 P1은 원장에 열린 채로 남는다
    s.env.FAKE_CODEX_EXEC = 'p1';
    await run([head, gone], 1);
    assert.deepEqual(statusesOf(s.t.worktree), [['F1', 'open']]);

    // 작성자가 고친 프롬프트를 가리키는 증거
    unlinkSync(file);
    const n = judged().length;
    const bad = await s.run(from(head, [head]));
    assert.equal(bad.code, 2, bad.lines.join('\n'));
    assert.match(bad.lines.join('\n'), /프롬프트 버전 [0-9a-f]{12}이 main의 커밋이 아니다/);
    assert.equal(judged().length, n);
    assert.ok(!existsSync(file));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 원장에는 local일 때만 쓴다. 판정하지 못했거나 토큰처럼 보이는 글이 있으면 local이어도 쓰지 않는다', async () => {
  for (const [over, exec, code, written] of [
    [{}, 'p1', 1, false],
    [LOCAL, 'limit', 2, false],
    [LOCAL, 'token', 2, false],
    [LOCAL, 'approve', 0, true],
  ] as const) {
    const s = await setup(over);
    try {
      s.env.FAKE_CODEX_EXEC = exec;
      const r = await s.run();
      assert.equal(r.code, code, r.lines.join('\n'));
      assert.equal(existsSync(ledgerFileOf(s.t.worktree)), written, exec);
      if (exec === 'token') {
        assert.match(r.lines.join('\n'), /토큰처럼 보이는 문자열/);
        // 그 글은 화면과 결과 파일에도 남기지 않는다
        assert.doesNotMatch(r.lines.join('\n'), /판정 approve/);
        assert.ok(!existsSync(path.join(stateDirOf(s.t.worktree), 'pre-review-codex.json')));
      }
    } finally {
      s.fx.cleanup();
    }
  }
});

test('pre-review(local) → gates: 계획 판정과 구현 판정을 남긴 로컬 원장이 증거로 통과하고, 그 뒤 코드를 바꾸면 거부된다', async () => {
  // 첫 판정의 head는 계획 폴더만 바꿨다
  const s = await setup({
    ...LOCAL,
    code: (wt) => write(wt, 'docs/exec-plans/active/20261129-pre/note.md', '메모\n'),
  });
  try {
    const wt = s.t.worktree;
    const check = () =>
      localReview({
        root: wt,
        cfg: loadConfig(s.fx.root),
        base: sh('git', ['merge-base', 'origin/main', 'HEAD'], wt),
        branch: s.t.branch,
        headSha: sh('git', ['rev-parse', 'HEAD'], wt),
        comments: comments(readLocalLedger(ledgerFileOf(wt))),
      });
    const states = async () => (await check()).results.map((x) => x.state);
    const r = await s.run({}, both);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /\[claude\] 계획 검증, claude 1라운드/);
    assert.deepEqual(await states(), ['success', 'success', 'success']);

    write(wt, 'src/x.ts', 'export const x = 1;\n');
    commitAll(wt, 'code');
    // 계획 판정만으로는 코드가 든 head가 통과하지 않는다
    assert.deepEqual(await states(), ['failure', 'failure', 'success']);
    assert.equal((await s.run({}, both)).code, 0);
    const ok = await check();
    assert.deepEqual(
      ok.results.map((x) => x.state),
      ['success', 'success', 'success'],
      JSON.stringify(ok.results),
    );
    assert.deepEqual(ok.planReview?.approvals, ['claude', 'codex']);

    write(wt, 'src/x.ts', 'export const x = 2;\n');
    commitAll(wt, 'more');
    const late = await check();
    assert.deepEqual(
      late.results.map((x) => x.description.split(':')[0]),
      ['evidence-stale', 'evidence-stale', '로컬 원장'],
    );
  } finally {
    s.fx.cleanup();
  }
});
