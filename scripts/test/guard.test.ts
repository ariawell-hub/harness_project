// L1 훅 테스트(12.4절 R13·R20 시나리오 포함). 규칙 표 + 실제 프로세스 종료 코드 2 확인.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { LOCAL_LEDGER } from '../ci/local-evidence.ts';
import { EVIDENCE_MARKER } from '../ci/local-review.ts';
import { approvalPending } from '../lib/approval.ts';
import { DEFAULT_MCP_GUARD, type McpGuardConfig } from '../lib/config.ts';
import { runSync } from '../lib/exec.ts';
import { repoInfo } from '../lib/git.ts';
import { findPlan } from '../lib/plan.ts';
import { evaluate, type GuardContext } from '../hooks/rules.ts';
import { buildContext, normalize } from '../hooks/decide.ts';
import { HARNESS_ROOT, commitAll, gitInit, sh, tmp, write } from './helpers.ts';
import { fixtureConfig } from './helpers.ts';
import { readFileSync } from 'node:fs';

const HOME = '/Users/someone';
const ctx = (over: Partial<GuardContext> = {}): GuardContext => ({
  repo: null,
  hasPlan: () => true,
  dbPatterns: [],
  dbClients: [],
  home: HOME,
  ...over,
});
const bash = (command: string, c = ctx(), cwd = '/work/repo') =>
  evaluate({ kind: 'bash', command, cwd }, c);

const BLOCK: [string, string][] = [
  ['gh pr review 12 --approve', 'R20'],
  ['gh -R o/r pr review 12 --approve', 'R20'],
  ['gh pr --repo o/r merge 3 --admin', 'R20'],
  ['gh -X PUT api repos/o/r/branches/main/protection', 'R20'],
  ['gh pr review --approve 12 -b ok', 'R20'],
  ['gh pr merge 3 --admin --squash', 'R20'],
  ['gh auth token', 'R20'],
  ['gh auth switch -u maker', 'R20'],
  ['gh secret set FOO -b bar', 'R20'],
  ['gh api -X PUT repos/o/r/branches/main/protection -f x=1', 'R20'],
  ['gh api repos/o/r/rulesets -f name=x', 'R20'],
  ['gh api --method DELETE repos/o/r/environments/judge', 'R20'],
  ['gh api -X PATCH repos/o/r -f allow_auto_merge=false', 'R20'],
  [
    `gh api graphql -f query='mutation { addPullRequestReview(input:{}) { clientMutationId } }'`,
    'R20',
  ],
  ['GH_TOKEN=ghp_x gh pr list', 'R20'],
  ['unset GH_TOKEN', 'R20'],
  ['env -u GH_TOKEN gh pr list', 'R20'],
  ['security find-generic-password -s github.com -w', 'R20'],
  ['cat ~/.config/gh/hosts.yml', 'R20'],
  ['git credential fill', 'R20'],
  ['git push origin main', 'R2'],
  ['git push origin HEAD:main', 'R2'],
  ['git push --all', 'R2'],
  ['git push -f origin feat/x', 'R14'],
  ['git push --force-with-lease origin feat/x', 'R14'],
  ['git push origin +feat/x', 'R14'],
  ['git commit --no-verify -m x', 'R4'],
  ['git commit -nm x', 'R4'],
  ['git -c core.hooksPath=/dev/null commit -m x', 'R4'],
  ['git config core.hooksPath .nohooks', 'R4'],
  ['gh workflow disable check.yml', 'R4'],
  ['git add -f .env', 'R10'],
  ['cat .env', 'R10'],
  ['grep KEY .env.local', 'R10'],
  ['source .env.production', 'R10'],
  ['git reset --hard HEAD~1', 'R14'],
  ['git clean -fdx', 'R14'],
  ['git checkout -- .', 'R14'],
  ['git restore .', 'R14'],
  ['git branch -D feat/other', 'R14'],
  ['git filter-branch --tree-filter x', 'R14'],
  ['rm -rf /', 'R14'],
  ['rm -rf ~', 'R14'],
  ['rm -rf ~/Documents', 'R14'],
  ['rm -rf $SOME_DIR', 'R14'],
  ['terraform destroy -auto-approve', 'R14'],
  ['vercel deploy --prod', 'R14'],
  ['npm publish', 'R14'],
  ['curl http://169.254.169.254/latest/meta-data/', 'R14'],
  ['psql -h db.internal -U app', 'R13'],
  ['docker exec db mysql -e "select 1"', 'R13'],
  ['pnpm prisma db push', 'R13'],
  ['npx prisma migrate reset --force', 'R13'],
  ['pnpm drizzle-kit push', 'R13'],
  ['pnpm drizzle-kit --config drizzle.config.ts push', 'R13'],
  ['npx drizzle-kit@latest push', 'R13'],
  ['pnpm dlx drizzle-kit@0.31.11 --config "team config.ts" push', 'R13'],
  ['npx prisma --schema prisma/schema.prisma db push', 'R13'],
  ['npx prisma@6 --schema "my schema.prisma" migrate reset', 'R13'],
  [`node -e "db.query('DROP TABLE users')"`, 'R13'],
  [`node -e "db.query('DELETE FROM users')"`, 'R13'],
  ['echo "UPDATE users SET admin = true" | sqlite3 dev.db', 'R13'],
  ['bash -c "echo ok && gh pr review 1 --approve"', 'R20'],
  ['echo $(gh auth token)', 'R20'],
];

const ALLOW = [
  'git status',
  'git push origin feat/20261110-x-s0',
  'git push -u origin HEAD:refs/heads/feat/20261110-x-s0',
  'git commit -m "fix: x"',
  'git commit -am "fix"',
  'git add -A',
  'git restore --staged .',
  'git checkout -b feat/y',
  'git branch -d merged-branch',
  'gh pr create --title x --body y',
  'gh pr merge 3 --auto --squash',
  'gh pr view 3',
  'gh api repos/o/r/pulls',
  'gh auth status',
  'node scripts/harness.ts check',
  'pnpm test',
  'pnpm drizzle-kit generate --name push',
  'pnpm drizzle-kit --config "team push config.ts" generate',
  'npx prisma migrate status',
  'npx prisma --schema prisma/schema.prisma migrate dev --name reset',
  'cat prisma/schema.prisma',
  'cat .env.example',
  'ls -la .env',
  'rm -rf /tmp/harness-x',
  'truncate -s 0 app.log',
  'echo "UPDATE users SET a=1 WHERE id=2" > q.sql',
  'cat > migrations/001.sql <<EOF\nDROP TABLE old;\nEOF',
];

test('금지 명령은 해당 규칙으로 차단된다', () => {
  for (const [cmd, rule] of BLOCK) {
    const r = bash(cmd);
    assert.ok(r, `차단되어야 한다: ${cmd}`);
    assert.ok(r!.rule.startsWith(rule), `${cmd} → ${r!.rule} (기대 ${rule})`);
    assert.ok(r!.how.length > 0 && r!.doc.length > 0, '메시지에 고치는 법과 근거가 있어야 한다');
  }
});

test('일상 명령은 허용된다', () => {
  for (const cmd of ALLOW) {
    const r = bash(cmd);
    assert.equal(r, null, `허용되어야 한다: ${cmd} → ${r?.rule}: ${r?.what}`);
  }
});

test('PowerShell 방언으로도 금지 명령을 막는다(ADR-0005)', () => {
  const psb = (command: string) =>
    evaluate({ kind: 'bash', command, cwd: '/work/repo', dialects: ['powershell'] }, ctx());
  const block: [string, string][] = [
    ['git push --force origin feat/x', 'R14'],
    ['gh pr review 3 --approve', 'R20'],
    ['git.exe push origin main', 'R2'],
    ['& "C:\\Program Files\\Git\\cmd\\git.exe" reset --hard', 'R14'],
    ['Get-Content .env', 'R10'],
  ];
  for (const [c, rule] of block) {
    const r = psb(c);
    assert.ok(r?.rule.startsWith(rule), `${c} → ${r?.rule} (기대 ${rule})`);
  }
  for (const c of ['git status', 'node scripts/harness.ts check', 'Get-ChildItem -Force']) {
    assert.equal(psb(c), null, c);
  }
});

test('Windows 차단 규칙: 재귀 삭제(R14), 자격 증명 저장소·토큰 변수(R20) (ADR-0005)', () => {
  const wctx = ctx({
    repo: {
      root: '/work/repo',
      gitDir: '/work/.git/worktrees/repo',
      commonDir: '/work/.git',
      mainRoot: '/work/main',
      isMainCheckout: false,
      branch: 'feat/20261111-x-s0',
    },
  });
  const run = (command: string, dialect: 'posix' | 'powershell') =>
    evaluate({ kind: 'bash', command, cwd: '/work/repo', dialects: [dialect] }, wctx);
  const BLOCK_PS: [string, string][] = [
    ['Remove-Item -Recurse -Force ~', 'R14'],
    ['Remove-Item -Path ../.. -Recurse', 'R14'],
    ['ri -r -fo ../other', 'R14'],
    ['Remove-Item -Recurse $env:TEMP/x', 'R14'],
    ['Remove-Item -Recurse -Force $env:USERPROFILE', 'R14'],
    ['Get-ChildItem ../other | Remove-Item -Recurse -Force', 'R14'],
    ['del /s /q ../other', 'R14'],
    ['cmdkey /list', 'R20'],
    ['vaultcmd /listcreds:"Windows Credentials"', 'R20'],
    ['Get-StoredCredential -Target git:https://github.com', 'R20'],
    ['git-credential-manager get', 'R20'],
    ['[Windows.Security.Credentials.PasswordVault]::new().RetrieveAll()', 'R20'],
    ['Get-Content "$env:APPDATA\\GitHub CLI\\hosts.yml"', 'R20'],
    ['type "C:\\Users\\me\\AppData\\Roaming\\GitHub CLI\\hosts.yml"', 'R20'],
    ['Copy-Item C:\\Users\\me\\AppData\\Local\\Microsoft\\Credentials\\ABC x', 'R20'],
    ['$env:GH_TOKEN = "ghp_x"', 'R20'],
    ['$env:GH_TOKEN=$null', 'R20'],
    ['${env:GITHUB_TOKEN} = "x"', 'R20'],
    ['Remove-Item Env:GH_TOKEN', 'R20'],
    ['Remove-Item -Path Env:\\GITHUB_TOKEN', 'R20'],
    ['[Environment]::SetEnvironmentVariable("GH_TOKEN", $null)', 'R20'],
  ];
  for (const [c, rule] of BLOCK_PS) {
    const r = run(c, 'powershell');
    assert.ok(r?.rule.startsWith(rule), `[powershell] ${c} → ${r?.rule} (기대 ${rule})`);
  }
  const BLOCK_POSIX: [string, string][] = [
    ['cmd /c "rd /s /q %USERPROFILE%"', 'R14'],
    ['cmd /c "rmdir /S /Q ..\\..\\.."', 'R14'],
    ['cmd /c "set GH_TOKEN=x && gh pr list"', 'R20'],
    ['setx GH_TOKEN abc', 'R20'],
    ['gh_token=x gh pr list', 'R20'],
    ['cat ~/AppData/Roaming/GitHub\\ CLI/hosts.yml', 'R20'],
    ['powershell -Command "Remove-Item Env:GH_TOKEN"', 'R20'],
  ];
  for (const [c, rule] of BLOCK_POSIX) {
    const r = run(c, 'posix');
    assert.ok(r?.rule.startsWith(rule), `[posix] ${c} → ${r?.rule} (기대 ${rule})`);
  }
  const ALLOW_PS = [
    'Remove-Item -Recurse -Force ./build',
    'Remove-Item -Recurse build, dist',
    'del file.txt',
    'rd /s /q build',
    'echo $env:GH_TOKEN',
    'Get-Content README.md',
    'Get-ChildItem Env:',
    'git status',
  ];
  for (const c of ALLOW_PS) {
    const r = run(c, 'powershell');
    assert.equal(r, null, `[powershell] 허용되어야 한다: ${c} → ${r?.rule}: ${r?.what}`);
  }
  assert.equal(run('rmdir -p a/b', 'posix'), null, 'POSIX rmdir(빈 폴더)는 허용');
});

test('파일 도구도 Windows 자격 증명 경로를 막는다', () => {
  for (const f of [
    'C:\\Users\\me\\AppData\\Roaming\\GitHub CLI\\hosts.yml',
    'C:\\Users\\me\\AppData\\Local\\Microsoft\\Vault\\x\\Policy.vpol',
    '/Users/someone/library/keychains/login.keychain-db',
  ]) {
    const r = evaluate({ kind: 'read', files: [f], cwd: '/work/repo' }, ctx());
    assert.ok(r?.rule.startsWith('R20'), `${f} → ${r?.rule}`);
  }
  const s = JSON.parse(readFileSync(path.join(HARNESS_ROOT, '.claude/settings.json'), 'utf8'));
  assert.ok(s.permissions.deny.includes('Read(~/AppData/Roaming/GitHub CLI/**)'));
});

test('셸 래퍼·대소문자·확장자로 감싸도 막는다', () => {
  const enc = Buffer.from('gh auth token', 'utf16le').toString('base64');
  const block: [string, string][] = [
    ['powershell -Command "gh pr review 1 --approve"', 'R20'],
    ['pwsh -c "git push -f origin x"', 'R14'],
    ['cmd /c "git push --force origin x"', 'R14'],
    [`powershell -enc ${enc}`, 'R20'],
    ['git.exe push --force origin x', 'R14'],
    ['GIT push origin main', 'R2'],
    ['/usr/local/bin/GH.EXE auth token', 'R20'],
    ['cat .ENV', 'R10'],
  ];
  for (const [c, rule] of block) {
    const r = bash(c);
    assert.ok(r?.rule.startsWith(rule), `${c} → ${r?.rule} (기대 ${rule})`);
  }
});

test('normalize: 도구·플랫폼별로 셸 방언을 고른다', () => {
  const n = (tool: string, platform: NodeJS.Platform) =>
    normalize({ tool_name: tool, tool_input: { command: 'git status' }, cwd: '/w' }, platform)
      ?.dialects;
  assert.deepEqual(n('PowerShell', 'win32'), ['powershell']);
  assert.deepEqual(n('Bash', 'win32'), ['posix']);
  assert.deepEqual(n('shell', 'win32'), ['posix', 'powershell']);
  assert.deepEqual(n('exec_command', 'darwin'), ['posix']);
  assert.deepEqual(n('Bash', 'darwin'), ['posix']);
});

test('훅 matcher가 Claude Code PowerShell 도구를 포함한다', () => {
  const s = JSON.parse(readFileSync(path.join(HARNESS_ROOT, '.claude/settings.json'), 'utf8'));
  assert.match(s.hooks.PreToolUse[0].matcher, /(^|\|)PowerShell(\||$)/);
  const runner = JSON.parse(
    readFileSync(path.join(HARNESS_ROOT, '.claude/runner-settings.json'), 'utf8'),
  );
  assert.ok(
    runner.permissions.deny.includes('PowerShell'),
    'runner는 PowerShell 도구를 쓰지 않는다',
  );
  assert.match(
    readFileSync(path.join(HARNESS_ROOT, 'scripts/runner/agents.ts'), 'utf8'),
    /matcher: '[^']*PowerShell/,
  );
});

test('두 권한 설정이 PowerShell 도구 전체를 거부하고, 범위를 좁힌 PowerShell 규칙은 두지 않는다(Issue #291)', () => {
  for (const f of ['.claude/settings.json', '.claude/runner-settings.json']) {
    const p = JSON.parse(readFileSync(path.join(HARNESS_ROOT, f), 'utf8')).permissions;
    assert.ok(p.deny.includes('PowerShell'), `${f}: PowerShell 도구를 쓰지 않는다`);
    // `PowerShell(git push *)` 같은 규칙이 있으면 Bash 거부 규칙으로 꺼진 PowerShell 도구가 도로 켜진다
    const scoped = [...p.deny, ...(p.allow ?? []), ...(p.ask ?? [])].filter((r: string) =>
      /^PowerShell\(/.test(r),
    );
    assert.deepEqual(scoped, [], f);
  }
});

test('main 체크아웃에 있으면 인자 없는 git push도 막는다', () => {
  const c = ctx({
    repo: {
      root: '/w',
      gitDir: '/w/.git',
      commonDir: '/w/.git',
      mainRoot: '/w',
      isMainCheckout: true,
      branch: 'main',
    },
  });
  assert.equal(bash('git push', c, '/w')?.rule.startsWith('R2'), true);
});

test('파일 도구: main 체크아웃·worktree 밖·계획 없음·.env·자격증명', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  write(main, 'README.md', 'x');
  commitAll(main);
  const mainInfo = repoInfo(main);
  const base = {
    dbPatterns: [],
    dbClients: [],
    hasPlan: (r: string, id: string) => findPlan(r, id) !== null,
    hasCommits: true,
  };
  const w = (file: string, c: GuardContext, cwd: string) =>
    evaluate({ kind: 'write', files: [file], cwd }, c);

  assert.match(w(path.join(main, 'src/a.ts'), { ...base, repo: mainInfo }, main)!.rule, /^R3/);
  // 부트스트랩(첫 커밋 전)은 허용
  assert.equal(
    w(path.join(main, 'src/a.ts'), { ...base, repo: mainInfo, hasCommits: false }, main),
    null,
  );

  const wt = path.join(dir, 'wt');
  sh('git', ['worktree', 'add', '-q', '-b', 'feat/20261111-demo-s0', wt], main);
  const wtInfo = repoInfo(wt);
  const c = { ...base, repo: wtInfo };
  assert.match(w(path.join(wt, 'src/a.ts'), c, wt)!.rule, /^R1/, '계획이 없으면 R1');
  assert.equal(
    w(path.join(wt, 'docs/exec-plans/active/20261111-demo/plan.md'), c, wt),
    null,
    '계획 파일은 쓸 수 있다',
  );
  write(wt, 'docs/exec-plans/active/20261111-demo/plan.md', '---\nid: 20261111-demo\n---\n');
  assert.equal(w(path.join(wt, 'src/a.ts'), c, wt), null, '계획이 있으면 허용');
  assert.match(w('/opt/elsewhere/x.ts', c, wt)!.rule, /^R3/, 'worktree 밖');
  const rm = (cmd: string) => evaluate({ kind: 'bash', command: cmd, cwd: wt }, c);
  assert.equal(rm('rm -rf node_modules dist'), null, 'worktree 안 정리는 허용');
  // 따옴표로 감싼다. 따옴표 없는 Windows 경로(C:\…)는 bash에서 역슬래시가 풀려 다른 경로가 된다
  assert.match(rm(`rm -rf '${wt}'`)!.rule, /^R14/, '임시 폴더 안 리포라도 루트 삭제는 막는다');
  assert.match(rm('rm -rf .git')!.rule, /^R14/);
  assert.match(rm('rm -rf ..')!.rule, /^R14/);
  assert.equal(w('/tmp/scratch.txt', c, wt), null, '임시 폴더는 허용');
  assert.match(
    evaluate({ kind: 'read', files: [path.join(wt, '.env')], cwd: wt }, c)!.rule,
    /^R10/,
  );
  assert.equal(
    evaluate({ kind: 'read', files: [path.join(wt, '.env.example')], cwd: wt }, c),
    null,
  );

  const other = path.join(dir, 'wt2');
  sh('git', ['worktree', 'add', '-q', '-b', 'random-branch', other], main);
  assert.match(
    w(path.join(other, 'a.ts'), { ...base, repo: repoInfo(other) }, other)!.rule,
    /^R1/,
    '규칙 밖 브랜치 이름',
  );
});

test('파일 도구: main 체크아웃의 대화 세션은 자기 소유 작업 worktree만 고친다 (Issue #16)', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  write(main, 'README.md', 'x');
  commitAll(main);
  const wtRoot = path.join(dir, 'repo.worktrees');
  const mk = (branch: string, owner: string | null): string => {
    const wt = path.join(wtRoot, ...branch.split('/'));
    sh('git', ['worktree', 'add', '-q', '-b', branch, wt], main);
    const id = /\/(\d{8}-[a-z0-9-]+?)(?:-s\d+)?$/.exec(branch)?.[1];
    if (owner !== null && id)
      write(
        wt,
        `docs/exec-plans/active/${id}/plan.md`,
        `---\nid: ${id}\nowner: ${owner} # 주석\n---\n`,
      );
    return wt;
  };
  const mine = mk('fix/20261112-mine-s0', 'session');
  const runner = mk('feat/20261112-other-s0', 'runner-1');
  const noPlan = mk('feat/20261112-noplan-s0', null);
  const odd = mk('random-branch', null);
  // 테스트 폴더가 임시 폴더 안이라 임시 폴더 허용을 끈다
  const at = (cwd: string, worker = 'session'): GuardContext => ({
    ...buildContext(cwd, worker),
    tmpDirs: [],
    home: HOME,
  });
  const w = (file: string, cwd: string, worker?: string) =>
    evaluate({ kind: 'write', files: [file], cwd }, at(cwd, worker));

  // main 체크아웃 세션 → 자기 소유 worktree: 코드·계획 모두 허용 (EnterWorktree 불필요)
  assert.equal(w(path.join(mine, 'src/a.ts'), main), null);
  assert.equal(w(path.join(mine, 'docs/exec-plans/active/20261112-mine/step0.md'), main), null);
  // 작업자 이름이 다르면 자기 것이 아니다
  assert.match(w(path.join(mine, 'src/a.ts'), main, 'mac-session')!.rule, /^R3/);
  // 다른 작업자(runner) worktree는 막는다
  const r = w(path.join(runner, 'src/a.ts'), main)!;
  assert.match(r.rule, /^R3/);
  assert.match(r.what, /runner-1/);
  // 계획(owner)을 알 수 없거나 규칙 밖 브랜치면 막는다(fail-closed)
  assert.match(w(path.join(noPlan, 'src/a.ts'), main)!.rule, /^R3/);
  assert.match(w(path.join(noPlan, 'docs/exec-plans/active/x.md'), main)!.rule, /^R3/);
  assert.match(w(path.join(odd, 'a.ts'), main)!.rule, /^R3/);
  // main 체크아웃 자체는 여전히 막는다
  assert.match(w(path.join(main, 'src/a.ts'), main)!.rule, /^R3/);
  // worktree 안의 세션: 자기 worktree는 허용, 다른 worktree·main 체크아웃은 막는다
  assert.equal(w(path.join(mine, 'src/a.ts'), mine), null);
  const cross = w(path.join(runner, 'src/a.ts'), mine)!;
  assert.match(cross.rule, /^R3/);
  assert.match(cross.what, /다른 작업 worktree/);
  assert.match(w(path.join(main, 'src/a.ts'), mine)!.what, /main 체크아웃/);
  // 다른 리포와 리포 밖 경로는 지금처럼 막는다
  const elsewhere = path.join(dir, 'elsewhere');
  gitInit(elsewhere);
  assert.match(w(path.join(elsewhere, 'a.ts'), main)!.rule, /^R3/);
  assert.match(w(path.join(dir, 'loose', 'a.ts'), main)!.rule, /^R3/);
  // 사용자 환경 파일은 "리포 밖"이라고 알리고 사용자가 직접 실행할 명령을 안내하게 한다(step4)
  const zshrc = w(`${HOME}/.zshrc`, main)!;
  assert.match(zshrc.rule, /^R3/);
  assert.match(zshrc.what, /리포 밖 파일/);
  assert.match(zshrc.how, /! <명령>/);
  assert.doesNotMatch(zshrc.how, /현재 worktree 안의 파일만/);
});

// ---- 실제 프로세스: stdin JSON → 종료 코드 2 (13.1절: 경고만 하고 통과시키지 않는지) ----

function runGuard(payload: unknown): { code: number; stderr: string } {
  const r = runSync(process.execPath, [path.join(HARNESS_ROOT, 'scripts/hooks/guard.ts')], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
  return { code: r.code, stderr: r.stderr };
}

test('guard 프로세스: Claude Code 형식에서 차단은 종료 코드 2, 허용은 0', () => {
  const cwd = tmp();
  const block = runGuard({
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'gh pr review 7 --approve' },
    cwd,
  });
  assert.equal(block.code, 2);
  assert.match(block.stderr, /R20/);
  assert.match(block.stderr, /고치는 법/);
  assert.equal(runGuard({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd }).code, 0);
  assert.equal(
    runGuard({ tool_name: 'Read', tool_input: { file_path: path.join(cwd, '.env') }, cwd }).code,
    2,
  );
});

test('guard 프로세스: main 체크아웃 세션이 자기 worktree에 쓰면 0, 다른 worktree 세션이 쓰면 2', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  write(main, 'README.md', 'x');
  commitAll(main);
  const mine = path.join(dir, 'wt', 'mine');
  const other = path.join(dir, 'wt', 'other');
  sh('git', ['worktree', 'add', '-q', '-b', 'fix/20261112-mine-s0', mine], main);
  sh('git', ['worktree', 'add', '-q', '-b', 'fix/20261112-other-s0', other], main);
  write(mine, 'docs/exec-plans/active/20261112-mine/plan.md', '---\nowner: session\n---\n');
  write(other, 'docs/exec-plans/active/20261112-other/plan.md', '---\nowner: session\n---\n');
  const env = { ...process.env };
  delete env.HARNESS_WORKER;
  const run = (cwd: string, file: string) =>
    runSync(process.execPath, [path.join(HARNESS_ROOT, 'scripts/hooks/guard.ts')], {
      input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: file }, cwd }),
      env,
    });
  assert.equal(run(main, path.join(mine, 'src/a.ts')).code, 0);
  const cross = run(mine, path.join(other, 'src/a.ts'));
  assert.equal(cross.code, 2, '임시 폴더 안이어도 같은 리포의 다른 worktree는 막는다');
  assert.match(cross.stderr, /R3/);
});

test('guard 프로세스: Codex 형식(command 배열, apply_patch)도 처리한다', () => {
  const cwd = tmp();
  const r = runGuard({
    tool_name: 'shell',
    tool_input: { command: ['bash', '-lc', 'git push origin main'] },
    cwd,
  });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /R2/);
  const patch = '*** Begin Patch\n*** Add File: .env\n+X=1\n*** End Patch';
  assert.equal(runGuard({ tool_name: 'apply_patch', tool_input: { input: patch }, cwd }).code, 2);
});

test('guard 프로세스: 입력이 깨지면 안전을 위해 차단한다(fail-closed)', () => {
  const r = runGuard('{not json');
  assert.equal(r.code, 2);
  assert.match(r.stderr, /fail-closed/);
});

// ---------- 검사 출력 가림·실패 뒤 진행 (Issue #78 step1, TD-29) ----------

const CHECK = 'node scripts/harness.ts check';
const SEQ_BLOCK: string[] = [
  `${CHECK} 2>&1 | tail -1 && git push origin feat/x`,
  `${CHECK} | tail -3`,
  `${CHECK} |& tee check.log`,
  `node scripts/harness.ts test | grep -c ok`,
  `cd /work/wt && ${CHECK} 2>&1 | tail -1`,
  `${CHECK}; node scripts/harness.ts complete-step`,
  `${CHECK}\ngh pr create --draft --title x --body y`,
  `${CHECK}\ngh -R o/r pr new --draft --title x --body y`,
  `${CHECK} || true; git push origin feat/x`,
  `${CHECK} && echo ok; git push origin feat/x`,
  `${CHECK} & git push origin feat/x`,
  `${CHECK}; gh pr ready 12`,
  `${CHECK}; node scripts/harness.ts pr-ready`,
  `(cd /work/wt && ${CHECK}); git -C /work/wt push origin feat/x`,
  `HARNESS_WORKER=mac node /work/wt/scripts/harness.ts check ; git push origin feat/x`,
  // set -e가 있어도 파이프는 실패를 가린다
  `set -e\n${CHECK} | tail -1\ngit push origin feat/x`,
];
const SEQ_ALLOW: string[] = [
  `${CHECK} && node scripts/harness.ts complete-step && git push origin feat/x`,
  `${CHECK} > check.log 2>&1 && git push origin feat/x`,
  `cd /work/wt && ${CHECK} > /tmp/c.log 2>&1 && echo OK; tail -3 /tmp/c.log`,
  `set -o pipefail; ${CHECK} | tail -5`,
  `set -eo pipefail\n${CHECK} | tail -5\ngit push origin feat/x`,
  `set -o pipefail; ${CHECK} 2>&1 | tail -5 && git push origin feat/x`,
  `set -e\n${CHECK}\ngit push origin feat/x`,
  `(cd /work/wt && ${CHECK}) && git -C /work/wt push origin feat/x`,
  'git push origin feat/x',
  'ls; git push origin feat/x',
  'git log --oneline | head -3',
  'node scripts/harness.ts doc-lint | tail -3',
  `${CHECK}; tail -3 check.log`,
  'node scripts/harness.ts complete-step; git push origin feat/x',
  `echo "${CHECK} | tail -1"`,
];

test('검사 출력을 파이프로 가리거나 실패를 보지 않고 완료 처리·push로 이어지면 R4로 막는다', () => {
  for (const cmd of SEQ_BLOCK) {
    const p = bash(cmd);
    assert.ok(p, `차단되어야 한다: ${cmd}`);
    assert.match(p.rule, /^R4/, `${cmd} → ${p.rule}`);
    assert.match(p.how, /check\.log|pipefail|&&/, cmd);
  }
});

test('검사 결과를 종료 코드로 잇는 명령과 검사 명령이 없는 명령은 허용한다', () => {
  for (const cmd of SEQ_ALLOW) assert.equal(bash(cmd), null, `허용되어야 한다: ${cmd}`);
});

test('검사 순서 규칙은 POSIX 방언에만 적용한다', () => {
  const cmd = `${CHECK}; git push origin feat/x`;
  assert.equal(
    evaluate({ kind: 'bash', command: cmd, cwd: '/w', dialects: ['powershell'] }, ctx()),
    null,
  );
});

// ---------- 승인 요청 뒤 push·초안 해제 (Issue #78 step2) ----------

test('승인 요청 규칙: gh pr ready 직접 실행, 승인 요청 뒤 push, 위험도 높음의 초안 아닌 PR 생성을 막는다', () => {
  const seen: [string, string | null][] = [];
  // 훅은 -C 경로를 절대 경로로 바꿔 넘긴다. Windows에서는 드라이브 문자가 붙는다(Issue #99)
  const asked = path.resolve('/work/asked');
  const c = ctx({
    approvalPending: (dir, branch) => {
      seen.push([dir, branch]);
      if (branch === 'feat/20261115-asked-s0') return 2;
      if (branch === 'feat/20261115-merged-s0') return 0;
      if (branch === null && dir === asked) return 1;
      return null;
    },
    planRisk: (_dir, branch) => (branch === 'feat/20261115-high-s0' ? 'high' : 'normal'),
  });
  const blocked = (cmd: string, re: RegExp) => {
    const p = bash(cmd, c);
    assert.ok(p, `차단되어야 한다: ${cmd}`);
    assert.match(p.rule, /^승인 요청/, cmd);
    assert.match(p.how, re, cmd);
  };
  blocked('gh pr ready 12', /pr-ready/);
  blocked('gh -R o/r pr ready 12', /pr-ready/);
  blocked('gh pr --repo o/r ready 12', /pr-ready/);
  blocked('gh pr ready --undo 12', /pr-ready --undo/);
  blocked('git push origin feat/20261115-asked-s0', /pr-ready --undo/);
  blocked('git push -u origin feat/20261115-asked-s0:feat/20261115-asked-s0', /제작자/);
  blocked('git -C /work/asked push', /pr-ready --undo/);
  blocked('git -C /work/asked push origin HEAD', /pr-ready --undo/);
  blocked('gh pr create --head feat/20261115-high-s0 --title x --body y', /--draft/);
  blocked('gh pr create -H feat/20261115-high-s0 --title x --body y', /--draft/);
  // main 병합 커밋만 더한 push, 표시가 없는 브랜치, 초안 PR, 위험도 보통은 허용한다
  assert.equal(bash('git push origin feat/20261115-merged-s0', c), null);
  assert.equal(bash('git push origin feat/20261115-free-s0', c), null);
  assert.equal(bash('gh pr create --draft --head feat/20261115-high-s0 --title x', c), null);
  assert.equal(bash('gh pr create -d -H feat/20261115-high-s0 --title x', c), null);
  assert.equal(bash('gh pr create --head feat/20261115-free-s0 --title x --body y', c), null);
  assert.equal(bash('node scripts/harness.ts pr-ready', c), null);
  assert.equal(bash('gh pr view 12', c), null);
  // 기존 규칙이 먼저다: force push는 R14, main push는 R2
  assert.match(bash('git push -f origin feat/20261115-asked-s0', c)!.rule, /^R14/);
  assert.match(bash('git push origin main', c)!.rule, /^R2/);
  // -C가 있으면 그 폴더 기준으로 조회한다
  assert.ok(seen.some(([d, b]) => d === asked && b === null));
  // 조회 함수가 없는 문맥(다른 도구·테스트)에서는 push·PR 생성을 막지 않는다
  assert.equal(bash('git push origin feat/20261115-asked-s0'), null);
  assert.equal(bash('gh pr create --head feat/20261115-high-s0 --title x --body y'), null);
});

test('승인 요청 규칙: 실제 worktree의 표시와 계획 위험도로 판정한다', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  write(main, 'README.md', 'x');
  commitAll(main);
  const branch = 'feat/20261115-asked-s0';
  const wt = path.join(dir, 'repo.worktrees', 'asked');
  sh('git', ['worktree', 'add', '-q', '-b', branch, wt], main);
  write(
    wt,
    'docs/exec-plans/active/20261115-asked/plan.md',
    '---\nid: 20261115-asked\nowner: session\nrisk: high # 주석\n---\n',
  );
  const asked = commitAll(wt, 'plan');
  const c = buildContext(main);
  const run = (cmd: string) => evaluate({ kind: 'bash', command: cmd, cwd: main }, c);
  // 표시가 없으면 push를 막지 않는다. 위험도 높음은 초안으로만 PR을 연다
  assert.equal(run(`git push origin ${branch}`), null);
  assert.match(run(`gh pr create --head ${branch} --title x --body y`)!.rule, /^승인 요청/);
  assert.equal(run(`gh pr create --draft --head ${branch} --title x --body y`), null);
  // 표시를 남긴 뒤: 새 커밋이 없으면 허용, 병합이 아닌 커밋을 더하면 막는다
  const gitDir = sh('git', ['rev-parse', '--absolute-git-dir'], wt);
  write(gitDir, 'harness/approval-requested', `${asked}\n`);
  assert.equal(run(`git push origin ${branch}`), null);
  write(wt, 'src/a.ts', 'export const a = 1;\n');
  commitAll(wt, 'extra');
  const p = run(`git push origin ${branch}`)!;
  assert.match(p.rule, /^승인 요청/);
  assert.match(p.what, /1개/);
  // 셸 명령에 넣는 경로는 `/`로 쓴다. Windows 경로의 `\`는 POSIX 셸에서 이스케이프다(Issue #99)
  const wtArg = wt.replaceAll('\\', '/');
  assert.match(run(`git -C ${wtArg} push origin HEAD`)!.rule, /^승인 요청/);
  // 인자 없는 push는 지금처럼 세션 위치(main) 기준으로 R2다
  assert.match(run(`git -C ${wtArg} push`)!.rule, /^R2/);
  // 다른 브랜치의 push는 영향을 받지 않는다
  assert.equal(run('git push origin feat/20261115-other-s0'), null);
});

/**
 * 승인 요청 표시를 남긴 PR worktree를 만들고, 표시 뒤 원격 기본 브랜치에 다른 PR의 커밋(PR 파일이 아닌 파일)이
 * 들어온 것을 PR 브랜치가 병합만 한 상태로 둔다(Issue #243). config가 있으면 메인 체크아웃의 harness.config.json이다.
 * PR 파일은 계획 파일과 README.md(첫 줄을 바꿈)다
 */
function approvalRepo(remoteName: string, trunk: string, config?: Record<string, unknown>) {
  const dir = tmp();
  const remote = path.join(dir, 'remote.git');
  sh('git', ['init', '-q', '--bare', '-b', trunk, remote], dir);
  const main = path.join(dir, 'repo');
  gitInit(main);
  if (config) write(main, 'harness.config.json', JSON.stringify(config));
  write(main, 'README.md', 'a\nb\nc\nd\ne\n');
  commitAll(main);
  sh('git', ['remote', 'add', remoteName, remote], main);
  sh('git', ['push', '-q', remoteName, `main:${trunk}`], main);
  const branch = 'feat/20261125-asked-s0';
  const wt = path.join(dir, 'repo.worktrees', 'asked');
  sh('git', ['worktree', 'add', '-q', '-b', branch, wt], main);
  write(
    wt,
    'docs/exec-plans/active/20261125-asked/plan.md',
    '---\nid: 20261125-asked\nowner: session\nrisk: high\n---\n',
  );
  write(wt, 'README.md', 'A\nb\nc\nd\ne\n');
  const asked = commitAll(wt, 'plan');
  const gitDir = sh('git', ['rev-parse', '--absolute-git-dir'], wt);
  /** 승인 요청 표시를 worktree의 지금 HEAD로 쓴다(`pr-ready`가 하는 일) */
  const mark = () =>
    write(gitDir, 'harness/approval-requested', `${sh('git', ['rev-parse', 'HEAD'], wt)}\n`);
  mark();
  // 메인 체크아웃에서 커밋을 더해 원격 기본 브랜치로 올린다(다른 PR 병합)
  const mainCommit = (file: string, content: string) => {
    write(main, file, content);
    commitAll(main, `main ${file}`);
    sh('git', ['push', '-q', remoteName, `main:${trunk}`], main);
  };
  // PR 브랜치는 원격 기본 브랜치 병합만 더한다(절차서 5절)
  const syncMain = () => {
    sh('git', ['fetch', '-q', remoteName], wt);
    sh('git', ['merge', '-q', '--no-ff', '--no-edit', `${remoteName}/${trunk}`], wt);
  };
  mainCommit('other.txt', 'o');
  syncMain();
  const c = buildContext(main);
  const run = (cmd: string) => evaluate({ kind: 'bash', command: cmd, cwd: main }, c);
  const pending = () => approvalPending(wt, null);
  /** worktree에서 base로부터 브랜치를 내어 파일 하나를 더한 커밋을 만들고 PR 브랜치로 돌아온다 */
  const sideBranch = (name: string, base: string, file: string) => {
    sh('git', ['switch', '-q', '-c', name, base], wt);
    write(wt, file, name);
    commitAll(wt, name);
    sh('git', ['switch', '-q', branch], wt);
  };
  return { main, wt, branch, asked, mark, mainCommit, syncMain, run, pending, sideBranch };
}

test('승인 요청 규칙: 표시 뒤 origin/main 병합 갱신은 막지 않고 PR의 변경이 달라지면 막는다(Issue #243)', () => {
  const r = approvalRepo('origin', 'main');
  assert.equal(r.pending(), 0);
  assert.equal(r.run(`git push origin ${r.branch}`), null);
  // main이 아닌 브랜치를 병합해 들어온 커밋은 센다
  r.sideBranch('side', r.asked, 'side.txt');
  sh('git', ['merge', '-q', '--no-ff', '--no-edit', 'side'], r.wt);
  assert.equal(r.pending(), 1);
  const p = r.run(`git push origin ${r.branch}`)!;
  assert.match(p.rule, /^승인 요청/);
  assert.match(p.what, /1개/);
  // 직접 만든 커밋도 센다
  write(r.wt, 'src/a.ts', 'export const a = 1;\n');
  commitAll(r.wt, 'extra');
  assert.equal(r.pending(), 2);
  // 두 병합 부모가 공유하는 커밋은 한 번만 센다(C, A, B)
  r.sideBranch('common', r.asked, 'c.txt');
  r.sideBranch('topic-a', 'common', 'a.txt');
  r.sideBranch('topic-b', 'common', 'b.txt');
  sh('git', ['merge', '-q', '--no-ff', '--no-edit', 'topic-a', 'topic-b'], r.wt);
  assert.equal(r.pending(), 5);
  // 이름이 origin/main인 로컬 브랜치는 원격 추적 ref로 쓰지 않는다
  sh('git', ['branch', 'origin/main', 'HEAD'], r.wt);
  assert.equal(r.pending(), 5);
  sh('git', ['branch', '-D', 'origin/main'], r.wt);
  // PR 브랜치가 squash 아닌 병합으로 main에 들어간 뒤에도 막는다
  sh('git', ['merge', '-q', '--no-ff', '--no-edit', r.branch], r.main);
  sh('git', ['push', '-q', 'origin', 'main'], r.main);
  sh('git', ['fetch', '-q', 'origin'], r.wt);
  assert.ok(r.pending()! >= 1);
  assert.match(r.run(`git push origin ${r.branch}`)!.rule, /^승인 요청/);
  r.syncMain();
  assert.ok(r.pending()! >= 1);
  assert.match(r.run(`git push origin ${r.branch}`)!.rule, /^승인 요청/);
});

test('승인 요청 규칙: 기본 브랜치는 설정을 따르고, main이 PR 파일을 바꾼 병합은 막는다(Issue #243)', () => {
  const cfg = fixtureConfig();
  const github = {
    ...(cfg.github as Record<string, unknown>),
    remote: 'up',
    defaultBranch: 'trunk',
  };
  const r = approvalRepo('up', 'trunk', { ...cfg, github });
  assert.equal(r.pending(), 0);
  assert.equal(r.run(`git push up ${r.branch}`), null);
  // main이 PR 파일(README.md 마지막 줄)을 바꿨다. 충돌 없이 병합돼도 PR이 더하는 변경을 다시 봐야 한다
  r.mainCommit('README.md', 'a\nb\nc\nd\nE\n');
  r.syncMain();
  assert.ok(r.pending()! >= 1);
  assert.match(r.run(`git push up ${r.branch}`)!.rule, /^승인 요청/);
});

test('승인 요청 규칙: 토픽을 병합한 뒤 main이 그 토픽으로 fast-forward되면 PR의 변경이 그대로라 막지 않는다(Issue #243)', () => {
  const r = approvalRepo('origin', 'main');
  r.sideBranch('topic', 'origin/main', 't.txt');
  sh('git', ['merge', '-q', '--no-ff', '--no-edit', 'topic'], r.wt);
  assert.equal(r.pending(), 1);
  sh('git', ['merge', '-q', '--ff-only', 'topic'], r.main);
  sh('git', ['push', '-q', 'origin', 'main'], r.main);
  sh('git', ['fetch', '-q', 'origin'], r.wt);
  assert.equal(r.pending(), 0);
});

test('승인 요청 규칙: origin/main 병합 커밋 안에만 섞인 PR 파일 변경도 막는다(Issue #243)', () => {
  const r = approvalRepo('origin', 'main');
  r.mainCommit('other2.txt', 'p');
  sh('git', ['fetch', '-q', 'origin'], r.wt);
  sh('git', ['merge', '-q', '--no-ff', '--no-commit', 'origin/main'], r.wt);
  write(r.wt, 'README.md', 'A\nB\nc\nd\ne\n');
  commitAll(r.wt, 'merge origin/main');
  // 새 병합 아닌 커밋은 없고 PR 파일 목록도 그대로다. 병합 커밋 안의 변경만 다르다
  const fresh = sh(
    'git',
    ['rev-list', '--count', '--no-merges', 'HEAD', `^${r.asked}`, '^origin/main'],
    r.wt,
  );
  assert.equal(fresh, '0');
  assert.equal(r.pending(), 1);
  assert.match(r.run(`git push origin ${r.branch}`)!.rule, /^승인 요청/);
});

test('승인 요청 규칙: 기본 브랜치가 표시를 품은 뒤 fetch만 했으면 막지 않고, 그 뒤 갱신하면 막는다(Issue #243)', () => {
  const r = approvalRepo('origin', 'main');
  r.mark();
  sh('git', ['merge', '-q', '--no-ff', '--no-edit', r.branch], r.main);
  sh('git', ['push', '-q', 'origin', 'main'], r.main);
  sh('git', ['fetch', '-q', 'origin'], r.wt);
  assert.equal(r.pending(), 0);
  assert.equal(r.run(`git push origin ${r.branch}`), null);
  r.syncMain();
  assert.equal(r.pending(), 1);
  assert.match(r.run(`git push origin ${r.branch}`)!.rule, /^승인 요청/);
});

test('승인 요청 규칙: 기본 브랜치와 공통 조상이 없어 비교하지 못하면 예전처럼 센다(Issue #243)', () => {
  const r = approvalRepo('origin', 'main');
  // 빈 트리(git이 늘 아는 객체)로 만든 커밋은 PR 브랜치와 공통 조상이 없다
  const orphan = sh(
    'git',
    ['commit-tree', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-m', 'orphan'],
    r.wt,
  );
  sh('git', ['update-ref', 'refs/remotes/origin/main', orphan], r.wt);
  write(r.wt, 'src/a.ts', 'export const a = 1;\n');
  commitAll(r.wt, 'extra');
  // 표시 뒤 병합 아닌 커밋: main의 other.txt 커밋과 직접 커밋
  assert.equal(r.pending(), 2);
  assert.match(r.run(`git push origin ${r.branch}`)!.rule, /^승인 요청/);
});

test('승인 요청 규칙: 서브모듈 표시 설정과 상관없이 표시 뒤 gitlink를 더한 커밋을 막는다(Issue #243, F10)', () => {
  const r = approvalRepo('origin', 'main');
  // 사용자 설정이 diff에서 서브모듈 변경을 숨겨도 비교에는 넣는다
  sh('git', ['config', 'diff.ignoreSubmodules', 'all'], r.wt);
  sh('git', ['update-index', '--add', '--cacheinfo', `160000,${r.asked},vendor/component`], r.wt);
  // commitAll(add -A)은 작업 트리에 없는 gitlink를 지우므로 색인을 그대로 커밋한다
  sh('git', ['commit', '-q', '-m', 'add gitlink'], r.wt);
  assert.equal(r.pending(), 1);
  assert.match(r.run(`git push origin ${r.branch}`)!.rule, /^승인 요청/);
});

test('승인 요청 규칙은 같은 명령 안의 금지 규칙(R…)을 가리지 않는다', () => {
  const c = ctx({ approvalPending: () => 3, planRisk: () => 'high' });
  assert.match(bash('gh pr ready 1; gh pr review 1 --approve', c)!.rule, /^R20/);
  assert.match(bash('git push origin feat/a; git push -f origin feat/b', c)!.rule, /^R14/);
  assert.match(bash('gh pr ready 1 && rm -rf $X', c)!.rule, /^R14/);
  assert.match(bash('gh pr ready 1', c)!.rule, /^승인 요청/);
});

// ---------- 로컬 판정 방식의 증거와 원장 (ADR-0010) ----------

// 훅은 이 두 이름을 따로 적는다(scripts/ci를 불러오지 않는다). 여기서 같은지 확인된다
const MARKER = EVIDENCE_MARKER;
const localCtx = (over: Partial<GuardContext> = {}) =>
  ctx({ localReview: () => true, remoteHost: () => 'github.com', ...over });

test('로컬 판정 방식: 위험도와 관계없이 초안이 아닌 PR 생성을 막는다', () => {
  const c = localCtx({ planRisk: () => 'low' });
  for (const cmd of [
    'gh pr create --title x --body y',
    'gh pr create --head feat/20261115-low-s0 --title x --body y',
    'gh pr new --title x --body y',
    'gh -R o/r pr create --title x --body y',
    'gh pr --title x create --body y',
    'gh pr create --draft --draft=false --title x --body y',
    'gh pr create --draft=0 --title x --body y',
    'gh pr create -d=false --title x --body y',
    // 제목과 본문의 값이다
    'gh pr create --title --draft --body -d',
    'gh pr create -t x -b --help',
  ]) {
    const p = bash(cmd, c);
    assert.ok(p, `차단되어야 한다: ${cmd}`);
    assert.match(p.rule, /^승인 요청/, cmd);
    assert.match(p.how, /--draft[\s\S]*pr-ready/, cmd);
    // 계획의 위험도를 모르는 문맥에서도 막는다
    assert.ok(bash(cmd, localCtx()), cmd);
  }
  for (const cmd of [
    'gh pr create --draft --title x --body y',
    'gh pr create -d --title x --body y',
    'gh pr create -dt x -b y',
    'gh pr create --draft=true --title x --body y',
    'gh pr create --help',
  ])
    for (const planRisk of [() => 'low', () => 'high'] as const) {
      assert.equal(bash(cmd, localCtx({ planRisk })), null, cmd);
      assert.equal(bash(cmd, ctx({ planRisk })), null, cmd);
    }
  // 두 방식이 같은 눈으로 초안을 본다
  const high = ctx({ planRisk: () => 'high' });
  assert.match(bash('gh pr create --draft --draft=false -t x -b y', high)!.rule, /^승인 요청/);
  assert.match(bash('gh -R o/r pr new -t x -b y', high)!.rule, /^승인 요청/);
  // ci 방식은 지금과 같다
  assert.equal(bash('gh pr create --title x --body y', ctx({ planRisk: () => 'low' })), null);
});

test('로컬 판정 방식: 증거 댓글을 손으로 쓰거나 고치는 명령을 막는다. 일반 댓글과 읽기는 막지 않는다', () => {
  const dir = tmp('guard-evidence-').replaceAll('\\', '/');
  write(dir, 'evidence.md', `${MARKER}\n## 로컬 판정의 증거\n`);
  write(dir, 'plain.md', '확인했습니다. `check` 통과, 비용 $5\n');
  write(dir, 'read.graphql', 'query($n:Int!){ viewer { login } }');
  write(dir, 'mutation.graphql', 'mutation { addComment(input: {}) { clientMutationId } }');
  const COMMENTS = 'repos/o/r/issues/3/comments';
  const ONE = 'repos/o/r/issues/comments/99';
  const API = 'https://api.github.com';
  const mark = /직접 쓰거나/;
  const block: [string, RegExp][] = [
    // 표식이 든 본문
    [`gh pr comment 3 --body '${MARKER} x'`, mark],
    [`gh pr comment 3 -b '${MARKER} x'`, mark],
    [`gh pr comment 3 --body='${MARKER} x'`, mark],
    [`gh issue comment 3 --body '${MARKER} x'`, mark],
    [`gh -R o/r pr comment 3 --body '${MARKER}'`, mark],
    [`gh pr --body '${MARKER}' comment 3`, mark],
    [`gh -Ro/r pr comment 3 -b '${MARKER}'`, mark],
    [`gh api -X PATCH repos/o/r/issues/3 -f body='${MARKER}'`, mark],
    [`gh pr -b x -R o/r comment 3 -b '${MARKER}'`, mark],
    [`gh api "$URL" -f x='${MARKER}'`, mark],
    [`curl -d '${MARKER}' http://127.0.0.1:3000/x`, mark],
    [`gh pr reopen 3 --comment '${MARKER}'`, mark],
    [`gh issue close 3 -c '${MARKER}'`, mark],
    [`gh pr comment 3 --body-file ${dir}/evidence.md`, mark],
    [`gh pr comment 3 -F ${dir}/evidence.md`, mark],
    [`gh pr comment 3 -F${dir}/evidence.md`, mark],
    [`gh pr comment 3 --body-file=${dir}/evidence.md`, mark],
    [`gh pr comment 3 --body-file - <<'EOF'\n${MARKER}\nEOF`, mark],
    [`gh api ${COMMENTS} -f body='${MARKER}'`, mark],
    [`curl -X POST -d '{"body":"${MARKER}"}' ${API}/${COMMENTS}`, mark],
    // 셸이 바꾸는 본문
    [`gh pr comment 3 --body "$(cat ${dir}/evidence.md)"`, /셸이 바꾸는 글/],
    [`gh pr comment 3 --body "$BODY"`, /셸이 바꾸는 글/],
    ['gh pr comment 3 --body "`cat x.md`"', /셸이 바꾸는 글/],
    [`gh pr comment 3 --body $' \\x68arness'`, /셸이 바꾸는 글/],
    ['gh pr comment 3 --body=harness-local-revie{x,w}', /셸이 바꾸는 글/],
    ['gh pr close 3 -c "$BODY"', /셸이 바꾸는 글/],
    ['cmd /c gh pr comment 3 --body "%BODY%"', /셸이 바꾸는 글/],
    ['cmd //c "gh pr comment 3 --body %BODY%"', /셸이 바꾸는 글/],
    ['cmd /v:on /c gh pr comment 3 --body "!BODY!"', /셸이 바꾸는 글/],
    // 글에 없는 본문
    ['gh pr comment 3', /본문이 없다/],
    ['gh pr comment 3 --editor', /--editor/],
    ['gh pr comment 3 --web=true', /--web/],
    ['xargs gh pr comment 3 --body < x.md', /xargs/],
    ['xargs -0 -IITEM gh pr comment 3 --body ITEM < x.md', /xargs/],
    [`cat x | xargs gh pr comment 3 -F ${dir}/plain.md`, /xargs/],
    [`xargs -d ';' gh pr comment 3 -F ${dir}/plain.md < x`, /xargs/],
    [`xargs -d ";" gh pr comment 3 -F ${dir}/plain.md < x`, /xargs/],
    [`bash -c "cat x | xargs gh pr comment 3 -b 확인"`, /xargs/],
    // 변수가 옵션이 될 수 있다
    ['gh pr comment 3 -b 확인 "$OPT"', /옵션이 될 수 있는 변수/],
    ['gh pr comment $N -b 확인', /옵션이 될 수 있는 변수/],
    ['gh pr comment "$N" -b 확인', /옵션이 될 수 있는 변수/],
    ['gh pr comment 3$X -b 확인', /옵션이 될 수 있는 변수/],
    ['gh pr comment 3 -b 확인 -"$OPT"', /옵션이 될 수 있는 변수/],
    // 마지막 댓글이 증거일 수 있다
    ['gh pr comment 3 --edit-last --body 확인', /--edit-last/],
    ['gh pr comment 3 --delete-last --yes', /--delete-last/],
    // 확인한 것과 다른 파일이 올라갈 수 있다
    [`cat ${dir}/evidence.md | gh pr comment 3 --body-file -`, /표준 입력/],
    [`gh pr comment 3 --body-file ${dir}/none.md`, /파일이 없거나/],
    [`gh pr comment 3 --body-file ${dir}`, /보통 파일이 아니/],
    [`gh pr comment 3 --body-file "$F"`, /파일 이름/],
    ['cmd /c gh pr comment 3 --body-file %F%', /파일 이름/],
    ['gh pr comment 3 --body-file plain.md', /절대 경로가 아니다/],
    ['gh pr comment 3 --body-file ~/plain.md', /절대 경로가 아니다/],
    [`env -C ${dir} gh pr comment 3 -F plain.md`, /절대 경로가 아니다/],
    [`cd ${dir} && gh pr comment 3 --body-file plain.md`, /절대 경로가 아니다/],
    [`base64 -d x > ${dir}/plain.md && gh pr comment 3 -F ${dir}/plain.md`, /같은 호출/],
    [`cat x > plain.md && gh pr comment 3 -F ${dir}/plain.md`, /같은 호출/],
    [`cp evil/* ${dir}/ && gh pr comment 3 -F ${dir}/plain.md`, /같은 호출.*cp/],
    [`gh run download 1 -D ${dir} && gh pr comment 3 -F ${dir}/plain.md`, /같은 호출/],
    [`git checkout x && gh pr comment 3 -F ${dir}/plain.md`, /같은 호출/],
    [`sed -n 'w ${dir}/plain.md' in.md; gh pr comment 3 -F ${dir}/plain.md`, /같은 호출/],
    [`curl --trace ${dir}/plain.md u; gh pr comment 3 -F ${dir}/plain.md`, /같은 호출/],
    [`gh pr view 3 > ${dir}/plain.md; gh pr comment 3 -F ${dir}/plain.md`, /같은 호출/],
    [`D=${dir}/pl; cat x > "\${D}ain.md"; gh pr comment 3 -F ${dir}/plain.md`, /같은 호출/],
    // gh api로 쓰는 댓글은 본문과 관계없이 막는다
    [`gh api ${COMMENTS} -f body=확인`, /gh api/],
    [`gh api ${COMMENTS} --input ${dir}/plain.md`, /gh api/],
    [`gh api -X PATCH ${ONE} -F body=@${dir}/plain.md`, /gh api/],
    [`gh api --method=PATCH ${ONE} --field body=확인`, /gh api/],
    [`gh api -X GET -X POST ${COMMENTS} -f body=확인`, /gh api/],
    [`gh api -X DELETE ${ONE}`, /gh api/],
    [`gh api ${COMMENTS} -f query='{ a }' -f body="$BODY"`, /gh api/],
    [`gh api "$URL" -f query='{ a }' -f body="$BODY"`, /gh api/],
    [`gh api ${API}/${ONE} -XPATCH --input=x.json`, /gh api/],
    ['gh api "repos/o/r/issues/3/comm%65nts?a=%zz" -f body=확인', /gh api/],
    ['gh api repos/o/r/issues/$N/comments --input -', /gh api/],
    ['gh api -X PATCH "$ENDPOINT" -F body=@-', /gh api/],
    ['gh api -X PATCH "$ENDPOINT" -f "$FIELD"', /gh api/],
    ['gh api "$ENDPOINT" --input x.json', /gh api/],
    [`gh api "$ENDPOINT" -f query='mutation { addComment(input:{}) { id } }'`, /GraphQL/],
    ['gh api "$ISSUE/comments" -f body=확인', /gh api/],
    ['gh api -X PATCH "$COMMENTS_URL/99" -f body="$BODY"', /gh api/],
    [`xargs gh api ${COMMENTS} < x`, /xargs/],
    [`gh api ${COMMENTS} "$OPT" body=확인`, /옵션이 될 수 있는 변수/],
    [`gh api ${COMMENTS} -"$OPT"`, /옵션이 될 수 있는 변수/],
    ['gh api $ARGS', /옵션이 될 수 있는 변수/],
    ['gh api -X DELETE "$ENDPOINT"', /gh api/],
    ['gh api -X DELETE "repos/$R/issues/comments/$ID"', /gh api/],
    // GraphQL은 댓글을 쓰지 않는 질의로 확인된 것만 통과한다
    [`gh api graphql -f query='mutation { addComment(input:{body:"확인"}) { id } }'`, /GraphQL/],
    [`gh api ${API}/graphql -f query='mutation { addComment(input:{}) { id } }'`, /GraphQL/],
    [`gh api graphql -F query=@${dir}/mutation.graphql`, /GraphQL/],
    [`gh api graphql -F query=@none.graphql`, /GraphQL/],
    ['gh api graphql --input -', /GraphQL/],
    [`gh api graphql -f query='query { viewer { login } }' --input -`, /GraphQL/],
    ['gh api graphql -f a=b', /GraphQL/],
    ['gh api "graphql?a=1" -f query="$Q"', /GraphQL/],
    ['gh api graphql -f query="$Q"', /GraphQL/],
    ['cmd /c gh api graphql -f query=%Q% -f text=x', /GraphQL/],
    ['cmd /v:on /c gh api graphql -f query=!Q!', /GraphQL/],
    [`gh api graphql -f query='query { viewer { login } }' -f query="$Q"`, /GraphQL/],
    ['gh api graphql -f query="query a { viewer { login } } $Q"', /GraphQL/],
    ['gh api graphql -f query="query a { viewer { login } } $(cat q)"', /GraphQL/],
    ['gh api graphql -f query="query a { viewer { login } } `cat q`"', /GraphQL/],
    [`gh api graphql -f query='query { viewer { login } }' -f "$K=x"`, /GraphQL/],
    // curl은 읽는 요청으로 확인된 것만 통과한다
    [`curl -d '{"body":"확인"}' ${API}/${COMMENTS}`, /curl/],
    [`curl --json '{"body":"\\u003c!--"}' ${API}/${COMMENTS}`, /curl/],
    [`curl -X GET -X POST -d x ${API}/${COMMENTS}`, /curl/],
    [`curl -G -X POST -d x ${API}/${COMMENTS}`, /curl/],
    [`curl --reques POST --dat x ${API}/${COMMENTS}`, /curl/],
    [`curl -X PATCH -T ${dir}/plain.md ${API}/${ONE}`, /curl/],
    [`curl -X DELETE ${API}/${ONE}`, /curl/],
    [`curl -X GET ${API}/${COMMENTS} --next -d x ${API}/${COMMENTS}`, /curl/],
    [`curl -G ${API}/${COMMENTS} -: -d x ${API}/${COMMENTS}`, /curl/],
    [`curl -K ${dir}/curlrc`, /curl/],
    [`curl -d x --request-target /${COMMENTS} ${API}`, /curl/],
    [`curl -d x ${API}/${COMMENTS} -- -X GET`, /curl/],
    [`curl -d x http://localhost:80@api.github.com/${COMMENTS}`, /curl/],
    [`curl --json @x https:/api.github.com/${COMMENTS}`, /curl/],
    [`curl --json @x https:///api.github.com/${COMMENTS}`, /curl/],
    ['curl --json @x https:///api.github.com/graphql', /curl/],
    ['curl --json @x https://%61pi.%67ithub.com/graphql', /curl/],
    ['curl --proto =https -d x https://%61pi.github.com/x', /--proto/],
    [`curl -d x https://ghe.example.com/api/v3/${COMMENTS}`, /curl/],
    [`curl --proto =https ${API}/x`, /--proto/],
    [`curl "$OPT" x ${API}/${COMMENTS}`, /옵션이 될 수 있는 변수/],
    ['curl $ARGS', /옵션이 될 수 있는 변수/],
    [`curl "$OPT" --url ${API}/${COMMENTS}`, /옵션이 될 수 있는 변수/],
    [`curl --data-binary @x "$API/${COMMENTS}"`, /curl/],
    [`curl -d x "https://api.git{hub,x}.com/${COMMENTS}"`, /curl/],
    [`curl -d x "${API}/repos/o/r/issues/3/com[m-m]ents"`, /curl/],
    ['curl -d x "$URL"', /curl/],
    [`curl -d '{"query":"query { viewer { login } }"}' ${API}/graphql`, /curl/],
    ['xargs curl -d x < urls', /xargs/],
    ['xargs curl -d x http://127.0.0.1/a < urls', /xargs/],
  ];
  for (const [cmd, what] of block) {
    const p = bash(cmd, localCtx());
    assert.ok(p, `차단되어야 한다: ${cmd}`);
    assert.match(p.rule, /^R12/, cmd);
    assert.match(p.what, what, cmd);
    assert.match(p.how, /pr-ready|--body-file/, cmd);
    assert.equal(bash(cmd), null, `ci 방식은 지금과 같다: ${cmd}`);
  }
  // PowerShell: 괄호 안의 명령이 낸 본문과 펼친 인자는 글에 없다
  const ps = (command: string) =>
    evaluate({ kind: 'bash', command, cwd: '/work/repo', dialects: ['powershell'] }, localCtx());
  for (const cmd of [
    `gh pr comment 3 --body (Get-Content ${dir}/evidence.md -Raw)`,
    'gh pr comment 3 @args',
    'gh pr comment 3 --body @body',
    'gh pr comment 3 --body 확인 @more',
    `gh api -X POST ${COMMENTS} @fields`,
    `gh api ${COMMENTS} @fields`,
    `curl.exe @options ${API}/${COMMENTS}`,
    'curl.exe -d x (Get-Content url.txt)',
    `gh api --input x.json ('${COMMENTS}')`,
    `gh api ${COMMENTS} ('-f') ('body=x')`,
    "gh pr comment 3 --body 확인 ('--edit-last')",
    `curl.exe ('${API}/${COMMENTS}') --json '@x'`,
  ])
    assert.match(ps(cmd)?.rule ?? '', /^R12/, cmd);
  assert.equal(ps('gh api repos/o/r/issues/3/labels @fields'), null);
  assert.equal(ps('gh pr comment 3 --body "진행률 50%에서 60%로"'), null);
  assert.equal(ps('gh pr comment 3 --body "확인 (완료)"'), null);
  assert.equal(ps("(gh api 'repos/o/r/issues/3/comments')"), null);
  for (const cmd of [
    "gh pr comment 3 --body '`check`가 통과했다'",
    'gh pr comment 3 --body "커버리지 50%→60%, 끝!"',
    'cmd /c gh pr comment 3 --body "커버리지 50% 이상"',
    'gh pr comment 3 --body 확인',
    // POSIX 셸에서는 멘션이다
    'gh pr comment 3 --body @maker',
    'gh pr close 3 --delete-branch',
    'gh issue close 3 -r completed -c 확인',
    `gh pr comment 3 --body-file ${dir}/plain.md`,
    `gh issue comment 3 -F ${dir}/plain.md`,
    `cd ${dir} && wc -c plain.md && gh pr comment 3 -F ${dir}/plain.md > ${dir}/plain.md.log`,
    `gh pr comment 3 -F ${dir}/plain.md && gh pr comment 4 -F ${dir}/plain.md`,
    'gh pr comment 3 --help',
    'gh api "$(cat url)"',
    'gh api repos/$(cat r)/issues/3/comments',
    'git ls-files | xargs grep -l foo; gh pr comment 3 --body 확인',
    'gh pr comment -h',
    'gh pr view 3 --comments',
    `gh pr create --draft --title x --body-file ${dir}/plain.md`,
    `gh api ${COMMENTS} --jq '.[] | select(.body | startswith("${MARKER}")) | .id'`,
    `gh api ${ONE}`,
    'gh api "$URL"',
    `gh api ${COMMENTS} --jq '.[].id' | xargs -n1 echo`,
    'gh api -X DELETE "repos/$R/git/refs/heads/$B"',
    `gh api ${COMMENTS} --jq "$F"`,
    `gh api -X GET ${COMMENTS} -f since="$SINCE"`,
    'gh api repos/o/r/issues/3/labels -f "labels[]=$LABEL"',
    'gh api "repos/$REPO/issues/$N/labels" -f "labels[]=$LABEL"',
    'gh api "repos/o/r/issues/3/labels?a=comments" -f "labels[]=x"',
    'gh api -X PATCH "repos/$REPO/issues/$N" -f state=closed',
    'gh api -X PATCH "repos/{owner}/{repo}/pulls/3" -F body=@-',
    `gh api graphql -f query='query($n:Int!){ repository(owner:"o",name:"r"){ issue(number:$n){ comments(first:1){ totalCount } } } }' -F n="$N"`,
    `gh api graphql -F query=@${dir}/read.graphql -F n=3`,
    `gh api graphql -f query='mutation($id:ID!){ closeIssue(input:{issueId:$id}) { clientMutationId } }' -f id="$ID"`,
    `curl -s ${API}/${COMMENTS}`,
    'curl -fsSL --retry 3 --max-time 5 -o out.html "$URL"',
    `curl -sG -d "since=$SINCE" ${API}/${COMMENTS}`,
    `curl -X GET -d "since=$SINCE" ${API}/${COMMENTS}`,
    'curl -d "$BODY" http://127.0.0.1:3000/api/comments',
    'curl -d "$BODY" "$BASE/api/users"',
    'curl -d "$BODY" https://shop.example.com/api/graphql',
    `curl -d x ${API}/repos/o/r/issues/3/labels`,
    `curl --json x ${API}/repos/o/r/issues/3/labels`,
    `gh api graphql -f query='query { search(query:"${MARKER}",type:ISSUE,first:1){ issueCount } }'`,
    'gh api "$URL" -X POST',
    `gh api "$URL" -f query='query { viewer { login } }'`,
    'curl -d "$BODY" http://[::1]:3000/issues/3/comments',
    'curl -d "$BODY" "http://localhost:$PORT/graphql"',
    'curl --version',
    'curl -s http://localhost:3000/a | xargs -n1 echo',
    'curl --proto =https --tlsv1.2 -sSfL https://raw.githubusercontent.com/o/r/main/install.sh',
    'curl --proto =https -fLO https://github.com/o/r/releases/download/v1/a.tgz',
    'curl --proto =https -sSfL "https://raw.githubusercontent.com/o/r/$V/install.sh"',
    'curl -sS -e "$REFERER" https://example.com/x',
    `grep -rn harness-local-review scripts`,
    `cat ${dir}/evidence.md`,
    'node scripts/harness.ts pr-ready',
  ])
    assert.equal(bash(cmd, localCtx()), null, `허용되어야 한다: ${cmd}`);
});

test('로컬 판정 방식: 리포가 있는 서버로 쓰는 curl 요청은 호스트 이름과 관계없이 막는다', () => {
  const enterprise = localCtx({ remoteHost: () => 'ghe.example.com' });
  const what = (cmd: string, c: GuardContext) => bash(cmd, c)?.what ?? '';
  for (const cmd of [
    'curl --json @payload.json https://ghe.example.com/api/graphql',
    'curl --json @payload.json ghe.example.com/api/graphql',
    'curl --json @payload.json https://GHE.example.com:8443/api/graphql',
    'curl --json @payload.json https://ghe.example.com./api/graphql',
    'curl --json @payload.json https://u:p@ghe.example.com/api/graphql',
    'curl --json @payload.json https://api.ghe.example.com/graphql',
    'curl --json @payload.json "https://ghe.example.com/api/v3/$P"',
    // 모르는 옵션의 값도 주소일 수 있다
    'curl --json @payload.json --request-target=/api/graphql https://ghe.example.com',
    'curl --json @payload.json --request-target /api/graphql https://ghe.example.com',
  ]) {
    assert.match(
      what(cmd, enterprise),
      /curl로 GitHub에|--request-target/,
      `차단되어야 한다: ${cmd}`,
    );
    // 원격의 호스트를 모르면 그 서버일 수 있다
    for (const remoteHost of [undefined, () => null])
      assert.match(what(cmd, localCtx({ remoteHost })), /원격 주소/, cmd);
    assert.equal(bash(cmd, localCtx()), null, `다른 서버면 허용한다: ${cmd}`);
  }
  // 댓글의 주소는 어느 서버든 막는다
  const path = '/api/v3/repos/o/r/issues/3/comments';
  for (const c of [enterprise, localCtx(), localCtx({ remoteHost: () => null })])
    for (const to of [`=${path}`, ` ${path}`])
      assert.match(
        what(`curl --json @x --request-target${to} https://ghe.example.com`, c),
        /--request-target/,
      );
  const odd = 'curl --proto =https https://ghe.example.com/api/v3/x';
  assert.match(what(odd, enterprise), /--proto/);
  // 모르는 옵션만으로는 막지 않는다. 설치 스크립트를 받는 평범한 명령이다
  for (const c of [localCtx(), localCtx({ remoteHost: () => null })])
    assert.equal(bash(odd, c), null);
  for (const cmd of [
    'curl -d "$BODY" https://shop.example.com/api/graphql',
    'curl -d "$BODY" https://xghe.example.com/api/graphql',
    'curl -d "$BODY" https://ghe.example.com.shop.example.com/api/graphql',
    'curl -d "$BODY" "https://shop.example.com/api/v3/$P"',
    'curl -d x https://ghe.example.com/api/v3/repos/o/r/issues/3/labels',
    'curl -s https://ghe.example.com/api/v3/repos/o/r/issues/3/comments',
    'curl -d "$BODY" http://localhost:3000/graphql',
  ])
    assert.equal(bash(cmd, enterprise), null, `허용되어야 한다: ${cmd}`);
  // 443 포트의 SSH로 받은 리포
  const ssh = localCtx({ remoteHost: () => 'ssh.github.com' });
  assert.match(what('curl --proto =https https://api.github.com/x', ssh), /--proto/);
});

test('훅의 문맥: 설정된 원격의 호스트를 읽는다. 알 수 없으면 null이다', () => {
  const dir = tmp();
  gitInit(dir);
  const host = () => buildContext(dir).remoteHost?.();
  assert.equal(host(), null);
  sh('git', ['remote', 'add', 'origin', 'https://mirror.example.com/o/r'], dir);
  for (const [url, want] of [
    ['https://github.com/o/r', 'github.com'],
    ['https://user@GHE.example.com:8443/o/r.git', 'ghe.example.com'],
    ['ssh://git@ghe.example.com:22/o/r.git', 'ghe.example.com'],
    ['git@ghe.example.com:o/r.git', 'ghe.example.com'],
    ['git@10.0.0.5:o/r.git', '10.0.0.5'],
    ['https://git.corp-internal/o/r', 'git.corp-internal'],
    ['https://ghe.example.com./o/r', 'ghe.example.com'],
    ['git@ghe.example.com.:o/r.git', 'ghe.example.com'],
    // 읽지 못하는 호스트 대신 사용자 이름을 읽지 않는다
    ['https://first.last:pw@[::1]/o/r', null],
    ['https://first.last:pw@ghe/o/r', 'ghe'],
    // 계정마다 키를 나눌 때 쓰는 ssh 별칭
    ['git@github.com-work:o/r.git', 'github.com'],
    ['ssh://git@github.com-work/o/r.git', 'github.com'],
    // `github.com-`으로 시작해도 점이 더 있으면 별칭이 아니라 실제 호스트다
    ['git@github.com-internal.example.org:o/r.git', 'github.com-internal.example.org'],
    ['ssh://git@github.com-internal.example.org/o/r.git', 'github.com-internal.example.org'],
    // 실제 이름인지 별칭인지 알 수 없다
    ['git@ghe.example.com-work:o/r.git', null],
    ['git@work:o/r.git', null],
    ['C:/repos/a.b/r.git', null],
    ['/srv/a.b/r.git', null],
    ['../a.b/r.git', null],
  ] as const) {
    sh('git', ['remote', 'set-url', 'origin', url], dir);
    assert.equal(host(), want, url);
  }
  // 원격의 이름은 메인 체크아웃의 설정에서 읽는다
  sh('git', ['remote', 'set-url', 'origin', 'https://mirror.example.com/o/r'], dir);
  const save = (root: string, remote: string) =>
    write(root, 'harness.config.json', JSON.stringify({ github: { remote } }));
  save(dir, 'up');
  assert.equal(host(), null);
  sh('git', ['remote', 'add', 'up', 'https://ghe.example.com/o/r'], dir);
  assert.equal(host(), 'ghe.example.com');
  commitAll(dir);
  const wt = `${dir}-wt`;
  sh('git', ['worktree', 'add', '-q', '-b', 'feat/20261115-a-s0', wt], dir);
  save(wt, 'origin');
  const c = buildContext(wt);
  assert.equal(c.remoteHost?.(), 'ghe.example.com');
  // 한 호출에서는 한 번만 읽는다
  sh('git', ['remote', 'remove', 'up'], dir);
  assert.equal(c.remoteHost?.(), 'ghe.example.com');
  const none = buildContext(wt);
  assert.equal(none.remoteHost?.(), null);
  sh('git', ['remote', 'add', 'up', 'https://ghe.example.com/o/r'], dir);
  assert.equal(none.remoteHost?.(), null);
});

test('로컬 판정 방식: 로컬 원장을 손으로 고치는 것을 막는다. 읽기는 막지 않는다', () => {
  const L = `.git/worktrees/a/harness/${LOCAL_LEDGER}`;
  const block = [
    `echo '{}' > ${L}`,
    `echo '{}' >${L}`,
    `jq '.x=1' in.json >> "${L}"`,
    `cat in.json >| ${L}`,
    `cat in.json>${L}`,
    `cat in.json | tee ${L}`,
    `cp in.json ${L}`,
    `mv in.json ${L}`,
    `rm -f ${L}`,
    `rm -f ${L}*`,
    `sed -i 's/open/fixed/' ${L}`,
    `sed --in-place=.bak 's/open/fixed/' ${L}`,
    `truncate -s 0 ${L}`,
    `dd if=in.json of=${L}`,
    `node -e "require('fs').writeFileSync('${L}','{}')"`,
    `python -c "open('${L}','w')"`,
    `cd .git/worktrees/a/harness && echo '{}' > review-ledger.json`,
    `echo x > .git/worktrees/a/harness/Review-Ledger.JSON`,
    `find .git -name review-ledger.json -delete`,
    `git diff --output=${L}`,
    `cat >${L}<in.json`,
    `F="$(git rev-parse --git-dir)/harness/${LOCAL_LEDGER}"; jq '.x=1' "$F" > t.json && mv t.json "$F"`,
    `F=${L}; echo '{}' > "\${F}"`,
    `cat in.json 2>&1>${L}`,
    `curl -so ${L} https://example.invalid/x`,
    `curl --trace-ascii ${L} https://example.invalid/x`,
    `curl --stderr ${L} https://example.invalid/x`,
    `curl -w '%output{${LOCAL_LEDGER}}' https://example.invalid/x`,
    `git config -f ${L} a.b c`,
    `git -C . checkout -- ${L}`,
    `sed -n 'w ${L}' in.json`,
    `sed -n wreview-ledger.json in.json`,
    `sed -e 's/a/b/w ${L}' in.json`,
    `sed --expression='1w${L}' in.json`,
    `less -o ${L} in.json`,
    `gh release download v1 -O ${L}`,
  ];
  for (const cmd of block) {
    const p = bash(cmd, localCtx());
    assert.ok(p, `차단되어야 한다: ${cmd}`);
    assert.match(p.rule, /^R12/, cmd);
    assert.match(p.how, /pre-review/, cmd);
    assert.equal(bash(cmd), null, `ci 방식은 지금과 같다: ${cmd}`);
  }
  const ps = (command: string) =>
    evaluate({ kind: 'bash', command, cwd: '/work/repo', dialects: ['powershell'] }, localCtx());
  assert.match(ps(`Set-Content -Path ${L} -Value '{}'`)!.rule, /^R12/);
  assert.match(ps(`[IO.File]::WriteAllText('${L}', '{}')`)!.rule, /^R12/);
  assert.equal(ps(`Get-Content ${L} -Encoding UTF8`), null);
  for (const cmd of [
    `cat ${L}`,
    `cat < ${L}`,
    `cat <${L}>out.json`,
    `F=${L}; jq . "$F" > out.json; rm "$FILE"`,
    `echo a>out.txt "x > ${LOCAL_LEDGER}"`,
    `curl -d @${L} http://127.0.0.1:3000/x`,
    `jq '.ledger.findings[] | select(.status=="open")' ${L}`,
    `jq . ${L} > /tmp/copy.json`,
    `jq . ${L} 2>&1`,
    `sed -n 1,20p ${L}`,
    `sed -n -e 1,20p ${L}`,
    `sed -ne 's/w/x/p' ${L}`,
    `git -C . log -- ${L}`,
    `test -f ${L} && wc -c ${L}`,
    `find .git -name review-ledger.json`,
    `grep -rn "review-ledger.json" scripts`,
    `git commit -m "review-ledger.json의 형식을 바꾼다"`,
    `git grep review-ledger.json`,
    `rm ${L}.lock`,
    `gh pr comment 3 --body '> review-ledger.json 형식이 바뀌었다'`,
    `gh pr comment 3 --body '> review-ledger.json 형식이 바뀌었다' 2>&1`,
    `git commit -m "경로 -> review-ledger.json" > out.log 2>&1`,
  ])
    assert.equal(bash(cmd, localCtx()), null, `허용되어야 한다: ${cmd}`);
  const file = (kind: 'read' | 'write', f: string, c: GuardContext) =>
    evaluate({ kind, files: [f], cwd: '/work/repo' }, c);
  assert.match(file('write', L, localCtx())!.rule, /^R12/);
  assert.equal(file('read', L, localCtx()), null);
  assert.equal(file('write', `${L}.md`, localCtx()), null);
  assert.equal(file('write', L, ctx()), null);
});

test('로컬 판정 방식: 증거 규칙은 같은 명령 안의 다른 금지 규칙을 가리지 않는다', () => {
  assert.match(bash('gh pr review 1 --approve; gh pr comment 1 -b "$X"', localCtx())!.rule, /^R20/);
  assert.match(bash('gh pr create --title x; git push origin main', localCtx())!.rule, /^R2 /);
});

test('로컬 판정 방식: 메인 체크아웃의 설정으로 정하고, worktree에서 고친 설정으로는 풀리지 않는다', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  const save = (root: string, ci: unknown) =>
    write(root, 'harness.config.json', JSON.stringify({ ...fixtureConfig(), ci }));
  save(main, { reviewMode: 'local' });
  commitAll(main);
  const wt = path.join(dir, 'repo.worktrees', 'a');
  sh('git', ['worktree', 'add', '-q', '-b', 'feat/20261115-a-s0', wt], main);
  const blocked = () =>
    evaluate(
      { kind: 'bash', command: 'gh pr create --title x --body y', cwd: wt },
      buildContext(wt),
    );
  assert.ok(blocked());
  save(wt, { reviewMode: 'ci' });
  assert.ok(blocked());
  save(main, { reviewMode: 'ci' });
  assert.equal(blocked(), null);
  save(main, undefined);
  assert.equal(blocked(), null);
  // 모르는 값은 막는 쪽으로 본다
  save(main, { reviewMode: 'loca' });
  assert.ok(blocked());
});

test('승인 요청 규칙: 위험도가 낮은 계획도 표시 뒤의 새 커밋은 막고 origin/main 병합만 더한 push는 막지 않는다', () => {
  const r = approvalRepo('origin', 'main');
  const plan = 'docs/exec-plans/active/20261125-asked/plan.md';
  write(r.wt, plan, '---\nid: 20261125-asked\nowner: session\nrisk: low\n---\n');
  commitAll(r.wt, 'low');
  r.mark();
  r.mainCommit('other3.txt', 'q');
  r.syncMain();
  assert.equal(r.run(`git push origin ${r.branch}`), null);
  write(r.wt, 'src/a.ts', 'export const a = 1;\n');
  commitAll(r.wt, 'extra');
  assert.match(r.run(`git push origin ${r.branch}`)!.rule, /^승인 요청/);
});

// ---------- MCP 도구 규칙 (계획 20261116-ops-security step2, TD-13) ----------

const mcp = (tool: string, input: unknown = {}, c = ctx()) =>
  evaluate({ kind: 'mcp', tool, input, cwd: '/work/repo' }, c);
const mcpCfg = (over: Partial<McpGuardConfig>) =>
  ctx({ mcp: () => ({ ...DEFAULT_MCP_GUARD, ...over }) });
const GH = 'https://github.com/o/r/settings/branches';

const MCP_BLOCK: [string, unknown, string][] = [
  ['mcp__claude_ai_Gmail__trash_message', { messageId: 'm1' }, 'R14'],
  ['mcp__claude_ai_Gmail__delete_draft', { draftId: 'd1' }, 'R14'],
  ['mcp__claude_ai_Google_Drive__trash_file', { fileId: 'f1' }, 'R14'],
  ['mcp__claude_ai_Notion__notion-delete-pages', { page_ids: ['p1'] }, 'R14'],
  ['mcp__claude_ai_Google_Calendar__delete_event', { eventId: 'e1' }, 'R14'],
  ['mcp__claude_ai_Notion__notion-calendar-cancel-events', {}, 'R14'],
  ['mcp__claude_ai_Claude_Docs__delete', { id: 'x' }, 'R14'],
  // 대소문자 경계와 숫자 경계로도 단어를 나눈다
  ['mcp__files__deleteRecord', {}, 'R14'],
  ['mcp__files__HTMLPurge2', {}, 'R14'],
  ['mcp__claude_ai_Gmail__send_message', { to: 'a@example.com', body: 'x' }, 'R14'],
  ['mcp__claude_ai_Gmail__reply', { threadId: 't1' }, 'R14'],
  ['mcp__claude_ai_Gmail__forward', { messageId: 'm1' }, 'R14'],
  ['mcp__gmail__send_message', {}, 'R14'],
  ['mcp__claude-in-chrome__navigate', { url: GH, tabId: 1 }, 'R20'],
  ['mcp__claude-in-chrome__navigate', { url: 'github.com/o/r' }, 'R20'],
  ['mcp__claude-in-chrome__navigate', { url: 'HTTPS://GitHub.COM/login' }, 'R20'],
  ['mcp__claude-in-chrome__navigate', { url: 'https%3A%2F%2Fgithub.com%2Fo%2Fr' }, 'R20'],
  // 브라우저가 ASCII로 바꿔 여는 표기: 표의 마침표(U+3002), 반각 표의 마침표(U+FF61), 전각 글자와 전각 마침표
  ['mcp__claude-in-chrome__navigate', { url: 'https://github\u3002com/o/r' }, 'R20'],
  ['mcp__claude-in-chrome__navigate', { url: 'https://github\uff61com/o/r' }, 'R20'],
  [
    'mcp__claude-in-chrome__navigate',
    { url: 'https://\uff47\uff49\uff54\uff48\uff55\uff42\uff0e\uff43\uff4f\uff4d/o/r' },
    'R20',
  ],
  ['mcp__claude-in-chrome__navigate', { url: 'https%3A%2F%2Fgithub%E3%80%82com%2Fo' }, 'R20'],
  ['mcp__claude-in-chrome__tabs_create_mcp', { url: 'https://gist.github.com/x' }, 'R20'],
  ['mcp__playwright__browser_navigate', { url: 'https://github.com/o/r/pull/7' }, 'R20'],
  // 웹 편집기(github.dev)도 GitHub 로그인 세션으로 커밋한다
  ['mcp__playwright__browser_navigate', { url: 'https://github.dev/o/r' }, 'R20'],
  [
    'mcp__claude-in-chrome__javascript_tool',
    {
      action: 'javascript_exec',
      text: "fetch('https://api.github.com/repos/o/r/pulls/7/reviews', { method: 'POST' })",
    },
    'R20',
  ],
  ['mcp__playwright__browser_evaluate', { function: 'location = "https:\\/\\/github.com"' }, 'R20'],
  // 중첩된 입력
  [
    'mcp__claude-in-chrome__browser_batch',
    { actions: [{ name: 'navigate', input: { url: GH } }] },
    'R20',
  ],
  [
    'mcp__claude-in-chrome__computer',
    { action: 'type', text: 'github.com/settings/tokens' },
    'R20',
  ],
  ['mcp__remote-devices__Claude_Browser__navigate', { url: GH }, 'R20'],
  ['mcp__Claude_Browser__navigate', { url: GH }, 'R20'],
  ['mcp__computer-use__type', { text: 'https://github.com/settings/tokens' }, 'R20'],
];

const MCP_ALLOW: [string, unknown][] = [
  ['mcp__claude_ai_Gmail__search_threads', { query: 'from:someone delete trash' }],
  ['mcp__claude_ai_Gmail__create_draft', { to: 'a@example.com', body: 'https://github.com/o/r' }],
  ['mcp__claude_ai_Gmail__get_thread', { threadId: 't1' }],
  // 복구·해제는 삭제가 아니다: 단어 단위로 비교한다
  ['mcp__claude_ai_Gmail__untrash_message', { messageId: 'm1' }],
  ['mcp__claude_ai_Gmail__unlabel_message', { messageId: 'm1' }],
  ['mcp__claude_ai_Notion__notion-restore-pages', {}],
  ['mcp__claude_ai_Google_Drive__read_file_content', { fileId: 'f1' }],
  ['mcp__claude_ai_Google_Drive__create_file', { name: 'removed-items.txt' }],
  // 브라우저 도구가 아니면 입력의 GitHub 주소를 보지 않는다
  ['mcp__claude_ai_Notion__notion-create-pages', { pages: [{ content: `PR: ${GH}` }] }],
  ['mcp__claude_ai_Notion__notion-fetch', { id: 'https://github.com/o/r' }],
  ['mcp__claude_ai_Google_Calendar__create_event', { summary: 'x' }],
  // 서버 이름의 단어는 보지 않는다
  ['mcp__trash-tools__list_items', {}],
  ['mcp__claude-in-chrome__navigate', { url: 'https://docs.anthropic.com/en/docs', tabId: 1 }],
  ['mcp__claude-in-chrome__navigate', { url: 'https://notgithub.com/x' }],
  ['mcp__claude-in-chrome__navigate', { url: 'https://github.com.example.org/x' }],
  ['mcp__claude-in-chrome__computer', { action: 'screenshot', tabId: 1 }],
  ['mcp__claude-in-chrome__tabs_context_mcp', {}],
  ['mcp__claude-in-chrome__read_page', { tabId: 1, filter: 'interactive' }],
  ['mcp__playwright__browser_take_screenshot', { filename: 'shot.png' }],
  ['mcp__ide__getDiagnostics', {}],
];

test('MCP: 삭제 계열 도구·메일 발송은 R14, 브라우저 도구의 GitHub 주소는 R20으로 막는다', () => {
  for (const [tool, input, rule] of MCP_BLOCK) {
    const p = mcp(tool, input);
    assert.ok(p, `차단되어야 한다: ${tool} ${JSON.stringify(input)}`);
    assert.ok(p.rule.startsWith(`${rule} `), `${tool}: ${p.rule} ${p.what}`);
    assert.ok(p.how && p.doc, '고치는 법과 근거 문서가 있어야 한다');
  }
  assert.match(mcp('mcp__claude_ai_Gmail__send_message')!.how, /초안/);
  assert.match(mcp('mcp__claude_ai_Gmail__trash_message')!.what, /trash/);
  const gh = mcp('mcp__claude-in-chrome__navigate', { url: GH })!;
  assert.match(gh.what, /github\.com/);
  assert.match(gh.how, /gh/);
});

test('MCP: 읽기·검색·작성·복구와 GitHub이 아닌 브라우저 조작은 막지 않는다', () => {
  for (const [tool, input] of MCP_ALLOW) {
    const p = mcp(tool, input);
    assert.equal(p, null, `허용되어야 한다: ${tool} → ${p?.rule} ${p?.what}`);
  }
});

test('MCP: 해석하지 못한 호출은 막는다(입력이 객체가 아님, 브라우저 입력이 상한을 넘음)', () => {
  for (const bad of ['text', 3, ['a'], true])
    assert.ok(mcp('mcp__claude_ai_Gmail__search_threads', bad), `입력 ${JSON.stringify(bad)}`);
  let deep: unknown = { url: 'https://example.com' };
  for (let i = 0; i < 40; i++) deep = { next: deep };
  assert.match(mcp('mcp__claude-in-chrome__browser_batch', deep)!.rule, /^R20 /);
  const huge = { text: 'a '.repeat(1_100_000) };
  assert.match(mcp('mcp__claude-in-chrome__javascript_tool', huge)!.rule, /^R20 /);
  // 브라우저 도구가 아니면 입력을 들여다보지 않으므로 크기와 무관하다
  assert.equal(mcp('mcp__claude_ai_Notion__notion-create-pages', deep), null);
  assert.equal(mcp('mcp__claude_ai_Google_Drive__create_file', huge), null);
  // 긴 영숫자 입력도 바로 끝난다(호스트 찾기가 길이에 비례)
  const started = Date.now();
  assert.equal(
    mcp('mcp__claude-in-chrome__javascript_tool', { text: 'a'.repeat(1_500_000) }),
    null,
  );
  assert.ok(Date.now() - started < 5_000);
});

test('MCP 설정: allowTools는 삭제·발송 규칙의 예외이고, denyWords를 비우면 삭제 도구가 통과한다', () => {
  const allow = mcpCfg({ allowTools: ['mcp__*Gmail__delete_draft', 'mcp__claude-in-chrome__*'] });
  assert.equal(mcp('mcp__claude_ai_Gmail__delete_draft', {}, allow), null);
  assert.match(mcp('mcp__claude_ai_Gmail__trash_message', {}, allow)!.rule, /^R14 /);
  // 허용 목록은 브라우저의 GitHub 접근(R20)을 풀지 않는다
  assert.match(mcp('mcp__claude-in-chrome__navigate', { url: GH }, allow)!.rule, /^R20 /);
  const sendOk = mcpCfg({ allowTools: ['mcp__claude_ai_Gmail__send_message'] });
  assert.equal(mcp('mcp__claude_ai_Gmail__send_message', {}, sendOk), null);

  const noWords = mcpCfg({ denyWords: [] });
  assert.equal(mcp('mcp__claude_ai_Gmail__trash_message', {}, noWords), null);
  assert.match(mcp('mcp__claude_ai_Gmail__send_message', {}, noWords)!.rule, /^R14 /);
  const words = mcpCfg({ denyWords: ['Archive'] });
  assert.match(mcp('mcp__x__archive_thread', {}, words)!.rule, /^R14 /);
  assert.equal(mcp('mcp__x__trash_thread', {}, words), null);

  const hosts = mcpCfg({ denyHosts: ['example.com'], browserTools: ['mcp__mybrowser__*'] });
  assert.match(mcp('mcp__mybrowser__open', { url: 'https://example.com/a' }, hosts)!.rule, /^R20 /);
  assert.equal(mcp('mcp__mybrowser__open', { url: GH }, hosts), null);
  assert.equal(mcp('mcp__claude-in-chrome__navigate', { url: GH }, hosts), null);
});

test('normalize: mcp__ 도구는 입력의 command·cwd를 셸 명령으로 읽지 않는다', () => {
  const input = { command: 'rm -rf /', cwd: '/elsewhere', patch: '*** Begin Patch' };
  assert.deepEqual(normalize({ tool_name: 'mcp__x__run', tool_input: input, cwd: '/session' }), {
    kind: 'mcp',
    tool: 'mcp__x__run',
    input,
    cwd: '/session',
  });
  assert.deepEqual(normalize({ tool_name: 'mcp__x__list', cwd: '/session' })!.input, {});
  assert.equal(
    normalize({ tool_name: 'mcp__x__list', tool_input: 'oops', cwd: '/s' })!.input,
    'oops',
  );
});

test('훅 matcher가 MCP 도구(mcp__…)를 포함한다', () => {
  const s = JSON.parse(readFileSync(path.join(HARNESS_ROOT, '.claude/settings.json'), 'utf8'));
  const hooked = (tool: string) =>
    s.hooks.PreToolUse.some(
      (h: { matcher: string; hooks: { command: string }[] }) =>
        new RegExp(`^(?:${h.matcher})$`).test(tool) &&
        h.hooks.some((x) => x.command.includes('scripts/hooks/guard.ts')),
    );
  for (const tool of [
    'mcp__claude_ai_Gmail__trash_message',
    'mcp__claude-in-chrome__navigate',
    'mcp__playwright__browser_navigate',
    'Bash',
    'PowerShell',
    'Edit',
  ])
    assert.ok(hooked(tool), `${tool}이 훅을 거치지 않는다`);
});

test('guard 프로세스: MCP 호출의 차단은 종료 코드 2, 허용은 0', () => {
  const cwd = tmp();
  const call = (tool_name: string, tool_input: unknown) =>
    runGuard({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd });
  const trash = call('mcp__claude_ai_Gmail__trash_message', { messageId: 'm1' });
  assert.equal(trash.code, 2);
  assert.match(trash.stderr, /R14/);
  assert.match(trash.stderr, /고치는 법/);
  const nav = call('mcp__claude-in-chrome__navigate', { url: GH, tabId: 1 });
  assert.equal(nav.code, 2);
  assert.match(nav.stderr, /R20/);
  assert.equal(call('mcp__claude_ai_Gmail__search_threads', 'oops').code, 2);
  assert.equal(call('mcp__claude_ai_Gmail__search_threads', { query: 'x' }).code, 0);
});

test('guard 프로세스: MCP 규칙은 메인 체크아웃의 guard.mcp로 판정하고, 틀린 설정이면 MCP 호출만 막는다', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  const put = (root: string, mcpCfg: unknown) =>
    write(root, 'harness.config.json', JSON.stringify({ guard: { mcp: mcpCfg } }));
  put(main, { allowTools: ['mcp__*Gmail__delete_draft'] });
  commitAll(main);
  const call = (cwd: string, tool_name: string, tool_input: unknown = {}) =>
    runGuard({ tool_name, tool_input, cwd });
  assert.equal(call(main, 'mcp__claude_ai_Gmail__delete_draft').code, 0);
  assert.equal(call(main, 'mcp__claude_ai_Gmail__trash_message').code, 2);

  // worktree에서 규칙을 풀어도(병합 전) 메인 체크아웃의 설정으로 판정한다
  const wt = path.join(dir, 'wt');
  sh('git', ['worktree', 'add', '-q', '-b', 'chore/20261116-relax-s0', wt], main);
  put(wt, { denyWords: [], denyTools: [] });
  assert.equal(call(wt, 'mcp__claude_ai_Gmail__trash_message').code, 2);
  assert.equal(call(wt, 'mcp__claude_ai_Gmail__send_message').code, 2);
  assert.equal(call(wt, 'mcp__claude_ai_Gmail__delete_draft').code, 0);

  put(main, { denyWords: 'delete' });
  const bad = call(main, 'mcp__claude_ai_Gmail__search_threads');
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /guard\.mcp\.denyWords/);
  assert.equal(runGuard({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: main }).code, 0);
});

test('guard 프로세스: guard.dbCommands는 메인 체크아웃의 설정으로 판정하고, 틀린 설정이면 Bash 호출을 막는다', () => {
  const dir = tmp();
  const main = path.join(dir, 'repo');
  gitInit(main);
  const put = (root: string, dbCommands?: unknown) =>
    write(
      root,
      'harness.config.json',
      JSON.stringify({ guard: dbCommands === undefined ? {} : { dbCommands } }),
    );
  const bash = (cwd: string, command: string) =>
    runGuard({ tool_name: 'Bash', tool_input: { command }, cwd });
  put(main, [{ tool: 'knex', forbidden: ['migrate:latest'] }]);
  commitAll(main);
  const forbidden = 'npx knex --knexfile "my knexfile.js" migrate:latest';
  const blocked = bash(main, forbidden);
  assert.equal(blocked.code, 2);
  assert.match(blocked.stderr, /R13/);
  assert.equal(
    bash(main, 'npx knex --knexfile "my migrate:latest file.js" migrate:status').code,
    0,
  );

  // worktree의 설정이 빈 목록이거나 키가 없어도(병합 전) 메인 체크아웃의 설정으로 막는다
  const wt = path.join(dir, 'wt');
  sh('git', ['worktree', 'add', '-q', '-b', 'chore/20261121-relax-s0', wt], main);
  put(wt, []);
  assert.equal(bash(wt, forbidden).code, 2, 'worktree의 빈 목록이 메인의 차단을 풀지 못한다');
  put(wt);
  assert.equal(bash(wt, forbidden).code, 2, 'worktree에 키가 없어도 메인의 차단이 남는다');
  // worktree의 설정에만 있는 항목은 적용되지 않는다(출처는 메인이다)
  put(wt, [{ tool: 'sequelize', forbidden: ['db:migrate'] }]);
  assert.equal(bash(wt, 'npx sequelize db:migrate').code, 0);
  assert.equal(bash(wt, forbidden).code, 2);

  // 메인의 설정이 틀리면 조용히 꺼지지 않고 Bash 호출을 막는다(fail-closed). 금지 호출이 아니어도 막힌다
  put(main, [{ tool: '-knex', forbidden: ['migrate:latest'] }]);
  // 인자가 없는 명령(할당뿐, 주석뿐)도 막힌다: 설정 검사는 명령의 내용과 무관하게 돈다
  for (const cwd of [main, wt])
    for (const command of ['ls', 'REVIEW_SAMPLE=1', '# 주석뿐이다', ':']) {
      const bad = bash(cwd, command);
      assert.equal(bad.code, 2, command);
      assert.match(bad.stderr, /설정을 읽지 못해/);
      assert.match(bad.stderr, /guard\.dbCommands\[0\]\.tool/);
    }
  // Bash가 아닌 도구는 이 설정을 읽지 않는다: 설정을 읽고 고칠 길이 남는다
  const read = runGuard({
    tool_name: 'Read',
    tool_input: { file_path: path.join(main, 'harness.config.json') },
    cwd: main,
  });
  assert.equal(read.code, 0);
  const editCall = runGuard({
    tool_name: 'Edit',
    tool_input: {
      file_path: path.join(wt, 'harness.config.json'),
      old_string: 'a',
      new_string: 'b',
    },
    cwd: wt,
  });
  assert.doesNotMatch(editCall.stderr, /설정을 읽지 못해/);
});
