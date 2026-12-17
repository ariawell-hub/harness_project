// 병합된 worktree 정리(cleanupMerged): 호출한 프로세스가 들어 있는 worktree는 남긴다(Issue #16 step1).
// Windows에서는 node_modules 안의 링크(pnpm junction)를 먼저 풀고, 지우지 못하면 이유를 알린다(Issue #293).
import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { HarnessConfig } from '../lib/config.ts';
import { runSync } from '../lib/exec.ts';
import { cleanupMerged, unlinkNodeModulesLinks } from '../runner/run.ts';
import type { LocalPlan } from '../runner/next.ts';
import { commitAll, gitInit, sh, tmp, write } from './helpers.ts';

function merged(worktree: string, branch: string, id: string): LocalPlan {
  return {
    worktree,
    branch,
    id,
    step: 0,
    ref: { id, kind: 'multi', where: 'active', file: `docs/exec-plans/active/${id}/plan.md` },
    fm: {},
    issue: 0,
    stepStatus: 'completed',
    needsPlanning: false,
    pr: { state: 'merged' } as LocalPlan['pr'],
    conflictWaiting: false,
  };
}

test('cleanupMerged: 지금 프로세스가 들어 있는 worktree는 지우지 않고 이유를 알린다', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  write(main, 'README.md', 'x');
  commitAll(main);
  const here = path.join(dir, 'wt', 'here');
  const done = path.join(dir, 'wt', 'done');
  sh('git', ['worktree', 'add', '-q', '-b', 'fix/20261112-here-s0', here], main);
  sh('git', ['worktree', 'add', '-q', '-b', 'fix/20261112-done-s0', done], main);
  const locals = [
    merged(here, 'fix/20261112-here-s0', '20261112-here'),
    merged(done, 'fix/20261112-done-s0', '20261112-done'),
  ];

  const lines: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  let removed: string[];
  try {
    // 하위 폴더에 있어도 그 worktree 안이다
    removed = cleanupMerged(main, {} as HarnessConfig, locals, path.join(here, 'src'));
  } finally {
    process.stdout.write = orig;
  }

  assert.deepEqual(removed, [done]);
  assert.equal(existsSync(here), true, '세션이 있는 worktree는 남는다');
  assert.equal(existsSync(done), false);
  const kept = lines.find((l) => l.includes('남김'));
  assert.ok(kept, `남긴 이유 출력: ${lines.join(' | ')}`);
  assert.match(kept, new RegExp(here.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('cleanupMerged: here를 주지 않으면 process.cwd() 기준이고, main에서 부르면 모두 정리한다', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  write(main, 'README.md', 'x');
  commitAll(main);
  const a = path.join(dir, 'wt', 'a');
  sh('git', ['worktree', 'add', '-q', '-b', 'fix/20261112-a-s0', a], main);
  const removed = cleanupMerged(main, {} as HarnessConfig, [
    merged(a, 'fix/20261112-a-s0', '20261112-a'),
  ]);
  assert.deepEqual(removed, [a]);
});

/** 폴더로 가는 링크를 만든다(Windows는 junction, macOS·Linux는 심볼릭 링크) */
function link(target: string, at: string): void {
  mkdirSync(path.dirname(at), { recursive: true });
  symlinkSync(target, at, 'junction');
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function gone(p: string): boolean {
  try {
    lstatSync(p);
    return false;
  } catch {
    return true;
  }
}

/** pnpm 꼴: .pnpm 안의 실제 패키지 폴더(파일 하나)를 만들고 그 경로를 돌려준다 */
function pnpmPackage(root: string): string {
  const pkg = path.join(root, 'node_modules', '.pnpm', 'a@1', 'node_modules', 'a');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(path.join(pkg, 'index.js'), 'x');
  return pkg;
}

/** node_modules를 무시하는 리포. tracked면 추적 심볼릭 링크 항목 tracked/node_modules/t를 커밋한다 */
function repo(tracked = false): { dir: string; main: string } {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  write(main, '.gitignore', 'node_modules/\n');
  write(main, 'README.md', 'x');
  commitAll(main);
  if (tracked) {
    const blob = runSync('git', ['hash-object', '-w', '--stdin'], {
      cwd: main,
      input: '../../README.md',
    }).stdout.trim();
    sh(
      'git',
      ['update-index', '--add', '--cacheinfo', `120000,${blob},tracked/node_modules/t`],
      main,
    );
    sh('git', ['commit', '-q', '-m', 'link'], main);
  }
  return { dir, main };
}

/** 병합된 worktree 하나를 더하고, node_modules에 pnpm 꼴 링크(루트·.pnpm 안·하위 패키지)를 만든다 */
function addWorktree(
  dir: string,
  main: string,
  name: string,
): { wt: string; branch: string; local: LocalPlan } {
  const wt = path.join(dir, 'wt', name);
  const branch = `fix/20261201-${name}-s0`;
  sh('git', ['worktree', 'add', '-q', '-b', branch, wt], main);
  const pkg = pnpmPackage(wt);
  link(pkg, path.join(wt, 'node_modules', 'a'));
  link(pkg, path.join(wt, 'node_modules', '.pnpm', 'b@1', 'node_modules', 'a'));
  link(pkg, path.join(wt, 'packages', 'p', 'node_modules', 'x'));
  return { wt, branch, local: merged(wt, branch, `20261201-${name}`) };
}

/** fn이 process.stdout에 쓴 것을 모은다 */
function captureLog<T>(fn: () => T): { value: T; lines: string[] } {
  const lines: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    return { value: fn(), lines };
  } finally {
    process.stdout.write = orig;
  }
}

function hasBranch(main: string, branch: string): boolean {
  return sh('git', ['branch', '--list', branch], main) !== '';
}

test('unlinkNodeModulesLinks: node_modules 안의 링크만 풀고, 따라가지 않으며, 링크가 아닌 것과 keep은 그대로 둔다', () => {
  const root = tmp();
  const outside = tmp();
  writeFileSync(path.join(outside, 'keep.txt'), 'k');
  const pkg = pnpmPackage(root);
  // node_modules/out을 따라 들어가면 이 링크도 풀린다
  const inner = path.join(outside, 'inner');
  link(pkg, inner);
  writeFileSync(path.join(root, 'node_modules', 'plain.txt'), 'p');
  const links = [
    path.join(root, 'node_modules', 'a'),
    path.join(root, 'node_modules', '.pnpm', 'b@1', 'node_modules', 'a'),
    path.join(root, 'node_modules', 'out'),
    path.join(root, 'packages', 'p', 'node_modules', 'x'),
  ];
  link(pkg, links[0]);
  link(pkg, links[1]);
  link(outside, links[2]);
  link(pkg, links[3]);
  const kept = path.join(root, 'node_modules', 'kept');
  link(pkg, kept);
  const src = path.join(root, 'src', 'link');
  link(pkg, src);

  assert.equal(unlinkNodeModulesLinks(root, new Set(['node_modules/kept'])), 4);
  for (const l of links) assert.ok(gone(l), `풀린다: ${l}`);
  assert.ok(existsSync(path.join(pkg, 'index.js')), '링크 대상 파일은 그대로');
  assert.ok(existsSync(path.join(outside, 'keep.txt')), '밖의 폴더는 그대로');
  assert.ok(isLink(inner), '링크를 따라 들어가지 않는다');
  assert.ok(existsSync(path.join(root, 'node_modules', 'plain.txt')), '링크가 아닌 파일은 그대로');
  assert.ok(isLink(kept), 'keep에 있는 링크는 그대로');
  assert.ok(isLink(src), 'node_modules 밖 링크는 그대로');
  assert.equal(unlinkNodeModulesLinks(tmp()), 0, 'node_modules가 없으면 0');
});

test('cleanupMerged: win32에서는 node_modules 안의 링크를 풀고 병합된 worktree와 브랜치를 지운다(추적 링크는 두고)', () => {
  const { dir, main } = repo(true);
  const { wt, branch, local } = addWorktree(dir, main, 'junction');
  // Windows(core.symlinks=false)는 추적 링크를 일반 파일로 체크아웃하므로 받은 keep을 직접 본다
  const kept: string[][] = [];
  const unlinkLinks = (w: string, keep?: ReadonlySet<string>): number => {
    kept.push([...(keep ?? [])]);
    return unlinkNodeModulesLinks(w, keep);
  };

  const removed = cleanupMerged(main, {} as HarnessConfig, [local], main, {
    platform: 'win32',
    unlinkLinks,
  });

  assert.equal(kept.length, 1);
  assert.ok(kept[0].includes('tracked/node_modules/t'), `keep: ${JSON.stringify(kept)}`);
  assert.deepEqual(removed, [wt]);
  assert.equal(existsSync(wt), false, '폴더가 남지 않는다');
  assert.equal(hasBranch(main, branch), false, '브랜치도 지운다');
});

test('cleanupMerged(win32): 초기화된 서브모듈이 있는 worktree는 링크를 풀지 않고 git의 거부를 알린다', () => {
  const { dir, main } = repo();
  const sub = path.join(dir, 'sub');
  gitInit(sub);
  write(sub, '.gitignore', 'node_modules/\n');
  write(sub, 'README.md', 's');
  commitAll(sub);
  sh('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub'], main);
  sh('git', ['commit', '-q', '-m', 'sub'], main);
  const { wt, branch, local } = addWorktree(dir, main, 'submodule');
  sh('git', ['-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init'], wt);
  const inSub = path.join(wt, 'sub', 'node_modules', 'y');
  link(path.join(wt, 'node_modules', '.pnpm', 'a@1', 'node_modules', 'a'), inSub);
  assert.equal(sh('git', ['status', '--porcelain'], wt), '', '깨끗해야 링크 준비 분기에 닿는다');
  let calls = 0;
  const unlinkLinks = (w: string, keep?: ReadonlySet<string>): number => {
    calls++;
    return unlinkNodeModulesLinks(w, keep);
  };

  const { value: removed, lines } = captureLog(() =>
    cleanupMerged(main, {} as HarnessConfig, [local], main, { platform: 'win32', unlinkLinks }),
  );

  assert.equal(calls, 0, '링크를 풀지 않는다');
  assert.ok(isLink(path.join(wt, 'node_modules', 'a')), 'worktree의 링크는 그대로');
  assert.ok(isLink(inSub), '서브모듈 안의 링크는 그대로');
  assert.deepEqual(removed, []);
  assert.equal(existsSync(wt), true, '폴더는 남는다');
  assert.equal(hasBranch(main, branch), true, '브랜치도 남는다');
  const line = lines.find((l) =>
    ['남김', wt, 'git worktree remove 실패'].every((s) => l.includes(s)),
  );
  assert.ok(line, `남긴 이유 출력: ${lines.join(' | ')}`);
});

for (const platform of ['win32', 'darwin'] as const) {
  test(`cleanupMerged(${platform}): 잠긴 worktree는 링크를 풀지 않고 남기며, git 오류와 고치는 법을 한 줄로 알린다`, () => {
    const { dir, main } = repo();
    const { wt, branch, local } = addWorktree(dir, main, 'locked');
    sh('git', ['worktree', 'lock', wt], main);
    const tried = runSync('git', ['worktree', 'remove', wt], { cwd: main });
    assert.notEqual(tried.code, 0, '잠긴 worktree는 git이 거부한다');
    const reason = tried.stderr.trim().split('\n')[0].trim();

    const { value: removed, lines } = captureLog(() =>
      cleanupMerged(main, {} as HarnessConfig, [local], main, { platform }),
    );

    assert.deepEqual(removed, []);
    assert.equal(existsSync(wt), true, '폴더는 남는다');
    assert.equal(hasBranch(main, branch), true, '브랜치도 남는다');
    assert.ok(isLink(path.join(wt, 'node_modules', 'a')), '잠긴 worktree의 링크는 그대로');
    const line = lines.find((l) =>
      [
        '남김',
        wt,
        'git worktree remove 실패',
        reason,
        '그 폴더를 쓰는 프로그램',
        'start를 다시 실행한다',
        'git worktree list',
        branch,
        '제작자가 지운다',
      ].every((s) => l.includes(s)),
    );
    assert.ok(line, `남긴 이유 출력(${reason}): ${lines.join(' | ')}`);
  });
}

// Error가 아닌 값(문자열, F9)이나 문자열로 바꿀 수 없는 값(F10)을 던져도 같다(구현 판정 1·2라운드)
for (const [kind, thrown, why] of [
  ['Error', new Error('EPERM 시험'), 'EPERM 시험'],
  ['문자열', 'EPERM 시험', 'EPERM 시험'],
  ['문자열로 바꿀 수 없는 값', Object.create(null) as unknown, '설명할 수 없는 예외'],
] as const) {
  test(`cleanupMerged: win32에서 링크 준비가 실패한(${kind}) worktree는 남기고 알린 뒤 다음 후보를 이어 정리한다`, () => {
    const { dir, main } = repo();
    const a = addWorktree(dir, main, 'eperm');
    const b = addWorktree(dir, main, 'next');
    // 마지막 worktree prune이 바로 지우는 오래된 등록: 폴더(.git 파일 하나뿐)를 지운다
    const stale = path.join(dir, 'wt', 'stale');
    sh(
      'git',
      ['worktree', 'add', '-q', '--no-checkout', '-b', 'fix/20261201-stale-s0', stale],
      main,
    );
    unlinkSync(path.join(stale, '.git'));
    rmdirSync(stale);
    const registered = () =>
      sh('git', ['worktree', 'list', '--porcelain'], main)
        .split('\n')
        .some((l) => l.startsWith('worktree ') && path.resolve(l.slice(9)) === path.resolve(stale));
    assert.equal(registered(), true, '정리 전에는 등록이 남아 있다');
    const unlinkLinks = (wt: string, keep?: ReadonlySet<string>): number => {
      if (wt === a.wt) throw thrown;
      return unlinkNodeModulesLinks(wt, keep);
    };

    const { value: removed, lines } = captureLog(() =>
      cleanupMerged(main, {} as HarnessConfig, [a.local, b.local], main, {
        platform: 'win32',
        unlinkLinks,
      }),
    );

    assert.deepEqual(removed, [b.wt]);
    assert.equal(existsSync(a.wt), true, '실패한 worktree는 남는다');
    assert.equal(hasBranch(main, a.branch), true);
    assert.equal(existsSync(b.wt), false, '다음 후보는 지운다');
    assert.equal(hasBranch(main, b.branch), false);
    assert.equal(registered(), false, '마지막 worktree prune까지 한다');
    const line = lines.find((l) =>
      ['남김', a.wt, 'node_modules 링크를 풀지 못했다', why, 'start를 다시 실행한다'].every((s) =>
        l.includes(s),
      ),
    );
    assert.ok(line, `남긴 이유 출력: ${lines.join(' | ')}`);
  });
}
