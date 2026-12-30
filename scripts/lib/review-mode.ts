// 원격 기본 브랜치가 정한 판정 방식(ci.reviewMode, ADR-0010). gates는 그 설정으로 돈다. 메인 체크아웃은 뒤처져 있을 수 있다.
import { CONFIG_FILE, type HarnessConfig } from './config.ts';
import { showFile } from './git.ts';

/** 원격 기본 브랜치의 끝(마지막으로 fetch한 것)의 판정 방식. 읽지 못하거나 모르는 값이면 null */
export function remoteReviewMode(root: string, cfg: HarnessConfig): 'ci' | 'local' | null {
  // 짧은 이름(`origin/main`)은 같은 이름의 로컬 브랜치가 먼저 잡힌다
  const ref = `refs/remotes/${cfg.github.remote}/${cfg.github.defaultBranch}`;
  try {
    const text = showFile(root, ref, CONFIG_FILE);
    if (text === null) return null;
    const mode: unknown = JSON.parse(text)?.ci?.reviewMode;
    if (mode === undefined) return 'ci';
    return mode === 'ci' || mode === 'local' ? mode : null;
  } catch {
    return null;
  }
}
