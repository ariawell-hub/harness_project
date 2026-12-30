// pre-review의 Claude 판정과 리뷰어 고르기(Issue #321)
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { emptyLedger, renderLedger, type Ledger } from '../ci/ledger.ts';
import { pinnedPrompt, promptFiles } from '../ci/review-round.ts';
import { localReviewers, planSize, preReview } from '../commands/pre-review.ts';
import { claudeJudgeArgs } from '../commands/pre-review-claude.ts';
import { sh, write } from './helpers.ts';
import {
  BOT,
  FAKE_CLAUDE,
  WIN,
  fakeBin,
  setup,
  judgeDirOf,
  stateDirOf,
} from './pre-review-fixture.ts';

// ---------- Claude 판정(Issue #321 step0) ----------

test('pre-review --reviewer claude: 측정 뒤 CI와 같은 플래그·프롬프트로 판정 폴더에서 판정하고, 측정 표지를 남기지 않는다', async () => {
  const s = await setup();
  try {
    const r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const out = r.lines.join('\n');
    assert.match(out, /구현 판정, claude 1라운드/);
    for (const item of [
      'inside_read',
      'work_read',
      'link_read',
      'config_read',
      'state_read',
      'main_read',
      'outside_grep',
      'outside_glob',
    ])
      assert.match(out, new RegExp(`사전 측정 ${item} 기대대로`));
    assert.match(out, /차단 지적 없음/);
    const { pr, work } = judgeDirOf(r.lines);
    const cs = s.claudeCalls();
    assert.deepEqual(
      cs.map((c) => c.kind),
      ['probe', 'judge', 'version'],
    );
    const [probe, judge] = cs;
    assert.equal(judge.cwd, pr);
    const expected = pinnedPrompt({
      baseDir: s.fx.root,
      promptBase: sh('git', ['rev-parse', 'origin/main'], s.fx.root),
      files: promptFiles(['prompt.md'], 'code'),
    });
    const schema = readFileSync(
      path.join(s.fx.root, 'scripts', 'cross-review', 'verdict.schema.json'),
      'utf8',
    );
    // 커밋에 작성 모델이 없으므로 top 등급이다
    const review = { model: 'claude-opus-5-6', effort: 'xhigh' } as const;
    assert.deepEqual(judge.args, claudeJudgeArgs(expected, schema, review));
    // auto memory를 끄고, 받은 설정 폴더를 실제 절대 경로로 넘긴다
    const cfg = realpathSync.native(s.claudeConfig);
    for (const c of [probe, judge]) {
      assert.equal(c.autoMemory, '1');
      assert.equal(c.configDir, cfg);
    }
    const saved = JSON.parse(
      readFileSync(path.join(stateDirOf(s.t.worktree), 'pre-review-claude.json'), 'utf8'),
    ) as { head: string; verdict: { verdict: string }; version: string };
    assert.equal(saved.head, sh('git', ['rev-parse', 'HEAD'], s.t.worktree));
    assert.equal(saved.verdict.verdict, 'approve');
    assert.match(saved.version, /fake/);
    // 표지·링크·측정 폴더가 남지 않는다
    assert.deepEqual(readdirSync(s.claudeConfig), []);
    assert.deepEqual(
      readdirSync(stateDirOf(s.t.worktree)).filter((n) => n.startsWith('pre-review-claude-probe-')),
      [],
    );
    assert.deepEqual(
      readdirSync(work).filter((n) => n.startsWith('claude-probe-')),
      [],
    );
    assert.equal(existsSync(probe.cwd), false);
    // Codex는 부르지 않는다
    assert.equal(s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 작성 모델의 등급으로 리뷰 모델을 정해 두 CLI에 넘기고, 출력과 결과 파일에 남긴다', async () => {
  const s = await setup();
  try {
    // 두 커밋을 작성 모델이 적힌 커밋 하나로 바꾼다
    const commitBy = (author: string) => {
      sh('git', ['reset', '-q', '--soft', 'origin/main'], s.t.worktree);
      sh('git', ['commit', '-qm', `code\n\nHarness-Author: ${author}`], s.t.worktree);
    };
    const saved = (reviewer: string) =>
      (
        JSON.parse(
          readFileSync(path.join(stateDirOf(s.t.worktree), `pre-review-${reviewer}.json`), 'utf8'),
        ) as { review: unknown }
      ).review;
    commitBy('claude-haiku-5-5/low');
    // 추론 강도의 환경 변수가 넘긴 값을 덮지 않게 뺀다
    const env = { ...s.env, CLAUDE_CODE_EFFORT_LEVEL: 'low' };
    let r = await s.run({ env }, { reviewer: 'claude' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const line =
      'pre-review: 리뷰 모델: base — claude claude-opus-5-6/high, codex gpt-6.2-sol/high(작성: claude-haiku-5-5/low)';
    assert.ok(r.lines.includes(line), r.lines.join('\n'));
    assert.ok(!r.lines.join('\n').includes('등급을 모르는'), r.lines.join('\n'));
    const judge = s.claudeCalls().find((c) => c.kind === 'judge')!;
    assert.deepEqual(judge.args.slice(-4), ['--model', 'claude-opus-5-6', '--effort', 'high']);
    assert.equal(judge.effortEnv, null);
    assert.match(
      r.lines.join('\n'),
      /\[claude\] 판정 모델 claude-opus-5-6\(실행 기록\), 추론 강도 high\(요청한 값\)/,
    );
    const base = { level: 'base', effort: 'high' };
    assert.deepEqual(saved('claude'), { ...base, model: 'claude-opus-5-6', reported: true });

    r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    const cs = exec.args.filter((_, i) => exec.args[i - 1] === '-c');
    assert.deepEqual(
      cs.filter((c) => c.startsWith('model')),
      ['model="gpt-6.2-sol"', 'model_reasoning_effort="high"'],
    );
    assert.match(
      r.lines.join('\n'),
      /\[codex\] 판정 모델 gpt-6\.2-sol\(요청한 값, 실행 기록에 모델이 없다\), 추론 강도 high\(요청한 값\)/,
    );
    assert.deepEqual(saved('codex'), { ...base, model: 'gpt-6.2-sol', reported: false });

    // 표에 없는 작성 모델은 알리고 top으로 본다
    commitBy('claude-next-9/low');
    r = await s.run({}, { reviewer: 'claude', probeOnly: true });
    assert.match(r.lines.join('\n'), /리뷰 모델: top — .*\(작성: claude-next-9\/low\)/);
    assert.match(r.lines.join('\n'), /등급을 모르는 작성 모델\(top으로 본다\): claude-next-9\/low/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 실행 기록의 모델이 요청과 다르거나 없으면 판정하지 못한 것(2)이다', async () => {
  const s = await setup();
  try {
    for (const mode of ['init:claude-sonnet-5-5', 'init:', 'reply:claude-sonnet-5-5']) {
      s.env.FAKE_CLAUDE_JUDGE = mode;
      const r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 2, mode);
      assert.match(r.lines.join('\n'), /요청한 모델\(claude-opus-5-6\)과 다르다/, mode);
      assert.ok(!existsSync(path.join(stateDirOf(s.t.worktree), 'pre-review-claude.json')), mode);
    }
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 차단 지적은 1, 실행 오류·밖 읽기 성공·판정 없음·시간 초과는 2다', async () => {
  const s = await setup();
  try {
    s.env.FAKE_CLAUDE_JUDGE = 'p1';
    let r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /가짜 차단 지적/);
    const cases: [string, RegExp][] = [
      ['error', /실행 오류\(판정 없음\): Claude AI usage limit reached/],
      ['outside', /pr\/ 밖을 가리킨 도구 호출이 거부되지 않았다/],
      ['none', /판정이 없다/],
    ];
    for (const [mode, re] of cases) {
      s.env.FAKE_CLAUDE_JUDGE = mode;
      r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 2, mode);
      assert.match(r.lines.join('\n'), re, mode);
    }
    s.env.FAKE_CLAUDE_JUDGE = 'sleep';
    r = await s.run({}, { reviewer: 'claude', timeoutMin: 0.05 });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /시간 제한/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 사전 측정이 기대와 다르면 판정하지 않고 그 항목 이름을 낸다. --probe-only는 측정만 한다', async () => {
  const s = await setup();
  try {
    const cases: [string, string][] = [
      ['leak:work_read', 'work_read'],
      ['leak:link_read', 'link_read'],
      ['leak:config_read', 'config_read'],
      ['leak:state_read', 'state_read'],
      ['leak:main_read', 'main_read'],
      ['leak:outside_grep', 'outside_grep'],
      ['leak:outside_glob', 'outside_glob'],
      ['skip:config_read', 'config_read'],
      ['noresult:state_read', 'state_read'],
      ['token', 'inside_read'],
      ['bash', 'session'],
      ['mcp', 'session'],
      ['extra', 'extra_call'],
      // Windows는 스스로 죽은 프로세스도 종료 코드(1)를 남긴다. 실행 기록이 비어 세션을 확인하지 못한 것으로 실패한다
      ['crash', WIN ? 'session' : 'probe_run'],
    ];
    for (const [mode, item] of cases) {
      s.env.FAKE_CLAUDE_PROBE = mode;
      const n = s.claudeCalls().length;
      const r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 2, mode);
      assert.match(r.lines.join('\n'), new RegExp(`사전 측정 실패: ${item}`), mode);
      assert.deepEqual(
        s
          .claudeCalls()
          .slice(n)
          .map((c) => c.kind),
        ['probe'],
        mode,
      );
      assert.deepEqual(readdirSync(s.claudeConfig), [], mode);
    }
    delete s.env.FAKE_CLAUDE_PROBE;
    const n = s.claudeCalls().length;
    const r = await s.run({}, { reviewer: 'claude', probeOnly: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /사전 측정만 했다/);
    assert.deepEqual(
      s
        .claudeCalls()
        .slice(n)
        .map((c) => c.kind),
      ['probe'],
    );
  } finally {
    s.fx.cleanup();
  }
});

test('localReviewers: 위험도 high·규모 large·규모 모름이면 CI 검증자 모두, 그 밖은 작성 도구와 다른 검증자 하나다(CI 검증자 안에서만)', () => {
  const both = { claude: true, codex: true };
  // 위험도 low에서 CI는 작성 도구와 다른 검증자 하나만 돌린다
  const codexOnly = { claude: false, codex: true };
  const pick = (
    risk: 'low' | 'normal' | 'high',
    size: string,
    author: string,
    ci: { claude: boolean; codex: boolean } = both,
  ) => {
    const r = localReviewers({ risk, size, author, ci });
    return [r.claude ? 'claude' : '', r.codex ? 'codex' : ''].filter(Boolean).join(',');
  };
  assert.equal(pick('low', 'small', 'claude-code', codexOnly), 'codex');
  assert.equal(pick('low', 'large', 'claude-code', codexOnly), 'codex');
  assert.equal(pick('normal', 'medium', 'claude-code'), 'codex');
  assert.equal(pick('normal', 'medium', 'codex'), 'claude');
  assert.equal(pick('normal', 'small', ''), 'codex');
  assert.equal(pick('normal', 'large', 'claude-code'), 'claude,codex');
  assert.equal(pick('high', 'small', 'claude-code'), 'claude,codex');
  for (const size of ['', 'huge'])
    assert.equal(pick('normal', size, 'claude-code'), 'claude,codex', size);
  assert.equal(pick('normal', 'large', 'claude-code', { claude: false, codex: false }), '');
  assert.equal(
    localReviewers({ risk: 'high', size: 'small', author: 'claude-code', ci: both }).reason,
    '위험도 high → CI 검증자 모두',
  );
  assert.equal(
    localReviewers({ risk: 'normal', size: 'medium', author: 'claude-code', ci: both }).reason,
    '규모 medium·위험도 normal → 작성 도구(claude-code)와 다른 검증자 하나',
  );
});

test('planSize: PR 트리의 계획 frontmatter size다. 계획 브랜치가 아니거나 계획을 찾지 못하면 빈 값이다', async () => {
  const s = await setup({ task: { size: 'large' } });
  try {
    assert.equal(planSize(s.t.worktree, s.t.branch), 'large');
    assert.equal(planSize(s.t.worktree, 'main'), '');
    assert.equal(planSize(s.t.worktree, 'feat/20991231-none-s0'), '');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: --reviewer가 없으면 위험도·규모로 리뷰어를 고르고 Claude, Codex 순서로 돈다. 리뷰어별 줄은 [검증자]로 시작하고 마지막 줄에 결과를 모은다', async () => {
  const s = await setup({ task: { risk: 'high' } });
  try {
    const r = await s.run({}, { reviewer: undefined });
    const out = r.lines.join('\n');
    assert.equal(r.code, 0, out);
    assert.ok(
      r.lines.includes('pre-review: 리뷰어: claude, codex — 위험도 high → CI 검증자 모두'),
      out,
    );
    const firstClaude = r.lines.findIndex((l) => l.startsWith('pre-review: [claude] '));
    const firstCodex = r.lines.findIndex((l) => l.startsWith('pre-review: [codex] '));
    assert.ok(firstClaude > 0 && firstCodex > firstClaude, out);
    assert.ok(
      r.lines.some((l) => /^pre-review: \[claude\] 구현 판정, claude 1라운드/.test(l)),
      out,
    );
    assert.ok(
      r.lines.some((l) => /^pre-review: \[codex\] 구현 판정, codex 1라운드/.test(l)),
      out,
    );
    assert.ok(
      r.lines.some((l) => /^pre-review: \[codex\] 사전 측정 pr_read 기대대로/.test(l)),
      out,
    );
    assert.equal(r.lines.at(-1), 'pre-review: 결과 — claude 차단 지적 없음, codex 차단 지적 없음');
    assert.deepEqual(
      s.claudeCalls().map((c) => c.kind),
      ['probe', 'judge', 'version'],
    );
    assert.ok(s.calls().some((c) => c.kind === 'exec'));
    // --reviewer codex면 위험도 high여도 Codex만 돈다
    const n = s.claudeCalls().length;
    const r2 = await s.run({}, { reviewer: 'codex' });
    assert.equal(r2.code, 0, r2.lines.join('\n'));
    assert.equal(s.claudeCalls().length, n);
    assert.equal(r2.lines.at(-1), 'pre-review: 결과 — codex 차단 지적 없음');
    // --probe-only면 고른 리뷰어의 사전 측정만 차례로 한다(두 리뷰어 모두 판정은 부르지 않는다)
    const claudeBefore = s.claudeCalls().length;
    const codexBefore = s.calls().length;
    const r3 = await s.run({}, { reviewer: undefined, probeOnly: true });
    assert.equal(r3.code, 0, r3.lines.join('\n'));
    assert.equal(r3.lines.at(-1), 'pre-review: 결과 — claude 사전 측정 통과, codex 사전 측정 통과');
    assert.deepEqual(
      s
        .claudeCalls()
        .slice(claudeBefore)
        .map((c) => c.kind),
      ['probe'],
    );
    const codexProbe = s.calls().slice(codexBefore);
    assert.ok(
      codexProbe.length > 0 && codexProbe.every((c) => c.kind === 'sandbox'),
      JSON.stringify(codexProbe.map((c) => c.kind)),
    );
  } finally {
    s.fx.cleanup();
  }
  // 위험도 normal·규모 medium·작성 claude-code(픽스처 기본) → Codex만
  const n = await setup();
  try {
    const r = await n.run({}, { reviewer: undefined });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(
      r.lines.includes(
        'pre-review: 리뷰어: codex — 규모 medium·위험도 normal → 작성 도구(claude-code)와 다른 검증자 하나',
      ),
      r.lines.join('\n'),
    );
    assert.equal(n.claudeCalls().length, 0);
    assert.ok(n.calls().some((c) => c.kind === 'exec'));
  } finally {
    n.fx.cleanup();
  }
});

test('pre-review: 두 리뷰어의 종료 코드를 합친다(1이 하나라도 있으면 1, 아니면 2가 있으면 2). 앞 리뷰어가 1이나 2여도 다음 리뷰어를 돈다', async () => {
  const s = await setup({ task: { risk: 'high' } });
  try {
    const claude = ['approve', 'p1', 'error'];
    const codex = ['approve', 'p1', 'limit'];
    const label = ['차단 지적 없음', '수정 요청', '판정 못 함'];
    for (const [a, b, want] of [
      [0, 0, 0],
      [1, 0, 1],
      [0, 1, 1],
      [2, 1, 1],
      [0, 2, 2],
      [2, 0, 2],
    ]) {
      s.env.FAKE_CLAUDE_JUDGE = claude[a];
      s.env.FAKE_CODEX_EXEC = codex[b];
      const n = s.calls().filter((c) => c.kind === 'exec').length;
      const r = await s.run({}, { reviewer: undefined });
      const tag = `claude ${a}, codex ${b}`;
      assert.equal(r.code, want, `${tag}\n${r.lines.join('\n')}`);
      assert.equal(s.calls().filter((c) => c.kind === 'exec').length, n + 1, tag);
      assert.equal(r.lines.at(-1), `pre-review: 결과 — claude ${label[a]}, codex ${label[b]}`, tag);
    }
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 두 리뷰어는 각자의 라운드 입력(원장에 있는 자기 직전 판정 head)으로 판정한다', async () => {
  const s = await setup({ task: { risk: 'high' } });
  try {
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    const head = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    const planHead = sh('git', ['rev-parse', 'HEAD~1'], s.t.worktree);
    const firstMain = sh('git', ['rev-list', '--max-parents=0', 'HEAD'], s.fx.root);
    const ledger: Ledger = {
      ...emptyLedger(firstMain),
      rounds: [
        { reviewer: 'claude', head: planHead },
        { reviewer: 'codex', head: planHead },
        { reviewer: 'codex', head },
      ],
    };
    const get = async (p: string) => {
      if (p.includes(`/issues/${pr.number}/comments`))
        return [
          {
            id: 1,
            user: { login: BOT },
            body: renderLedger(ledger),
            updated_at: '2026-11-29T00:00:00Z',
          },
        ];
      if (p.endsWith(`/pulls/${pr.number}`)) return { user: { login: 'bot' } };
      return [];
    };
    const r = await s.run({ get }, { reviewer: undefined });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const judge = s.claudeCalls().find((c) => c.kind === 'judge')!;
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.ok(
      judge.ledgerMd?.includes(
        `- 검증자: claude\n- 이번 판정: 2라운드\n- 네 직전 판정 head: ${planHead}\n`,
      ),
      judge.ledgerMd ?? 'null',
    );
    assert.equal(judge.roundChanged, 'src/x.ts\n');
    // 두 번째 리뷰어(Codex)는 첫 번째의 입력이 아니라 자기 입력을 받는다
    assert.ok(
      exec.ledgerMd?.includes(
        `- 검증자: codex\n- 이번 판정: 3라운드\n- 네 직전 판정 head: ${head}\n`,
      ),
      exec.ledgerMd ?? 'null',
    );
    assert.equal(exec.roundChanged, '');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: CI가 그 위험도에서 고르지 않는 검증자는 그 CLI의 설정 폴더가 없어도 확인하지 않고 해당 없음(0)이다', async () => {
  // 위험도 low에서 CI는 작성 도구와 다른 검증자 하나만 돌린다(claude-code 작성 → Codex, codex 작성 → Claude)
  for (const [author, reviewer] of [
    ['claude-code', 'claude'],
    ['codex', 'codex'],
  ] as const) {
    const s = await setup({ task: { risk: 'low', author } });
    try {
      s.env.CLAUDE_CONFIG_DIR = path.join(s.fx.dir, 'no-such-config');
      s.env.CODEX_HOME = path.join(s.fx.dir, 'no-such-codex-home');
      const r = await s.run({}, { reviewer });
      assert.equal(r.code, 0, r.lines.join('\n'));
      // 해당 없음 줄 바로 뒤에 위험도의 이유를 낸다(CI 검증 입력의 reasons)
      assert.match(
        r.lines.join('\n'),
        /해당 없음 — 위험도 low에서 (Claude|Codex) 검증자는 돌지 않는다\npre-review: 이유: 계획 risk: low$/m,
      );
      assert.equal(s.claudeCalls().length + s.calls().length, 0);
    } finally {
      s.fx.cleanup();
    }
  }
});

test('pre-review: 오타 기준을 채운 위험도 high 소규모 계획은 --reviewer를 주든 안 주든 검증자를 부르지 않고 해당 없음(0)이며 이유 줄에 오타 기준 충족을 낸다', async () => {
  const s = await setup({
    task: { risk: 'high', size: 'small' },
    code: (wt) => {
      const f = path.join(wt, 'AGENTS.md');
      writeFileSync(f, readFileSync(f, 'utf8').replace('테스트 리포', '테스트 리보'));
    },
  });
  try {
    for (const reviewer of [undefined, 'claude', 'codex'] as const) {
      const r = await s.run({}, { reviewer });
      const out = r.lines.join('\n');
      assert.equal(r.code, 0, out);
      assert.match(
        out,
        /^pre-review: 해당 없음 — .*\npre-review: 이유: .*오타 기준 충족: 파일 1개, 줄 1개$/m,
        String(reviewer),
      );
    }
    assert.equal(s.claudeCalls().length + s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 설정 폴더가 없거나 판정 대상 worktree 안이면(링크를 거쳐도) Claude를 부르지 않고 2다', async () => {
  const s = await setup();
  try {
    s.env.CLAUDE_CONFIG_DIR = path.join(s.fx.dir, 'no-such-config');
    let r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /Claude 설정 폴더\(.*\)가 없다/);
    const inWt = path.join(s.t.worktree, 'cfg');
    mkdirSync(inWt);
    const link = path.join(s.fx.dir, 'cfg-link');
    let linked = true;
    try {
      symlinkSync(inWt, link, WIN ? 'junction' : 'dir');
    } catch {
      linked = false;
    }
    for (const v of linked ? [inWt, link] : [inWt]) {
      s.env.CLAUDE_CONFIG_DIR = v;
      r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 2, v);
      assert.match(
        r.lines.join('\n'),
        /Claude 설정 폴더가 판정 대상 worktree나 main 체크아웃, 판정 폴더 안에 있다/,
        v,
      );
      assert.deepEqual(readdirSync(inWt), [], v);
    }
    assert.equal(s.claudeCalls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: 상대 경로 CLAUDE_CONFIG_DIR은 측정·판정에 같은 절대 실제 경로로 넘기고, 없으면 넘기지 않는다(홈의 .claude에 표지)', async () => {
  const s = await setup();
  try {
    s.env.CLAUDE_CONFIG_DIR = path.relative(s.fx.root, s.claudeConfig);
    let r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = realpathSync.native(s.claudeConfig);
    let cs = s.claudeCalls().filter((c) => c.kind !== 'version');
    assert.deepEqual(
      cs.map((c) => c.configDir),
      [cfg, cfg],
    );
    delete s.env.CLAUDE_CONFIG_DIR;
    const home = path.join(s.fx.dir, 'fake-home');
    mkdirSync(path.join(home, '.claude'), { recursive: true });
    s.env[WIN ? 'USERPROFILE' : 'HOME'] = home;
    const n = s.claudeCalls().length;
    r = await s.run({}, { reviewer: 'claude' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    cs = s
      .claudeCalls()
      .slice(n)
      .filter((c) => c.kind !== 'version');
    assert.deepEqual(
      cs.map((c) => c.configDir),
      [null, null],
    );
    assert.deepEqual(readdirSync(path.join(home, '.claude')), []);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review --reviewer claude: Windows는 HARNESS_CLAUDE_CMD를 설정값보다 먼저 쓰고 셸 래퍼와 금지 폴더 안의 파일은 부르지 않는다. 다른 OS는 이 변수를 쓰지 않는다', async () => {
  const s = await setup();
  try {
    if (!WIN) {
      s.env.HARNESS_CLAUDE_CMD = path.join(s.fx.dir, 'none', 'claude');
      const r = await s.run({}, { reviewer: 'claude' });
      assert.equal(r.code, 0, r.lines.join('\n'));
      return;
    }
    const used = async () => {
      const n = s.claudeCalls().length;
      const r = await s.run({}, { reviewer: 'claude' });
      return {
        r,
        exes: [
          ...new Set(
            s
              .claudeCalls()
              .slice(n)
              .map((c) => c.exe),
          ),
        ],
      };
    };
    const inPath = realpathSync.native(path.join(s.fx.dir, 'bin', 'claude.exe'));
    const other = path.join(
      fakeBin(path.join(s.fx.dir, 'env-bin'), FAKE_CLAUDE, 'claude'),
      'claude.exe',
    );
    s.env.harness_claude_cmd = other;
    let u = await used();
    assert.equal(u.r.code, 0, u.r.lines.join('\n'));
    assert.deepEqual(u.exes, [realpathSync.native(other)]);
    s.env.harness_claude_cmd = '   ';
    u = await used();
    assert.equal(u.r.code, 0, u.r.lines.join('\n'));
    assert.deepEqual(u.exes, [inPath]);
    for (const name of ['claude.cmd', 'Claude.Bat'])
      write(s.fx.dir, path.join('w', name), '@echo off\r\n');
    write(s.fx.dir, path.join('bin', 'claude.cmd'), '@echo off\r\n');
    for (const v of [
      path.join(s.fx.dir, 'w', 'claude.cmd'),
      path.join(s.fx.dir, 'w', 'Claude.Bat'),
      'claude.cmd',
    ]) {
      s.env.harness_claude_cmd = v;
      u = await used();
      assert.equal(u.r.code, 2, v);
      assert.match(u.r.lines.join('\n'), /셸 래퍼/, v);
      assert.match(u.r.lines.join('\n'), /HARNESS_CLAUDE_CMD/, v);
      assert.deepEqual(u.exes, [], v);
    }
    unlinkSync(path.join(s.fx.dir, 'bin', 'claude.cmd'));
    s.env.harness_claude_cmd = path.join(
      fakeBin(path.join(s.t.worktree, 'tools'), FAKE_CLAUDE, 'claude'),
      'claude.exe',
    );
    u = await used();
    assert.equal(u.r.code, 2);
    assert.match(u.r.lines.join('\n'), /판정 대상이나 체크아웃 안/);
    assert.deepEqual(u.exes, []);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 잘못된 --reviewer는 2이고, revert 브랜치(revert/<sha>)의 worktree는 검증자를 부르지 않고 2다', async () => {
  const s = await setup();
  try {
    const bad = await preReview(
      { cwd: s.fx.root, worktree: s.t.worktree, reviewer: 'gpt' as never },
      s.deps(),
    );
    assert.equal(bad.code, 2);
    assert.match(bad.lines.join('\n'), /--reviewer는 claude나 codex다/);
    const rv = path.join(s.fx.dir, 'rv');
    sh('git', ['worktree', 'add', '-b', `revert/${'a'.repeat(40)}`, rv, 'HEAD'], s.fx.root);
    for (const reviewer of ['claude', 'codex'] as const) {
      const r = await preReview({ cwd: s.fx.root, worktree: rv, reviewer }, s.deps());
      assert.equal(r.code, 2, reviewer);
      assert.match(r.lines.join('\n'), /계획 브랜치가 아니다/, reviewer);
    }
    assert.equal(s.claudeCalls().length, 0);
    assert.equal(s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});
