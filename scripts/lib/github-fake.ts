// 테스트·스모크 테스트용 가짜 GitHub. 상태를 JSON 파일에 저장해 여러 프로세스가 공유한다.
// 자동 병합을 켜면(mergeMode=immediate) 로컬 bare 원격에서 squash merge를 흉내 낸다.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runSync } from './exec.ts';
import {
  GitHubError,
  newestFirst,
  type Change,
  type Comment,
  type CommitCheck,
  type GitHubPort,
  type Issue,
  type IssueHistory,
  type PullRequest,
} from './github.ts';

/**
 * 상태 파일의 댓글. `changes`가 없으면 만든 것 하나뿐이다(고친 적 없음).
 * `incomplete`는 이력을 다 읽지 못한 경우를 흉내 낸다.
 * `id`(댓글 번호)가 없는 옛 상태 파일의 댓글은 번호를 읽지 못한 것(빈 문자열)으로 돌려준다
 */
export interface FakeComment extends Omit<Comment, 'history' | 'id'> {
  id?: string;
  changes?: Change[];
  incomplete?: boolean;
}

/** 상태 파일의 Issue. 작성자 필드가 생기기 전 상태 파일은 `author`가 없다. `changes`는 FakeComment와 같다 */
interface FakeIssue extends Omit<Issue, 'author'> {
  author?: string;
  comments: FakeComment[];
  changes?: Change[];
  incomplete?: boolean;
}

function fromFakeIssue({ comments: _c, changes: _h, incomplete: _i, ...i }: FakeIssue): Issue {
  return { ...i, author: i.author ?? '' };
}

function fromFakeComment({ changes, incomplete, ...c }: FakeComment): Comment {
  return {
    ...c,
    id: c.id ?? '',
    history: { changes: changes ?? [{ by: c.author, at: c.createdAt }], complete: !incomplete },
  };
}

/** 앞 시각보다 늘 1ms 이상 뒤의 시각. 판정이 "엄격히 뒤"를 보므로 테스트에서 시각이 겹치지 않게 한다 */
function stamp(s: FakeState): string {
  const t = Math.max(Date.now(), (s.clock ?? 0) + 1);
  s.clock = t;
  return new Date(t).toISOString();
}

/** 다음 댓글 번호: 지금까지 준 번호와 상태에 있는 모든 댓글의 번호보다 크다(만들어진 순서대로 커진다) */
function nextCommentId(s: FakeState): string {
  let max = s.commentSeq ?? 0;
  for (const i of s.issues)
    for (const c of i.comments) if (c.id && /^\d+$/.test(c.id)) max = Math.max(max, Number(c.id));
  s.commentSeq = max + 1;
  return String(s.commentSeq);
}

/** 상태 파일의 PR. `headSha`는 저장하지 않고 읽을 때 원격 브랜치 끝으로 채운다 */
interface FakePR extends Omit<PullRequest, 'headSha'> {
  base: string;
}

export interface FakeState {
  me: string;
  owner: string;
  /** 병합을 흉내 낼 bare 원격 경로 */
  remote: string;
  mergeMode: 'immediate' | 'manual';
  /** 병합 전에 PR head에 대해 실행할 CI 명령(선택). 실패하면 checks=failure */
  ciCommand?: string;
  next: number;
  /** 마지막으로 준 시각(ms). stamp()가 쓴다 */
  clock?: number;
  /** 마지막으로 준 댓글 번호. nextCommentId()가 쓴다 */
  commentSeq?: number;
  /**
   * `comment`·`editComment`(봇 계정의 댓글 쓰기)의 실패 흉내(선택). 불릴 때마다 앞에서 하나를 꺼낸다.
   * - reject: 댓글을 남기지 않고 메시지에 `(HTTP 422)`가 든 GitHubError를 던진다(본문을 거부했다)
   * - lost: 댓글을 남긴 뒤 `(HTTP 422)`가 없는 GitHubError를 던진다(저장된 뒤 응답을 잃었다)
   * - down: 댓글을 남기지 않고 `(HTTP 422)`가 없는 GitHubError를 던진다
   * 제작자·다른 계정의 댓글을 흉내 내는 `ownerComment`·`commentAs`는 이 장치를 타지 않는다
   */
  commentFaults?: ('reject' | 'lost' | 'down')[];
  /** 본문의 길이가 이 값을 넘으면 댓글 쓰기가 reject처럼 던진다(선택) */
  commentMax?: number;
  /** 0보다 크면 `addLabel`이 GitHubError를 던지고 1을 줄인다(선택) */
  labelFaults?: number;
  /** `comment`·`editComment`가 받은 호출의 수(성공·실패를 합친다) */
  commentCalls?: number;
  issues: FakeIssue[];
  prs: FakePR[];
  /** branchInfo가 돌려줄 필수 체크(선택) */
  requiredChecks?: { context: string; app_id: number | null }[];
  /** tokenScopes가 돌려줄 권한 범위(선택). 없거나 null이면 머리말이 없는 것이다 */
  tokenScopes?: string[] | null;
  /** codeOwnerReviewRequired가 돌려줄 값(선택). 없거나 null이면 읽지 못한 것이다 */
  codeOwnerReview?: boolean | null;
  /** branchRules가 돌려줄 규칙 목록의 쪽들(선택). 없거나 null이면 읽지 못한 것이다(던진다) */
  branchRules?: unknown;
  /** 커밋 SHA → 그 커밋의 커밋 상태·check run 기록(setCheck가 쓴다) */
  checks?: Record<string, CommitCheck[]>;
  /** repoSlug가 돌려줄 저장소 이름(선택). 없으면 `fake/repo` */
  repo?: string;
  /** 실행 URL → runLog가 돌려줄 로그(선택). 없는 URL은 null이다 */
  runLogs?: Record<string, string>;
  /** 실행 URL → runLog가 불린 횟수(테스트가 "한 번만 읽는다"를 확인한다) */
  runLogReads?: Record<string, number>;
  /** rerunFailed가 받은 실행 번호(호출 순서대로) */
  reruns?: number[];
  /**
   * 병합에 필요한 체크와 출처(선택). 있으면 `ciCommand` 대신 "PR head에 그 출처의 가장 최근 결과가 모두 success인가"로
   * 병합을 정하고(브랜치 보호의 출처 지정 흉내), 초안 PR은 병합하지 않는다
   */
  mergeRequires?: {
    context: string;
    kind: 'status' | 'check-run';
    creator?: string;
    appId?: number;
  }[];
}

export function initFakeState(file: string, s: Partial<FakeState> & { remote: string }): FakeState {
  const state: FakeState = {
    me: 'harness-bot',
    owner: 'maker',
    mergeMode: 'immediate',
    next: 1,
    issues: [],
    prs: [],
    ...s,
  };
  writeFileSync(file, JSON.stringify(state, null, 2));
  return state;
}

/** 열린 Issue를 더한다. `author`를 생략하면 제작자(상태의 `owner`)가 만든 것으로 둔다 */
export function addFakeIssue(
  file: string,
  title: string,
  body: string,
  labels: string[] = [],
  author?: string,
): number {
  const s = JSON.parse(readFileSync(file, 'utf8')) as FakeState;
  const n = s.next++;
  s.issues.push({
    number: n,
    title,
    body,
    labels,
    state: 'open',
    createdAt: stamp(s),
    author: author ?? s.owner,
    comments: [],
  });
  writeFileSync(file, JSON.stringify(s, null, 2));
  return n;
}

function git(args: string[], cwd: string): string {
  const r = runSync('git', args, { cwd });
  if (r.code !== 0) throw new Error(`[fake-gh] git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

/** 상태를 읽고-고치고-쓰는 메서드. 작업자 프로세스 여러 개가 같은 상태 파일을 쓰므로 잠금 안에서 돈다 */
const MUTATORS = [
  'comment',
  'commentAs',
  'editComment',
  'editIssueAs',
  'editCommentAs',
  'addLabel',
  'removeLabel',
  'reopenIssue',
  'createIssue',
  'setCheck',
  'createPR',
  'setDraft',
  'enableAutoMerge',
  'tryMerge',
  'runLog',
  'rerunFailed',
] as const;

/** 이 프로세스가 상태 파일 잠금을 잡고 있는 깊이(잠금 안에서 다른 메서드를 부른다: enableAutoMerge → tryMerge) */
let lockDepth = 0;

const sleepSync = (ms: number) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

export class FakeGitHub implements GitHubPort {
  readonly kind = 'fake' as const;
  private file: string;
  constructor(file: string) {
    this.file = file;
    if (!existsSync(file)) throw new Error(`HARNESS_FAKE_GH 상태 파일이 없다: ${file}`);
    const self = this as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of MUTATORS) {
      const original = self[name].bind(this);
      self[name] = (...a: unknown[]) => this.locked(() => original(...a));
    }
  }
  /**
   * 상태 파일 잠금(`<파일>.lock` 폴더를 만드는 쪽이 갖는다) 안에서 실행한다. 작업자 프로세스 둘이 동시에
   * 읽고-고치고-쓰면 한쪽의 변경(만든 PR, 단 댓글)이 사라지고, 병합 흉내가 겹치면 원격 push가 거부된다
   */
  private locked<T>(fn: () => T): T {
    if (lockDepth > 0) {
      lockDepth++;
      try {
        return fn();
      } finally {
        lockDepth--;
      }
    }
    const dir = `${this.file}.lock`;
    const deadline = Date.now() + 900_000;
    for (;;) {
      try {
        mkdirSync(dir);
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        if (Date.now() > deadline)
          throw new Error(`[fake-gh] 상태 파일 잠금을 얻지 못했다: ${dir}`);
        sleepSync(20);
      }
    }
    lockDepth = 1;
    try {
      return fn();
    } finally {
      lockDepth = 0;
      rmdirSync(dir);
    }
  }
  branchInfo(): unknown {
    return { protection: { required_status_checks: { checks: this.load().requiredChecks ?? [] } } };
  }
  codeOwnerReviewRequired(): boolean | null {
    return this.load().codeOwnerReview ?? null;
  }
  branchRules(): unknown {
    const r = this.load().branchRules;
    if (r === undefined || r === null)
      throw new Error('가짜 GitHub: 상태 파일에 규칙 세트(branchRules)가 없다');
    return r;
  }
  tokenScopes(): string[] | null {
    return this.load().tokenScopes ?? null;
  }
  repoSlug(): string {
    return this.load().repo ?? 'fake/repo';
  }
  runLog(runUrl: string): string | null {
    const s = this.load();
    s.runLogReads ??= {};
    s.runLogReads[runUrl] = (s.runLogReads[runUrl] ?? 0) + 1;
    this.save(s);
    return s.runLogs?.[runUrl] ?? null;
  }
  rerunFailed(runId: number): void {
    const s = this.load();
    (s.reruns ??= []).push(runId);
    this.save(s);
  }
  private load(): FakeState {
    return JSON.parse(readFileSync(this.file, 'utf8')) as FakeState;
  }
  private save(s: FakeState): void {
    // 다른 프로세스가 쓰다 만 파일을 읽지 않게 임시 파일에 쓴 뒤 이름을 바꾼다
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 2));
    renameSync(tmp, this.file);
  }
  private issue(s: FakeState, n: number): FakeIssue {
    const i = s.issues.find((x) => x.number === n);
    if (i) return i;
    const pr = s.prs.find((x) => x.number === n);
    if (pr) {
      // PR도 Issue처럼 댓글·라벨을 받는다
      const shadow: FakeIssue = {
        number: n,
        title: pr.title,
        body: pr.body,
        labels: pr.labels,
        state: 'open',
        createdAt: '',
        author: '',
        comments: [],
      };
      s.issues.push({ ...shadow, state: 'closed' });
      return s.issues[s.issues.length - 1];
    }
    throw new Error(`[fake-gh] #${n} 없음`);
  }
  me(): string {
    return this.load().me;
  }
  listOpenIssues(): Issue[] {
    const s = this.load();
    const prNums = new Set(s.prs.map((p) => p.number));
    return s.issues.filter((i) => i.state === 'open' && !prNums.has(i.number)).map(fromFakeIssue);
  }
  getIssue(n: number): Issue {
    return fromFakeIssue(this.issue(this.load(), n));
  }
  issueHistory(n: number): IssueHistory {
    const i = this.issue(this.load(), n);
    return {
      title: i.title,
      body: i.body,
      changes: i.changes ?? [{ by: i.author ?? '', at: i.createdAt }],
      complete: !i.incomplete,
    };
  }
  comments(n: number): Comment[] {
    return this.issue(this.load(), n).comments.map(fromFakeComment);
  }
  comment(n: number, body: string): void {
    this.write(n, '게시', body, (s) =>
      this.issue(s, n).comments.push({
        id: nextCommentId(s),
        author: s.me,
        body,
        createdAt: stamp(s),
      }),
    );
  }
  editComment(id: number, body: string): void {
    this.write(id, '수정', body, (s) => {
      const c = s.issues.flatMap((i) => i.comments).find((x) => Number(x.id) === id);
      if (!c) throw new GitHubError(`[fake-gh] 댓글 ${id} 없음 (HTTP 404)`);
      c.changes ??= [{ by: c.author, at: c.createdAt }];
      c.body = body;
      c.changes.push({ by: s.me, at: stamp(s) });
    });
  }
  /** 봇 계정의 댓글 쓰기. `commentFaults`·`commentMax`의 실패를 흉내 낸다 */
  private write(n: number, what: string, body: string, apply: (s: FakeState) => void): void {
    const s = this.load();
    s.commentCalls = (s.commentCalls ?? 0) + 1;
    const fault = s.commentFaults?.shift();
    const rejected =
      fault === 'reject' || (s.commentMax !== undefined && body.length > s.commentMax);
    if (!rejected && fault !== 'down') apply(s);
    this.save(s);
    if (rejected)
      throw new GitHubError(`[fake-gh] #${n} 댓글 ${what} 실패: Validation Failed (HTTP 422)`);
    if (fault)
      throw new GitHubError(`[fake-gh] #${n} 댓글 ${what} 실패: 응답을 받지 못했다 (HTTP 502)`);
  }
  prComments(n: number): { id: number; author: string; body: string }[] {
    const s = this.load();
    // PR 번호는 댓글을 단 적이 없으면 Issue 목록에 없다
    if (!s.issues.some((i) => i.number === n) && s.prs.some((p) => p.number === n)) return [];
    return this.issue(s, n).comments.map((c, i) => ({
      id: Number(c.id ?? i + 1),
      author: c.author,
      body: c.body,
    }));
  }
  /** 테스트용: 제작자 답변 */
  ownerComment(n: number, body: string): void {
    this.commentAs(n, this.load().owner, body);
  }
  /** 테스트용: 임의 계정(외주 개발자, 대소문자가 다른 제작자 등)의 댓글 */
  commentAs(n: number, author: string, body: string): void {
    const s = this.load();
    this.issue(s, n).comments.push({ id: nextCommentId(s), author, body, createdAt: stamp(s) });
    this.save(s);
  }
  /** 테스트용: `by` 계정이 Issue 제목·본문을 고친다(변경 이력에 남는다) */
  editIssueAs(n: number, by: string, edit: { title?: string; body?: string }): void {
    const s = this.load();
    const i = this.issue(s, n);
    i.changes ??= [{ by: i.author ?? '', at: i.createdAt }];
    if (edit.title !== undefined) i.title = edit.title;
    if (edit.body !== undefined) i.body = edit.body;
    i.changes.push({ by, at: stamp(s) });
    this.save(s);
  }
  /** 테스트용: `by` 계정이 `index`번째 댓글 본문을 고친다 */
  editCommentAs(n: number, index: number, by: string, body: string): void {
    const s = this.load();
    const c = this.issue(s, n).comments[index];
    if (!c) throw new Error(`[fake-gh] #${n} 댓글 ${index} 없음`);
    c.changes ??= [{ by: c.author, at: c.createdAt }];
    c.body = body;
    c.changes.push({ by, at: stamp(s) });
    this.save(s);
  }
  addLabel(n: number, label: string): void {
    const s = this.load();
    if ((s.labelFaults ?? 0) > 0) {
      s.labelFaults = (s.labelFaults ?? 0) - 1;
      this.save(s);
      throw new GitHubError(`[fake-gh] #${n} 라벨 추가 실패 (HTTP 502)`);
    }
    const i = this.issue(s, n);
    if (!i.labels.includes(label)) i.labels.push(label);
    const pr = s.prs.find((p) => p.number === n);
    if (pr && !pr.labels.includes(label)) pr.labels.push(label);
    this.save(s);
  }
  removeLabel(n: number, label: string): void {
    const s = this.load();
    const i = this.issue(s, n);
    i.labels = i.labels.filter((l) => l !== label);
    this.save(s);
  }
  reopenIssue(n: number): void {
    const s = this.load();
    this.issue(s, n).state = 'open';
    this.save(s);
  }
  createIssue(p: { title: string; body: string }): number {
    const s = this.load();
    const number = s.next++;
    s.issues.push({
      number,
      title: p.title,
      body: p.body,
      labels: [],
      state: 'open',
      createdAt: stamp(s),
      author: s.me,
      comments: [],
    });
    this.save(s);
    return number;
  }
  /** 상태 파일의 PR → 포트의 PR. headSha는 원격 브랜치 끝(브랜치가 없으면 '') */
  private toPR(s: FakeState, { base: _b, ...p }: FakePR): PullRequest {
    const r = runSync('git', ['rev-parse', '--verify', '-q', `refs/heads/${p.head}`], {
      cwd: s.remote,
    });
    return { ...p, headSha: r.code === 0 ? r.stdout.trim() : '' };
  }
  listMyOpenPRs(): PullRequest[] {
    const s = this.load();
    return s.prs.filter((p) => p.state === 'open').map((p) => this.toPR(s, p));
  }
  findPRByBranch(branch: string): PullRequest | null {
    const s = this.load();
    const list = s.prs.filter((p) => p.head === branch);
    return list.length ? this.toPR(s, list[list.length - 1]) : null;
  }
  getPR(n: number): PullRequest | null {
    const s = this.load();
    const pr = s.prs.find((p) => p.number === n);
    return pr ? this.toPR(s, pr) : null;
  }
  commitChecks(sha: string): CommitCheck[] {
    return newestFirst([...(this.load().checks?.[sha] ?? [])]);
  }
  /** 테스트용: 커밋에 커밋 상태(기본)나 check run을 하나 더한다. 시각은 앞 기록보다 늘 뒤다 */
  setCheck(
    sha: string,
    c: Partial<Omit<CommitCheck, 'context' | 'at'>> & { context: string },
  ): void {
    const s = this.load();
    s.checks ??= {};
    (s.checks[sha] ??= []).push({
      kind: 'status',
      state: 'success',
      description: '',
      creator: '',
      appId: null,
      targetUrl: '',
      ...c,
      at: stamp(s),
    });
    this.save(s);
    // 자동 병합이 켜진 PR의 head면 GitHub처럼 병합 조건을 다시 본다
    for (const pr of s.prs) {
      if (pr.state === 'open' && pr.autoMerge && this.toPR(s, pr).headSha === sha)
        this.tryMerge(pr.number);
    }
  }
  createPR(p: {
    head: string;
    base: string;
    title: string;
    body: string;
    draft?: boolean;
  }): PullRequest {
    const s = this.load();
    const existing = s.prs.find((x) => x.head === p.head && x.state === 'open');
    if (existing) throw new Error(`[fake-gh] ${p.head}에 열린 PR이 이미 있다`);
    const n = s.next++;
    const pr: FakePR = {
      number: n,
      title: p.title,
      body: p.body,
      head: p.head,
      base: p.base,
      state: 'open',
      isDraft: !!p.draft,
      labels: [],
      url: `fake://pr/${n}`,
      mergeState: 'CLEAN',
      checks: 'pending',
      failingChecks: [],
      autoMerge: false,
    };
    s.prs.push(pr);
    this.save(s);
    return this.toPR(s, pr);
  }
  setDraft(n: number, draft: boolean): void {
    const s = this.load();
    const pr = s.prs.find((p) => p.number === n);
    if (!pr) throw new Error(`[fake-gh] PR #${n} 없음`);
    pr.isDraft = draft;
    this.save(s);
  }
  enableAutoMerge(n: number): void {
    const s = this.load();
    const pr = s.prs.find((p) => p.number === n);
    if (!pr) throw new Error(`[fake-gh] PR #${n} 없음`);
    pr.autoMerge = true;
    this.save(s);
    if (s.mergeMode === 'immediate') this.tryMerge(n);
  }
  /** 필수 체크(ciCommand)를 돌리고 통과하면 squash merge 한다 */
  tryMerge(n: number): boolean {
    const s = this.load();
    const pr = s.prs.find((p) => p.number === n);
    if (!pr || pr.state !== 'open' || !pr.autoMerge) return false;
    if (s.mergeRequires) {
      if (pr.isDraft) return false;
      const checks = newestFirst([...(s.checks?.[this.toPR(s, pr).headSha] ?? [])]);
      const ok = s.mergeRequires.every((w) => {
        const latest = checks.find(
          (c) =>
            c.context === w.context &&
            c.kind === w.kind &&
            (w.kind === 'status' ? c.creator === w.creator : c.appId === w.appId),
        );
        return latest?.state === 'success';
      });
      if (!ok) return false;
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'fake-gh-merge-'));
    try {
      git(['clone', '-q', s.remote, dir], tmpdir());
      git(['config', 'user.email', 'fake@github.invalid'], dir);
      git(['config', 'user.name', 'fake-github'], dir);
      git(['checkout', '-q', pr.base], dir);
      if (s.ciCommand && !s.mergeRequires) {
        git(['checkout', '-q', `origin/${pr.head}`], dir);
        const r = runSync('sh', ['-c', s.ciCommand], { cwd: dir, timeoutMs: 600_000 });
        git(['checkout', '-q', pr.base], dir);
        if (r.code !== 0) {
          pr.checks = 'failure';
          pr.failingChecks = ['check'];
          this.save(s);
          return false;
        }
      }
      git(['merge', '--squash', `origin/${pr.head}`], dir);
      git(['commit', '-q', '-m', `${pr.title} (#${pr.number})`], dir);
      git(['push', '-q', 'origin', pr.base], dir);
      git(['push', '-q', 'origin', '--delete', pr.head], dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    pr.state = 'merged';
    pr.checks = 'success';
    for (const m of pr.body.matchAll(/Closes #(\d+)/g)) {
      const i = s.issues.find((x) => x.number === Number(m[1]));
      if (i) i.state = 'closed';
    }
    this.save(s);
    return true;
  }
}
