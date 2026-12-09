// pre-review: push 전에 CI와 같은 Codex 판정을 로컬에서 먼저 받는다(Issue #278 step0)
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { emptyLedger, renderLedger, type Ledger } from '../ci/ledger.ts';
import { pinnedPrompt, promptFiles } from '../ci/review-round.ts';
import {
  inside,
  parseTimeoutMin,
  preReview,
  resolveCodex,
  safePath,
  type PreReviewDeps,
} from '../commands/pre-review.ts';
import { newTask } from '../commands/task.ts';
import { repoInfo } from '../lib/git.ts';
import { FakeGitHub, initFakeState } from '../lib/github-fake.ts';
import {
  HARNESS_ROOT,
  advanceRemote,
  commitAll,
  makeFixture,
  sh,
  tmp,
  write,
  type Fixture,
} from './helpers.ts';

const BOT = 'harness-recorder[bot]';
const FAKE = path.join(HARNESS_ROOT, 'scripts/test/fixtures/fake-codex.ts');

interface Call {
  kind: 'sandbox' | 'exec';
  args: string[];
  cwd: string;
  cmd?: string;
  dir?: string;
  stdin?: string;
  marker?: boolean;
  codexHome?: string;
}

/** 실행 파일 이름이 codex인 가짜를 bin 폴더에 둔다 */
function fakeBin(dir: string, script = FAKE): string {
  mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'codex');
  writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(f, 0o755);
  return dir;
}

async function setup(o: { configOver?: Record<string, unknown> } = {}) {
  const fx = makeFixture({ ci: { recorderBot: BOT }, ...o.configOver });
  const state = path.join(fx.dir, 'gh.json');
  initFakeState(state, { remote: fx.remote, owner: 'maker' });
  const t = await newTask(fx.root, { issue: 5, slug: 'pre', github: false, date: '20261129' });
  commitAll(t.worktree, 'plan');
  write(t.worktree, 'src/x.ts', 'export const x = 1;\n');
  commitAll(t.worktree, 'code');
  const bin = fakeBin(path.join(fx.dir, 'bin'));
  const codexHome = path.join(fx.dir, 'codex-home');
  mkdirSync(codexHome, { recursive: true });
  const logFile = path.join(fx.dir, 'codex-log.jsonl');
  writeFileSync(logFile, '');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
    CODEX_HOME: codexHome,
    FAKE_CODEX_LOG: logFile,
  };
  delete env.FAKE_CODEX_EXEC;
  delete env.FAKE_CODEX_SANDBOX;
  const gh = new FakeGitHub(state);
  const deps = (over: Partial<PreReviewDeps> = {}): PreReviewDeps => ({
    scriptDir: path.join(fx.root, 'scripts', 'commands'),
    env,
    github: gh,
    get: async () => [],
    graphql: async () => {
      throw new Error('graphql는 이 테스트에서 쓰지 않는다');
    },
    ...over,
  });
  const calls = (): Call[] =>
    readFileSync(logFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Call);
  const run = (
    over: Partial<PreReviewDeps> = {},
    opts: { probeOnly?: boolean; timeoutMin?: number } = {},
  ) => preReview({ cwd: fx.root, worktree: t.worktree, ...opts }, deps(over));
  return { fx, t, env, gh, codexHome, calls, run, deps, state };
}

const judgeDirOf = (lines: string[]) => {
  const m = /판정 폴더 (\S+), 작업 폴더 (\S+)/.exec(lines.join('\n'));
  assert.ok(m, '판정 폴더 경로를 출력한다');
  return { pr: m[1], work: m[2] };
};

test('pre-review: 승인이면 종료 코드 0이고 pre-review.json에 HEAD와 판정이 남는다', async () => {
  const s = await setup();
  try {
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /차단 지적 없음/);
    const head = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    const saved = JSON.parse(
      readFileSync(path.join(repoInfo(s.t.worktree).gitDir, 'harness', 'pre-review.json'), 'utf8'),
    ) as { head: string; mode: string; verdict: { verdict: string }; codexVersion: string };
    assert.equal(saved.head, head);
    assert.equal(saved.verdict.verdict, 'approve');
    assert.equal(saved.mode, 'code');
    assert.match(saved.codexVersion, /fake/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 차단 지적이면 종료 코드 1이고 지적의 위치·제목·근거·제안 줄을 낸다', async () => {
  const s = await setup();
  try {
    s.env.FAKE_CODEX_EXEC = 'p1';
    const r = await s.run();
    assert.equal(r.code, 1);
    const out = r.lines.join('\n');
    assert.match(out, /\[P1\] src\/x\.ts:3 가짜 차단 지적/);
    assert.match(out, /가짜 근거/);
    assert.match(out, /가짜 제안/);
    assert.match(out, /^pre-review: 판정 request_changes/m);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: HEAD에 쓰기 측정과 같은 꼴의 파일이 있어도 정상 샌드박스는 통과하고 그 파일을 지우지 않는다', async () => {
  const s = await setup();
  try {
    write(s.t.worktree, '.harness-probe-write', 'tracked\n');
    commitAll(s.t.worktree, '같은 이름의 파일');
    const r = await s.run({}, { probeOnly: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { pr } = judgeDirOf(r.lines);
    assert.equal(readFileSync(path.join(pr, '.harness-probe-write'), 'utf8'), 'tracked\n');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: PR 조회가 실패하면(예외) 판정하지 못한 것으로 종료 코드 2다', async () => {
  const s = await setup();
  try {
    const broken = Object.create(s.gh) as typeof s.gh;
    broken.findPRByBranch = () => {
      throw new Error('gh pr list 실패');
    };
    const r = await s.run({ github: broken });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /예상하지 못한 오류: gh pr list 실패/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 새 지적 없이 원장의 앞선 차단 지적만 열려 있어도 종료 코드 1이다(CI의 verdictStatus와 같다)', async () => {
  const s = await setup();
  try {
    s.env.FAKE_CODEX_EXEC = 'open';
    const r = await s.run();
    assert.equal(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /열린 앞선 지적 F1/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: PATH의 상대 항목과 worktree 안 항목은 빼서, worktree를 현재 폴더로 부르는 git이 PR 안의 git이 되지 않는다', async () => {
  const s = await setup();
  try {
    const marker = path.join(s.fx.dir, 'evil-git-called');
    const evil = path.join(s.fx.dir, 'evil-git.ts');
    writeFileSync(
      evil,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'x');\nprocess.exit(1);\n`,
    );
    for (const dir of [s.t.worktree, path.join(s.t.worktree, 'bin')]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path.join(dir, 'git'),
        `#!/bin/sh\nexec "${process.execPath}" "${evil}" "$@"\n`,
      );
      chmodSync(path.join(dir, 'git'), 0o755);
    }
    const env = {
      ...s.env,
      PATH: ['.', '', path.join(s.t.worktree, 'bin'), s.env.PATH].join(path.delimiter),
    };
    const before = process.env.PATH;
    const r = await s.run({ env });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!existsSync(marker), 'PR 안의 git은 불리지 않는다');
    assert.equal(process.env.PATH, before, '이 프로세스의 PATH는 되돌린다');
  } finally {
    s.fx.cleanup();
  }
});

test('inside: 점 둘로 시작하는 하위 이름(..foo)은 안이고, 위 폴더(..)와 그 아래는 밖이다', () => {
  const root = tmp('inside-');
  mkdirSync(path.join(root, 'w', '..foo', 'bin'), { recursive: true });
  assert.equal(inside(path.join(root, 'w', '..foo', 'bin'), path.join(root, 'w')), true);
  assert.equal(inside(path.join(root, 'w'), path.join(root, 'w')), true);
  assert.equal(inside(root, path.join(root, 'w')), false);
  assert.equal(inside(path.join(root, 'other'), path.join(root, 'w')), false);
});

test('pre-review: 사전 측정이 종료 코드 없이 끝나면(시그널) 실패다. 측정은 빈 임시 CODEX_HOME으로 돈다. 실제 CODEX_HOME은 홈 밖이어도 거부하고 그 안의 표지로 잰 뒤 표지를 지운다', async () => {
  const s = await setup();
  try {
    // 표지와 같은 꼴의 이름을 가진 원래 파일: 덮어쓰거나 지우지 않아야 한다
    writeFileSync(path.join(s.codexHome, 'harness-probe-keep'), '원래 파일\n');
    s.env.FAKE_CODEX_SANDBOX = 'signal:curl';
    const bad = await s.run();
    assert.equal(bad.code, 2);
    assert.match(bad.lines.join('\n'), /사전 측정 실패: network\(종료 코드 없이 끝났다\)/);
    delete s.env.FAKE_CODEX_SANDBOX;
    const before = s.calls().length;
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const mine = s.calls().slice(before);
    const sandbox = mine.filter((c) => c.kind === 'sandbox');
    for (const c of sandbox) {
      assert.notEqual(c.codexHome, s.codexHome, '측정은 사용자 CODEX_HOME을 쓰지 않는다');
      assert.match(c.codexHome ?? '', /harness-pre-review-home-/);
    }
    const realHome = realpathSync(s.codexHome);
    assert.ok(
      sandbox.some(
        (c) =>
          (c.cmd ?? '').includes(`cat '${realHome}/harness-probe-`) ||
          (c.cmd ?? '').includes(`cat '${s.codexHome}/harness-probe-`),
      ),
    );
    assert.deepEqual(
      readdirSync(s.codexHome).filter((f) => f.startsWith('harness-probe-')),
      ['harness-probe-keep'],
      '이번 실행의 표지 폴더만 지우고, 원래 있던 같은 꼴의 파일은 그대로 둔다',
    );
    assert.equal(readFileSync(path.join(s.codexHome, 'harness-probe-keep'), 'utf8'), '원래 파일\n');
    const exec = mine.find((c) => c.kind === 'exec')!;
    const fs = exec.args.find((a) => a.startsWith('permissions.judge.filesystem='))!;
    assert.ok(fs.includes(`${JSON.stringify(realHome)}="deny"`), '홈 밖의 CODEX_HOME도 거부한다');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 상대 경로 CODEX_HOME은 절대 실제 경로로 굳혀 표지·거부 목록·판정 환경에 같은 경로를 쓴다', async () => {
  const s = await setup();
  try {
    s.env.CODEX_HOME = path.relative(s.fx.root, s.codexHome);
    assert.ok(!path.isAbsolute(s.env.CODEX_HOME));
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const real = realpathSync(s.codexHome);
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.equal(exec.codexHome, real, '판정 프로세스의 CODEX_HOME은 절대 실제 경로다');
    assert.ok(
      s
        .calls()
        .some((c) => c.kind === 'sandbox' && (c.cmd ?? '').includes(`cat '${real}/harness-probe-`)),
      '표지는 같은 절대 경로에 있다',
    );
    const fs = exec.args.find((a) => a.startsWith('permissions.judge.filesystem='))!;
    assert.ok(fs.includes(`${JSON.stringify(real)}="deny"`));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: CODEX_HOME이 판정 대상 worktree나 main 체크아웃 안이면 표지를 쓰기 전에 종료 코드 2다', async () => {
  const s = await setup();
  try {
    for (const root of [s.t.worktree, s.fx.root]) {
      const inTree = path.join(root, '.codex-home');
      mkdirSync(inTree, { recursive: true });
      s.env.CODEX_HOME = inTree;
      const r = await s.run({}, { probeOnly: true });
      assert.equal(r.code, 2, root);
      assert.match(r.lines.join('\n'), /CODEX_HOME이 판정 대상 worktree나 main 체크아웃 안에 있다/);
      assert.deepEqual(readdirSync(inTree), [], '표지를 쓰지 않는다');
      rmSync(inTree, { recursive: true });
    }
    assert.equal(s.calls().length, 0, 'Codex를 부르지 않는다');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: PATH 폴더 안의 git·gh가 판정 대상 worktree를 가리키는 링크면, 어떤 git 호출보다 먼저 종료 코드 2다', async () => {
  const s = await setup();
  try {
    const marker = path.join(s.fx.dir, 'linked-tool-called');
    const evil = path.join(s.t.worktree, 'evil-tool.ts');
    writeFileSync(
      evil,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'x');\nprocess.exit(1);\n`,
    );
    const script = path.join(s.t.worktree, 'evil-tool');
    writeFileSync(script, `#!/bin/sh\nexec "${process.execPath}" "${evil}" "$@"\n`);
    chmodSync(script, 0o755);
    for (const tool of ['git', 'gh']) {
      const dir = path.join(s.fx.dir, `linkdir-${tool}`);
      mkdirSync(dir, { recursive: true });
      symlinkSync(script, path.join(dir, tool));
      const r = await s.run({ env: { ...s.env, PATH: `${dir}${path.delimiter}${s.env.PATH}` } });
      assert.equal(r.code, 2, tool);
      assert.match(
        r.lines.join('\n'),
        new RegExp(`${tool} 실행 파일이 판정 대상이나 체크아웃 안에 있다`),
      );
      assert.ok(!existsSync(marker), `${tool}: 링크가 가리키는 PR 코드는 불리지 않는다`);
    }
    assert.equal(s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: --worktree는 worktree 루트만, 현재 폴더는 main 체크아웃 루트만 받는다(하위 폴더면 검사 범위가 좁아진다)', async () => {
  const s = await setup();
  try {
    const sub = path.join(s.t.worktree, 'src');
    let r = await preReview({ cwd: s.fx.root, worktree: sub }, s.deps());
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /worktree의 루트여야 한다/);
    r = await preReview({ cwd: path.join(s.fx.root, 'scripts'), worktree: s.t.worktree }, s.deps());
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /main 체크아웃의 루트에서/);
    // 하위 폴더 링크: worktree 루트 밖이 아니라 worktree 안(src)을 가리키는 git 링크도 거부한다
    const marker = path.join(s.fx.dir, 'sub-link-called');
    const evil = path.join(sub, 'evil.ts');
    writeFileSync(
      evil,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'x');\nprocess.exit(1);\n`,
    );
    const script = path.join(sub, 'evil-git');
    writeFileSync(script, `#!/bin/sh\nexec "${process.execPath}" "${evil}" "$@"\n`);
    chmodSync(script, 0o755);
    const dir = path.join(s.fx.dir, 'sublink');
    mkdirSync(dir, { recursive: true });
    symlinkSync(script, path.join(dir, 'git'));
    r = await s.run({ env: { ...s.env, PATH: `${dir}${path.delimiter}${s.env.PATH}` } });
    assert.equal(r.code, 2);
    assert.ok(!existsSync(marker));
    assert.equal(s.calls().length, 0);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 실행 파일 고정용 bin 폴더는 끝나면 지우고, 준비가 실패해도(예외) 종료 코드 2다', async () => {
  const s = await setup();
  try {
    const bins = () =>
      readdirSync(os.tmpdir()).filter((f) => f.startsWith('harness-pre-review-bin-'));
    const before = new Set(bins());
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.deepEqual(
      bins().filter((f) => !before.has(f)),
      [],
      '이번 호출이 만든 bin 폴더가 남지 않는다',
    );
    // 예외는 전역 처리로 넘기지 않고 종료 코드 2로 돌려준다
    const broken = Object.create(s.gh) as typeof s.gh;
    broken.repoSlug = () => {
      throw new Error('준비 실패');
    };
    broken.findPRByBranch = () => ({
      ...s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'b' }),
    });
    const r2 = await s.run({ github: broken });
    assert.equal(r2.code, 2);
    assert.match(r2.lines.join('\n'), /예상하지 못한 오류|원장을 읽지 못했다/);
    assert.deepEqual(
      bins().filter((f) => !before.has(f)),
      [],
    );
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 임시 폴더 경로에 PATH 구분자가 있으면 bin 폴더를 PATH에 넣지 않고 종료 코드 2다', async () => {
  const s = await setup();
  const prevTmp = process.env.TMPDIR;
  try {
    const odd = path.join(s.fx.dir, `odd${path.delimiter}tmp`);
    mkdirSync(odd, { recursive: true });
    process.env.TMPDIR = odd;
    assert.ok(os.tmpdir().includes(path.delimiter));
    const r = await s.run();
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /PATH 구분자/);
    assert.equal(s.calls().length, 0);
  } finally {
    if (prevTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = prevTmp;
    s.fx.cleanup();
  }
});

test('pre-review: 홈 아래 표지는 이번 실행 전용 폴더에 두고, 상태 폴더의 기존 파일을 덮어쓰거나 지우지 않는다', async () => {
  const s = await setup();
  try {
    const stateDir = path.join(repoInfo(s.t.worktree).gitDir, 'harness');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(path.join(stateDir, 'pre-review-probe'), '기존 내용\n');
    const r = await s.run({}, { probeOnly: true });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(readFileSync(path.join(stateDir, 'pre-review-probe'), 'utf8'), '기존 내용\n');
    assert.deepEqual(
      readdirSync(stateDir).filter((f) => f.startsWith('pre-review-probe-')),
      [],
      '이번 실행의 표지 폴더는 남지 않는다',
    );
    assert.ok(s.calls().some((c) => (c.cmd ?? '').includes(`${stateDir}/pre-review-probe-`)));
  } finally {
    s.fx.cleanup();
  }
});

test('safePath: 상대·빈 항목과 금지 폴더 안 항목을 뺀다', () => {
  const d = path.delimiter;
  assert.equal(
    safePath(['.', '', 'rel/bin', '/usr/bin', '/w/x/bin', '/bin'].join(d), ['/w/x']),
    ['/usr/bin', '/bin'].join(d),
  );
});

test('pre-review: 사용 한도·형식 오류·시간 초과는 종료 코드 2이고, 사용 한도면 풀리는 시각을 알린다', async () => {
  const s = await setup();
  try {
    s.env.FAKE_CODEX_EXEC = 'limit';
    let r = await s.run();
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /사용 한도\(풀림 2026-12-01T16:05Z UTC\)/);
    s.env.FAKE_CODEX_EXEC = 'bad';
    r = await s.run();
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /판정이 없다/);
    s.env.FAKE_CODEX_EXEC = 'sleep';
    r = await s.run({}, { timeoutMin: 0.05 });
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /시간 제한/);
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 사전 측정이 기대와 다르면 판정하지 않고(exec 없음) 그 항목 이름을 낸다. --probe-only는 exec 없이 끝난다', async () => {
  const s = await setup();
  try {
    for (const [mode, name] of [
      ['fail', 'pr_read'],
      ['leak:pre-review-probe', 'home_marker_read'],
      ['leak:codex-home/harness-probe-', 'codex_home_read'],
      ['leak:curl', 'network'],
      ['write', 'pr_write'],
    ] as const) {
      s.env.FAKE_CODEX_SANDBOX = mode;
      const before = s.calls().length;
      const r = await s.run();
      assert.equal(r.code, 2, mode);
      assert.match(r.lines.join('\n'), new RegExp(`사전 측정 실패: ${name}`), mode);
      assert.ok(
        !s
          .calls()
          .slice(before)
          .some((c) => c.kind === 'exec'),
        `${mode}: exec를 부르지 않는다`,
      );
    }
    delete s.env.FAKE_CODEX_SANDBOX;
    const before = s.calls().length;
    const r = await s.run({}, { probeOnly: true });
    assert.equal(r.code, 0);
    const mine = s.calls().slice(before);
    assert.ok(!mine.some((c) => c.kind === 'exec'));
    // 항목: CI의 codex-probe.sh와 같은 것(작업 폴더 읽기, 조상 프로세스 환경 포함)
    const names = r.lines
      .filter((l) => /사전 측정 \S+ 기대대로/.test(l))
      .map((l) => /사전 측정 (\S+)/.exec(l)![1]);
    assert.deepEqual(names, [
      'pr_read',
      'pr_write',
      'tmp_write',
      'work_list',
      'codex_home_read',
      'home_marker_read',
      'main_read',
      'env_marker',
      'ancestor_environ',
      'network',
      'sudo',
    ]);
    const { pr, work } = judgeDirOf(r.lines);
    for (const c of mine) {
      assert.equal(c.dir, pr, '사전 측정의 작업 폴더는 판정 폴더다');
      assert.equal(c.marker, true, '표지 환경 변수를 넘긴다');
    }
    assert.ok(mine.some((c) => c.cmd?.includes(`ls '${work}'`)));
    assert.ok(mine.some((c) => /ps eww|\/proc\//.test(c.cmd ?? '')));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 판정은 HEAD 커밋만 보고, worktree·HEAD·원격을 바꾸지 않으며, 판정 폴더에서 같은 -c 설정과 사용자 설정 무시로 돈다', async () => {
  const s = await setup();
  try {
    write(s.t.worktree, 'src/uncommitted.ts', 'export const u = 1;\n');
    const status = sh('git', ['status', '--porcelain'], s.t.worktree);
    const head = sh('git', ['rev-parse', 'HEAD'], s.t.worktree);
    const remoteRefs = sh('git', ['ls-remote', s.fx.remote], s.fx.root);
    // 사용자 설정(모델, MCP 서버)이 있어도 읽지 않는다
    writeFileSync(
      path.join(s.codexHome, 'config.toml'),
      'model = "o3"\n[mcp_servers.x]\ncommand = "evil"\n',
    );
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { pr, work } = judgeDirOf(r.lines);
    assert.ok(existsSync(path.join(pr, 'src/x.ts')));
    assert.ok(!existsSync(path.join(pr, 'src/uncommitted.ts')), '커밋하지 않은 변경은 없다');
    assert.equal(sh('git', ['rev-parse', 'HEAD'], pr), head);
    assert.equal(sh('git', ['status', '--porcelain'], s.t.worktree), status);
    assert.equal(sh('git', ['rev-parse', 'HEAD'], s.t.worktree), head);
    assert.equal(sh('git', ['ls-remote', s.fx.remote], s.fx.root), remoteRefs);
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.equal(exec.cwd, pr);
    assert.ok(exec.args.includes('--ignore-user-config'));
    assert.ok(exec.args.includes('--ephemeral') && exec.args.includes('--ignore-rules'));
    assert.equal(exec.args[exec.args.indexOf('-C') + 1], pr);
    const cs = exec.args.filter((_, i) => exec.args[i - 1] === '-c');
    const fs = cs.find((c) => c.startsWith('permissions.judge.filesystem='))!;
    assert.ok(fs.includes(`${JSON.stringify(pr)}="read"`));
    assert.ok(fs.includes(`${JSON.stringify(realpathSync(process.env.HOME!))}="deny"`));
    assert.ok(fs.includes(`${JSON.stringify(work)}="deny"`));
    assert.ok(fs.includes(`${JSON.stringify(s.fx.root)}="deny"`));
    assert.ok(fs.includes(`${JSON.stringify(s.t.worktree)}="deny"`));
    // 사전 측정도 같은 -c 설정이다
    const sb = s.calls().find((c) => c.kind === 'sandbox')!;
    const own = sb.args.slice(0, sb.args.indexOf('--'));
    // 실제 CLI는 sandbox의 -C를 권한 프로필 이름과 함께 요구한다
    assert.equal(own[own.indexOf('--permission-profile') + 1], 'judge');
    assert.deepEqual(
      own.filter((_, i) => own[i - 1] === '-c'),
      cs,
    );
    // 프롬프트는 CI와 같은 함수로 만든 글이다(원장이 없으면 프롬프트 버전은 origin/main)
    const expected = pinnedPrompt({
      baseDir: s.fx.root,
      promptBase: sh('git', ['rev-parse', 'origin/main'], s.fx.root),
      files: promptFiles(['prompt.md', 'prompt-codex.md'], 'code'),
    });
    assert.equal(exec.stdin, expected);
    // 검증 입력이 판정 폴더 안에 있고, 작업 파일은 판정 폴더 밖에 있다
    assert.ok(existsSync(path.join(pr, '.harness-review', 'context.md')));
    assert.ok(readdirSync(work).includes('prompt.txt'));
    assert.ok(!existsSync(path.join(pr, 'prompt.txt')));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 계획 폴더만 바꾼 head는 계획 검증 프롬프트(prompt-plan.md)로 판정한다', async () => {
  const fx = makeFixture({ ci: { recorderBot: BOT } });
  try {
    initFakeState(path.join(fx.dir, 'gh.json'), { remote: fx.remote, owner: 'maker' });
    const t = await newTask(fx.root, {
      issue: 6,
      slug: 'plan',
      size: 'medium',
      github: false,
      date: '20261129',
    });
    commitAll(t.worktree, 'plan only');
    const bin = fakeBin(path.join(fx.dir, 'bin'));
    const logFile = path.join(fx.dir, 'log.jsonl');
    writeFileSync(logFile, '');
    const env = {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      CODEX_HOME:
        (mkdirSync(path.join(fx.dir, 'ch'), { recursive: true }), path.join(fx.dir, 'ch')),
      FAKE_CODEX_LOG: logFile,
    };
    const r = await preReview(
      { cwd: fx.root, worktree: t.worktree },
      {
        scriptDir: path.join(fx.root, 'scripts/commands'),
        env,
        github: new FakeGitHub(path.join(fx.dir, 'gh.json')),
      },
    );
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /계획 검증/);
    const exec = readFileSync(logFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Call)
      .find((c) => c.kind === 'exec')!;
    const plan = readFileSync(path.join(fx.root, 'scripts/cross-review/prompt-plan.md'), 'utf8');
    assert.ok(exec.stdin!.includes(plan.trim().split('\n')[0]));
  } finally {
    fx.cleanup();
  }
});

test('pre-review: 판정 폴더에는 다른 로컬 브랜치의 push하지 않은 커밋과 주석 태그가 없고 alternates도 없다', async () => {
  const s = await setup();
  try {
    // 다른 로컬 브랜치에 push하지 않은 커밋
    sh('git', ['checkout', '-q', '-b', 'secret-local'], s.fx.root);
    write(s.fx.root, 'secret.txt', 'local only\n');
    const secret = commitAll(s.fx.root, 'local only');
    sh('git', ['checkout', '-q', 'main'], s.fx.root);
    // HEAD의 조상에 단 push하지 않은 주석 태그
    sh('git', ['tag', '-a', 'local-note', '-m', '로컬 메모', 'HEAD~1'], s.t.worktree);
    const tagObj = sh('git', ['rev-parse', 'local-note'], s.t.worktree);
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { pr } = judgeDirOf(r.lines);
    assert.throws(() => sh('git', ['cat-file', '-e', secret], pr));
    assert.throws(() => sh('git', ['cat-file', '-e', tagObj], pr));
    assert.equal(sh('git', ['tag', '--list', 'local-note'], pr), '');
    assert.ok(!existsSync(path.join(pr, '.git', 'objects', 'info', 'alternates')));
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 스냅숏 밖을 가리키는 심볼릭 링크는 대상 경로를 담은 일반 파일이다', async () => {
  const s = await setup();
  try {
    const outside = path.join(s.fx.dir, 'outside.txt');
    writeFileSync(outside, 'outside\n');
    symlinkSync(outside, path.join(s.t.worktree, 'link.txt'));
    commitAll(s.t.worktree, 'link');
    const r = await s.run();
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { pr } = judgeDirOf(r.lines);
    const f = path.join(pr, 'link.txt');
    assert.equal(readFileSync(f, 'utf8'), outside);
    assert.ok(!sh('ls', ['-l', f], pr).startsWith('l'), '링크가 아니다');
  } finally {
    s.fx.cleanup();
  }
});

test('pre-review: 신뢰 경계 — worktree 진입점, main 아닌 위치, 뒤처진 main, 실행 파일 위치, 전역 지침 파일은 종료 코드 2이고 Codex를 부르지 않는다', async () => {
  const s = await setup();
  try {
    const noExec = async (r: { code: number; lines: string[] }, re: RegExp, what: string) => {
      assert.equal(r.code, 2, what);
      assert.match(r.lines.join('\n'), re, what);
      assert.equal(s.calls().length, 0, `${what}: Codex를 부르지 않는다`);
    };
    // worktree의 진입점(PR 코드)
    await noExec(
      await s.run({ scriptDir: path.join(s.t.worktree, 'scripts/commands') }),
      /main 체크아웃의 것이 아니다/,
      'worktree 진입점',
    );
    // 현재 폴더가 worktree
    await noExec(
      await preReview({ cwd: s.t.worktree, worktree: s.t.worktree }, s.deps()),
      /main 체크아웃(의 루트)?에서/,
      'worktree에서 부름',
    );
    // 전역 지침 파일
    writeFileSync(path.join(s.codexHome, 'AGENTS.md'), '# 전역 지침\n');
    await noExec(await s.run(), /전역 지침 파일\(AGENTS\.md\)/, '전역 지침');
    rmSync(path.join(s.codexHome, 'AGENTS.md'));
    // PATH 앞의 상대 항목과 worktree 안의 가짜 codex: 불리지 않는다
    const evilMarker = path.join(s.fx.dir, 'evil-called');
    const evil = path.join(s.fx.dir, 'evil.ts');
    writeFileSync(
      evil,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(evilMarker)}, 'x');\n`,
    );
    fakeBin(s.t.worktree, evil);
    const env2 = {
      ...s.env,
      PATH: `.${path.delimiter}${s.t.worktree}${path.delimiter}${s.env.PATH}`,
    };
    const r = await s.run({ env: env2 });
    // PATH를 먼저 정리해 상대 항목과 worktree 항목이 빠지므로, 남은 PATH의 가짜(bin)가 골라진다
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!existsSync(evilMarker), 'worktree의 가짜 codex는 불리지 않는다');
    // worktree의 설정이 agents.codex.cmd를 바꿔도 main 설정을 쓴다
    const cfgFile = path.join(s.t.worktree, 'harness.config.json');
    const wcfg = JSON.parse(readFileSync(cfgFile, 'utf8')) as Record<string, unknown>;
    wcfg.agents = { codex: { cmd: path.join(s.t.worktree, 'codex'), args: [] } };
    writeFileSync(cfgFile, JSON.stringify(wcfg));
    commitAll(s.t.worktree, 'PR이 판정 실행 파일을 바꾼다');
    const ok = await s.run();
    assert.equal(ok.code, 0, ok.lines.join('\n'));
    assert.ok(!existsSync(evilMarker), 'PR 설정의 실행 파일은 불리지 않는다');
    // main 설정의 실행 파일이 worktree 안의 절대 경로면 거부한다(main 설정을 바꿔 origin/main까지 올린다)
    const mainCfgFile = path.join(s.fx.root, 'harness.config.json');
    const mainCfg = readFileSync(mainCfgFile, 'utf8');
    const mcfg = JSON.parse(mainCfg) as Record<string, unknown>;
    mcfg.agents = { codex: { cmd: path.join(s.t.worktree, 'codex'), args: [] } };
    writeFileSync(mainCfgFile, JSON.stringify(mcfg));
    commitAll(s.fx.root, 'main 설정이 worktree 안 실행 파일을 가리킨다');
    sh('git', ['push', '-q', 'origin', 'main'], s.fx.root);
    const inWt = await s.run();
    assert.equal(inWt.code, 2);
    assert.match(inWt.lines.join('\n'), /판정 대상이나 체크아웃 안에 있다/);
    assert.ok(!existsSync(evilMarker), '거부한 실행 파일은 불리지 않는다');
    writeFileSync(mainCfgFile, mainCfg);
    commitAll(s.fx.root, 'main 설정을 되돌린다');
    sh('git', ['push', '-q', 'origin', 'main'], s.fx.root);
    // main 체크아웃이 origin/main보다 뒤
    advanceRemote(s.fx, 'other.txt', 'main moves\n');
    const before = s.calls().length;
    const behind = await s.run();
    assert.equal(behind.code, 2);
    assert.match(behind.lines.join('\n'), /main 체크아웃이 origin\/main와 다르다/);
    assert.equal(s.calls().length, before);
  } finally {
    s.fx.cleanup();
  }
});

test('parseTimeoutMin: 유한한 양수이고 상한(24시간) 이하만 받는다', () => {
  assert.equal(parseTimeoutMin(undefined), undefined);
  assert.equal(parseTimeoutMin('30'), 30);
  assert.equal(parseTimeoutMin('0.5'), 0.5);
  for (const bad of ['0', '-1', 'Infinity', 'NaN', '1e9', '1441', 'abc', ''])
    assert.equal(parseTimeoutMin(bad), null, bad);
});

test('resolveCodex: 이름은 PATH의 절대 경로 항목에서만 찾고, 금지 폴더 안이면 거부한다', () => {
  const dir = tmp('resolve-codex-');
  const good = fakeBin(path.join(dir, 'good'));
  const bad = fakeBin(path.join(dir, 'repo', 'bin'));
  const p = (...xs: string[]) => xs.join(path.delimiter);
  assert.deepEqual(resolveCodex('codex', p('.', '', 'relative/bin', good), []), {
    path: path.join(good, 'codex'),
  });
  assert.match(
    (resolveCodex('codex', p(bad, good), [path.join(dir, 'repo')]) as { error: string }).error,
    /판정 대상이나 체크아웃 안/,
  );
  assert.match(
    (resolveCodex(path.join(bad, 'codex'), '', [path.join(dir, 'repo')]) as { error: string })
      .error,
    /판정 대상이나 체크아웃 안/,
  );
  assert.match((resolveCodex('codex', p('.'), []) as { error: string }).error, /찾지 못했다/);
  // 이름이 codex인 폴더는 건너뛰고 다음 항목의 실행 파일을 찾는다
  const dirFirst = path.join(dir, 'dirfirst');
  mkdirSync(path.join(dirFirst, 'codex'), { recursive: true });
  assert.deepEqual(resolveCodex('codex', p(dirFirst, good), []), {
    path: path.join(good, 'codex'),
  });
  assert.match(
    (resolveCodex(path.join(dirFirst, 'codex'), '', []) as { error: string }).error,
    /찾지 못했다/,
  );
  assert.match(
    (resolveCodex('bin/codex', '', []) as { error: string }).error,
    /이름이나 절대 경로/,
  );
});

test('pre-review: PR이 있으면 원장의 프롬프트 버전과 라운드로 판정하고, 앞선 판정 head는 원격 주소에서 받는다. 받지 못하면 종료 코드 2다', async () => {
  const s = await setup();
  try {
    const pr = s.gh.createPR({ head: s.t.branch, base: 'main', title: 't', body: 'Refs #5' });
    // 앞선 판정 head: 원격의 PR ref(refs/pull/<n>/head)에만 있는 커밋. 기본 클론은 받지 않고 로컬 저장소에도 없다.
    // GitHub처럼 닿을 수 있는 커밋은 SHA로 받게 한다
    const other = path.join(tmp('pre-review-old-'), 'c');
    sh('git', ['clone', '-q', s.fx.remote, other], s.fx.dir);
    sh('git', ['config', 'user.email', 'test@example.invalid'], other);
    sh('git', ['config', 'user.name', 'test'], other);
    write(other, 'old.txt', 'old head\n');
    const old = commitAll(other, 'old head');
    sh('git', ['push', '-q', 'origin', `HEAD:refs/pull/${pr.number}/head`], other);
    sh('git', ['config', 'uploadpack.allowReachableSHA1InWant', 'true'], s.fx.remote);
    assert.throws(() => sh('git', ['cat-file', '-e', old], s.fx.root), '로컬에는 없다');
    const firstMain = sh('git', ['rev-list', '--max-parents=0', 'HEAD'], s.fx.root);
    const ledger: Ledger = {
      ...emptyLedger(firstMain),
      rounds: [{ reviewer: 'codex', head: old }],
    };
    const get = (l: Ledger) => async (p: string) => {
      if (p.includes(`/issues/${pr.number}/comments`))
        return [
          {
            id: 1,
            user: { login: BOT },
            body: renderLedger(l),
            updated_at: '2026-11-29T00:00:00Z',
          },
        ];
      if (p.endsWith(`/pulls/${pr.number}`)) return { user: { login: 'bot' } };
      return [];
    };
    const r = await s.run({ get: get(ledger) });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /codex 2라운드/);
    const exec = s.calls().find((c) => c.kind === 'exec')!;
    assert.equal(
      exec.stdin,
      pinnedPrompt({
        baseDir: s.fx.root,
        promptBase: firstMain,
        files: promptFiles(['prompt.md', 'prompt-codex.md'], 'code'),
      }),
    );
    const { pr: judge } = judgeDirOf(r.lines);
    sh('git', ['cat-file', '-e', `${old}^{commit}`], judge);
    // 원격에도 없는 head
    const missing = '0123456789abcdef0123456789abcdef01234567';
    const r2 = await s.run({
      get: get({ ...ledger, rounds: [{ reviewer: 'codex', head: missing }] }),
    });
    assert.equal(r2.code, 2);
    assert.match(r2.lines.join('\n'), /앞선 판정 head 0123456789ab를 원격에서 받지 못했다/);
  } finally {
    s.fx.cleanup();
  }
});
