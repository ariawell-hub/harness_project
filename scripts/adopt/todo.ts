// adopt 사람 할 일(Issue #295, 계획 20261201-harness-adopt step3): 적용 계획에서 사람이 할 일을 고르고, 대상의
// docs/harness-setup.md와 적용 직후 점검 결과의 글을 만든다. 파일을 읽거나 쓰지 않는다.
// 이 문서는 대상 리포에 커밋된다: 비밀 값·토큰·이메일 주소를 적지 않고, 계정은 설정에 든 계정 이름만 쓴다(R10).
// 링크는 docs/harness-setup.md 기준 상대 경로이고, 적용하면 대상에 있을 파일(복사하는 문서)만 가리킨다(doc-lint 1).
import { STANDARD_COMMANDS, type CommandDef } from '../lib/config.ts';
import type { AdoptPlan, FileOp } from './apply.ts';
import { thirdPartyDocGlobs } from './config.ts';
import { AGENTS_HEADING, code } from './docs.ts';

export const SETUP_DOC = 'docs/harness-setup.md';
export const SETUP_TITLE = '하네스 도입: 사람이 할 일';

export interface TodoItem {
  section: 1 | 2 | 3 | 4;
  text: string;
}

export const SECTION_TITLES: Record<TodoItem['section'], string> = {
  1: '도입 내용 확인',
  2: '프로젝트 도구',
  3: 'GitHub 준비 (제작자, R20)',
  4: '도입 PR과 운영 전환 (제작자)',
};

const LABEL: Record<string, string> = {
  'copy:create': '복사',
  'generate:create': '생성',
  'merge:create': '병합',
  'merge:modify': '병합',
  'generate:modify': '병합',
};

/** 할 일의 이름(복사·생성·병합·건너뜀(이미 있음)) */
export const opLabel = (o: FileOp) =>
  o.action === 'skip-exists' ? '건너뜀(이미 있음)' : LABEL[`${o.kind}:${o.action}`];

/** 이미 있어 건너뛴 파일 가운데 합치지 않으면 하네스가 동작하지 않는 것 */
const SKIP_NOTE: [RegExp, string][] = [
  [/^\.claude\/settings\.json$/, '합치지 않으면 하네스 훅이 켜지지 않는다'],
  [
    /^\.github\/CODEOWNERS$/,
    '설정에서 만든 내용과 다르면 `check`가 실패한다. 합친 뒤 `node scripts/harness.ts codeowners --write`로 다시 만든다',
  ],
  [/^\.github\/workflows\//, '합치지 않으면 그 검사가 돌지 않는다'],
];

const SECURITY = '[보안 문서](SECURITY.md)';
const WEB = '[웹 프로파일](../profiles/web/README.md)';

/** 사람 할 일. 섹션 차례대로, 조건이 붙은 항목은 조건이 맞을 때만 */
export function todoItems(plan: AdoptPlan): TodoItem[] {
  const { facts: f, ops } = plan;
  const c = plan.config as {
    commands: Record<string, CommandDef | null>;
    testEffect: unknown;
    docLint: { agentsMdMaxLines: number };
    github: { owner: string; bot: string };
  };
  const out: TodoItem[] = [];
  const add = (section: TodoItem['section'], text: string) => out.push({ section, text });

  // 1. 도입 내용 확인
  add(
    1,
    '대상에서 `git status`와 `git diff`로 adopt가 만들고 고친 파일을 확인한다. `git status --ignored`로 무시 규칙에 가려 커밋에서 빠질 하네스 파일이 없는지도 본다',
  );
  const merged = ops.filter((o) => o.action === 'modify').map((o) => o.path);
  if (merged.length)
    add(
      1,
      `원래 내용을 그대로 두고 하네스 내용을 앞이나 뒤에 붙인 파일을 \`git diff\`로 확인한다: ${merged.map(code).join(', ')}`,
    );
  for (const o of ops) {
    if (o.action !== 'skip-exists' || o.path === 'CLAUDE.md') continue;
    const note = SKIP_NOTE.find(([re]) => re.test(o.path))?.[1];
    add(
      1,
      (o.kind === 'copy'
        ? `이미 있는 ${code(o.path)}: 하네스의 것을 복사하지 않았다. 템플릿의 같은 파일과 견주어 합친다`
        : `이미 있는 ${code(o.path)}: 새로 만들지 않았다. 하네스가 기대하는 내용이 있는지 본다`) +
        (note ? `(${note})` : ''),
    );
  }
  if (ops.some((o) => o.path === 'CLAUDE.md' && o.action === 'skip-exists'))
    add(
      1,
      '`CLAUDE.md`가 이미 `@AGENTS.md`를 불러와 그대로 두었다. 템플릿 `CLAUDE.md`의 "Claude Code 전용 사항"(훅, MCP 도구, 세션 훅, 무인 실행, 자동 메모리, 서브에이전트)을 합친다',
    );
  const agents = ops.find((o) => o.path === 'AGENTS.md' && o.content);
  const lines = agents ? agents.content!.toString('utf8').trimEnd().split('\n').length : 0;
  if (lines > c.docLint.agentsMdMaxLines)
    add(
      1,
      `\`AGENTS.md\`가 ${lines}줄로 상한(${c.docLint.agentsMdMaxLines}줄, doc-lint)을 넘는다. "${AGENTS_HEADING.slice(3)}" 아래의 원래 지침을 \`docs/\`의 문서로 옮기고 링크만 남긴다`,
    );

  // 2. 프로젝트 도구
  if (!f.node) {
    const stacks = f.stacks.length ? f.stacks.map(code).join(', ') : '(감지하지 못했다)';
    add(
      2,
      `Node 프로젝트가 아니다(감지한 스택: ${stacks}). \`harness.config.json\`의 \`commands\`에 표준 명령 ${STANDARD_COMMANDS.map(code).join(', ')}을 채운다(해당 없는 명령은 \`null\`로 둔다)`,
    );
  } else {
    // verify는 Node에서 늘 비어 있고 아래 웹 verify 항목이 준비를 적는다
    for (const n of STANDARD_COMMANDS)
      if (n !== 'verify' && c.commands[n] === null)
        add(
          2,
          `찾지 못한 표준 명령: ${code(n)}. \`harness.config.json\`의 \`commands.${n}\`에 명령을 넣는다(해당 없으면 \`null\`로 둔다)`,
        );
    if (f.node.lockfile === null)
      add(
        2,
        `lockfile이 없어 \`setup\`이 lockfile을 지키지 않는 설치(${code(`${f.node.pm} install`)})다. 의존성을 설치해 lockfile을 커밋하고 \`commands.setup\`을 lockfile을 지키는 설치로 바꾼다`,
      );
    if (f.node.pm !== 'pnpm')
      add(
        2,
        `패키지 관리자(${code(f.node.pm)})가 pnpm이 아니라 의존성 통제(R17)가 동작하지 않는다. \`deps-guard\`는 pnpm lockfile만 읽어 새 패키지를 보지 못한다(설정의 \`deps.lockfiles\`를 비워 두었다)`,
      );
    else
      add(
        2,
        `pnpm 설치 정책을 정한다: \`pnpm-workspace.yaml\`의 \`minimumReleaseAge\`(게시 뒤 기다릴 시간)와 \`onlyBuiltDependencies\`(설치 스크립트를 허용할 패키지). 설치 스크립트가 꼭 필요한 패키지를 먼저 확인한다(${WEB}의 "패키지 설치 정책")`,
      );
    if (f.node.moduleType === null)
      add(
        2,
        '`package.json`에 `type`이 없어 하네스 명령을 실행할 때마다 Node가 `MODULE_TYPELESS_PACKAGE_JSON` 경고를 낸다. `"type": "module"`을 넣으면 경고는 사라지지만 프로젝트의 `.js` 파일이 ESM으로 읽힌다',
      );
  }
  // 이름으로 어림한 서드파티라 위험 등급은 낮추지 않고 사람이 정하게 한다(Issue #305)
  const risky = f.highRiskGlobs.filter((g) => f.thirdPartyDirs.some((d) => g.startsWith(`${d}/`)));
  if (risky.length)
    add(
      2,
      `높은 위험 경로 가운데 서드파티 코드로 보이는 것을 확인한다: ${risky.map(code).join(', ')}. 남이 만든 코드면 \`harness.config.json\`의 \`riskPaths\`에서 그 항목을 뺀다(두면 그 코드를 업데이트하는 PR마다 제작자 승인이 필요하다. \`**/auth/**\`처럼 넓은 항목에도 맞는 경로는 빼도 \`high\`로 남는다). 직접 고치는 코드면 그대로 둔다`,
    );
  if (f.thirdPartyDirs.length)
    add(
      2,
      `doc-lint가 검사하지 않는 서드파티 폴더(\`harness.config.json\`의 \`docLint.exclude\`)를 확인한다: ${thirdPartyDocGlobs(f).map(code).join(', ')}. 직접 쓴 문서가 그 안에 있으면 그 항목을 빼거나 좁힌다`,
    );
  if (c.testEffect === null)
    add(
      2,
      `테스트 실효성 검사(R5, \`testEffect\`)가 꺼져 있다(Vitest 테스트를 찾지 못했다). 테스트 위치와 실행 도구에 맞게 \`harness.config.json\`의 \`testEffect\`를 채운다(${WEB}의 "테스트 실효성 검사")`,
    );
  // 하네스 경로(`/scripts/`, `/harness.config.json`)를 도구마다의 표기로 바꿔 적는다
  const pathsAs = (to: (p: string) => string) =>
    plan.harnessPaths.length ? plan.harnessPaths.map((p) => code(to(p))).join(', ') : '(없음)';
  const paths = pathsAs((p) => p.slice(1));
  const eslint = f.toolConfigs.filter((x) => /eslint/i.test(x));
  if (eslint.length)
    add(
      2,
      `ESLint 설정(${eslint.map(code).join(', ')})의 ignores에 하네스 경로를 더한다(더하지 않으면 \`lint\`가 하네스 파일까지 검사한다): ${paths}`,
    );
  const has = (re: RegExp, deps: string[]) =>
    f.toolConfigs.some((x) => re.test(x)) || deps.some((d) => f.node?.deps.includes(d));
  // 러너마다 테스트 경로를 빼는 설정과 표기가 다르다(PR #302 원장 F4·F7). Vitest의 glob은 폴더 아래 파일까지 `**`로 적는다
  if (has(/^(vitest|vite)\./, ['vitest', 'vite']))
    add(
      2,
      `Vitest 설정의 \`test.exclude\`에 하네스 경로를 더한다(기본 include가 하네스의 \`*.test.ts\`까지 돌린다. 기본 제외 목록이 사라지지 않게 \`configDefaults.exclude\`와 함께 적는다): ${pathsAs((p) => (p.endsWith('/') ? `${p.slice(1)}**` : p.slice(1)))}`,
    );
  if (has(/^jest\./, ['jest']))
    add(
      2,
      `Jest 설정의 \`testPathIgnorePatterns\`에 하네스 경로를 루트 기준 패턴으로 더한다(기본 testMatch가 하네스의 \`*.test.ts\`까지 돌린다. 기본값 \`/node_modules/\`도 함께 적는다): ${pathsAs((p) => `<rootDir>${p}`)}`,
    );
  const ts = f.toolConfigs.filter((x) => /^tsconfig/.test(x));
  if (ts.length)
    add(
      2,
      `${ts.map(code).join(', ')}의 \`include\`가 하네스 경로를 포함하지 않는지 본다(포함하면 \`tsc\`가 하네스 스크립트까지 검사한다): ${paths}`,
    );
  if (plan.hadScripts)
    add(
      2,
      '대상에 원래 `scripts/`가 있었다. 하네스 설정은 `scripts/**`를 보호 경로로 두어, 운영 단계에서는 그 아래 프로젝트 스크립트를 바꾸는 PR도 제작자 승인이 필요하다. 필요하면 프로젝트 스크립트를 다른 폴더로 옮긴다',
    );
  add(
    2,
    '`.gitattributes`를 정한다. 하네스 템플릿은 `* text=auto eol=lf`다([ADR-0005](decisions/ADR-0005-windows-native.md)). 넣으면 기존 파일의 줄바꿈이 바뀔 수 있어 따로 커밋한다',
  );
  const branch = f.git.defaultBranch;
  if (branch && branch !== 'main')
    add(
      2,
      `기본 브랜치(${code(branch)})가 \`main\`이 아니다. 하네스 워크플로(\`.github/workflows/\`)는 \`main\`을 기준으로 돈다. 워크플로의 \`main\`을 그 브랜치로 바꾸거나 기본 브랜치를 \`main\`으로 바꾼다`,
    );
  add(
    2,
    `웹 앱이면 \`verify\`(앱을 띄워 Playwright 시나리오로 판정한다)를 쓰도록 ${WEB}의 "verify" 절대로 준비한다`,
  );
  add(
    2,
    '의존성을 설치한 뒤 `node scripts/harness.ts fmt`와 `node scripts/harness.ts check`를 돌린다',
  );
  add(2, '"적용 직후 점검"(이 문서 끝이나 `adopt` 출력)에 오류가 있으면 고친다');

  // 3. GitHub 준비(제작자만 할 수 있다, R20)
  const gh = c.github;
  const remote = f.git.remote;
  add(
    3,
    '전제 조건 E1~E5를 갖춘다: 봇 전용 계정과 리포 한정 토큰, GitHub Pro, CI의 구독 토큰, 에이전트 환경에 운영 자격증명 없음, 제작자 자격증명 위생([설계서](harness/design.md) 0.1절)',
  );
  add(
    3,
    remote
      ? `아래 설정은 GitHub 리포 ${code(`${remote.owner}/${remote.repo}`)}에서 한다`
      : 'GitHub 원격이 없다. 제작자 계정에 비공개 리포를 만들고 `origin`으로 더한 뒤 `main`을 push한다',
  );
  add(
    3,
    `봇 계정(${code(gh.bot)})을 Settings → Collaborators에서 **Write**로 초대하고, 봇 계정으로 초대를 수락한다(Admin·Maintain은 주지 않는다)`,
  );
  add(
    3,
    `일반 설정, Actions 설정, main 보호 규칙을 ${SECURITY}의 "테스트 리포 준비" 3~5번대로 둔다`,
  );
  add(
    3,
    `검증 App과 인증 저장 App을 이 리포에 설치하고 environment 다섯 개(\`recorder\`, \`codex-auth-store\`, \`judge-claude\`, \`judge-codex\`, \`revert\`)를 만든다(${SECURITY}의 "테스트 리포 준비" 6번)`,
  );
  add(
    3,
    '라벨을 만든다: `needs-human`, `priority:high`, `priority:medium`, `priority:low`, `size:small`, `size:medium`, `size:large`, `risk:low`, `risk:high`, `bug`',
  );
  const differs =
    remote && remote.owner.toLowerCase() !== gh.owner.toLowerCase()
      ? ` 원격 리포의 소유자(${code(remote.owner)})와 \`github.owner\`가 다르다`
      : '';
  add(
    3,
    `\`harness.config.json\`의 \`github.owner\`(${code(gh.owner)})와 \`github.bot\`(${code(gh.bot)})이 맞는지 확인한다.${differs}`,
  );

  // 4. 도입 PR과 운영 전환(제작자)
  add(
    4,
    '브랜치를 만들어 도입 내용을 커밋하고 PR을 연다. main이 보호돼 있으면 PR로만 넣는다. 이 PR에서는 `check`만 돈다(판정·기록 워크플로는 하네스가 main에 들어간 뒤의 PR부터 돈다. [설계서](harness/design.md) 16절)',
  );
  add(
    4,
    `다음 PR에서 체크가 한 번씩 보고된 뒤 필수 체크를 등록하고 \`node scripts/harness.ts required-checks\`로 확인한다(${SECURITY}의 "필수 체크 등록")`,
  );
  add(
    4,
    `오래된 승인 철회 규칙 세트(\`approval-dismiss-stale\`)를 만들고, 처음 켠 시각을 \`harness.config.json\`의 \`github.dismissStaleSince\`에 넣는다(${SECURITY}의 "오래된 승인 철회 규칙 세트")`,
  );
  add(
    4,
    `운영 전환: ${SECURITY}의 "운영 전환까지의 제작자 작업"을 차례로 마치고 \`node scripts/harness.ts ops-check\`로 확인한 뒤, 설정의 \`stage\`를 \`operation\`으로 바꾸는 PR을 승인한다`,
  );
  return out;
}

const SECTIONS = [1, 2, 3, 4] as const;

/** 터미널 출력: 섹션별 항목 수와 각 항목의 한 줄 */
export function todoLines(items: TodoItem[]): string[] {
  return [
    `사람 할 일(${items.length}개):`,
    ...SECTIONS.flatMap((s) => {
      const xs = items.filter((i) => i.section === s);
      return [`${s}. ${SECTION_TITLES[s]} (${xs.length}개)`, ...xs.map((i) => `  - ${i.text}`)];
    }),
  ];
}

/** docs/harness-setup.md의 내용(적용 직후 점검은 적용한 뒤 끝에 덧붙인다) */
export function renderSetupDoc(plan: AdoptPlan, items: TodoItem[], when: string): string {
  const { facts: f, ops } = plan;
  const cmds = (plan.config as { commands: Record<string, CommandDef | null> }).commands;
  const list = (xs: string[]) => (xs.length ? xs.map(code).join(', ') : '(없음)');
  const count = (label: string) => ops.filter((o) => opLabel(o) === label).length;
  const node = f.node
    ? `${code(f.node.pm)}(lockfile ${f.node.lockfile ? code(f.node.lockfile) : '없음'})`
    : '(Node 프로젝트가 아니다)';
  // 표 칸의 `|`는 칸을 나누므로 글자로 적는다
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  return [
    '---',
    'status: active',
    'related_code: [harness.config.json]',
    'review_cycle: on-change',
    '---',
    '',
    `# ${SETUP_TITLE}`,
    '',
    `- 도입한 날: ${when}`,
    `- 템플릿 커밋: \`${plan.templateSha.slice(0, 12)}\``,
    `- 대상: ${code(f.name)}`,
    '',
    '`node scripts/harness.ts adopt`가 이 문서를 만들었다. 섹션 차례대로 하고, 끝낸 항목은 `[x]`로 바꾼다.',
    '',
    '## 자동으로 한 것',
    '',
    `- 분석: 스택 ${list(f.stacks)}, 패키지 관리자 ${node}, 소스 폴더 ${list(f.sourceDirs.map((d) => `${d}/`))}, 테스트 glob ${list(f.testGlobs)}, 높은 위험 경로 ${list(f.highRiskGlobs)}, 서드파티로 보이는 폴더 ${list(f.thirdPartyDirs.map((d) => `${d}/`))}`,
    `- 파일: 복사 ${count('복사')} · 생성 ${count('생성')} · 병합 ${count('병합')} · 건너뜀(이미 있음) ${count('건너뜀(이미 있음)')}`,
    `- 병합한 파일(원래 내용은 그대로 남겼다): ${list(ops.filter((o) => opLabel(o) === '병합').map((o) => o.path))}`,
    `- 건너뛴 파일(이미 있어 바꾸지 않았다): ${list(ops.filter((o) => o.action === 'skip-exists').map((o) => o.path))}`,
    '- 표준 명령(`harness.config.json`의 `commands`):',
    '',
    '| 명령 | 실행 |',
    '| --- | --- |',
    ...STANDARD_COMMANDS.map(
      (n) => `| ${code(n)} | ${cmds[n] ? cell(code(cmds[n]!.run)) : '(없음)'} |`,
    ),
    '',
    ...SECTIONS.flatMap((s) => [
      `## ${s}. ${SECTION_TITLES[s]}`,
      '',
      ...items.filter((i) => i.section === s).map((i) => `- [ ] ${i.text}`),
      '',
    ]),
  ].join('\n');
}

/**
 * 검사마다 하나. status: 통과, 오류(검사가 찾은 문제), 예외(검사 함수가 던졌다), 건너뜀(설정을 읽지 못했거나 읽기를 거절했다).
 * labels는 문서에도 적는 글로, 하네스가 정한 글과 코드 스팬으로 적은 대상 경로만 든다: 문제마다 규칙 이름, 예외의 이름, 건너뛴 이유.
 * lines는 출력에만 내는 원문(문제 문구, 예외 메시지)이다. 대상 문서의 링크·값이 그대로 들 수 있어 커밋될 문서에 옮기지 않는다(PR #302 원장 F2)
 */
export interface CheckResult {
  name: 'config' | 'doc-lint' | 'codeowners';
  status: 'pass' | 'error' | 'threw' | 'skipped';
  labels: string[];
  lines: string[];
}
export type PostCheck = CheckResult[];

/** 설정을 읽지 못해 설정이 필요한 검사를 돌리지 않았을 때의 이유(원장 F8) */
export const SKIPPED = '설정을 읽지 못했다';

const CHECK_NAME: Record<CheckResult['name'], string> = {
  config: '설정(harness.config.json)',
  'doc-lint': 'doc-lint',
  codeowners: 'CODEOWNERS',
};

/** `doc-lint: 통과`, `doc-lint: 오류 N건(`규칙` N건, …)`, `doc-lint: 예외(`이름`)`, `doc-lint: 건너뜀(이유)`. labels만 쓴다 */
export function checkSummary(c: CheckResult): string {
  const counts = new Map<string, number>();
  for (const l of c.labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  const what = {
    pass: () => '통과',
    error: () =>
      `오류 ${c.labels.length}건(${[...counts].map(([l, n]) => `${code(l)} ${n}건`).join(', ')})`,
    threw: () => `예외(${c.labels.map(code).join(', ')})`,
    skipped: () => `건너뜀(${c.labels.join(' ')})`,
  }[c.status]();
  return `${CHECK_NAME[c.name]}: ${what}`;
}

/** 터미널 출력: 검사마다 요약 한 줄과 그 아래 들여 쓴 원문 */
export function checkLines(r: PostCheck): string[] {
  return r.flatMap((c) => [
    checkSummary(c),
    ...c.lines.flatMap((l) => l.split('\n')).map((l) => `  ${l}`),
  ]);
}

/** 사람 할 일 문서 끝의 `## 적용 직후 점검` 절. 요약(checkSummary)만 적는다 */
export function renderCheck(r: PostCheck): string {
  return [
    '## 적용 직후 점검',
    '',
    '`adopt`가 파일을 쓴 직후 대상에서 함수로 부른 검사의 결과다(대상의 명령은 실행하지 않았다). 오류가 있으면 2절의 마지막 항목대로 고친다. 오류의 원문은 대상 문서의 링크·값을 담을 수 있어 이 문서에 옮기지 않았다: `adopt` 출력이나 대상에서 `node scripts/harness.ts check`로 본다.',
    '',
    ...r.map((c) => `- ${checkSummary(c)}`),
    '',
  ].join('\n');
}
