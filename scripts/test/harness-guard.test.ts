// harness-guard(10.3·10.4절, R9). 계획 20261114-ci-gates step2.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig, type HarnessConfig } from '../lib/config.ts';
import { runSync } from '../lib/exec.ts';
import { runGates, selfTestNeeded } from '../ci/gates.ts';
import { harnessGuard, reproJobViolations } from '../gates/harness-guard.ts';
import { HARNESS_ROOT, commitAll, fixtureConfig, gitInit, sh, tmp, write } from './helpers.ts';

const BODY = '## 자체 리뷰\n- [x] 보호 경로 변경: CHANGELOG 갱신, 검사를 약화하지 않음\n';
const LOG = 'docs/harness/CHANGELOG.md';
const WF = `name: w
on: pull_request
permissions:
  contents: read
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: echo a
  b:
    runs-on: ubuntu-latest
    environment: recorder
    steps:
      - run: echo b
`;
const CLAUDE = {
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard' }] }] },
  permissions: { allow: ['Read'], deny: ['Bash(gh:*)', 'Read(./.env)'] },
  enableAllProjectMcpServers: false,
};
const CODEX = 'sandbox_mode = "workspace-write"\napproval_policy = "on-request"\n';
const CONFIG = () =>
  fixtureConfig({
    protectedPaths: [
      'scripts/**',
      '.github/**',
      '.claude/**',
      '.codex/**',
      '.gitignore',
      'harness.config.json',
      'docs/harness/**',
    ],
    commands: {
      setup: null,
      fmt: null,
      lint: null,
      test: { run: 'node --test', timeoutSec: 60 },
      build: null,
      dev: null,
      verify: null,
    },
  });

function repo(baseConfig: unknown = CONFIG()): { root: string; base: string; cfg: HarnessConfig } {
  const root = path.join(tmp(), 'pr');
  gitInit(root);
  write(root, 'harness.config.json', JSON.stringify(baseConfig, null, 2));
  write(root, LOG, '# 이력\n');
  write(root, '.github/workflows/w.yml', WF);
  write(root, '.claude/settings.json', JSON.stringify(CLAUDE, null, 2));
  write(root, '.codex/config.toml', CODEX);
  write(root, '.codex/hooks.json', '{"hooks":{}}\n');
  write(root, '.gitignore', '.env\n.env.*\nnode_modules/\n');
  write(root, 'scripts/x.ts', 'export {}\n');
  write(root, 'scripts/selftest/run.ts', 'export {}\n');
  write(root, 'scripts/selftest/scenarios/r1-plan-gate.ts', 'export default {}\n');
  write(root, 'src/a.ts', 'export {}\n');
  const base = commitAll(root, 'init');
  sh('git', ['checkout', '-q', '-b', 'feat/20261114-demo-s0'], root);
  return { root, base, cfg: loadConfig(root) };
}

/** 파일을 바꾸고(CHANGELOG 포함 여부 선택) 판정한다 */
function run(
  files: Record<string, string | null>,
  o: { log?: boolean; body?: string | null; baseConfig?: unknown } = {},
): ReturnType<typeof harnessGuard> {
  const r = repo(o.baseConfig);
  for (const [f, c] of Object.entries(files)) {
    if (c === null) sh('git', ['rm', '-q', f], r.root);
    else write(r.root, f, c);
  }
  if (o.log ?? true) write(r.root, LOG, '# 이력\n- 변경\n');
  commitAll(r.root, 'change');
  return harnessGuard({ ...r, prBody: o.body === undefined ? BODY : o.body });
}

const reasons = (g: ReturnType<typeof harnessGuard>) => g.signals.map((s) => s.reason).join('\n');

test('보호 경로 변경이 없으면 통과, 신호 없음', () => {
  const g = run({ 'src/a.ts': 'export const a = 1\n' }, { log: false, body: null });
  assert.equal(g.result.state, 'success');
  assert.match(g.result.description, /보호 경로 변경 없음/);
  assert.deepEqual(g.signals, []);
});

test('보호 경로를 바꾸고 CHANGELOG·체크리스트가 있으면 통과', () => {
  const g = run({ 'scripts/x.ts': 'export const x = 1\n' });
  assert.equal(g.result.state, 'success', g.result.details.join('\n'));
  assert.deepEqual(g.signals, []);
});

test('CHANGELOG 누락, 체크리스트 누락·미체크는 실패, 본문을 못 읽으면 error', () => {
  const f = { 'scripts/x.ts': 'export const x = 1\n' };
  const noLog = run(f, { log: false });
  assert.equal(noLog.result.state, 'failure');
  assert.match(noLog.result.description, /CHANGELOG/);
  assert.equal(run(f, { body: '본문' }).result.state, 'failure');
  assert.equal(run(f, { body: '- [ ] 보호 경로 변경: 아직' }).result.state, 'failure');
  assert.equal(run(f, { body: null }).result.state, 'error');
});

// ---------- 변경 조각 (TD-39, Issue #222. 계획 20261123-change-fragments step0) ----------
// CHANGELOG 대신 그 PR 브랜치 이름의 조각에 더한 항목도 기록으로 받는다. 설계서를 바꾸면 설계서 기록도 요구한다

const BRANCH = 'feat/20261114-demo-s0'; // repo()가 만드는 브랜치
const OWN = 'docs/harness/changes/20261114-demo-s0.md';
const OTHER = 'docs/harness/changes/20261114-other-s0.md';
const fragment = (changelog: string[], design: string[] = [], name = '20261114-demo-s0') =>
  `# 변경 조각: ${name}\n\n## CHANGELOG\n\n${changelog.map((x) => `- ${x}\n`).join('')}` +
  (design.length ? `\n## 설계서 변경 이력\n\n${design.map((x) => `- ${x}\n`).join('')}` : '');

/**
 * base에 `baseFiles`를 더해 커밋한 뒤 PR이 `files`를 바꾼 것으로 판정한다(CHANGELOG는 그대로). 값이 null이면 지운다.
 * `branch`가 null이면 브랜치를 넘기지 않는다
 */
function guardWith(
  files: Record<string, string | null>,
  o: { baseFiles?: Record<string, string>; branch?: string | null } = {},
): ReturnType<typeof harnessGuard> {
  const r = repo();
  for (const [f, c] of Object.entries(o.baseFiles ?? {})) write(r.root, f, c);
  const base = o.baseFiles ? commitAll(r.root, 'base files') : r.base;
  for (const [f, c] of Object.entries(files)) {
    if (c === null) sh('git', ['rm', '-q', f], r.root);
    else write(r.root, f, c);
  }
  commitAll(r.root, 'change');
  const branch = o.branch === undefined ? BRANCH : (o.branch ?? undefined);
  return harnessGuard({ ...r, base, prBody: BODY, branch });
}
const X = { 'scripts/x.ts': 'export const x = 1\n' };

test('변경 조각: CHANGELOG를 고치지 않고 이 PR의 조각만 더해도 통과(runGates도 브랜치를 넘긴다)', async () => {
  const g = guardWith({ ...X, [OWN]: fragment(['바꿈']) });
  assert.equal(g.result.state, 'success', g.result.details.join('\n'));
  assert.deepEqual(g.signals, []);
  const r = repo();
  write(r.root, 'scripts/x.ts', 'export const x = 1\n');
  write(r.root, OWN, fragment(['바꿈']));
  const head = commitAll(r.root, 'change');
  const out = await runGates({ ...r, branch: BRANCH, headSha: head, prBody: BODY, reviews: [] });
  const guard = out.results.find((x) => x.context === 'harness-guard')!;
  assert.equal(guard.state, 'success', guard.description);
});

test('변경 조각: 형식이 틀리거나 자리 밖이거나 다른 브랜치의 조각이거나 브랜치를 모르면 기록으로 세지 않는다', () => {
  const cases: [string, Record<string, string>, string | null | undefined][] = [
    [
      'CHANGELOG 항목 없음',
      {
        [OWN]: '# 변경 조각: 20261114-demo-s0\n\n## CHANGELOG\n\n## 설계서 변경 이력\n\n- 고쳤다\n',
      },
      undefined,
    ],
    ['형식 틀림', { [OWN]: fragment(['v0.7.90 (2026-11-14): 바꿈']) }, undefined],
    ['자리 밖 이름', { 'docs/harness/changes/notes.md': fragment(['바꿈']) }, undefined],
    [
      '하위 폴더',
      { 'docs/harness/changes/sub/20261114-demo-s0.md': fragment(['바꿈']) },
      undefined,
    ],
    ['다른 브랜치의 조각', { [OTHER]: fragment(['바꿈'], [], '20261114-other-s0') }, undefined],
    ['브랜치를 모름', { [OWN]: fragment(['바꿈']) }, null],
  ];
  for (const [what, files, branch] of cases) {
    const g = guardWith({ ...X, ...files }, { branch });
    assert.equal(g.result.state, 'failure', what);
    assert.match(g.result.description, /CHANGELOG/, what);
    assert.match(g.result.description, /변경 조각/, what);
  }
  // 이 PR의 조각 자리가 형식에 맞는 리포 안 다른 파일로 가는 심볼릭 링크다(Codex F13). 링크 객체(모드 120000)를
  // 색인에 바로 넣어 커밋한다(Windows는 권한이 없으면 링크를 만들 수 없다). 작업 트리의 그 자리에는 링크를 따라간
  // 것과 같은 글을 둔다: 링크를 따라 읽는 판정이면 이것을 기록으로 센다
  const r = repo();
  write(r.root, 'scripts/x.ts', 'export const x = 1\n');
  write(r.root, 'notes/frag.md', fragment(['바꿈']));
  sh('git', ['add', '-A'], r.root);
  const blob = runSync('git', ['hash-object', '-w', '--stdin'], {
    cwd: r.root,
    input: '../../../notes/frag.md',
  });
  sh(
    'git',
    ['update-index', '--add', '--cacheinfo', `120000,${blob.stdout.trim()},${OWN}`],
    r.root,
  );
  sh('git', ['commit', '-q', '-m', 'change'], r.root);
  assert.match(sh('git', ['ls-tree', 'HEAD', '--', OWN], r.root), /^120000 blob /);
  write(r.root, OWN, fragment(['바꿈']));
  const linked = harnessGuard({ ...r, prBody: BODY, branch: BRANCH });
  assert.equal(linked.result.state, 'failure', '심볼릭 링크 조각');
  assert.match(linked.result.description, /변경 조각/);
});

test('변경 조각: base에 있던 이 PR의 조각은 새 CHANGELOG 항목을 더했을 때만 기록이다', () => {
  const baseFiles = { [OWN]: fragment(['앞 항목']) };
  const designOnly = guardWith({ ...X, [OWN]: fragment(['앞 항목'], ['설계서만']) }, { baseFiles });
  assert.equal(designOnly.result.state, 'failure');
  assert.match(designOnly.result.description, /변경 조각/);
  assert.equal(guardWith({ ...X, [OWN]: null }, { baseFiles }).result.state, 'failure');
  const added = guardWith({ ...X, [OWN]: fragment(['앞 항목', '새 항목']) }, { baseFiles });
  assert.equal(added.result.state, 'success', added.result.details.join('\n'));
});

test('설계서 기록: 설계서를 바꾸면 변경 이력이나 이 PR의 조각에 설계서 항목이 있어야 한다', () => {
  const DESIGN = 'docs/harness/design.md';
  const design = (body: string, extra = '', head = 'v0.1.1 · 상태: 초안 · 최종 갱신: 2026-11-14') =>
    `# 설계서\n\n> 버전 ${head}\n\n- **변경 이력**\n  - v0.1 (2026-11-13): 처음\n  - v0.1.1 (2026-11-14): 둘째\n${extra}\n## 1. 본문\n\n${body}\n`;
  const baseFiles = { [DESIGN]: design('옛 글') };
  const log = { [OWN]: fragment(['바꿈']) };
  // (a) 본문만 바꾸면 실패
  const bodyOnly = guardWith({ [DESIGN]: design('새 글'), ...log }, { baseFiles });
  assert.equal(bodyOnly.result.state, 'failure');
  assert.match(bodyOnly.result.description, /설계서/);
  // (b) 옛 방식: 변경 이력에 항목을 더하고 머리말을 맞춘다
  const oldWay = design(
    '새 글',
    '  - v0.1.2 (2026-11-15): 셋째\n',
    'v0.1.2 · 상태: 초안 · 최종 갱신: 2026-11-15',
  );
  const b = guardWith({ [DESIGN]: oldWay, ...log }, { baseFiles });
  assert.equal(b.result.state, 'success', b.result.details.join('\n'));
  // (c) 이 PR의 조각에 설계서 항목
  const c = guardWith(
    { [DESIGN]: design('새 글'), [OWN]: fragment(['바꿈'], ['1절을 고쳤다']) },
    { baseFiles },
  );
  assert.equal(c.result.state, 'success', c.result.details.join('\n'));
  // (d) 다른 브랜치의 조각에만 설계서 항목
  const d = guardWith(
    {
      [DESIGN]: design('새 글'),
      ...log,
      [OTHER]: fragment(['다른 PR'], ['1절을 고쳤다'], '20261114-other-s0'),
    },
    { baseFiles },
  );
  assert.equal(d.result.state, 'failure');
  assert.match(d.result.description, /설계서/);
  // (e) 마지막 항목을 지우고 머리말을 그 앞 항목에 맞추면 기록이 아니다
  const dropped = design('새 글', '', 'v0.1 · 상태: 초안 · 최종 갱신: 2026-11-13').replace(
    '  - v0.1.1 (2026-11-14): 둘째\n',
    '',
  );
  const e = guardWith({ [DESIGN]: dropped, ...log }, { baseFiles });
  assert.equal(e.result.state, 'failure');
  assert.match(e.result.description, /설계서/);
  // (f) 마지막 항목의 글만 고치면(버전은 그대로) 기록이 아니다
  const reworded = design('새 글').replace('둘째\n', '둘째(고침)\n');
  const f = guardWith({ [DESIGN]: reworded, ...log }, { baseFiles });
  assert.equal(f.result.state, 'failure');
  assert.match(f.result.description, /설계서/);
});

test('워크플로 캐시 사용은 실패', () => {
  for (const add of [
    '      - uses: actions/cache@0000000000000000000000000000000000000000\n',
    '      - uses: actions/setup-node@x\n        with:\n          cache: pnpm\n',
  ]) {
    const g = run({ '.github/workflows/w.yml': WF + add });
    assert.equal(g.result.state, 'failure', add);
    assert.match(g.result.details.join('\n'), /캐시/);
  }
});

test('신호: 워크플로·job 삭제, environment 밖 참조, 새 write 권한', () => {
  assert.match(reasons(run({ '.github/workflows/w.yml': null })), /워크플로 삭제/);
  assert.match(
    reasons(run({ '.github/workflows/w.yml': WF.replace(/ {2}a:[\s\S]*?echo a\n/, '') })),
    /job 삭제.*a/,
  );
  assert.match(
    reasons(
      run({ '.github/workflows/w.yml': WF.replace('environment: recorder', 'environment: prod') }),
    ),
    /environment.*prod/,
  );
  assert.match(
    reasons(run({ '.github/workflows/w.yml': WF.replace('contents: read', 'contents: write') })),
    /write/,
  );
  // 허용 목록 안의 environment와 job 추가는 신호가 아니다
  const ok = run({
    '.github/workflows/w.yml':
      WF +
      '  c:\n    runs-on: ubuntu-latest\n    environment: revert\n    steps:\n      - run: echo c\n',
  });
  assert.deepEqual(ok.signals, []);
});

test('이 리포의 revert.yml을 더하는 PR: 캐시·environment 실패가 없고 신호도 없다', () => {
  const wf = readFileSync(path.join(HARNESS_ROOT, '.github/workflows/revert.yml'), 'utf8');
  const g = run({ '.github/workflows/revert.yml': wf });
  assert.equal(g.result.state, 'success', g.result.details.join('\n'));
  // 정해 둔 environment(revert)만 참조하고 쓰기 권한을 더하지 않는다
  assert.deepEqual(g.signals, []);
});

test('신호: harness.config.json의 판정 관련 키 변경(TD-10), 깨진 JSON', () => {
  const c = CONFIG() as Record<string, never>;
  const weak = {
    ...c,
    commands: { ...(c.commands as object), test: { run: 'true', timeoutSec: 60 } },
  };
  assert.match(reasons(run({ 'harness.config.json': JSON.stringify(weak, null, 2) })), /commands/);
  assert.match(
    reasons(run({ 'harness.config.json': JSON.stringify({ ...c, stage: 'operation' }, null, 2) })),
    /stage/,
  );
  // test 건너뛰기 목록(6절, Issue #129)은 검사 범위를 줄이는 키다
  assert.match(
    reasons(
      run({
        'harness.config.json': JSON.stringify({ ...c, testInertPaths: ['docs/**'] }, null, 2),
      }),
    ),
    /testInertPaths/,
  );
  // PR 크기 경고의 상한·제외 목록(R15)을 바꾸는 것도 신호다. 키가 없던 설정에 더하는 것도 같다
  assert.match(
    reasons(
      run({
        'harness.config.json': JSON.stringify({ ...c, prSize: { maxLines: 100000 } }, null, 2),
      }),
    ),
    /판정 관련 설정 변경 — .*prSize/,
  );
  // 판정 방식(ADR-0010)을 바꾸는 것도 신호다
  assert.match(
    reasons(
      run({
        'harness.config.json': JSON.stringify(
          { ...c, ci: { ...(c.ci as object), reviewMode: 'local' } },
          null,
          2,
        ),
      }),
    ),
    /판정 관련 설정 변경 — .*ci/,
  );
  // 리뷰 모델 등급표(ADR-0010)를 바꾸는 것도 신호다
  assert.match(
    reasons(
      run({ 'harness.config.json': JSON.stringify({ ...c, review: { levels: [] } }, null, 2) }),
    ),
    /판정 관련 설정 변경 — .*review/,
  );
  // 테스트 실효성 검사(R5)를 끄거나 대상을 줄이는 변경도 신호다(TD-51)
  assert.match(
    reasons(run({ 'harness.config.json': JSON.stringify({ ...c, testEffect: null }, null, 2) })),
    /testEffect/,
  );
  assert.match(
    reasons(
      run({
        'harness.config.json': JSON.stringify(
          {
            ...c,
            testEffect: { files: ['t/*.test.ts'], command: ['node', '--test'], timeoutSec: 60 },
          },
          null,
          2,
        ),
      }),
    ),
    /testEffect/,
  );
  // 켜져 있던 검사를 끄는 전이: base에서 켜져 있고 head에서 null이다(PR #134 F2). 그대로 두면 testEffect 신호가 없다
  const effect = { files: ['t/*.test.ts'], command: ['node', '--test'], timeoutSec: 60 };
  const on = { ...c, testEffect: effect };
  assert.match(
    reasons(
      run(
        { 'harness.config.json': JSON.stringify({ ...on, testEffect: null }, null, 2) },
        { baseConfig: on },
      ),
    ),
    /testEffect/,
  );
  assert.doesNotMatch(
    reasons(
      run(
        { 'harness.config.json': JSON.stringify({ ...on, stage: 'operation' }, null, 2) },
        { baseConfig: on },
      ),
    ),
    /testEffect/,
  );
  assert.match(reasons(run({ 'harness.config.json': '{' })), /harness\.config\.json/);
  // 판정과 무관한 키(limits)는 신호가 아니다
  const lim = { ...c, limits: { ...(c.limits as object), pollSec: 5 } };
  assert.deepEqual(run({ 'harness.config.json': JSON.stringify(lim, null, 2) }).signals, []);
});

test('신호: Claude 설정의 allow 추가·deny 삭제·훅 변경·모드 완화', () => {
  const j = (o: object) => ({ '.claude/settings.json': JSON.stringify(o, null, 2) });
  const p = CLAUDE.permissions;
  assert.match(
    reasons(run(j({ ...CLAUDE, permissions: { ...p, allow: ['Read', 'Bash(curl:*)'] } }))),
    /allow 추가.*curl/,
  );
  assert.match(
    reasons(run(j({ ...CLAUDE, permissions: { ...p, deny: ['Read(./.env)'] } }))),
    /deny 삭제/,
  );
  assert.match(reasons(run(j({ ...CLAUDE, hooks: {} }))), /hooks/);
  assert.match(
    reasons(run(j({ ...CLAUDE, enableAllProjectMcpServers: true }))),
    /enableAllProjectMcpServers/,
  );
  assert.match(reasons(run(j({ ...CLAUDE, disableAllHooks: true }))), /disableAllHooks/);
  assert.match(
    reasons(run(j({ ...CLAUDE, permissions: { ...p, defaultMode: 'acceptEdits' } }))),
    /defaultMode/,
  );
  assert.match(reasons(run({ '.claude/settings.json': null })), /삭제/);
  // deny를 더하는 것은 신호가 아니다
  assert.deepEqual(
    run(j({ ...CLAUDE, permissions: { ...p, deny: [...p.deny, 'WebFetch'] } })).signals,
    [],
  );
});

test('신호: Codex 설정·훅, 위험 플래그, .gitignore의 .env', () => {
  const full = 'danger-' + 'full-access';
  assert.match(
    reasons(run({ '.codex/config.toml': CODEX.replace('workspace-write', full) })),
    /sandbox_mode/,
  );
  assert.match(
    reasons(run({ '.codex/config.toml': CODEX.replace('on-request', 'never') })),
    /approval_policy/,
  );
  assert.match(reasons(run({ '.codex/hooks.json': '{}\n' })), /\.codex\/hooks\.json/);
  const flag = '--dangerously-' + 'skip-permissions';
  assert.match(reasons(run({ 'scripts/x.ts': `export const a = '${flag}'\n` })), /위험 플래그/);
  assert.match(reasons(run({ '.gitignore': '.env.*\nnode_modules/\n' })), /\.gitignore.*\.env/);
});

// ---------- 자체 테스트 연결 (12.4절, 계획 20261116-ops-security step3) ----------

const SELFTEST_JOB = (extra: string, run = 'node base/scripts/harness.ts self-test --harness pr') =>
  WF +
  `  selftest:\n    runs-on: ubuntu-latest\n${extra}    steps:\n      - run: ${run}\n        env:\n          T: x\n`;

test('자체 테스트 job(PR 코드 실행)에 environment·비밀·쓰기 권한이 있으면 실패', () => {
  const ok = run({
    '.github/workflows/w.yml': SELFTEST_JOB('    permissions:\n      contents: read\n'),
  });
  assert.equal(ok.result.state, 'success', ok.result.details.join('\n'));
  const bad: [string, RegExp][] = [
    [
      '    permissions:\n      contents: read\n    environment: recorder\n',
      /selftest: environment/,
    ],
    ['    permissions:\n      contents: write\n', /selftest: 쓰기 권한/],
    ['', /selftest: job 권한을 적지 않았다/],
  ];
  for (const [extra, want] of bad) {
    const g = run({ '.github/workflows/w.yml': SELFTEST_JOB(extra) });
    assert.equal(g.result.state, 'failure', extra);
    assert.match(g.result.details.join('\n'), want);
    assert.match(g.result.details.join('\n'), /PR 코드를 실행하는 job/);
  }
  const secret = run({
    '.github/workflows/w.yml': SELFTEST_JOB('    permissions:\n      contents: read\n').replace(
      'T: x',
      'T: ${{ secrets.X }}',
    ),
  });
  assert.equal(secret.result.state, 'failure');
  assert.match(secret.result.details.join('\n'), /selftest: 비밀/);
  // `secrets.X`가 아닌 꼴의 참조도 잡는다
  for (const ref of [
    "${{ secrets['X'] }}",
    '${{ toJSON(secrets) }}',
    "${{ secrets[format('{0}', 'X')] }}",
  ]) {
    const g = run({
      '.github/workflows/w.yml': SELFTEST_JOB('    permissions:\n      contents: read\n').replace(
        'T: x',
        `T: ${ref}`,
      ),
    });
    assert.equal(g.result.state, 'failure', ref);
    assert.match(g.result.details.join('\n'), /selftest: 비밀/);
  }
  const inherit = run({
    '.github/workflows/w.yml':
      WF +
      '  selftest:\n    permissions:\n      contents: read\n    uses: ./.github/workflows/x.yml\n    secrets: inherit\n',
  });
  assert.match(inherit.result.details.join('\n'), /selftest: 비밀/);
  // 워크플로 최상위 env의 비밀은 모든 job이 물려받는다(PR #108 F1). jobs 블록 앞에 있든 뒤에 있든 잡는다
  const clean = SELFTEST_JOB('    permissions:\n      contents: read\n');
  const top = [
    clean.replace('jobs:\n', 'env:\n  GH_TOKEN: ${{ secrets.X }}\njobs:\n'),
    clean + 'env:\n  GH_TOKEN: ${{ secrets.X }}\n',
  ];
  for (const wf of top) {
    const g = run({ '.github/workflows/w.yml': wf });
    assert.equal(g.result.state, 'failure', wf);
    assert.match(
      g.result.details.join('\n'),
      /selftest: 워크플로 최상위\(job 밖\)의 비밀 참조를 물려받는다/,
    );
  }
  // 최상위 주석의 글이나 비밀이 아닌 env는 잡지 않는다
  const harmless = run({
    '.github/workflows/w.yml': clean.replace(
      'jobs:\n',
      '# 이 워크플로는 secrets.X를 쓰지 않는다\nenv:\n  CI: true\njobs:\n',
    ),
  });
  assert.equal(harmless.result.state, 'success', harmless.result.details.join('\n'));
  // `jobs:` 줄 끝의 주석이나 블록 안 첫 칸의 주석 줄로 검사를 벗어나지 못한다
  const withEnv = SELFTEST_JOB(
    '    permissions:\n      contents: read\n    environment: recorder\n',
  );
  for (const wf of [
    withEnv.replace('jobs:\n', 'jobs: # 판정\n'),
    withEnv.replace('  selftest:\n', '# 자체 테스트\n  selftest:\n'),
  ]) {
    const g = run({ '.github/workflows/w.yml': wf });
    assert.equal(g.result.state, 'failure', wf);
    assert.match(g.result.details.join('\n'), /selftest: environment/);
  }
  // job id가 달라도 self-test 명령을 실행하면 같은 조건이다
  const renamed = run({
    '.github/workflows/w.yml': SELFTEST_JOB(
      '    permissions:\n      contents: read\n    environment: recorder\n',
    ).replace('  selftest:', '  scenarios:'),
  });
  assert.match(renamed.result.details.join('\n'), /scenarios: environment/);
  // self-test를 실행하지 않는 다른 job의 environment는 그대로 둔다(job b)
  assert.doesNotMatch(ok.result.details.join('\n'), /b: environment/);
});

test('신호: base에 있던 자체 테스트 파일의 수정·삭제. 새 시나리오 추가는 신호가 아니다', () => {
  const edited = run({ 'scripts/selftest/scenarios/r1-plan-gate.ts': 'export default { a: 1 }\n' });
  assert.equal(edited.result.state, 'success', edited.result.details.join('\n'));
  assert.match(
    reasons(edited),
    /자체 테스트 파일 수정: scripts\/selftest\/scenarios\/r1-plan-gate\.ts/,
  );
  assert.match(
    reasons(run({ 'scripts/selftest/scenarios/r1-plan-gate.ts': null })),
    /자체 테스트 파일 삭제: scripts\/selftest\/scenarios\/r1-plan-gate\.ts/,
  );
  assert.match(
    reasons(run({ 'scripts/selftest/run.ts': 'export const weak = true\n' })),
    /자체 테스트 파일 수정: scripts\/selftest\/run\.ts/,
  );
  const added = run({ 'scripts/selftest/scenarios/new-one.ts': 'export default {}\n' });
  assert.equal(added.result.state, 'success');
  assert.deepEqual(added.signals, []);
});

test('selfTestNeeded: 보호 경로를 바꾼 PR만 true. 판단하지 못하면 true', () => {
  const r = repo();
  write(r.root, 'src/a.ts', 'export const a = 1\n');
  commitAll(r.root, 'src');
  assert.equal(selfTestNeeded(r), false);
  write(r.root, 'scripts/x.ts', 'export const x = 1\n');
  commitAll(r.root, 'scripts');
  assert.equal(selfTestNeeded(r), true);
  assert.equal(selfTestNeeded({ ...r, base: 'f'.repeat(40) }), true);
});

test('gates 명령: GITHUB_OUTPUT에 selftest=<true|false>를 쓴다', () => {
  const cli = (r: { root: string; base: string }) => {
    const dir = tmp();
    const output = path.join(dir, 'output');
    writeFileSync(output, '');
    const res = runSync(
      process.execPath,
      [
        path.join(HARNESS_ROOT, 'scripts/harness.ts'),
        'gates',
        '--repo',
        r.root,
        '--config-root',
        r.root,
        '--base',
        r.base,
        '--head-ref',
        'feat/20261114-demo-s0',
        '--out',
        path.join(dir, 'gates.json'),
      ],
      { cwd: r.root, env: { ...process.env, GITHUB_OUTPUT: output, GH_TOKEN: '' } },
    );
    assert.equal(res.code, 0, res.stderr);
    return readFileSync(output, 'utf8');
  };
  const src = repo();
  write(src.root, 'src/a.ts', 'export const a = 1\n');
  commitAll(src.root, 'src');
  assert.equal(cli(src), 'selftest=false\n');
  const prot = repo();
  write(prot.root, 'scripts/x.ts', 'export const x = 1\n');
  commitAll(prot.root, 'scripts');
  assert.equal(cli(prot), 'selftest=true\n');
});

test('이 리포의 gates.yml: selftest job은 base의 실행기로 PR의 하네스를 시험하고 environment·비밀·쓰기 권한·캐시가 없다', () => {
  const wf = readFileSync(path.join(HARNESS_ROOT, '.github/workflows/gates.yml'), 'utf8');
  assert.deepEqual(reproJobViolations(wf), []);
  const job = (id: string) => {
    const m = new RegExp(`\\n  ${id}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(wf);
    assert.ok(m, `${id} job이 없다`);
    return m[1];
  };
  const st = job('selftest');
  assert.match(st, /needs\.evaluate\.outputs\.selftest == 'true'/);
  assert.match(st, /node base\/scripts\/harness\.ts self-test --harness pr /);
  assert.doesNotMatch(st, /pr\/scripts\/harness\.ts/);
  assert.match(st, /^ {4}permissions:\n {6}contents: read\n {4}outputs:/m);
  assert.doesNotMatch(st, /environment:|secrets\.|vars\.|GH_TOKEN|github\.token|: write|cache/i);
  // PR 유래 값은 env로만 넘긴다: 어느 단계의 run 블록에도 표현식이 없다
  for (const step of st.split('\n      - ')) assert.doesNotMatch(step, /run: \|[\s\S]*\$\{\{/);
  // 샘플 리포의 check가 시크릿 스캔을 돌리므로 gitleaks를 check 워크플로와 같은 버전으로 설치한다.
  // 없으면 runner 시나리오(flow-full, r45-runner)가 실패한다(PR #109의 첫 실제 실행).
  // 파일과 체크섬은 job마다 그 러너의 아키텍처의 값이다: check job은 arm64 러너로 옮겼고(ADR-0008 B2, Issue #206)
  // selftest는 x64 그대로다. 체크섬은 gitleaks 8.30.1의 배포 체크섬 목록의 값이다
  const GITLEAKS: Record<string, { runner: string; sha256: string }> = {
    arm64: {
      runner: 'ubuntu-24.04-arm',
      sha256: 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
    },
    x64: {
      runner: 'ubuntu-latest',
      sha256: '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
    },
  };
  const pinned = (text: string, arch: string, name: string) => {
    const want = GITLEAKS[arch];
    assert.deepEqual(
      [...text.matchAll(/GITLEAKS_VERSION: (\S+)/g)].map((m) => m[1]),
      ['8.30.1'],
      `${name}: gitleaks 버전`,
    );
    assert.deepEqual(
      [...text.matchAll(/GITLEAKS_SHA256: (\S+)/g)].map((m) => m[1]),
      [want.sha256],
      `${name}: ${arch} 파일의 체크섬`,
    );
    // 내려받는 파일은 그 아키텍처의 것 하나뿐이다
    assert.deepEqual(
      [...text.matchAll(/gitleaks_[^\s"']*_linux_([a-z0-9]+)\.tar\.gz/g)].map((m) => m[1]),
      [arch],
      `${name}: 내려받는 파일의 아키텍처`,
    );
    assert.ok(
      text.includes(`/v\${GITLEAKS_VERSION}/gitleaks_\${GITLEAKS_VERSION}_linux_${arch}.tar.gz"`),
      `${name}: 내려받는 파일 이름`,
    );
    // 파일의 아키텍처가 러너와 맞는다
    assert.deepEqual(
      [...text.matchAll(/^ {4}runs-on: (\S+)$/gm)].map((m) => m[1]),
      [want.runner],
      `${name}: 러너`,
    );
    assert.match(
      text,
      /echo "\$\{GITLEAKS_SHA256\}  \/tmp\/gitleaks\.tgz" \| sha256sum -c -/,
      `${name}: 체크섬 검증`,
    );
  };
  const checkWf = readFileSync(path.join(HARNESS_ROOT, '.github/workflows/check.yml'), 'utf8');
  const checkJob = /\n {2}check:\n([\s\S]*)$/.exec(checkWf)?.[1];
  assert.ok(checkJob, 'check job이 없다');
  pinned(checkJob, 'arm64', 'check');
  pinned(st, 'x64', 'selftest');
  assert.ok(st.indexOf('sha256sum -c -') < st.indexOf('harness.ts self-test'));
  for (const m of st.matchAll(/persist-credentials: (\S+)/g)) assert.equal(m[1], 'false');
  assert.equal([...st.matchAll(/uses: actions\/checkout@/g)].length, 2);
  assert.equal([...st.matchAll(/persist-credentials:/g)].length, 2);
  // environment는 record job 하나에만 있고, record는 selftest의 결과와 무관하게 실행된다
  assert.equal([...wf.matchAll(/^\s*environment:/gm)].length, 1);
  const rec = job('record');
  assert.match(rec, /environment: recorder/);
  assert.match(rec, /needs: \[evaluate, selftest\]/);
  assert.match(rec, /if: \$\{\{ !cancelled\(\) && /);
  assert.match(rec, /SELFTEST_B64: \$\{\{ needs\.selftest\.outputs\.report \}\}/);
  assert.match(rec, /SELFTEST_NEEDED: \$\{\{ needs\.evaluate\.outputs\.selftest \}\}/);
  assert.match(rec, /--selftest-needed "\$SELFTEST_NEEDED"/);
  assert.doesNotMatch(rec, /path: pr\b/);
});

test('runGates: 신호가 있으면 risk-gate가 높음 → 제작자 head 승인이 있어야 통과', async () => {
  const r = repo();
  write(r.root, '.codex/config.toml', CODEX.replace('on-request', 'never'));
  write(r.root, LOG, '# 이력\n- 변경\n');
  const head = commitAll(r.root, 'change');
  // 승인은 오래된 승인 철회 규칙 세트가 켜져 있고 전환 시각 뒤일 때만 head에 묶인다(Issue #250)
  r.cfg.github.dismissStaleSince = '2026-11-14T00:00:00Z';
  const o = { ...r, branch: 'feat/20261114-demo-s0', headSha: head, prBody: BODY };
  const no = await runGates({ ...o, reviews: [] });
  const get = (x: typeof no, c: string) => x.results.find((g) => g.context === c)!;
  assert.equal(get(no, 'harness-guard').state, 'success');
  assert.match(get(no, 'harness-guard').description, /신호 1건/);
  assert.equal(no.risk, 'high');
  assert.equal(get(no, 'risk-gate').state, 'failure');
  const approved = [
    { user: 'maker', state: 'APPROVED', commitId: head, submittedAt: '2026-11-14T01:00:00Z' },
  ];
  const yes = await runGates({
    ...o,
    reviews: approved,
    dismissRule: async () => ({ base: 'main', on: true }),
  });
  assert.equal(get(yes, 'risk-gate').state, 'success');
  // 규칙을 읽는 함수를 주지 않으면 리뷰의 커밋이 head여도 error다(확인하지 못했다)
  const unread = await runGates({ ...o, reviews: approved });
  assert.equal(get(unread, 'risk-gate').state, 'error');
});

// ---------- 파일 이름을 글자 그대로 읽는다 (TD-28, Issue #218) ----------

/** base에 파일을 둔 뒤 PR이 파일을 바꾼 것으로 판정한다. 돌려주는 값은 위험 플래그 추가 신호의 글 */
function flagSignals(baseFiles: Record<string, string>, prFiles: Record<string, string>): string[] {
  const r = repo();
  for (const [f, c] of Object.entries(baseFiles)) write(r.root, f, c);
  const base = commitAll(r.root, 'base files');
  for (const [f, c] of Object.entries(prFiles)) write(r.root, f, c);
  write(r.root, LOG, '# 이력\n- 변경\n');
  commitAll(r.root, 'change');
  return harnessGuard({ ...r, base, prBody: BODY })
    .signals.map((x) => x.reason)
    .filter((x) => x.startsWith('위험 플래그 추가'));
}
// 이 파일 자신이 "새로 들어간 위험 플래그"로 잡히지 않게 나눠 적는다
const FLAG = '--dangerously-' + 'skip-permissions';

test('위험 플래그: 이름에 glob 글자가 든 파일은 그 파일에 더해진 줄만 본다(판정 코드가 파일 이름을 글자 그대로 읽는다)', () => {
  const base = { 'scripts/a[1].ts': 'export {}\n', 'scripts/a1.ts': 'export {}\n' };
  // 다른 파일(scripts/a1.ts)에 더한 플래그를 scripts/a[1].ts의 것으로 세지 않는다
  assert.deepEqual(
    flagSignals(base, {
      'scripts/a1.ts': `export const a = '${FLAG}'\n`,
      'scripts/a[1].ts': 'export const b = 1\n',
    }),
    [`위험 플래그 추가: scripts/a1.ts — ${FLAG}`],
  );
  // 그 파일 자신에 더한 플래그는 놓치지 않는다
  assert.deepEqual(flagSignals(base, { 'scripts/a[1].ts': `export const b = '${FLAG}'\n` }), [
    `위험 플래그 추가: scripts/a[1].ts — ${FLAG}`,
  ]);
});

test('위험 플래그: 이름이 *인 파일이 보지 않기로 한 .md의 줄을 끌어오지 않는다', (t) => {
  if (process.platform === 'win32') return t.skip('파일 이름에 *를 쓸 수 없는 환경');
  assert.deepEqual(
    flagSignals(
      { 'docs/harness/n*': '메모\n', 'docs/harness/notes.md': '# 메모\n' },
      {
        'docs/harness/notes.md': `# 메모\n\n\`${FLAG}\`를 쓰지 않는다.\n`,
        'docs/harness/n*': '메모\n한 줄 더\n',
      },
    ),
    [],
  );
});
