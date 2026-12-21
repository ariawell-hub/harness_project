// Codex 판정 job의 인증 도구(scripts/ci/codex-auth.ts, 13.3절). 가짜 값만 쓴다.
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  JUDGE_PROFILE,
  diffAuth,
  restoreAuth,
  sealAuth,
  snapshotAuth,
  codexJudgeOverrides,
  writeCodexConfig,
} from '../ci/codex-auth.ts';
import { tmp } from './helpers.ts';

// 실제 토큰 형식의 리터럴은 시크릿 스캔에 걸리므로 조각을 런타임에 이어 붙인다
const fake = (name: string) => [name, 'FAKEFAKE', 'fakefake', '0123456789'].join('-');
const AUTH = {
  OPENAI_API_KEY: null,
  auth_mode: 'chatgpt',
  last_refresh: '2026-11-01T00:00:00Z',
  tokens: { access_token: fake('acc'), refresh_token: fake('ref'), account_id: 'acct-1' },
};
const raw = (o: unknown = AUTH) => JSON.stringify(o, null, 2);

test('restoreAuth: auth.json을 0600으로, 폴더를 0700으로 쓰고 값 없이 필드 이름과 해시 앞 8자만 돌려준다', () => {
  const home = path.join(tmp('codex-auth-'), 'codex-home');
  const r = restoreAuth(raw(), home);
  const f = path.join(home, 'auth.json');
  // Windows에는 POSIX 권한 비트가 없다(chmod는 읽기 전용 표시만 바꾼다). 이 도구는 Linux 러너에서만 돈다(Issue #99)
  if (process.platform !== 'win32') {
    assert.equal(statSync(f).mode & 0o777, 0o600);
    assert.equal(statSync(home).mode & 0o777, 0o700);
  }
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), AUTH);
  assert.match(r.sha8, /^[0-9a-f]{8}$/);
  assert.deepEqual(r.fields, [
    'OPENAI_API_KEY',
    'auth_mode',
    'last_refresh',
    'tokens.access_token',
    'tokens.account_id',
    'tokens.refresh_token',
  ]);
  assert.equal(r.apiKey, false);
  assert.ok(!JSON.stringify(r).includes('FAKEFAKE'));
});

test('restoreAuth: JSON이 아니거나 tokens가 없으면 거부하고 오류에 값을 넣지 않는다', () => {
  const home = tmp('codex-auth-');
  assert.throws(() => restoreAuth('', home), /비어 있다/);
  assert.throws(
    () => restoreAuth(`{"k":"${fake('x')}"`, home),
    (e: Error) => {
      assert.ok(!e.message.includes('FAKEFAKE'));
      return /JSON이 아니다/.test(e.message);
    },
  );
  assert.throws(() => restoreAuth('{"OPENAI_API_KEY":"x"}', home), /tokens가 없다/);
});

test('snapshotAuth·diffAuth: 바뀐 필드 이름만 알려 준다', () => {
  const home = tmp('codex-auth-');
  restoreAuth(raw(), home);
  const f = path.join(home, 'auth.json');
  const snap = snapshotAuth(f);
  assert.ok(!JSON.stringify(snap).includes('FAKEFAKE'));
  assert.deepEqual(diffAuth(snap, f).fieldsChanged, []);
  assert.equal(diffAuth(snap, f).changed, false);
  const next = {
    ...AUTH,
    last_refresh: '2026-11-15T00:00:00Z',
    tokens: { ...AUTH.tokens, access_token: fake('new') },
  };
  writeFileSync(f, JSON.stringify(next));
  const d = diffAuth(snap, f);
  assert.equal(d.changed, true);
  assert.deepEqual(d.fieldsChanged, ['last_refresh', 'tokens.access_token']);
  assert.ok(!JSON.stringify(d).includes('FAKEFAKE'));
});

test('writeCodexConfig: 권한 프로필(읽기 거부 목록), 기능 끄기, 프로젝트 불신, 최소 셸 환경', () => {
  const root = tmp('codex-auth-');
  const home = path.join(root, 'temp/codex-home');
  restoreAuth(raw(), home);
  const prDir = path.join(root, 'work/pr');
  const deny = [
    path.join(root, 'temp'),
    path.join(root, 'work/base'),
    path.join(root, 'home/.codex'),
  ];
  writeCodexConfig({ home, prDir, denyDirs: deny });
  const t = readFileSync(path.join(home, 'config.toml'), 'utf8');
  assert.match(t, /^approval_policy = "never"$/m);
  assert.match(t, new RegExp(`^default_permissions = "${JUDGE_PROFILE}"$`, 'm'));
  assert.match(t, /^web_search = "disabled"$/m);
  assert.match(t, /^project_doc_max_bytes = 0$/m);
  assert.match(t, /^cli_auth_credentials_store = "file"$/m);
  for (const f of ['hooks', 'plugins', 'multi_agent', 'shell_snapshot', 'apps', 'memories'])
    assert.match(t, new RegExp(`^${f} = false$`, 'm'), f);
  assert.match(t, /\[skills\.bundled\]\nenabled = false/);
  assert.match(
    t,
    /\[shell_environment_policy\]\ninherit = "core"\nignore_default_excludes = false/,
  );
  assert.ok(
    t.includes(
      `[permissions.${JUDGE_PROFILE}.filesystem]\n":minimal" = "read"\n${JSON.stringify(prDir)} = "read"`,
    ),
  );
  for (const d of deny) assert.ok(t.includes(`${JSON.stringify(d)} = "deny"`), d);
  assert.ok(t.includes(`[projects.${JSON.stringify(prDir)}]\ntrust_level = "untrusted"`));
  // 내장 read-only 샌드박스는 쓰지 않는다
  assert.doesNotMatch(t, /sandbox_mode|read-only|danger/);
});

test('writeCodexConfig: 거부 폴더가 pr/의 조상이거나 pr/ 자신이면 거절한다. pr/ 아래는 된다', () => {
  const root = tmp('codex-auth-');
  const home = path.join(root, 'temp/codex-home');
  restoreAuth(raw(), home);
  const prDir = path.join(root, 'work/pr');
  for (const bad of [root, path.join(root, 'work'), prDir, `${prDir}/`, path.join(prDir, '..')])
    assert.throws(() => writeCodexConfig({ home, prDir, denyDirs: [bad] }), /조상이거나/, bad);
  assert.throws(() => writeCodexConfig({ home, prDir, denyDirs: [] }), /거부 폴더/);
  // 인증 파일이 있는 폴더가 거부 목록에 덮이지 않으면 거절한다
  assert.throws(
    () => writeCodexConfig({ home, prDir, denyDirs: [path.join(root, 'work/base')] }),
    /인증 폴더/,
  );
  writeCodexConfig({ home, prDir, denyDirs: [path.join(root, 'temp'), path.join(prDir, 'sub')] });
});

test('sealAuth: 공개키 형식과 모듈 폴더를 확인한다(봉인 자체는 CI에서 확인)', async () => {
  const home = tmp('codex-auth-');
  restoreAuth(raw(), home);
  const f = path.join(home, 'auth.json');
  await assert.rejects(sealAuth(f, 'not-a-key', home), /32바이트/);
  await assert.rejects(sealAuth(f, Buffer.alloc(31).toString('base64'), home), /32바이트/);
  await assert.rejects(sealAuth(f, Buffer.alloc(32).toString('base64'), ''), /모듈 폴더/);
  await assert.rejects(
    sealAuth(f, Buffer.alloc(32).toString('base64'), path.join(home, 'none')),
    /libsodium/,
  );
});

test('restoreAuth: 터미널 폭 줄바꿈이 값 안에 섞인 붙여넣기는 줄바꿈을 빼고 읽는다', () => {
  const home = path.join(tmp('codex-auth-'), 'codex-home');
  const one = JSON.stringify(AUTH);
  const cut = one.indexOf('FAKEFAKE') + 4;
  const wrapped = `${one.slice(0, cut)}\r\n${one.slice(cut)}\n`;
  assert.throws(() => JSON.parse(wrapped));
  restoreAuth(wrapped, home);
  assert.deepEqual(JSON.parse(readFileSync(path.join(home, 'auth.json'), 'utf8')), AUTH);
});

test('restoreAuth: 읽지 못하면 값 없이 모양(길이, 줄 수, 첫 글자 종류)만 알려 준다', () => {
  const home = tmp('codex-auth-');
  assert.throws(() => restoreAuth('  ', home), /비어 있다/);
  assert.throws(
    () => restoreAuth(`/Users/x/${fake('p')}/auth.json`, home),
    (e: Error) => {
      assert.ok(!e.message.includes('FAKEFAKE'));
      return /JSON이 아니다\(길이 \d+자, 줄 1개, 첫 글자: 그 밖\)/.test(e.message);
    },
  );
  assert.throws(() => restoreAuth('{"tokens": {"a": "b"', home), /첫 글자: \{/);
});

test('writeCodexConfig: 출력은 판정 설정을 떼어 내기 전과 바이트 단위로 같다(Issue #278)', () => {
  const home = path.join(tmp('codex-auth-'), 'h');
  restoreAuth(raw(), home);
  const deny0 = path.dirname(home);
  writeCodexConfig({ home, prDir: '/w/pr', denyDirs: [deny0, '/w/base', '/h/.codex'] });
  const expected = `# base 스크립트(scripts/ci/codex-auth.ts)가 만든 판정 설정. 손으로 고치지 않는다
approval_policy = "never"
default_permissions = "judge"
web_search = "disabled"
cli_auth_credentials_store = "file"
project_doc_max_bytes = 0

[features]
apps = false
browser_use = false
browser_use_external = false
computer_use = false
hooks = false
image_generation = false
in_app_browser = false
memories = false
multi_agent = false
plugins = false
remote_plugin = false
shell_snapshot = false
skill_mcp_dependency_install = false
skill_search = false
tool_suggest = false
view_image = false

[skills.bundled]
enabled = false

[shell_environment_policy]
inherit = "core"
ignore_default_excludes = false

[permissions.judge.filesystem]
":minimal" = "read"
"/w/pr" = "read"
${JSON.stringify(deny0)} = "deny"
"/w/base" = "deny"
"/h/.codex" = "deny"

[projects."/w/pr"]
trust_level = "untrusted"
`;
  assert.equal(readFileSync(path.join(home, 'config.toml'), 'utf8'), expected);
});

/** 이 형식(절 머리, `키 = 값`)의 config.toml을 점 경로 → 값으로 편다 */
function flattenToml(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let table: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) {
      table = splitPath(head[1]);
      continue;
    }
    const m = /^("(?:[^"\\]|\\.)*"|[^ =]+) = (.+)$/.exec(line);
    assert.ok(m, `읽지 못한 줄: ${line}`);
    out.set(JSON.stringify([...table, unquote(m[1])]), m[2]);
  }
  return out;
}
/** `-c 키=값` 인자를 점 경로 → 값으로 편다. 값이 인라인 표면 안으로 들어간다 */
function flattenOverrides(args: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const put = (prefix: string[], value: string) => {
    if (!value.startsWith('{')) {
      out.set(JSON.stringify(prefix), value);
      return;
    }
    for (const [k, v] of splitInline(value.slice(1, -1))) put([...prefix, unquote(k)], v);
  };
  for (const a of args) {
    const i = keyEnd(a);
    put(splitPath(a.slice(0, i)), a.slice(i + 1));
  }
  return out;
}
const unquote = (k: string) => (k.startsWith('"') ? (JSON.parse(k) as string) : k);
/** 점 경로를 나눈다(따옴표 안의 점은 나누지 않는다) */
function splitPath(p: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '"' && p[i - 1] !== '\\') inQ = !inQ;
    if (c === '.' && !inQ) {
      parts.push(unquote(cur));
      cur = '';
    } else cur += c;
  }
  parts.push(unquote(cur));
  return parts;
}
/** `키=값`에서 키가 끝나는 자리(따옴표 밖의 첫 `=`) */
function keyEnd(a: string): number {
  let inQ = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '"' && a[i - 1] !== '\\') inQ = !inQ;
    if (a[i] === '=' && !inQ) return i;
  }
  throw new Error(`= 없음: ${a}`);
}
/** 인라인 표 안의 `키=값` 목록(따옴표와 중괄호 밖의 쉼표로 나눈다) */
function splitInline(body: string): [string, string][] {
  const items: string[] = [];
  let cur = '';
  let depth = 0;
  let inQ = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"' && body[i - 1] !== '\\') inQ = !inQ;
    if (!inQ && c === '{') depth++;
    if (!inQ && c === '}') depth--;
    if (c === ',' && !inQ && depth === 0) {
      items.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur) items.push(cur);
  return items.map((x) => {
    const i = keyEnd(x);
    return [x.slice(0, i), x.slice(i + 1)];
  });
}

test('codexJudgeOverrides: -c 인자의 키와 값이 config.toml의 내용(인증 저장 방식 줄 제외)과 같다', () => {
  const home = path.join(tmp('codex-auth-'), 'h');
  restoreAuth(raw(), home);
  const prDir = '/w/a.b/pr';
  const denyDirs = [path.dirname(home), '/w/base', '/h/.codex'];
  writeCodexConfig({ home, prDir, denyDirs });
  const toml = flattenToml(readFileSync(path.join(home, 'config.toml'), 'utf8'));
  toml.delete(JSON.stringify(['cli_auth_credentials_store']));
  const overrides = codexJudgeOverrides({ readDirs: [prDir], denyDirs });
  assert.deepEqual(flattenOverrides(overrides), toml);
  // 경로 안의 점이 점 경로를 끊지 않는다
  assert.ok(overrides.some((o) => o.startsWith('projects={"/w/a.b/pr"=')));
  // 거부 폴더가 읽기 폴더의 조상이면 예외다
  assert.throws(() => codexJudgeOverrides({ readDirs: ['/w/pr'], denyDirs: ['/w'] }), /조상/);
});
