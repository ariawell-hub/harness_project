// pr-ready: 승인 요청 전 조건 확인 → 초안 해제 → 승인 요청 표시 (Issue #78 step2)
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { patchId } from '../ci/binding.ts';
import type { Reviewer } from '../ci/ledger.ts';
import { COMMENTS_MAX } from '../ci/ledger-store.ts';
import {
  LOCAL_LEDGER,
  readLocalLedger,
  updateLocalLedger,
  writeLocalLedger,
} from '../ci/local-evidence.ts';
import {
  applyLocalRound,
  parseEvidence,
  renderEvidence,
  type Evidence,
} from '../ci/local-review.ts';
import {
  fingerprint,
  localAccepts,
  type AcceptComment,
  type LocalAccept,
} from '../ci/owner-accept.ts';
import type { Finding, Resolution } from '../ci/verdict.ts';
import { prReady } from '../commands/pr-ready.ts';
import { TaskError, completeStep, newTask } from '../commands/task.ts';
import { approvalMarkerFile, readApprovalMarker } from '../lib/approval.ts';
import { loadConfig } from '../lib/config.ts';
import { harnessStateDir, repoInfo } from '../lib/git.ts';
import type { GitHubPort } from '../lib/github.ts';
import { FakeGitHub, initFakeState, type FakeState } from '../lib/github-fake.ts';
import { advanceRemote, commitAll, makeFixture, sh, tmp, write, type Fixture } from './helpers.ts';
import { STEP, ownerComment, review, type LocalRepo } from './local-fixture.ts';

const ID = '20261115-ready';

/** step 2개짜리 계획의 step0 worktree. 코드 커밋까지 하고 push·PR은 호출자가 한다 */
async function setup(fx: Fixture): Promise<{ wt: string; branch: string; gh: FakeGitHub }> {
  const r = await newTask(fx.root, { issue: 5, slug: 'ready', github: false, date: '20261115' });
  const dir = path.join(r.worktree, `docs/exec-plans/active/${ID}`);
  writeFileSync(
    path.join(dir, 'index.json'),
    JSON.stringify({
      plan: ID,
      steps: [
        { step: 0, name: 'a', status: 'in_progress' },
        { step: 1, name: 'b', status: 'pending' },
      ],
    }),
  );
  write(r.worktree, 'src/x.ts', 'export const x = 1;\n');
  commitAll(r.worktree, 'work');
  const state = path.join(fx.dir, 'gh.json');
  initFakeState(state, { remote: fx.remote, owner: 'maker', mergeMode: 'manual' });
  return { wt: r.worktree, branch: r.branch, gh: new FakeGitHub(state) };
}

const push = (wt: string, branch: string) => sh('git', ['push', '-q', '-u', 'origin', branch], wt);
/** 가짜 GitHub 상태 파일(`fx.dir/gh.json`)에서 그 브랜치 PR의 mergeStateStatus를 바꾼다 */
const setMergeState = (fx: Fixture, branch: string, mergeState: string) => {
  const file = path.join(fx.dir, 'gh.json');
  const s = JSON.parse(readFileSync(file, 'utf8')) as FakeState;
  s.prs.find((p) => p.head === branch && p.state === 'open')!.mergeState = mergeState;
  writeFileSync(file, JSON.stringify(s));
};
const draftPr = (gh: FakeGitHub, branch: string) =>
  gh.createPR({ head: branch, base: 'main', title: 't', body: 'b', draft: true });

test('pr-ready: 조건이 모두 맞으면 초안을 해제하고 승인 요청 표시를 남긴다', async () => {
  const fx = makeFixture();
  try {
    const { wt, branch, gh } = await setup(fx);
    completeStep(wt);
    push(wt, branch);
    const pr = draftPr(gh, branch);
    const r = await prReady(wt, { github: gh });
    assert.equal(r.pr, pr.number);
    assert.equal(gh.findPRByBranch(branch)!.isDraft, false);
    const head = sh('git', ['rev-parse', 'HEAD'], wt);
    assert.equal(readApprovalMarker(repoInfo(wt)), head);
    // 표시는 git이 추적하지 않는 worktree별 상태 폴더에 있다
    assert.equal(sh('git', ['status', '--porcelain'], wt), '');
    // 되돌리기: 초안으로 돌리고 표시를 지운다. 두 번 해도 실패하지 않는다
    await prReady(wt, { github: gh, undo: true });
    assert.equal(gh.findPRByBranch(branch)!.isDraft, true);
    assert.equal(existsSync(approvalMarkerFile(repoInfo(wt))), false);
    await prReady(wt, { github: gh, undo: true });
  } finally {
    fx.cleanup();
  }
});

test('pr-ready: 조건이 안 되면 이유를 모두 알리고 GitHub은 건드리지 않는다', async () => {
  const fx = makeFixture();
  try {
    const { wt, branch, gh } = await setup(fx);
    push(wt, branch);
    draftPr(gh, branch);
    const fails = async (re: RegExp) => {
      await assert.rejects(
        () => prReady(wt, { github: gh }),
        (e: unknown) => e instanceof TaskError && re.test(e.message),
      );
      assert.equal(gh.findPRByBranch(branch)!.isDraft, true);
      assert.equal(existsSync(approvalMarkerFile(repoInfo(wt))), false);
    };
    // 완료 처리 전
    await fails(/complete-step/);
    completeStep(wt);
    // 완료 커밋을 push하지 않았다
    await fails(/push/);
    push(wt, branch);
    // 커밋하지 않은 변경
    write(wt, 'src/y.ts', 'export const y = 2;\n');
    await fails(/커밋하지 않은/);
    commitAll(wt, 'more');
    push(wt, branch);
    // main과 충돌한다(DIRTY): 거부한다
    setMergeState(fx, branch, 'DIRTY');
    await fails(/충돌/);
    // main이 앞서갔지만 충돌하지 않는다: 뒤처진 채 승인을 요청한다(승인 뒤에 갱신한다, ADR-0008 F3)
    advanceRemote(fx, 'other.txt', 'x\n');
    setMergeState(fx, branch, 'BEHIND');
    await prReady(wt, { github: gh });
    assert.equal(gh.findPRByBranch(branch)!.isDraft, false);
    sh('git', ['fetch', '-q', 'origin'], wt);
    assert.throws(() => sh('git', ['merge-base', '--is-ancestor', 'origin/main', 'HEAD'], wt));
  } finally {
    fx.cleanup();
  }
});

test('pr-ready: PR이 없거나 main 체크아웃이면 거부한다', async () => {
  const fx = makeFixture();
  try {
    const { wt, branch, gh } = await setup(fx);
    completeStep(wt);
    push(wt, branch);
    await assert.rejects(() => prReady(wt, { github: gh }), /PR/);
    await assert.rejects(() => prReady(fx.root, { github: gh }), /worktree|계획 브랜치/);
    assert.equal(readFileSync(path.join(fx.dir, 'gh.json'), 'utf8').includes('"prs": []'), true);
  } finally {
    fx.cleanup();
  }
});

// ---------- 로컬 판정 방식(ci.reviewMode: local, ADR-0010) ----------

const P1: Finding = {
  severity: 'P1',
  file: 'src/x.ts',
  line: 1,
  title: '값이 틀리다',
  evidence: '근거',
  suggestion: '제안',
  repro: { path: '', content: '' },
};

/** 완료 처리까지 push한 초안 PR. 로컬 원장은 비어 있다 */
async function localSetup(over: Record<string, unknown> = {}) {
  const fx = makeFixture({ ci: { recorderBot: 'recorder[bot]', reviewMode: 'local' }, ...over });
  const { wt, branch, gh } = await setup(fx);
  // plan-gate가 보는 섹션과 step 지시서를 채운다
  const dir = `docs/exec-plans/active/${ID}`;
  const front = readFileSync(path.join(wt, dir, 'plan.md'), 'utf8').split(/^---$/m)[1];
  const body = ['목표와 수용 기준', '범위 / 비범위', '검증 방법과 결과'].map(
    (h) => `## ${h}\n- x\n`,
  );
  write(wt, `${dir}/plan.md`, `---${front}---\n# 준비\n\n${body.join('\n')}`);
  for (const n of [0, 1]) write(wt, `${dir}/step${n}.md`, STEP().replace('Step 0', `Step ${n}`));
  commitAll(wt, 'plan');
  completeStep(wt);
  push(wt, branch);
  const pr = draftPr(gh, branch).number;
  const file = path.join(harnessStateDir(repoInfo(wt), 'worktree'), LOCAL_LEDGER);
  const head = () => sh('git', ['rev-parse', 'HEAD'], wt);
  /** `pre-review`가 낸 것과 같은 판정 하나를 원장에 더한다(검증자를 띄우지 않는다) */
  const judged = (
    before: Evidence | null,
    reviewer: Reviewer,
    o: { findings?: Finding[]; resolutions?: Resolution[]; accepts?: LocalAccept[] } = {},
  ): Evidence => {
    const base = sh('git', ['merge-base', 'origin/main', 'HEAD'], wt);
    const r: LocalRepo = { root: wt, cfg: loadConfig(wt), base, planHead: head(), head: head() };
    const findings = o.findings ?? [];
    return applyLocalRound(before, {
      verdict: {
        verdict: findings.length ? 'request_changes' : 'approve',
        risk: 'normal',
        summary: '',
        findings,
        resolutions: o.resolutions ?? [],
      },
      changed: null,
      outside: [],
      promptBase: base,
      accepts: o.accepts ?? [],
      review: review(r, reviewer, 'code', { patch: patchId(wt, base) }),
    }).evidence;
  };
  const judge = (reviewer: Reviewer, o: Parameters<typeof judged>[2] = {}) =>
    updateLocalLedger(file, (before) => judged(before, reviewer, o));
  /** 제작자의 승인 댓글(편집 이력까지 읽는 GraphQL 응답) */
  const accepts: AcceptComment[] = [];
  const graphql = async () => ({
    repository: {
      pullRequest: {
        comments: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: accepts.map(({ databaseId, ...c }) => ({
            ...c,
            fullDatabaseId: String(databaseId),
          })),
        },
      },
    },
  });
  /** GitHub에 쓴 순서 */
  const wrote: string[] = [];
  /** 그 GitHub 호출이 끝난 바로 뒤에 한 번 할 일(그사이 다른 세션이나 다른 PC가 한 일) */
  const after: Record<string, () => void> = {};
  const github = new Proxy(gh, {
    get(t, key) {
      const f = Reflect.get(t, key) as unknown;
      if (typeof f !== 'function') return f;
      return (...a: unknown[]) => {
        const name = String(key);
        if (['comment', 'editComment', 'setDraft'].includes(name)) wrote.push(name);
        const r = (f as (...x: unknown[]) => unknown).apply(t, a);
        const then = after[name];
        delete after[name];
        then?.();
        return r;
      };
    },
  }) as GitHubPort;
  const ready = () => prReady(wt, { github, graphql });
  /** 거부하고 초안과 표시를 그대로 둔다 */
  const refused = async (...res: RegExp[]) => {
    await assert.rejects(ready, (e: unknown) => {
      assert.ok(e instanceof TaskError, String(e));
      for (const re of res) assert.match(e.message, re);
      return true;
    });
    assert.equal(gh.getPR(pr)!.isDraft, true);
    assert.equal(existsSync(approvalMarkerFile(repoInfo(wt))), false);
    assert.ok(!wrote.includes('setDraft'));
  };
  const posted = () => gh.prComments(pr).map((c) => c.body);
  return {
    fx,
    wt,
    branch,
    gh,
    pr,
    file,
    head,
    judged,
    judge,
    accepts,
    wrote,
    after,
    ready,
    refused,
    posted,
  };
}

test('pr-ready(local): 증거가 없으면 거부한다. 두 판정이 모두 승인이면 증거 댓글을 먼저 쓰고 초안을 해제한다', async () => {
  const s = await localSetup();
  try {
    await s.refused(/evidence-missing/, /pre-review --worktree/);
    // 검증자 하나의 판정만 있다: 게시는 하지만 초안은 그대로다
    s.judge('claude');
    await s.refused(/review\/codex: review-missing/);
    assert.deepEqual(s.wrote, ['comment']);
    s.judge('codex');
    const r = await s.ready();
    assert.equal(r.sha, s.head());
    assert.deepEqual(s.wrote, ['comment', 'editComment', 'setDraft']);
    assert.equal(s.gh.getPR(s.pr)!.isDraft, false);
    assert.equal(readApprovalMarker(repoInfo(s.wt)), s.head());
    assert.equal(s.posted().length, 1);
    assert.deepEqual(parseEvidence(s.posted()[0]), readLocalLedger(s.file));

    // 되돌리기는 증거 댓글을 지우지 않는다. 다시 부르면 같은 증거라 댓글을 쓰지 않는다
    await prReady(s.wt, { github: s.gh, undo: true });
    assert.equal(s.gh.getPR(s.pr)!.isDraft, true);
    assert.equal(s.posted().length, 1);
    await s.ready();
    assert.deepEqual(s.wrote, ['comment', 'editComment', 'setDraft', 'setDraft']);

    // 판정 뒤 코드를 바꾸면 그 증거로는 통과하지 못한다
    await prReady(s.wt, { github: s.gh, undo: true });
    write(s.wt, 'src/x.ts', 'export const x = 2;\n');
    commitAll(s.wt, 'more');
    push(s.wt, s.branch);
    s.wrote.length = 0;
    await s.refused(/evidence-stale/);
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 열린 P1이 있으면 증거만 게시한다. 제작자가 승인해도 그 검증자가 다시 판정해야 통과한다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex', { findings: [P1] });
    await s.refused(/open-blocking/, /review-changes/, /제작자/);
    assert.deepEqual(s.wrote, ['comment']);
    const [f1] = readLocalLedger(s.file)!.ledger.findings;
    const line = `/harness accept F1 ${fingerprint(f1)}`;
    assert.ok(s.posted()[0].includes(line));

    // 승인: 지적은 닫히지만 codex의 마지막 판정은 수정 요청이다. 증거를 다시 쓰지 않는다
    s.accepts.push(ownerComment(line));
    await s.refused(/review\/codex: review-changes/, /--reviewer/);
    assert.deepEqual(s.wrote, ['comment']);

    // pre-review가 승인을 원장에 반영하고 codex가 새 차단 지적 없이 승인했다
    s.judge('codex', { accepts: localAccepts(s.accepts, 'maker') });
    assert.equal(readLocalLedger(s.file)!.ledger.findings[0].status, 'accepted');
    await s.ready();
    assert.deepEqual(s.wrote, ['comment', 'editComment', 'setDraft']);
    assert.equal(s.gh.getPR(s.pr)!.isDraft, false);
  } finally {
    s.fx.cleanup();
  }
});

/** 표준 명령은 test 하나뿐인 설정. test는 작업 트리에서 이 스크립트를 돌린다 */
function testCommand(script: string) {
  const file = path.join(tmp(), 'test.cjs');
  writeFileSync(file, script);
  const none = ['setup', 'fmt', 'lint', 'build', 'dev', 'verify'].map((k) => [k, null] as const);
  const test = { run: `node "${file.replaceAll('\\', '/')}"`, timeoutSec: 60 };
  return { commands: { ...Object.fromEntries(none), test } };
}

test('pr-ready(local): check가 실패하면 증거를 게시하지 않고, 통과한 트리에서는 다시 돌리지 않는다', async () => {
  const count = path.join(tmp(), 'count');
  // 부를 때마다 한 글자를 남기고, src/x.ts의 값이 1이면 실패한다
  const s = await localSetup(
    testCommand(`const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(count)}, 'x');
process.exit(fs.readFileSync('src/x.ts', 'utf8').includes('= 1') ? 1 : 0);
`),
  );
  try {
    const runs = () => readFileSync(count, 'utf8').length;
    s.judge('claude');
    s.judge('codex');
    await s.refused(/check/);
    assert.deepEqual(s.wrote, []);
    assert.equal(runs(), 1);
    write(s.wt, 'src/x.ts', 'export const x = 2;\n');
    commitAll(s.wt, 'fix');
    push(s.wt, s.branch);
    s.judge('claude');
    s.judge('codex');
    await s.ready();
    assert.equal(runs(), 2);
    await prReady(s.wt, { github: s.gh, undo: true });
    await s.ready();
    assert.equal(runs(), 2, '같은 트리의 통과는 캐시로 인정한다');
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): check가 도는 동안 HEAD가 바뀌었으면 게시도 해제도 하지 않는다', async () => {
  const s = await localSetup(
    testCommand(
      `require('node:child_process').execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'late']);\n`,
    ),
  );
  try {
    s.judge('claude');
    s.judge('codex');
    await s.refused(/HEAD/);
    assert.deepEqual(s.wrote, []);
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 게시한 뒤에 판정이 더해졌거나 다른 PC가 댓글을 덮었으면 초안을 해제하지 않는다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex');
    // 같은 worktree의 pre-review가 게시한 뒤에 끝났다
    s.after.comment = () => s.judge('codex', { findings: [P1] });
    await s.refused(/판정이 더해져/);
    await s.refused(/open-blocking/);
    s.judge('codex', { resolutions: [{ id: 'F1', status: 'fixed', note: '' }] });
    // 마지막으로 PR을 확인하는 동안 끝났다
    s.after.editComment = () => {
      s.after.getPR = () =>
        s.judge('codex', { findings: [{ ...P1, title: '늦게 나온 지적', line: 2 }] });
    };
    await s.refused(/판정이 더해져/);
    s.judge('codex', { resolutions: [{ id: 'F2', status: 'fixed', note: '' }] });
    // 다른 PC가 같은 때에 게시해 이 PC의 판정이 PR에서 사라졌다. 남은 증거만 보면 통과한다
    const other = renderEvidence(s.judged(s.judged(null, 'codex'), 'claude'));
    s.after.editComment = () => s.gh.editCommentAs(s.pr, 0, 'harness-bot', other);
    await s.refused(/판정이 더해져/);
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 확인하는 동안 PR이 닫혔거나 다른 커밋이 올라왔으면 그 PR을 건드리지 않는다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex');
    const setState = (state: string) => {
      const file = path.join(s.fx.dir, 'gh.json');
      const now = JSON.parse(readFileSync(file, 'utf8')) as FakeState;
      writeFileSync(file, JSON.stringify({ ...now, prs: now.prs.map((p) => ({ ...p, state })) }));
    };
    // 게시하기 전
    s.after.findPRByBranch = () => setState('closed');
    await s.refused(/확인한 것과 다르다\(상태 closed/);
    assert.deepEqual(s.wrote, []);
    setState('open');
    // 증거를 검사하는 동안
    s.after.comment = () => s.gh.setDraft(s.pr, false);
    await assert.rejects(s.ready, /확인한 것과 다르다\(상태 open·초안 아님/);
    assert.equal(existsSync(approvalMarkerFile(repoInfo(s.wt))), false);
    s.gh.setDraft(s.pr, true);
    s.wrote.length = 0;
    const late = sh('git', ['commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'late'], s.wt);
    s.gh.editCommentAs(s.pr, 0, 'harness-bot', `${s.posted()[0]}\n`);
    s.after.editComment = () =>
      void sh('git', ['push', '-q', 'origin', `${late}:refs/heads/${s.branch}`], s.wt);
    await s.refused(new RegExp(`확인한 것과 다르다.*head ${late.slice(0, 12)}`));
    assert.deepEqual(s.wrote, ['editComment']);
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 증거를 검사하는 동안 main과 충돌했거나 판정 설정이 바뀌었으면 초안을 해제하지 않는다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex');
    s.after.comment = () => setMergeState(s.fx, s.branch, 'DIRTY');
    await s.refused(/main과 충돌한다/);
    setMergeState(s.fx, s.branch, 'CLEAN');
    s.after.getPR = () => {
      const file = path.join(s.fx.root, 'harness.config.json');
      const cfg = JSON.parse(readFileSync(file, 'utf8'));
      const limits = { ...cfg.limits, workers: 2 };
      advanceRemote(s.fx, 'harness.config.json', JSON.stringify({ ...cfg, limits }));
      // 메인 체크아웃까지 갱신했다: 지금의 두 파일은 같지만 확인에 쓴 설정은 옛것이다
      sh('git', ['pull', '-q', '--ff-only', 'origin', 'main'], s.fx.root);
    };
    await s.refused(/판정 설정이 원격/);
    await s.ready();
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 준비된 PR의 증거는 바꾸지 않는다. --undo로 되돌린 뒤에 다시 확인한다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex');
    await s.ready();
    const [body] = s.posted();
    s.judge('codex', { findings: [P1] });
    // 댓글을 고쳐도 gates는 다시 돌지 않아 옛 증거로 낸 성공 상태가 남는다
    await assert.rejects(s.ready, /이미 초안이 아니다[\s\S]*--undo/);
    assert.deepEqual(s.posted(), [body]);
    await prReady(s.wt, { github: s.gh, undo: true });
    s.wrote.length = 0;
    await s.refused(/open-blocking/);
    assert.notEqual(s.posted()[0], body);
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): push하기 전에 고쳐 쓴 커밋의 판정은 인정하지 않는다(CI의 체크아웃에는 그 커밋이 없다)', async () => {
  const s = await localSetup();
  try {
    sh('git', ['commit', '-q', '--allow-empty', '-m', 'a'], s.wt);
    s.judge('claude');
    s.judge('codex');
    sh('git', ['commit', '-q', '--amend', '--allow-empty', '-m', 'b'], s.wt);
    push(s.wt, s.branch);
    await s.refused(/evidence-stale[\s\S]*찾지 못했다/);
    s.judge('claude');
    s.judge('codex');
    await s.ready();
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 댓글이 많아 gates가 끝까지 읽지 못하면 초안을 해제하지 않는다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex');
    s.gh.commentAs(s.pr, 'maker', '확인');
    const file = path.join(s.fx.dir, 'gh.json');
    const fill = (n: number) => {
      const now = JSON.parse(readFileSync(file, 'utf8')) as FakeState;
      const { comments } = now.issues.find((i) => i.number === s.pr)!;
      const last = comments.at(-1)!;
      while (comments.length < n) comments.push({ ...last, id: `9${comments.length}` });
      writeFileSync(file, JSON.stringify(now));
    };
    // 증거를 더하면 상한이 된다
    fill(COMMENTS_MAX - 1);
    await s.refused(/댓글이 3000개라/);
    assert.deepEqual(s.wrote, ['comment']);
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 원격 기본 브랜치와 이름이 같은 로컬 브랜치를 기준으로 쓰지 않는다', async () => {
  const count = path.join(tmp(), 'count');
  const s = await localSetup({
    ...testCommand(`require('node:fs').appendFileSync(${JSON.stringify(count)}, 'x');\n`),
    testInertPaths: ['docs/**'],
  });
  try {
    s.judge('claude');
    s.judge('codex');
    // 코드 커밋을 가리킨다: 이 브랜치와 견주면 문서만 바뀐 PR이라 test를 건너뛴다
    sh('git', ['branch', 'origin/main', 'HEAD~2'], s.wt);
    await s.ready();
    assert.equal(readFileSync(count, 'utf8'), 'x');
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready: 메인 체크아웃의 판정 설정이 원격 기본 브랜치와 다르면 초안을 해제하지 않는다', async () => {
  const configOf = (dir: string) =>
    JSON.parse(readFileSync(path.join(dir, 'harness.config.json'), 'utf8'));
  // 다른 PC가 방식을 local로 바꿨는데 이 PC의 메인 체크아웃은 ci다
  const fx = makeFixture();
  try {
    const { wt, branch, gh } = await setup(fx);
    completeStep(wt);
    push(wt, branch);
    draftPr(gh, branch);
    const cfg = configOf(fx.root);
    const advance = (c: unknown) => advanceRemote(fx, 'harness.config.json', JSON.stringify(c));
    advance({ ...cfg, ci: { ...cfg.ci, reviewMode: 'local' } });
    const refused = () =>
      assert.rejects(
        () => prReady(wt, { github: gh }),
        (e: unknown) =>
          e instanceof TaskError && /판정 설정이 원격\(origin\/main\)과 다르다/.test(e.message),
      );
    await refused();
    for (const text of ['{', JSON.stringify({ ...cfg, ci: { ...cfg.ci, reviewMode: null } })]) {
      advanceRemote(fx, 'harness.config.json', text);
      await refused();
    }
    assert.equal(gh.findPRByBranch(branch)!.isDraft, true);
    // ci끼리는 다른 설정이 달라도 지금처럼 해제한다
    advance({ ...cfg, limits: { ...cfg.limits, workers: 2 } });
    await prReady(wt, { github: gh });
    assert.equal(gh.findPRByBranch(branch)!.isDraft, false);
  } finally {
    fx.cleanup();
  }
  // local이면 등급이나 위험도 규칙이 달라도 gates와 다르게 확인한다
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex');
    const cfg = configOf(s.fx.root);
    advanceRemote(
      s.fx,
      'harness.config.json',
      JSON.stringify({ ...cfg, limits: { ...cfg.limits, workers: 2 } }),
    );
    await s.refused(/판정 설정이 원격\(origin\/main\)과 다르다/);
    assert.deepEqual(s.wrote, []);
    sh('git', ['pull', '-q', '--ff-only', 'origin', 'main'], s.fx.root);
    await s.ready();
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 댓글 쓰기가 실패하면 초안을 그대로 두고, 다시 부르면 이어서 끝낸다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex', { findings: [P1] });
    const fault = (f: 'reject' | 'lost') => {
      const state = path.join(s.fx.dir, 'gh.json');
      const now = JSON.parse(readFileSync(state, 'utf8')) as FakeState;
      writeFileSync(state, JSON.stringify({ ...now, commentFaults: [f] }));
    };
    fault('reject');
    await s.refused(/증거 댓글을 쓰지 못했다/);
    assert.deepEqual(s.posted(), []);
    // 댓글은 달렸는데 응답을 받지 못했다: 다시 부르면 그 댓글을 고친다(둘이 되지 않는다)
    fault('lost');
    await s.refused(/증거 댓글을 쓰지 못했다/);
    s.judge('codex', { resolutions: [{ id: 'F1', status: 'fixed', note: '' }] });
    fault('reject');
    await s.refused(/증거 댓글을 쓰지 못했다/);
    await s.ready();
    assert.equal(s.posted().length, 1);
    assert.deepEqual(parseEvidence(s.posted()[0]), readLocalLedger(s.file));
    assert.deepEqual(s.wrote, ['comment', 'comment', 'editComment', 'editComment', 'setDraft']);
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 게시한 증거가 로컬 원장보다 앞서면 덮어쓰지 않고, 갈라졌거나 깨졌으면 멈춘다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    const older = readLocalLedger(s.file)!;
    s.judge('codex', { findings: [P1] });
    await s.refused(/open-blocking/);
    const [body] = s.posted();
    // 다른 작업 PC에서 판정했다: 옛 원장으로 덮으면 열린 지적이 사라진다
    writeLocalLedger(s.file, older);
    await s.refused(/open-blocking/);
    assert.deepEqual(s.posted(), [body]);
    // 로컬 원장이 없으면 게시된 증거로 검사한다
    rmSync(s.file);
    await s.refused(/open-blocking/);
    assert.deepEqual(s.posted(), [body]);
    // 같은 자리에서 다른 판정을 했다
    writeLocalLedger(s.file, s.judged(older, 'codex'));
    await s.refused(/서로 다른 판정/);
    assert.deepEqual(s.posted(), [body]);
    // 로컬 원장이 깨졌다
    writeFileSync(s.file, '{');
    await s.refused(/로컬 원장이 깨졌다/);
    assert.deepEqual(s.posted(), [body]);
    // 게시된 증거가 깨졌다: 로컬 판정이 모두 승인이어도 덮어쓰지 않는다(그 안에 열린 지적이 있었을 수 있다)
    writeLocalLedger(s.file, s.judged(older, 'codex'));
    const broken = body.split('\n')[0];
    s.gh.editCommentAs(s.pr, 0, 'harness-bot', broken);
    await s.refused(/형식이 다르다.*제작자에게/);
    assert.deepEqual(s.posted(), [broken]);
    s.gh.editCommentAs(s.pr, 0, 'harness-bot', body);
    // 증거 댓글이 둘이다
    rmSync(s.file);
    s.gh.comment(s.pr, body);
    await s.refused(/증거 댓글이 2개다/);
    assert.deepEqual(s.wrote, ['comment']);
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 남이 단 증거는 세지 않고, 증거의 보이는 글을 고쳤으면 다시 쓴다', async () => {
  const s = await localSetup();
  try {
    s.judge('claude');
    s.judge('codex');
    s.gh.commentAs(s.pr, 'stranger', renderEvidence(readLocalLedger(s.file)!));
    await s.ready();
    assert.deepEqual(s.wrote, ['comment', 'setDraft']);
    await prReady(s.wt, { github: s.gh, undo: true });
    s.gh.editCommentAs(s.pr, 1, 'harness-bot', s.posted()[1].replace('| 승인 |', '| 수정 요청 |'));
    await s.ready();
    assert.deepEqual(s.wrote, ['comment', 'setDraft', 'editComment', 'setDraft']);
    assert.equal(s.posted()[1], renderEvidence(readLocalLedger(s.file)!));
  } finally {
    s.fx.cleanup();
  }
});

test('pr-ready(local): 계획 검증 대상인데 증거에 지금 계획의 승인이 없으면 거부한다(CI의 plan-gate와 같은 함수)', async () => {
  const s = await localSetup({ planReview: { required: true } });
  try {
    s.judge('claude');
    s.judge('codex');
    await s.refused(/plan-gate: .*교차 검증 승인/);
  } finally {
    s.fx.cleanup();
  }
});
