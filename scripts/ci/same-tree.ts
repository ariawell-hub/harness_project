// main push에서 전체 check를 생략해도 되는가(ADR-0010 결정 5, ADR-0008 A5).
// 병합 커밋의 트리가, 그 PR의 마지막 head에서 check가 test까지 돌려 통과한 트리와 같을 때만 생략한다.
// 하나라도 확인하지 못하면 전부 돌린다. GitHub은 읽기만 하고, git은 병합 커밋과 그 부모만 읽는다.
import { testInert, testedMark, TESTED_TITLE } from '../commands/check.ts';
import type { HarnessConfig } from '../lib/config.ts';
import { gitTry } from '../lib/git.ts';
import { SHA_RE } from './results.ts';
import { sourcePrOf } from './revert.ts';
import { latestCheckOf } from './revert-evidence.ts';

export interface SameTree {
  /** 같은 트리를 이미 검사했다. true일 때만 전체 check를 생략한다 */
  same: boolean;
  reason: string;
}

export async function sameTree(o: {
  /** 병합 커밋의 체크아웃. 부모까지 있어야 한다(fetch-depth 2) */
  root: string;
  cfg: HarnessConfig;
  /** owner/name */
  repo: string;
  /** GitHub REST GET(경로는 `repos/...`) */
  api: (path: string) => Promise<unknown>;
}): Promise<SameTree> {
  const full = (reason: string): SameTree => ({ same: false, reason });
  const { root, repo } = o;
  try {
    // 병합 커밋, 그 트리, 첫 부모
    const [sha, tree, parent] = gitTry(['show', '-s', '--format=%H %T %P', 'HEAD'], root)
      .stdout.trim()
      .split(' ');
    if (!parent) return full('병합 커밋이나 그 부모를 읽지 못했다');

    // 6절의 test 건너뛰기 대상은 PR의 check가 test를 돌리지 않았다. 분류가 틀렸으면 여기서 잡는다
    const diff = gitTry(['diff', '--no-renames', '--name-only', '-z', parent, sha], root);
    const files = diff.stdout.split('\0').filter(Boolean);
    if (!diff.ok || !files.length) return full('바뀐 파일을 구하지 못했다');
    if (files.every((f) => testInert(f, o.cfg)))
      return full('바뀐 파일이 모두 testInertPaths 안이라 PR에서 test를 돌리지 않았다');

    const pr = await sourcePrOf(o.api, repo, sha, o.cfg.github.defaultBranch);
    if (!pr) return full('이 커밋을 병합한 PR을 찾지 못했다');
    const info = (await o.api(`repos/${repo}/pulls/${pr.number}`)) as {
      head?: { sha?: unknown };
    } | null;
    const head = info?.head?.sha;
    if (typeof head !== 'string' || !SHA_RE.test(head))
      return full(`PR #${pr.number}의 head를 읽지 못했다`);
    const at = `PR #${pr.number} head ${head.slice(0, 12)}`;

    const commit = (await o.api(`repos/${repo}/git/commits/${head}`)) as {
      tree?: { sha?: unknown };
    } | null;
    if (commit?.tree?.sha !== tree) return full(`${at}와 트리가 다르다`);
    // PR의 check는 head가 아니라 그때의 main과 합친 결과를 검사한다. head가 부모를 품고 있어야 그 결과가 head와 같다
    const cmp = (await o.api(`repos/${repo}/compare/${parent}...${head}?per_page=1`)) as {
      merge_base_commit?: { sha?: unknown };
    } | null;
    if (cmp?.merge_base_commit?.sha !== parent)
      return full(`${at}에 병합 커밋의 부모가 들어 있지 않다`);

    const run = await latestCheckOf(o.api, repo, head);
    if (!run || run.status !== 'completed' || run.conclusion !== 'success')
      return full(`${at}의 통과한 check를 찾지 못했다`);
    // check가 남긴 표시로 실제로 본 트리, 비교 기준(base), test 실행을 확인한다. 대상 브랜치를 바꾼 PR은 check가 다시 돌지
    // 않아, 다른 base로 돈 실행이 같은 head의 통과로 남는다. base에 따라 test-effect 등이 보는 범위와 test 건너뛰기가 다르다
    const marks = await o.api(
      `repos/${repo}/check-runs/${Number(run.id)}/annotations?per_page=100`,
    );
    if (
      !Array.isArray(marks) ||
      !marks.some((m) => m?.title === TESTED_TITLE && m.message === testedMark(tree, parent))
    )
      return full(
        `${at}의 check가 이 트리를 병합 커밋의 부모와 비교해 test까지 돌렸다는 표시가 없다`,
      );
    return { same: true, reason: `${at}의 check가 같은 트리에서 test까지 통과했다` };
  } catch (e) {
    return full(`확인하지 못했다: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`);
  }
}
