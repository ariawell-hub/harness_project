// commit-msg 훅의 진입 파일(ADR-0010 결정 7). `.git/hooks/commit-msg`가 커밋 메시지 파일의 경로를 넘긴다.
// 작성 모델을 적기만 한다. 어떤 실패에도 종료 코드 0으로 끝나 커밋을 막지 않는다(적지 못한 커밋은 모르는 모델로 본다).
import os from 'node:os';
import path from 'node:path';
import { stampAuthor } from '../lib/author-model.ts';
import { loadConfig } from '../lib/config.ts';
import { DEFAULT_LEVELS, type ReviewLevel } from '../lib/review-level.ts';

try {
  let levels: ReviewLevel[];
  try {
    levels = loadConfig(path.resolve(import.meta.dirname, '..', '..')).review.levels;
  } catch {
    levels = DEFAULT_LEVELS;
  }
  const file = path.resolve(process.argv[2]);
  stampAuthor({ file, cwd: process.cwd(), env: process.env, home: os.homedir(), levels });
} catch (e) {
  const why = e instanceof Error ? e.message.split('\n')[0] : '알 수 없는 오류';
  process.stderr.write(`하네스: 커밋에 작성 모델을 적지 못했다 — ${why}\n`);
}
