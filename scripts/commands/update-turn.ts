// update-turn: 대화 세션이 뒤처진 PR을 갱신하기 전에 갱신 차례를 잡는다(ADR-0008 F3, 절차서 5절). worktree 안에서 부른다.
//   update-turn           : 이 브랜치의 PR이 갱신할 때(behind)면 차례를 잡는다. 아니면 이유를 알리고 1
//   update-turn --release : 이 PR이 쥔 차례를 푼다
//   update-turn --status  : 지금 차례만 보여 준다(원격을 바꾸지 않는다)
import type { HarnessConfig } from '../lib/config.ts';
import { gitTry, repoInfo, revParse, type RepoInfo } from '../lib/git.ts';
import { getGitHub, type GitHubPort, type PullRequest } from '../lib/github.ts';
import {
  acquireTurn,
  describeHolder,
  prOpenIn,
  readTurn,
  releaseTurn,
  turnLine,
} from '../lib/update-turn.ts';
import { log } from '../lib/util.ts';
import { describeVerdict } from '../runner/pr-state.ts';
import { inspectVerdict, verdictConfig } from './pr-state.ts';

interface Ctx {
  info: RepoInfo;
  cfg: HarnessConfig;
  gh: GitHubPort;
  worker: string;
}

function refuse(message: string): number {
  process.stderr.write(`update-turn: ${message}\n`);
  return 1;
}

const firstLine = (s: string) => s.trim().split('\n')[0];

/** 이 브랜치의 열린 PR. 없으면 null */
function openPr({ gh, info }: Ctx): PullRequest | null {
  const pr = gh.findPRByBranch(info.branch);
  return pr?.state === 'open' ? pr : null;
}

const noPr = ({ info }: Ctx) => refuse(`브랜치 ${info.branch}의 열린 PR이 없다`);

function status(x: Ctx): number {
  if (!openPr(x)) return noPr(x);
  const t = turnLine(x.info.root, x.cfg, prOpenIn(x.gh));
  if (!t.ok) return refuse(t.line);
  log(t.line);
  return 0;
}

function release(x: Ctx): number {
  const pr = openPr(x);
  if (!pr) return noPr(x);
  try {
    const turn = readTurn(x.info.root, x.cfg.github.remote);
    if (turn.holder?.pr !== pr.number) {
      log(`PR #${pr.number}은 갱신 차례를 쥐고 있지 않다`);
      return 0;
    }
    const o = { pr: pr.number, owner: x.worker, now: Date.now(), turn };
    if (!releaseTurn(x.info.root, x.cfg, o))
      return refuse('차례를 풀지 못했다(그 사이 바뀌었거나 원격에 쓸 수 없다)');
  } catch (e) {
    return refuse(firstLine((e as Error).message));
  }
  log(`PR #${pr.number}의 갱신 차례를 풀었다`);
  return 0;
}

/**
 * 원격을 최신으로 받은 뒤 PR을 한 번만 조회하고, 그 PR의 head와 체크로 판단해 그 번호로 차례를 잡는다.
 * 잡기 직전에 그 PR이 그대로인지(열려 있고 head가 같은지) 다시 본다(`acquireTurn`의 `prOpen`).
 * 뒤처짐과 PR head는 로컬의 원격 추적 브랜치로 본다
 */
function take(x: Ctx): number {
  const { info, cfg, gh } = x;
  const { remote, defaultBranch } = cfg.github;
  // 두 브랜치를 이름으로 받는다: 설정된 refspec이 main만 받는 클론에도 작업 브랜치의 추적 ref가 생긴다
  const specs = [defaultBranch, info.branch].map(
    (b) => `+refs/heads/${b}:refs/remotes/${remote}/${b}`,
  );
  const fetched = gitTry(['fetch', '--quiet', remote, ...specs], info.root);
  const pr = openPr(x);
  if (!pr) return noPr(x);
  if (!fetched.ok) return refuse(`원격(${remote}) fetch 실패: ${firstLine(fetched.stderr)}`);
  // push한 head가 PR에 아직 반영되지 않았으면 옛 head의 체크로 판단하지 않는다(4.5절)
  const pushed = revParse(`refs/remotes/${remote}/${info.branch}`, info.root);
  if (!pr.headSha || pushed !== pr.headSha)
    return refuse(
      `PR #${pr.number}의 head(${pr.headSha.slice(0, 12) || '?'})가 원격 브랜치(${pushed?.slice(0, 12) ?? '?'})와 다르다. push한 커밋이 PR에 반영되고 필수 체크가 끝난 뒤 다시 실행하라`,
    );
  // 필수 체크 설정이 없는 리포는 runner처럼 체크 요약의 실패를 먼저 본다
  if (cfg.ci.requiredChecks.length === 0 && pr.checks === 'failure')
    return refuse(`PR #${pr.number}의 체크가 실패했다: ${pr.failingChecks.join(', ')}`);
  const { verdict } = inspectVerdict(info.root, cfg, gh, pr);
  if (verdict.kind !== 'behind') {
    const next =
      verdict.kind === 'approval'
        ? '제작자 승인 뒤에 갱신한다(main이 PR 파일을 바꿔 승인 요청 전에 병합해 두는 갱신은 차례 없이 한다, 절차서 5절)'
        : verdict.kind === 'conflict'
          ? '충돌은 차례 없이 바로 푼다(절차서 5절)'
          : '필수 체크가 모두 통과하고 main에 뒤처졌을 때만 차례를 잡는다';
    return refuse(
      `PR #${pr.number}은 지금 차례를 잡지 않는다: ${next}\n분류: ${describeVerdict(verdict)}`,
    );
  }
  const o = { pr: pr.number, owner: x.worker, now: Date.now(), prOpen: prOpenIn(gh, pr) };
  const t = acquireTurn(info.root, cfg, o);
  if (!t.ok) {
    const at = Date.parse(t.holder?.at ?? '');
    if (!t.holder || t.holder.pr === null || Number.isNaN(at)) return refuse(t.reason);
    const until = new Date(at + cfg.limits.updateTurnMin * 60_000).toISOString();
    return refuse(
      `다른 PR이 갱신 차례를 쥐고 있다: ${describeHolder(t.holder)}\n그 PR이 병합되거나 ${until}이 지나면 잡을 수 있다. 기다리는 동안 다른 일을 한다`,
    );
  }
  if (t.stale) log(`낡은 차례를 넘겨받았다: ${describeHolder(t.stale)}`);
  log(
    `PR #${pr.number}의 차례를 잡았다 → \`git merge ${remote}/${defaultBranch}\` 뒤 check·push(절차서 5절)`,
  );
  return 0;
}

export function updateTurn(
  cwd: string,
  o: { release: boolean; status: boolean; worker: string; github?: GitHubPort },
): number {
  if (o.release && o.status) {
    process.stderr.write('update-turn: --release와 --status는 함께 쓰지 않는다\n');
    return 2;
  }
  const info = repoInfo(cwd);
  if (info.isMainCheckout || !info.branch)
    return refuse('작업 worktree 안에서 실행하라(main 체크아웃에서는 갱신하지 않는다)');
  const gh = o.github ?? getGitHub(info.root);
  const x: Ctx = { info, cfg: verdictConfig(info), gh, worker: o.worker };
  if (o.status) return status(x);
  return o.release ? release(x) : take(x);
}
