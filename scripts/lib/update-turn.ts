// 갱신 차례(ADR-0008 F3, 4.5절): 뒤처진 PR의 main 병합 갱신을 한 번에 한 PR씩 한다.
// 차례는 원격 브랜치 하나(`update-turn`)다. 지우지 않고 빈 트리의 커밋을 이어 쌓으며, 끝 커밋의 메시지가 지금 차례다.
//   turn #<PR> by <작업자> at <ISO 시각> : 그 PR이 쥐었다
//   free by <작업자> at <ISO 시각>       : 비었다(브랜치가 없어도 비었다)
// 잡기·풀기·넘겨받기는 모두 "읽은 끝의 자식 커밋을 force 없이 push" 하나다. 그 사이 다른 작업자가 끝을 바꿨으면
// fast-forward가 아니라 거부되므로, 읽은 끝이 그대로일 때만 바뀐다(비교 후 교체).
import type { HarnessConfig } from './config.ts';
import { git, gitTry, identityEnv, revParse } from './git.ts';
import type { GitHubPort, PullRequest } from './github.ts';

export const TURN_BRANCH = 'update-turn';
const TURN_REF = `refs/heads/${TURN_BRANCH}`;

export interface TurnHolder {
  /** 차례를 쥔 PR. 메시지를 읽지 못했으면 null */
  pr: number | null;
  owner: string;
  /** 쥔 시각(ISO) */
  at: string;
}

export interface Turn {
  /** 원격 끝 커밋. 브랜치가 없으면 null */
  tip: string | null;
  /** 비었으면 null */
  holder: TurnHolder | null;
}

const CONTROL = /[\u0000-\u001f\u007f]/;

function parseTurn(subject: string): TurnHolder | null {
  if (/^free by .+ at \S+$/.test(subject)) return null;
  const m = /^turn #([1-9]\d*) by (.+) at (\S+)$/.exec(subject);
  if (!m || CONTROL.test(subject)) return { pr: null, owner: '', at: '' };
  return { pr: Number(m[1]), owner: m[2], at: m[3] };
}

/** 작업자 이름을 커밋 제목에 넣을 한 줄로 */
const ownerText = (owner: string) =>
  owner
    .split(/[\u0000- \u007f]+/)
    .join(' ')
    .trim() || '?';
const turnMessage = (o: { pr: number; owner: string; now: number }) =>
  `turn #${o.pr} by ${ownerText(o.owner)} at ${new Date(o.now).toISOString()}`;
const freeMessage = (o: { owner: string; now: number }) =>
  `free by ${ownerText(o.owner)} at ${new Date(o.now).toISOString()}`;

const firstLine = (s: string) => s.trim().split('\n')[0];

/** 원격의 지금 차례. 브랜치가 없으면 비었음이고, 조회 장애는 예외다 */
export function readTurn(cwd: string, remote: string): Turn {
  let why = '';
  // 조회와 fetch 사이에 끝이 바뀌면 한 번 다시 읽는다
  for (let i = 0; i < 2; i++) {
    const ls = gitTry(['ls-remote', '--heads', remote, TURN_REF], cwd);
    if (!ls.ok)
      throw new Error(
        `원격(${remote})의 갱신 차례 조회 실패: ${firstLine(ls.stderr) || `종료 코드 ${ls.code}`}`,
      );
    // ls-remote의 패턴은 꼬리 일치다. 정확히 그 브랜치만 본다
    const tip = ls.stdout
      .split('\n')
      .map((l) => l.trim().split('\t'))
      .find(([, ref]) => ref === TURN_REF)?.[0];
    if (!tip) return { tip: null, holder: null };
    const f = gitTry(['fetch', '--quiet', remote, TURN_REF], cwd);
    if (f.ok && revParse('FETCH_HEAD', cwd) === tip)
      return { tip, holder: parseTurn(git(['log', '-1', '--format=%s', tip], cwd)) };
    why = f.ok ? '읽는 사이에 바뀌었다' : firstLine(f.stderr);
  }
  throw new Error(`원격(${remote})의 갱신 차례를 받지 못했다: ${why}`);
}

/**
 * PR이 열려 있는지 GitHub에서 보는 함수를 만든다(낡은 차례 판단, 잡기 직전 확인). 조회 실패는 예외다.
 * `judged`: 갱신하기로 판단한 PR. 그 PR은 판단한 뒤 head가 바뀌어도 false다
 */
export const prOpenIn = (gh: GitHubPort, judged?: PullRequest) => (n: number) => {
  const pr = gh.getPR(n);
  return pr?.state === 'open' && (n !== judged?.number || pr.headSha === judged.headSha);
};

/** 낡은 차례인가: 쥔 지 `ttlMin`분이 지났거나, 쥔 PR이 열려 있지 않거나, 번호·시각을 읽지 못했다 */
export function isStale(
  holder: TurnHolder,
  now: number,
  ttlMin: number,
  prOpen: (pr: number) => boolean,
): boolean {
  const at = Date.parse(holder.at);
  if (holder.pr === null || Number.isNaN(at)) return true;
  return now - at >= ttlMin * 60_000 || !prOpen(holder.pr);
}

/**
 * 읽은 끝(`tip`)의 자식 커밋을 force 없이 push한다. `tip`이 null이면 브랜치를 새로 만든다.
 * 원격 끝이 `tip`이 아니면 거부되어 false다
 */
export function advance(cwd: string, remote: string, tip: string | null, message: string): boolean {
  const tree = git(['hash-object', '-w', '-t', 'tree', '/dev/null'], cwd);
  const sha = git(
    ['commit-tree', tree, ...(tip ? ['-p', tip] : []), '-m', message],
    cwd,
    identityEnv(cwd),
  );
  return gitTry(['push', '--quiet', remote, `${sha}:${TURN_REF}`], cwd).ok;
}

export type AcquireResult =
  /** `stale`: 넘겨받은 낡은 차례(없으면 null) */
  | { ok: true; stale: TurnHolder | null }
  /** `holder`: 차례를 쥔 다른 PR(읽지 못했으면 null) */
  | { ok: false; holder: TurnHolder | null; reason: string };

/**
 * 이 PR의 갱신 차례를 잡는다. 이미 쥐었으면 그대로 두고(낡았으면 시각을 새로 쓴다), 비었거나 낡았으면 잡는다.
 * 다른 PR이 낡지 않은 차례를 쥐었거나, 이 PR이 더 열려 있지 않거나(`prOpen`), 원격을 읽고 쓸 수 없으면 잡지 못한다.
 * 예외를 던지지 않는다
 */
export function acquireTurn(
  cwd: string,
  cfg: HarnessConfig,
  o: { pr: number; owner: string; now: number; prOpen: (pr: number) => boolean },
): AcquireResult {
  const { remote } = cfg.github;
  let holder: TurnHolder | null = null;
  try {
    // push가 거부되면(그 사이 바뀌었다) 한 번만 다시 읽어 판단한다
    for (let i = 0; i < 2; i++) {
      const turn = readTurn(cwd, remote);
      holder = turn.holder;
      const mine = holder?.pr === o.pr;
      const fresh = holder && !isStale(holder, o.now, cfg.limits.updateTurnMin, o.prOpen);
      if (fresh && !mine)
        return { ok: false, holder, reason: `PR #${holder?.pr}이 갱신 차례를 쥐고 있다` };
      // 판단한 뒤 닫힌 PR에 차례를 주면 다른 작업자가 바로 넘겨받아 둘이 함께 갱신한다. 잡기 직전에 다시 본다
      if (!o.prOpen(o.pr))
        return {
          ok: false,
          holder: null,
          reason: `PR #${o.pr}이 닫혔거나 판단한 뒤 head가 바뀌었다. 상태를 다시 확인하라`,
        };
      if (fresh) return { ok: true, stale: null };
      if (advance(cwd, remote, turn.tip, turnMessage(o)))
        return { ok: true, stale: mine ? null : holder };
    }
  } catch (e) {
    return { ok: false, holder: null, reason: firstLine((e as Error).message) };
  }
  return {
    ok: false,
    holder,
    reason: `원격(${remote})이 갱신 차례 push를 거부했다(그 사이 바뀌었거나 쓸 수 없다)`,
  };
}

/**
 * 이 PR이 쥔 차례를 푼다. 쥐지 않았거나 그 사이 바뀌었으면 false. 조회 장애는 예외다.
 * `turn`: 풀기로 판단할 때 본 차례. 주면 다시 읽지 않고 그 끝에서만 푼다: 판단한 뒤 같은 PR이 새로 잡은 차례는 풀지 않는다
 */
export function releaseTurn(
  cwd: string,
  cfg: HarnessConfig,
  o: { pr: number; owner: string; now: number; turn?: Turn },
): boolean {
  const { remote } = cfg.github;
  const turn = o.turn ?? readTurn(cwd, remote);
  return turn.holder?.pr === o.pr && advance(cwd, remote, turn.tip, freeMessage(o));
}

/** 낡은 차례를 비운다. 비웠으면 옛 차례, 아니면 null. 조회 장애는 예외다 */
export function releaseStaleTurn(
  cwd: string,
  cfg: HarnessConfig,
  o: { owner: string; now: number; prOpen: (pr: number) => boolean },
): TurnHolder | null {
  const { remote } = cfg.github;
  const { tip, holder } = readTurn(cwd, remote);
  if (!holder || !isStale(holder, o.now, cfg.limits.updateTurnMin, o.prOpen)) return null;
  return advance(cwd, remote, tip, freeMessage(o)) ? holder : null;
}

/** 쥔 차례를 사람이 읽을 글로: `PR #7 (작업자, 시각)`. 낡았으면 `낡음`을 붙인다 */
export function describeHolder(h: TurnHolder, stale = false): string {
  if (h.pr === null) return '알 수 없음 (차례 커밋의 메시지를 읽지 못함, 낡음)';
  return `PR #${h.pr} (${h.owner}, ${h.at}${stale ? ', 낡음' : ''})`;
}

/** 지금 차례 한 줄(`pr-state`, `update-turn --status`). 읽지 못하면 그 이유를 낸다 */
export function turnLine(
  cwd: string,
  cfg: HarnessConfig,
  prOpen: (pr: number) => boolean,
  now: number = Date.now(),
): { line: string; holder: TurnHolder | null; ok: boolean } {
  try {
    const { holder } = readTurn(cwd, cfg.github.remote);
    if (!holder) return { line: '갱신 차례: 비었음', holder, ok: true };
    const stale = isStale(holder, now, cfg.limits.updateTurnMin, prOpen);
    return { line: `갱신 차례: ${describeHolder(holder, stale)}`, holder, ok: true };
  } catch (e) {
    const why = firstLine((e as Error).message);
    return { line: `갱신 차례: 읽지 못함(${why})`, holder: null, ok: false };
  }
}
