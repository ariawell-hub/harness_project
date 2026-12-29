// 작성 모델 기록(ADR-0010 결정 7): 세션 기록에서 모델·강도를 읽고, 커밋 트레일러로 남기고, PR의 커밋에서 다시 읽는다
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  installCommitHook,
  parseAuthor,
  prAuthors,
  sessionAuthors,
  stampAuthor,
} from '../lib/author-model.ts';
import { authorText, DEFAULT_LEVELS } from '../lib/review-level.ts';
import { HARNESS_ROOT, commitAll, gitInit, sh, tmp, write } from './helpers.ts';

const ID = '11111111-2222-4333-8444-555555555555';
const SECRET = '대화 내용은 나가지 않는다';
const at = (min: number) => new Date(Date.UTC(2026, 0, 1, 0, min)).toISOString();

/** Claude 세션 기록의 응답 한 줄 */
const reply = (min: number, model: string, effort?: string) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: at(min),
    ...(effort ? { effort } : {}),
    message: { model, content: [{ type: 'text', text: SECRET }] },
  });
/** Codex 세션 기록의 턴 한 줄 */
const turn = (min: number, model: string, effort: string) =>
  JSON.stringify({
    type: 'turn_context',
    timestamp: at(min),
    payload: { model, effort, cwd: SECRET },
  });

function homes() {
  const home = tmp('author-home-');
  const claude = path.join(home, '.claude', 'projects', 'proj');
  const codex = path.join(home, '.codex', 'sessions', '2026', '01', '01');
  const put = (f: string, lines: string[]) =>
    write(path.dirname(f), path.basename(f), lines.join('\n') + '\n');
  return {
    home,
    main: (...lines: string[]) => put(path.join(claude, `${ID}.jsonl`), lines),
    sub: (...lines: string[]) => put(path.join(claude, ID, 'subagents', 'agent-a1.jsonl'), lines),
    codex: (...lines: string[]) =>
      put(path.join(codex, `rollout-2026-01-01T00-00-00-${ID}.jsonl`), lines),
    read: (sinceMin: number, env: NodeJS.ProcessEnv = { CLAUDE_CODE_SESSION_ID: ID }) =>
      sessionAuthors({ env, home, since: Date.parse(at(sinceMin)) }).map(authorText),
  };
}

test('sessionAuthors: 직전 커밋 뒤에 쓴 모델과, 그 커밋 때 쓰던 모델을 읽는다', () => {
  const h = homes();
  h.main(
    JSON.stringify({ type: 'user', timestamp: at(0), message: { content: SECRET } }),
    reply(1, 'claude-fable-5-2', 'xhigh'),
    reply(2, 'claude-opus-5-6', 'high'),
    reply(4, 'claude-opus-5-6', 'xhigh'),
    reply(5, 'claude-sonnet-5-6', 'high'),
    reply(6, 'claude-sonnet-5-6', 'high'),
  );
  assert.deepEqual(h.read(3).sort(), [
    'claude-opus-5-6/high',
    'claude-opus-5-6/xhigh',
    'claude-sonnet-5-6/high',
  ]);
  // 커밋을 잇달아 만들어 그 뒤의 응답이 없어도 마지막에 쓰던 모델이 남는다
  assert.deepEqual(h.read(9), ['claude-sonnet-5-6/high']);
});

test('sessionAuthors: 서브에이전트 기록을 함께 읽고, 오류 표시용 모델은 세지 않는다', () => {
  const h = homes();
  h.main(reply(4, 'claude-haiku-5-5', 'medium'), reply(5, '<synthetic>'));
  h.sub(reply(1, 'claude-fable-5-2', 'max'), reply(4, 'claude-opus-5-6', 'max'));
  assert.deepEqual(h.read(3).sort(), [
    'claude-fable-5-2/max',
    'claude-haiku-5-5/medium',
    'claude-opus-5-6/max',
  ]);
});

test('sessionAuthors: 강도가 없거나 형식이 틀린 값은 unknown이고, 깨진 줄은 건너뛴다', () => {
  const h = homes();
  h.main(
    '{"type":"assistant", 깨진 줄',
    reply(4, 'claude-opus-5-6'),
    reply(5, 'Claude Opus; rm -rf', 'high'),
  );
  assert.deepEqual(h.read(3).sort(), ['claude-opus-5-6/unknown', 'unknown/high']);
});

test('sessionAuthors: Codex 세션 기록에서 읽고, 두 세션 id가 다 있으면 둘 다 읽는다', () => {
  const h = homes();
  h.codex(turn(1, 'gpt-6.2-sol', 'low'), turn(4, 'gpt-6.3-astra', 'high'));
  assert.deepEqual(h.read(3, { CODEX_THREAD_ID: ID }).sort(), [
    'gpt-6.2-sol/low',
    'gpt-6.3-astra/high',
  ]);
  h.main(reply(4, 'claude-opus-5-6', 'xhigh'));
  const both = h.read(3, { CODEX_THREAD_ID: ID, CLAUDE_CODE_SESSION_ID: ID });
  assert.ok(both.includes('claude-opus-5-6/xhigh') && both.includes('gpt-6.3-astra/high'));
});

test('sessionAuthors: 세션이 없거나 기록을 읽지 못하면 unknown이다', () => {
  const h = homes();
  assert.deepEqual(h.read(0, {}), ['unknown/unknown']);
  assert.deepEqual(h.read(0), ['unknown/unknown']);
  assert.deepEqual(h.read(0, { CLAUDE_CODE_SESSION_ID: '../../etc' }), ['unknown/unknown']);
  // 한쪽 기록만 읽었으면 읽지 못한 쪽을 unknown으로 남긴다
  h.main(reply(4, 'claude-haiku-5-5', 'medium'));
  assert.deepEqual(h.read(3, { CLAUDE_CODE_SESSION_ID: ID, CODEX_THREAD_ID: ID }).sort(), [
    'claude-haiku-5-5/medium',
    'unknown/unknown',
  ]);
});

test('parseAuthor: 형식이 틀린 값은 unknown이다', () => {
  assert.deepEqual(parseAuthor(' claude-opus-5-6/xhigh '), {
    model: 'claude-opus-5-6',
    effort: 'xhigh',
  });
  for (const v of [
    '',
    'unknown',
    'claude-opus-5-6',
    'a/b/c',
    'A/high',
    'x y/high',
    `${'a'.repeat(61)}/high`,
    'a/$(id)',
  ])
    assert.equal(authorText(parseAuthor(v)), 'unknown/unknown', v);
});

function repo() {
  const root = path.join(tmp('author-repo-'), 'r');
  gitInit(root);
  write(root, 'a.txt', '1\n2\n3\n4\n5\n6\n7\n8\n9\n');
  commitAll(root, 'base');
  const h = homes();
  const future = 60 * 24 * 365 * 50;
  h.main(reply(future, 'claude-opus-5-6', 'high'));
  const file = path.join(root, '..', 'MSG');
  const stamp = (text: string, env: NodeJS.ProcessEnv = { CLAUDE_CODE_SESSION_ID: ID }) => {
    writeFileSync(file, text);
    stampAuthor({ file, cwd: root, env, home: h.home, levels: DEFAULT_LEVELS });
    return readFileSync(file, 'utf8');
  };
  return { root, h, stamp, future };
}

test('stampAuthor: 다른 트레일러와 한 묶음으로 넣고, 지금 세션에서는 가장 높은 등급의 값만 적는다', () => {
  const r = repo();
  const text = r.stamp('제목\n\n본문\n---\n구분선 뒤\n\nCo-Authored-By: x <x@example.invalid>\n');
  assert.equal(
    text,
    '제목\n\n본문\n---\n구분선 뒤\n\nCo-Authored-By: x <x@example.invalid>\nHarness-Author: claude-opus-5-6/high\n',
  );
  r.h.main(
    reply(r.future, 'claude-haiku-5-5', 'medium'),
    reply(r.future + 1, 'claude-opus-5-6', 'xhigh'),
    reply(r.future + 2, 'claude-sonnet-5-6', 'high'),
  );
  assert.match(r.stamp('제목\n'), /^제목\n\nHarness-Author: claude-opus-5-6\/xhigh\n$/);
  assert.ok(!r.stamp('제목\n').includes(SECRET));
});

test('stampAuthor: 이미 있으면(amend) 더 높은 등급의 값만 더하고, 있던 줄은 지우지 않는다', () => {
  const r = repo();
  const after = (old: string) =>
    r
      .stamp(`제목\n\nHarness-Author: ${old}\n`)
      .split('\n')
      .filter((l) => l.startsWith('Harness-Author:'));
  assert.deepEqual(after('claude-opus-5-6/max'), ['Harness-Author: claude-opus-5-6/max']);
  assert.deepEqual(after('claude-haiku-5-5/low'), ['Harness-Author: claude-haiku-5-5/low']);
  // 모르는 값은 top이라 base인 지금 값보다 높다
  assert.deepEqual(after('unknown/unknown'), ['Harness-Author: unknown/unknown']);
  // 같은 top이면 표에 없는 모델을 남긴다. 아는 모델만 남기면 표를 고치라는 알림이 사라진다
  r.h.main(
    reply(r.future, 'claude-opus-5-6', 'xhigh'),
    reply(r.future + 1, 'claude-next-9', 'max'),
  );
  assert.deepEqual(after('claude-opus-5-6/xhigh'), [
    'Harness-Author: claude-opus-5-6/xhigh',
    'Harness-Author: claude-next-9/max',
  ]);
  assert.deepEqual(after('claude-opus-5-6/max'), ['Harness-Author: claude-opus-5-6/max']);
});

test('stampAuthor: 본문에 적은 트레일러 예시는 지우지도, 작성자로 세지도 않는다', () => {
  const r = repo();
  const body = '제목\n\n예시\nHarness-Author: claude-opus-5-6/max\n\n위 예시의 형식을 설명한다.\n';
  assert.equal(r.stamp(body), `${body}\nHarness-Author: claude-opus-5-6/high\n`);
  // git은 키의 대소문자를 가리지 않는다
  assert.equal(
    r.stamp('제목\n\nharness-author: claude-opus-5-6/max\n'),
    '제목\n\nharness-author: claude-opus-5-6/max\n',
  );
  // 키의 앞부분이 같은 남의 트레일러도 그대로 둔다
  const others = '제목\n\nHarness: x\nHarness-Author-Note: y\n';
  assert.equal(r.stamp(others), `${others}Harness-Author: claude-opus-5-6/high\n`);
});

test('stampAuthor: 세션을 모르면 unknown을 넣고, 내용이 없는 메시지는 건드리지 않는다', () => {
  const r = repo();
  assert.match(r.stamp('제목\n', {}), /\nHarness-Author: unknown\/unknown\n$/);
  // 내용이 없으면 git이 커밋을 취소한다. 트레일러를 넣으면 그 취소가 커밋이 된다
  const empty = '\n# 주석만 있다\n';
  assert.equal(r.stamp(empty), empty);
});

/** side 브랜치를 병합한다. conflict면 충돌을 손으로 푼다 */
function mergeRepo(o: { conflict: boolean }) {
  const root = path.join(tmp('author-merge-'), 'r');
  gitInit(root);
  write(root, 'a.txt', '1\n2\n3\n4\n5\n6\n7\n8\n9\n');
  const base = commitAll(root, 'base');
  sh('git', ['checkout', '-q', '-b', 'side'], root);
  write(root, 'a.txt', 'side\n2\n3\n4\n5\n6\n7\n8\n9\n');
  commitAll(root, 'side\n\nHarness-Author: claude-haiku-5-5/low');
  sh('git', ['checkout', '-q', '-b', 'work', base], root);
  write(
    root,
    'a.txt',
    o.conflict ? 'work\n2\n3\n4\n5\n6\n7\n8\n9\n' : '1\n2\n3\n4\n5\n6\n7\n8\nwork\n',
  );
  commitAll(root, 'work\n\nHarness-Author: claude-opus-5-6/high');
  const merged = spawnSync('git', ['merge', '--no-edit', '-q', 'side'], { cwd: root });
  assert.equal(merged.status === 0, !o.conflict);
  return { root, base };
}

test('prAuthors: 커밋 트레일러를 읽고, 트레일러가 없거나 형식이 틀린 커밋은 unknown이다', () => {
  const root = path.join(tmp('author-pr-'), 'r');
  gitInit(root);
  write(root, 'a.txt', '1\n');
  const base = commitAll(root, 'base');
  const add = (msg: string) => {
    write(root, 'a.txt', `${msg}\n`);
    commitAll(root, msg);
  };
  assert.deepEqual(prAuthors(root, base), []);
  add('하나\n\nCo-Authored-By: x <x@example.invalid>\nHarness-Author: claude-opus-5-6/xhigh');
  add('둘\n\nHarness-Author: claude-opus-5-6/xhigh');
  assert.deepEqual(prAuthors(root, base).map(authorText), ['claude-opus-5-6/xhigh']);
  add('셋');
  add('넷\n\nHarness-Author: `id`');
  assert.deepEqual(prAuthors(root, base).map(authorText).sort(), [
    'claude-opus-5-6/xhigh',
    'unknown/unknown',
  ]);
});

test('prAuthors: 값의 일부만 맞는 트레일러는 unknown이다(제어 문자, 이어 쓴 줄, 빈 값)', () => {
  const root = path.join(tmp('author-value-'), 'r');
  gitInit(root);
  write(root, 'a.txt', '1\n');
  const base = commitAll(root, 'base');
  const good = 'Harness-Author: claude-haiku-5-5/low';
  for (const [i, bad] of [
    `${good}\x1f뒤`,
    `${good}\x1e뒤`,
    `${good}\n 이어 쓴 줄`,
    `${good}\nHarness-Author:`,
  ].entries()) {
    sh('git', ['checkout', '-q', '-B', 'work', base], root);
    write(root, 'a.txt', `변경 ${i}\n`);
    commitAll(root, `제목\n\n${bad}`);
    assert.ok(
      prAuthors(root, base).map(authorText).includes('unknown/unknown'),
      JSON.stringify(bad),
    );
  }
});

test('prAuthors: 자동으로 병합된 커밋은 빼고, 충돌을 풀며 고친 병합 커밋은 센다', () => {
  const auto = mergeRepo({ conflict: false });
  assert.deepEqual(prAuthors(auto.root, auto.base).map(authorText).sort(), [
    'claude-haiku-5-5/low',
    'claude-opus-5-6/high',
  ]);
  const hand = mergeRepo({ conflict: true });
  write(hand.root, 'a.txt', 'both\n2\n3\n4\n5\n6\n7\n8\n9\n');
  commitAll(hand.root, 'merge');
  assert.ok(prAuthors(hand.root, hand.base).map(authorText).includes('unknown/unknown'));
  // 충돌은 없었지만 병합 커밋에 다른 변경을 얹은 것도 센다
  write(auto.root, 'b.txt', '얹은 변경\n');
  sh('git', ['add', '-A'], auto.root);
  sh('git', ['commit', '-q', '--amend', '--no-edit'], auto.root);
  assert.ok(prAuthors(auto.root, auto.base).map(authorText).includes('unknown/unknown'));
});

const OLD = { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z' };

/** 하네스 스크립트가 있는 main 체크아웃에 훅을 두고, 실제 작업처럼 연결된 worktree(root)에서 가짜 홈으로 커밋한다 */
function hooked(setup: (main: string) => void = () => {}) {
  const main = path.join(tmp('author-hook-'), 'r');
  gitInit(main);
  for (const f of ['hooks/commit-msg.ts', 'lib/author-model.ts', 'lib/review-level.ts'])
    write(main, `scripts/${f}`, readFileSync(path.join(HARNESS_ROOT, 'scripts', f), 'utf8'));
  for (const f of ['config', 'git', 'exec', 'entry'])
    write(
      main,
      `scripts/lib/${f}.ts`,
      readFileSync(path.join(HARNESS_ROOT, `scripts/lib/${f}.ts`), 'utf8'),
    );
  write(main, 'a.txt', '1\n2\n3\n4\n5\n6\n7\n8\n9\n');
  sh('git', ['add', '-A'], main);
  // 훅은 작성 시각이 HEAD와 같으면 고쳐 쓴 커밋으로 본다. 첫 커밋이 같은 초에 만들어지지 않게 옛 시각을 쓴다
  sh('git', ['commit', '-q', '-m', 'base'], main, OLD);
  const base = sh('git', ['rev-parse', 'HEAD'], main);
  setup(main);
  const installed = installCommitHook(main);
  const root = path.join(main, '..', 'wt');
  sh('git', ['worktree', 'add', '-q', '-b', 'start', root], main);
  const h = homes();
  const future = 60 * 24 * 365 * 50;
  h.main(reply(future, 'claude-opus-5-6', 'xhigh'));
  const env = {
    ...process.env,
    HOME: h.home,
    USERPROFILE: h.home,
    CLAUDE_CONFIG_DIR: '',
    CODEX_HOME: '',
    CODEX_THREAD_ID: '',
    CLAUDE_CODE_SESSION_ID: ID,
  };
  const git = (...args: string[]) =>
    spawnSync('git', args, { cwd: root, env: { ...env, GIT_EDITOR: 'true' }, encoding: 'utf8' });
  const body = () => sh('git', ['log', '-1', '--format=%B'], root);
  return { main, root, base, installed, h, git, body, future };
}

test('커밋 훅: 커밋에 작성 모델이 남고, 다시 고친 커밋은 높은 값을 지킨다', () => {
  const r = hooked();
  assert.equal(r.installed, 'installed');
  assert.equal(installCommitHook(r.main), 'ok');
  write(r.root, 'a.txt', 'x\n');
  assert.equal(r.git('commit', '-qam', '제목').status, 0);
  assert.equal(r.body(), '제목\n\nHarness-Author: claude-opus-5-6/xhigh');
  r.h.main(reply(r.future, 'claude-haiku-5-5', 'low'));
  assert.equal(r.git('commit', '-q', '--amend', '--no-edit').status, 0);
  assert.equal(r.body(), '제목\n\nHarness-Author: claude-opus-5-6/xhigh');
  // 메시지를 새로 주면 메시지 파일에 옛 트레일러가 없다
  assert.equal(r.git('commit', '-q', '--amend', '-m', '새 제목').status, 0);
  assert.equal(r.body(), '새 제목\n\nHarness-Author: claude-opus-5-6/xhigh');
});

test('커밋 훅: 고쳐 쓴 커밋의 값은 이어받고, 그 뒤의 새 커밋에는 앞 커밋의 값이 옮지 않는다', () => {
  const r = hooked();
  r.h.main(reply(r.future, 'claude-haiku-5-5', 'low'));
  const put = (msg: string) => {
    write(r.root, 'a.txt', `${msg}\n`);
    sh('git', ['add', '-A'], r.root);
    // 훅을 거치지 않은 커밋(다른 PC, 사람)
    const id = sh(
      'git',
      ['commit-tree', '-p', 'HEAD', '-m', msg, sh('git', ['write-tree'], r.root)],
      r.root,
      OLD,
    );
    sh('git', ['update-ref', 'HEAD', id], r.root);
  };
  put('트레일러 없는 커밋');
  assert.equal(r.git('commit', '-q', '--amend', '-m', '제목만 고침').status, 0);
  assert.equal(r.body(), '제목만 고침\n\nHarness-Author: unknown/unknown');
  put('앞 커밋\n\nHarness-Author: claude-opus-5-6/max');
  write(r.root, 'a.txt', '새 변경\n');
  assert.equal(r.git('commit', '-qam', '새 커밋').status, 0);
  assert.equal(r.body(), '새 커밋\n\nHarness-Author: claude-haiku-5-5/low');
});

test('커밋 훅: 메시지를 비워 취소한 커밋은 만들지 않고, git commit -v의 diff는 메시지로 읽지 않는다', () => {
  const r = hooked();
  write(r.root, 'a.txt', 'x\n');
  for (const args of [
    ['commit', '-a'],
    ['commit', '-av'],
    ['-c', 'core.commentChar=;', 'commit', '-av'],
  ]) {
    assert.notEqual(r.git(...args).status, 0, args.join(' '));
    assert.equal(sh('git', ['rev-parse', 'HEAD'], r.root), r.base, args.join(' '));
  }
  assert.equal(r.git('commit', '-av', '-e', '-m', '제목').status, 0);
  assert.equal(r.body(), '제목\n\nHarness-Author: claude-opus-5-6/xhigh');
});

test('커밋 훅: 커밋하지 않은 변경을 둔 채 HEAD가 병합으로 움직여도 그 전에 쓴 모델을 센다', () => {
  for (const ff of [true, false]) {
    const r = hooked();
    r.h.main(reply(r.future, 'claude-haiku-5-5', 'low'));
    if (!ff) {
      write(r.root, 'b.txt', '이 브랜치의 커밋\n');
      r.git('add', '-A');
      assert.equal(r.git('commit', '-qm', '앞 커밋').status, 0);
    }
    const later = { GIT_AUTHOR_DATE: at(r.future + 2), GIT_COMMITTER_DATE: at(r.future + 2) };
    write(r.main, 'c.txt', 'main의 변경\n');
    sh('git', ['add', '-A'], r.main);
    sh('git', ['commit', '-q', '-m', 'main의 커밋'], r.main, later);
    write(r.root, 'a.txt', '커밋하지 않은 변경\n');
    sh('git', ['merge', '-q', '--no-edit', 'main'], r.root, later);
    r.h.main(
      reply(r.future, 'claude-opus-5-6', 'max'),
      reply(r.future + 1, 'claude-haiku-5-5', 'low'),
      reply(r.future + 3, 'claude-haiku-5-5', 'low'),
    );
    assert.equal(r.git('commit', '-qam', '새 커밋').status, 0);
    assert.equal(r.body(), '새 커밋\n\nHarness-Author: claude-opus-5-6/max', `ff ${ff}`);
  }
});

test('커밋 훅: 자동 병합 커밋에는 넣지 않고, 충돌을 풀어 커밋한 것에는 넣는다', () => {
  for (const conflict of [false, true]) {
    const r = hooked();
    r.git('checkout', '-q', '-b', 'side');
    write(r.root, 'a.txt', 'side\n2\n3\n4\n5\n6\n7\n8\n9\n');
    r.git('commit', '-qam', 'side');
    r.git('checkout', '-q', '-b', 'work', r.base);
    write(r.root, 'a.txt', conflict ? 'work\n' : '1\n2\n3\n4\n5\n6\n7\n8\nwork\n');
    r.git('commit', '-qam', 'work');
    const m = r.git('merge', '--no-edit', '-q', 'side');
    if (conflict) {
      assert.notEqual(m.status, 0);
      write(r.root, 'a.txt', 'both\n');
      assert.equal(r.git('commit', '-qa', '--no-edit').status, 0);
    } else assert.equal(m.status, 0, m.stderr);
    assert.equal(sh('git', ['log', '-1', '--format=%P'], r.root).split(' ').length, 2);
    assert.equal(/^Harness-Author: claude-opus-5-6\/xhigh$/m.test(r.body()), conflict);
    assert.deepEqual(prAuthors(r.root, r.base).map(authorText), ['claude-opus-5-6/xhigh']);
  }
});

test('커밋 훅: 기록 스크립트가 없거나 실패해도 커밋을 막지 않는다', () => {
  const r = hooked();
  write(r.main, 'scripts/hooks/commit-msg.ts', 'process.exit(1);\n');
  assert.equal(r.git('commit', '-q', '--allow-empty', '-m', '실패하는 스크립트').status, 0);
  assert.equal(r.body(), '실패하는 스크립트');
  sh('git', ['rm', '-qf', 'scripts/hooks/commit-msg.ts'], r.main);
  assert.equal(r.git('commit', '-q', '--allow-empty', '-m', '스크립트 없음').status, 0);
  assert.equal(r.body(), '스크립트 없음');
});

test('installCommitHook: 남의 commit-msg 훅은 덮어쓰지 않고, 옛 하네스 훅은 새로 쓴다', () => {
  const hook = (root: string) => path.join(root, '.git', 'hooks', 'commit-msg');
  const mine = '#!/bin/sh\nexit 0\n';
  const own = hooked((root) => {
    mkdirSync(path.dirname(hook(root)), { recursive: true });
    writeFileSync(hook(root), mine);
  });
  assert.equal(own.installed, 'foreign');
  assert.equal(readFileSync(hook(own.main), 'utf8'), mine);
  const old = hooked((root) => {
    assert.equal(installCommitHook(root), 'installed');
    writeFileSync(hook(root), readFileSync(hook(root), 'utf8') + '# 옛 판\n');
  });
  assert.equal(old.installed, 'installed');
  assert.ok(!readFileSync(hook(old.main), 'utf8').includes('옛 판'));
});

test('installCommitHook: 다른 훅 폴더를 쓰는 리포에는 두지 않는다', () => {
  const r = hooked((root) => {
    // 테스트 리포의 설정 파일에 바로 적는다
    const f = path.join(root, '.git', 'config');
    writeFileSync(f, readFileSync(f, 'utf8') + '[core]\n\thooksPath = shared-hooks\n');
  });
  assert.equal(r.installed, 'elsewhere');
  assert.ok(!existsSync(path.join(r.main, 'shared-hooks')));
  assert.ok(!existsSync(path.join(r.main, '.git', 'hooks', 'commit-msg')));
});
