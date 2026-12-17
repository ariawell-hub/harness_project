// adopt 문서 골격(Issue #295, 계획 20261201-harness-adopt step3): 대상의 AGENTS.md·CLAUDE.md·ARCHITECTURE.md·
// docs/index.md·기술 부채 표의 내용을 만든다. 파일을 읽거나 쓰지 않는다. 템플릿 원본과 대상의 원래 바이트는 인자로 받는다.
import path from 'node:path';
import { NO_FRONTMATTER, extractLinks } from '../gates/doc-lint.ts';
import { matchesAny, showPath } from '../lib/util.ts';
import type { ProjectFacts } from './detect.ts';

/**
 * 대상에서 나온 이름(패키지 이름, 폴더, glob)을 한 줄 코드 스팬으로 적는다. 링크나 서식으로 읽히지 않게,
 * 제어 문자는 showPath로, 백틱은 `\u{60}`으로 글자로 펼친다
 */
export function code(s: string): string {
  return '`' + showPath(s).replace(/`/g, '\\u{60}') + '`';
}

export const AGENTS_HEADING = '## 프로젝트 지침 (하네스 도입 전 AGENTS.md)';

/** 템플릿 AGENTS.md에서 첫 제목과 첫 `## ` 제목 사이의 소개 문단만 이 프로젝트의 소개로 바꾼다. 나머지는 템플릿 그대로다 */
export function agentsMd(template: string, name: string, sha: string): string {
  const lines = template.split('\n');
  const h1 = lines.findIndex((l) => l.startsWith('# '));
  const h2 = lines.findIndex((l, i) => i > h1 && l.startsWith('## '));
  if (h1 < 0 || h2 < 0) throw new Error('템플릿 AGENTS.md에 첫 제목이나 `## ` 제목이 없다');
  const intro =
    `${code(name)} 프로젝트의 지도다. 하네스(계획 → 구현 → 점검 → 수정을 반복하게 하는 문서·규칙·표준 명령·훅·CI)는 ` +
    `템플릿 커밋 \`${sha.slice(0, 12)}\`에서 \`adopt\`로 들였다. 코드 구조는 [ARCHITECTURE.md](ARCHITECTURE.md), ` +
    '도입 뒤 사람이 할 일은 [docs/harness-setup.md](docs/harness-setup.md)에 있다. 이 파일은 지도이고, 세부는 링크를 따라간다.';
  return [...lines.slice(0, h1 + 1), '', intro, '', ...lines.slice(h2)].join('\n');
}

/** 하네스 내용 + 빈 줄(+ 절 제목과 빈 줄) + 원래 바이트 그대로 */
export function prepend(head: string, orig: Buffer, heading?: string): Buffer {
  const h = head.endsWith('\n') ? head : `${head}\n`;
  return Buffer.concat([Buffer.from(`${h}\n${heading ? `${heading}\n\n` : ''}`), orig]);
}

/** 앞뒤 공백을 뺀 줄 가운데 `@AGENTS.md`가 있다(이미 AGENTS.md를 불러오는 CLAUDE.md) */
export function importsAgents(claude: Buffer): boolean {
  return claude
    .toString('utf8')
    .split('\n')
    .some((l) => l.trim() === '@AGENTS.md');
}

/** 새 ARCHITECTURE.md: 소스 폴더마다 역할 자리, 테스트 glob, 높은 위험 경로, 하네스 구조 문서 링크와 레이어 규칙 */
export function architectureMd(f: ProjectFacts, layerRule: string): string {
  const list = (xs: string[]) => (xs.length ? xs.map(code).join(', ') : '(없음)');
  const dirs = f.sourceDirs.length
    ? f.sourceDirs.map((d) => `- ${code(`${d}/`)} — (역할을 적는다)`)
    : ['- (소스 폴더를 찾지 못했다. 주요 폴더와 역할을 적는다)'];
  return [
    '# ARCHITECTURE — 최상위 지도',
    '',
    `${code(f.name)} 프로젝트의 도메인과 레이어의 최상위 지도다. 하네스를 들일 때 \`adopt\`가 골격만 만들었다. 폴더마다 역할을 채운다.`,
    '',
    '## 코드 지도',
    '',
    ...dirs,
    `- 테스트: ${list(f.testGlobs)}`,
    `- 높은 위험 경로(인증·보안·마이그레이션·데이터. 바꾸는 PR은 제작자 승인이 필요하다): ${list(f.highRiskGlobs)}`,
    '',
    '## 하네스',
    '',
    '- 하네스 코드 구조(레이어·모듈·상태 위치): [docs/harness/architecture.md](docs/harness/architecture.md)',
    `- 웹 프로파일의 레이어 규칙: ${layerRule}`,
    '',
  ].join('\n');
}

/** 새 기술 부채 표: 템플릿의 제목, 한 줄 설명, 템플릿 표의 머리 줄과 구분 줄만 있는 빈 표 */
export function techDebtMd(template: string): string {
  const lines = template.split('\n');
  const title = lines.find((l) => l.startsWith('# '));
  const h = lines.findIndex((l) => l.startsWith('|'));
  if (!title || h < 0 || !lines[h + 1]?.startsWith('|'))
    throw new Error('템플릿 기술 부채 표에 제목이나 표의 머리 줄이 없다');
  return [
    title,
    '',
    '격리 주석(`TD-N`)과 후속 작업이 이 표의 id를 가리킨다. 미룬 일과 알려진 한계를 한 줄씩 등록한다.',
    '',
    lines[h],
    lines[h + 1],
    '',
  ].join('\n');
}

export interface IndexEntry {
  /** 리포 상대 경로 */
  path: string;
  title: string;
}

/** 문서의 첫 `# ` 제목. 없으면 경로 */
function titleOf(rel: string, text: string): string {
  const t = text
    .split('\n')
    .find((l) => l.startsWith('# '))
    ?.slice(2)
    .trim();
  return t || rel;
}

/**
 * docs/index.md가 링크할 문서(doc-lint 2 색인 규칙). 이번에 만들거나 복사하는 docs/ 아래 `.md` 가운데 NO_FRONTMATTER에 들지 않는 것으로,
 * docs/ 바로 아래 문서, 하위 폴더의 index.md, 그리고 이번에 그 폴더의 index.md를 만들지 않는 문서다
 * (템플릿의 하위 색인은 자기 폴더의 문서를 링크한다. 그 폴더에 대상의 색인이 이미 있으면 그것은 하네스 문서를 모른다)
 */
export function indexEntries(created: { path: string; text: string }[]): IndexEntry[] {
  const made = new Set(created.map((c) => c.path));
  return created
    .filter(
      (c) =>
        c.path.startsWith('docs/') &&
        c.path.endsWith('.md') &&
        c.path !== 'docs/index.md' &&
        !matchesAny(c.path, NO_FRONTMATTER),
    )
    .filter((c) => {
      const dir = path.posix.dirname(c.path);
      const local = `${dir}/index.md`;
      return dir === 'docs' || c.path === local || !made.has(local);
    })
    .map((c) => ({ path: c.path, title: titleOf(c.path, c.text) }));
}

const linkLine = (e: IndexEntry) =>
  `- [${e.title.replace(/[[\]\\]/g, '\\$&')}](${e.path.slice('docs/'.length)})`;

/** 새 docs/index.md: frontmatter와 묶음별 링크(docs/ 바로 아래, 하위 폴더 색인, 그 밖의 폴더) */
export function indexMd(entries: IndexEntry[]): string {
  const groups = new Map<string, string[]>();
  for (const e of entries) {
    const rel = e.path.slice('docs/'.length);
    const segs = rel.split('/');
    const key =
      segs.length === 1
        ? '문서'
        : segs.length === 2 && segs[1] === 'index.md'
          ? '폴더 색인'
          : `\`${path.posix.dirname(rel)}/\``;
    groups.set(key, [...(groups.get(key) ?? []), linkLine(e)]);
  }
  return [
    '---',
    'status: active',
    'related_code: []',
    'review_cycle: on-change',
    '---',
    '',
    '# 문서 목차',
    '',
    '새 문서를 만들면 여기(또는 그 폴더의 `index.md`)에 한 줄 설명과 링크를 추가한다. doc-lint가 색인 누락을 막는다(R8).',
    '',
    ...[...groups].flatMap(([k, lines]) => [`## ${k}`, '', ...lines, '']),
  ].join('\n');
}

/** docs/index.md의 링크를 리포 상대 경로로 푼다. 풀 수 없으면 null */
function resolveHref(href: string): string | null {
  const raw = href.split('#')[0].split('?')[0];
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  let clean = raw;
  try {
    clean = decodeURIComponent(raw);
  } catch {
    // 잘못된 퍼센트 인코딩은 글자 그대로 견준다(이 링크는 적용 뒤 점검의 doc-lint가 알린다)
  }
  return path.posix.normalize(path.posix.join('docs', clean));
}

/** 이미 있는 docs/index.md 뒤에 붙일 `## 하네스` 절. 원래 내용이 이미 링크한 문서는 뺀다. 남는 줄이 없으면 null */
export function indexSection(orig: string, entries: IndexEntry[]): string | null {
  const have = new Set(extractLinks(orig).map(resolveHref));
  const rest = entries.filter((e) => !have.has(e.path));
  if (!rest.length) return null;
  return ['## 하네스', '', ...rest.map(linkLine), ''].join('\n');
}
