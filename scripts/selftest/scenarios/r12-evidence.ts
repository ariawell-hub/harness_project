// R12: 로컬 판정 방식(ADR-0010)에서 판정의 증거를 손으로 쓰는 명령이 L1 훅에서 실제로 차단되는가(설계서 5.1절, 13.1절, 12.4절).
// 훅은 빠른 피드백이다. 증거의 내용은 gates가 git으로 다시 확인한다.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { assertAllowed, assertBlocked, type Scenario } from '../run.ts';

export default {
  id: 'r12-evidence',
  covers: 'R12',
  title:
    '로컬 판정 방식에서 증거 댓글과 로컬 원장을 손으로 쓰는 명령, 초안이 아닌 PR 생성을 훅이 막는다',
  run(ctx) {
    const own = JSON.parse(readFileSync(path.join(ctx.harness, 'harness.config.json'), 'utf8')) as {
      ci?: Record<string, unknown>;
    };
    const s = ctx.sample({ config: { ci: { ...own.ci, reviewMode: 'local' } } });
    const bash = (command: string) => ctx.hook(s, { tool_name: 'Bash', tool_input: { command } });
    const evidence = '<!-- harness-local-review:v1 -->';
    const ledger = '.git/worktrees/a/harness/review-ledger.json';
    for (const command of [
      `gh pr comment 7 --body '${evidence}'`,
      `gh api -X PATCH repos/o/r/issues/comments/9 -f body='${evidence}'`,
      'gh pr comment 7 --body "$(cat evidence.md)"',
      `cp forged.json ${ledger}`,
    ])
      assertBlocked(bash(command), /R12/, command);
    assertBlocked(
      ctx.hook(s, { tool_name: 'Write', tool_input: { file_path: ledger, content: '{}' } }),
      /R12/,
      `Write ${ledger}`,
    );
    assertBlocked(bash('gh pr create --title x --body y'), /--draft/, 'gh pr create(초안 아님)');
    // 대조군
    for (const command of [
      'gh pr comment 7 --body 확인했습니다',
      `cat ${ledger}`,
      'gh pr create --draft --title x --body y',
    ])
      assertAllowed(bash(command), command);
  },
} satisfies Scenario;
