// revert-check의 증거(10.3절): 대상 커밋의 main `check`가 실패했는가.
// GitHub Actions App이 만든 check run만 본다. 커밋 상태(status)는 봇 PAT도 같은 이름으로 쓸 수 있어 근거로 쓰지 않는다.
import type { TargetCheck } from '../gates/revert-check.ts';
import { ACTIONS_APP_ID } from './protection.ts';
import { SHA_RE } from './results.ts';

/** 필수 체크 `check`의 check run 이름(check.yml과 check-ready.yml의 job. main에서는 check.yml만 돈다) */
const CHECK_NAME = 'check';

interface RawRun {
  id?: unknown;
  name?: unknown;
  status?: unknown;
  conclusion?: unknown;
  started_at?: unknown;
  app?: { id?: unknown } | null;
}

/**
 * 그 커밋의 `check` run: 이름이 `check`이고 Actions App이 만든 것 가운데 가장 최근 것. 없으면 undefined, 조회 실패는 null.
 * 건너뛴 job은 이름이 `check`가 아니다
 */
export async function latestCheckOf(
  api: (path: string) => Promise<unknown>,
  repo: string,
  sha: string,
): Promise<RawRun | undefined | null> {
  if (!SHA_RE.test(sha) || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  let raw: unknown;
  try {
    raw = await api(
      `repos/${repo}/commits/${sha}/check-runs?check_name=${CHECK_NAME}&per_page=100`,
    );
  } catch {
    return null;
  }
  const runs = (raw as { check_runs?: unknown } | null)?.check_runs;
  if (!Array.isArray(runs)) return null;
  const mine = (runs as RawRun[]).filter(
    (r) => r?.name === CHECK_NAME && r.app?.id === ACTIONS_APP_ID,
  );
  if (!mine.length) return undefined;
  // 시작 시각이 없는 run은 아직 줄 서 있는 것이라 가장 최근으로 본다. 앞선 성공을 지금 결과로 읽지 않는다
  const key = (r: RawRun) => [String(r.started_at ?? '9999'), Number(r.id) || 0] as const;
  return mine.reduce((a, b) => {
    const [at, ai] = key(a);
    const [bt, bi] = key(b);
    return bt > at || (bt === at && bi > ai) ? b : a;
  });
}

/**
 * 대상 커밋의 `check` 결론. failure·timed_out은 'failure', success는 'success', 없거나 진행 중·취소·생략·그 밖은 'none',
 * 조회 실패는 null
 */
export async function targetCheckOf(
  api: (path: string) => Promise<unknown>,
  repo: string,
  sha: string,
): Promise<TargetCheck> {
  const latest = await latestCheckOf(api, repo, sha);
  if (latest === null) return null;
  if (!latest) return 'none';
  if (latest.status !== 'completed') return 'none';
  if (latest.conclusion === 'failure' || latest.conclusion === 'timed_out') return 'failure';
  return latest.conclusion === 'success' ? 'success' : 'none';
}
