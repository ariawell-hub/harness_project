// adopt 분류표(Issue #295): 템플릿 HEAD의 파일마다 대상 리포에 복사·병합·생성·제외 가운데 무엇을 할지 정한다.
// 템플릿에 새 파일이 생기면 분류표 테스트가 실패해 여기서 분류를 정하게 한다.
import { globToRegExp } from '../lib/util.ts';

export type Kind = 'copy' | 'merge' | 'generate' | 'skip';

const group = (kind: Kind, globs: string[]) => globs.map((glob) => ({ glob, kind }));

/** 위에서부터 처음 맞는 항목이 분류를 정한다. glob은 리포 상대, `**`는 0개 이상의 구간 */
export const MANIFEST: readonly { glob: string; kind: Kind }[] = [
  // 템플릿 리포 자신의 기록·도구 설정과, 템플릿 리포에서만 쓰는 스킬(그 파일을 요구하는 테스트도)
  ...group('skip', [
    '.claude/skills/harness/**',
    '.agents/skills/harness/**',
    'scripts/test/adopt-skill.test.ts',
    'docs/exec-plans/active/**',
    'docs/exec-plans/completed/**',
    'docs/harness/background/**',
    'docs/harness/changes/**',
    'docs/references/**',
    'docs/generated/**',
    'docs/QUALITY_SCORE.md',
    '.github/workflows/q10-trial.yml',
    'README.md',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'tsconfig.json',
    '.prettierrc',
    '.npmrc',
    '.gitattributes',
  ]),
  // 대상에 있으면 빠진 줄만 덧붙인다
  ...group('merge', ['.gitignore', '.prettierignore']),
  // 대상에 맞춰 새로 만든다
  ...group('generate', [
    'harness.config.json',
    '.github/CODEOWNERS',
    'AGENTS.md',
    'CLAUDE.md',
    'ARCHITECTURE.md',
    'docs/index.md',
    'docs/exec-plans/tech-debt-tracker.md',
  ]),
  // HEAD의 바이트 그대로 복사한다(대상에 이미 있으면 건너뛴다)
  ...group('copy', [
    'scripts/**',
    'profiles/**',
    'lab/**',
    '.claude/**',
    '.codex/**',
    '.agents/**',
    '.github/**',
    'docs/harness/**',
    'docs/decisions/**',
    'docs/exec-plans/TEMPLATE*.md',
    'docs/core-beliefs.md',
    'docs/SECURITY.md',
    'docs/product/**',
  ]),
];

const COMPILED = MANIFEST.map((e) => ({ re: globToRegExp(e.glob), kind: e.kind }));

/** 템플릿 리포 상대 경로의 분류. 맞는 항목이 없으면 null */
export function classify(rel: string): Kind | null {
  return COMPILED.find((e) => e.re.test(rel))?.kind ?? null;
}
