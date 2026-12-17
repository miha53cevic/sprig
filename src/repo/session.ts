// One open repository (a tab): its snapshot, kept fresh while the tab is in front (the watcher, and
// a fetch every few minutes), and every read and write the page asks of it. Writes run one at a
// time (a queue), each followed by a refresh; one that can be undone leaves an Undo for 30 s.
// The page names branches, worktrees and stashes; each is checked against the snapshot here.
// No Electron: the main process gives it what it needs (settings, gh's PRs, the avatars).

import { realpathSync } from 'node:fs';
import { onBase, pickedFrom } from '../git/cherry.ts';
import { changedFiles, commitFiles, fileDiff, fileDiffWhole } from '../git/diff.ts';
import { layoutLanes } from '../git/lanes.ts';
import { readCommit, readLog, readMessage, readRange } from '../git/log.ts';
import * as ops from '../git/ops.ts';
import { baseRef, defaultBranch, readBranches, readRefs, readTags } from '../git/refs.ts';
import { cleanMessage, git, GitError, gitRaw } from '../git/run.ts';
import { dropStash, readStashes, restoreStash, stashFiles } from '../git/stashes.ts';
import { readOperation, readStatus } from '../git/status.ts';
import { readWorktrees } from '../git/worktrees.ts';
import type {
  DeletePreview,
  DropKind,
  DropPreview,
  PushPreview,
  WorktreeRemovePreview,
  WriteResult,
} from '../shared/contract.ts';
import type { RepoSettings } from '../shared/settings.ts';
import type {
  BranchDetail,
  CleanupPreview,
  CommitDetail,
  DiffResult,
  DiffSpec,
  GhStatus,
  GraphRow,
  Pr,
  RepoSnapshot,
  StashDetail,
  StatusDetail,
  WorktreeCandidate,
} from '../shared/types.ts';
import { branchCandidates, worktreeCandidates } from './cleanup.ts';
import { Watcher } from './watch.ts';

/** How long an Undo stays offered (the page shows it in the bar as long) */
const UNDO_MS = 30_000;
/** A fetch on focus waits at least this long after the last one */
const FOCUS_FETCH_MS = 60_000;
/** A branch's menu fetches it when its count is older than this */
const STALE_BRANCH_MS = 30_000;

export interface SessionHost {
  repoSettings(): RepoSettings;
  /** The app's protected branches */
  protectedBranches(): string[];
  fetchMinutes(): number;
  ghKind(): GhStatus['kind'];
  /** origin's PRs by head branch; null: none known (no gh, not GitHub) */
  prs(root: string): Map<string, Pr> | null;
  /** Asks gh for the PRs again (after a fetch); resolves when known */
  refreshPrs(root: string): Promise<void>;
  /** Authors seen in the graph: the avatars look up those they don't know */
  authors(root: string, authors: { email: string; sha: string }[]): void;
  /** A new snapshot for the page */
  changed(snapshot: RepoSnapshot): void;
}

const message = (error: unknown) =>
  error instanceof GitError ? error.message : error instanceof Error ? error.message : String(error);

const fail = (error: unknown, code?: Extract<WriteResult, { ok: false }>['code']): WriteResult => ({
  ok: false,
  error: message(error),
  ...(code && { code }),
});

export class RepoSession {
  readonly root: string;
  readonly name: string;
  snapshot: RepoSnapshot | null = null;
  private readonly host: SessionHost;
  private watcher: Watcher | null = null;
  private fetchTimer: ReturnType<typeof setInterval> | null = null;
  private refreshing: Promise<void> | null = null;
  private again = false;
  private queue: Promise<unknown> = Promise.resolve();
  private undos = new Map<number, { label: string; run: () => Promise<void>; until: number }>();
  private nextUndo = 1;
  private fetchedAt: number | null = null;
  private fetching = false;
  private fetchError: string | null = null;
  private branchFetchedAt = new Map<string, number>();
  private active = false;

  constructor(root: string, host: SessionHost) {
    this.root = root;
    this.name = root.split('/').filter(Boolean).at(-1) ?? root;
    this.host = host;
  }

  // ---- being in front ----

  /** The tab came to the front: refresh, watch, and fetch on the interval (and now, if due). */
  async activate(): Promise<void> {
    if (this.active) return;
    this.active = true;
    if (!this.watcher) {
      const common = await gitRaw(this.root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
      const folders = [this.root];
      if (common.code === 0 && !common.stdout.trim().startsWith(this.root + '/')) folders.push(common.stdout.trim());
      this.watcher = new Watcher(folders, () => void this.refresh());
    }
    this.watcher.start();
    this.restartFetchTimer();
    await this.refresh();
    if (this.fetchedAt === null || Date.now() - this.fetchedAt > this.host.fetchMinutes() * 60_000) void this.fetch();
  }

  /** Another tab came to the front: this one does nothing until it's back. */
  deactivate(): void {
    this.active = false;
    this.watcher?.stop();
    if (this.fetchTimer) clearInterval(this.fetchTimer);
    this.fetchTimer = null;
  }

  dispose(): void {
    this.deactivate();
    this.watcher = null;
  }

  /** The fetch interval changed (settings). */
  restartFetchTimer(): void {
    if (this.fetchTimer) clearInterval(this.fetchTimer);
    this.fetchTimer = null;
    const minutes = this.host.fetchMinutes();
    if (this.active && minutes > 0) this.fetchTimer = setInterval(() => void this.fetch(), minutes * 60_000);
  }

  /** The window got the focus: fetch if the last one is over a minute old. */
  focused(): void {
    if (!this.active || this.host.fetchMinutes() === 0) return;
    if (this.fetchedAt === null || Date.now() - this.fetchedAt > FOCUS_FETCH_MS) void this.fetch();
  }

  // ---- the snapshot ----

  /** Reads everything again; a refresh asked for while one runs runs once more after it. */
  refresh(): Promise<void> {
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.again = false;
        try {
          this.snapshot = await this.read();
          this.host.changed(this.snapshot);
        } catch (error) {
          console.error('sprig: refresh failed', error);
        }
      } while (this.again);
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async read(): Promise<RepoSnapshot> {
    const settings = this.host.repoSettings();
    const raw = await readRefs(this.root);
    const locals = raw.filter((ref) => ref.ref.startsWith('refs/heads/')).map((ref) => ref.ref.slice(11));
    const fallback = await defaultBranch(this.root, locals);
    const mergedInto = [...new Set([fallback, ...settings.mergedInto].filter((name): name is string => !!name))];
    const compareWith = settings.compareWith ?? fallback ?? 'main';
    const prs = this.host.prs(this.root) ?? new Map();
    const protectedNames = [...new Set([...this.host.protectedBranches(), ...settings.protectedBranches])];
    const [{ branches, remotes }, stashes, tags, status, operation, headRaw, origin] = await Promise.all([
      readBranches(this.root, { mergedInto, compareWith, prs, protectedNames }, raw),
      readStashes(this.root),
      readTags(this.root),
      readStatus(this.root),
      readOperation(this.root),
      gitRaw(this.root, ['rev-parse', 'HEAD']),
      gitRaw(this.root, ['remote', 'get-url', 'origin']),
    ]);
    const merged = new Set(branches.filter((branch) => branch.state === 'merged').map((branch) => branch.name));
    const head = branches.find((branch) => branch.head)?.name ?? null;
    const worktrees = await readWorktrees(this.root, (branch) => !!branch && merged.has(branch));
    return {
      root: this.root,
      name: this.name,
      head,
      headSha: headRaw.stdout.trim(),
      defaultBranch: fallback,
      compareWith,
      mergedInto,
      branches,
      remotes,
      worktrees,
      stashes,
      tags,
      staged: status.staged.length,
      unstaged: status.unstaged.length,
      uncommitted: new Set([...status.staged, ...status.unstaged].map((file) => file.path)).size,
      operation,
      fetchedAt: this.fetchedAt,
      fetching: this.fetching,
      fetchError: this.fetchError,
      hasOrigin: origin.code === 0,
      gh: this.host.ghKind(),
    };
  }

  /** The graph: up to `limit` commits with their lanes; `more` when there are older ones. */
  async graph(limit: number): Promise<{ rows: GraphRow[]; more: boolean }> {
    const commits = await readLog(this.root, limit + 1);
    const more = commits.length > limit;
    const rows = layoutLanes(commits.slice(0, limit));
    this.host.authors(
      this.root,
      rows.slice(0, 300).map((row) => ({ email: row.commit.email, sha: row.commit.sha })),
    );
    return { rows, more };
  }

  // ---- details ----

  /** A worktree's folder, when the page names one this repository has. */
  private worktreePath(path: string | null): string | null {
    if (path === null) return this.root;
    return this.snapshot?.worktrees.find((worktree) => worktree.path === path)?.path ?? null;
  }

  async status(worktree: string | null): Promise<StatusDetail> {
    const cwd = this.worktreePath(worktree);
    if (!cwd) return { staged: [], unstaged: [] };
    return readStatus(cwd);
  }

  async commit(sha: string): Promise<CommitDetail | null> {
    const commit = await readCommit(this.root, sha);
    if (!commit) return null;
    const [text, files] = await Promise.all([readMessage(this.root, sha), commitFiles(this.root, sha, commit.parents)]);
    return { commit, message: text, files };
  }

  private branchNamed(name: string) {
    return this.snapshot?.branches.find((branch) => branch.name === name) ?? null;
  }

  private refSet(): Set<string> {
    const refs = new Set<string>();
    for (const branch of this.snapshot?.branches ?? []) refs.add('refs/heads/' + branch.name);
    for (const remote of this.snapshot?.remotes ?? []) refs.add('refs/remotes/' + remote.name);
    return refs;
  }

  async branch(name: string): Promise<BranchDetail | null> {
    const branch = this.branchNamed(name);
    const remote = this.snapshot?.remotes.find((entry) => entry.name === name);
    if (!branch && !remote) return null;
    const baseName = branch?.base ?? this.snapshot?.compareWith ?? 'main';
    const base = baseRef(baseName, this.refSet()) ?? baseName;
    const ref = branch ? 'refs/heads/' + name : 'refs/remotes/' + name;
    const [commits, picks, files] = await Promise.all([
      readRange(this.root, `${base}..${ref}`),
      onBase(this.root, base, ref),
      changedFiles(this.root, [`${base}...${ref}`]),
    ]);
    const withMarks = await Promise.all(
      commits.map(async (commit) => ({
        ...commit,
        // on the base under another commit; found by patch but not matched to one: the same change
        onBaseAs: picks.has(commit.sha) ? (picks.get(commit.sha) ?? 'same change') : null,
        pickedFrom: pickedFrom(await readMessage(this.root, commit.sha)),
      })),
    );
    const behind = branch?.behindBase ?? 0;
    return {
      name,
      base: baseName,
      behindBase: behind,
      commits: withMarks,
      files,
      add: files.reduce((sum, file) => sum + (file.add ?? 0), 0),
      del: files.reduce((sum, file) => sum + (file.del ?? 0), 0),
    };
  }

  async stash(sha: string): Promise<StashDetail | null> {
    const stash = (await readStashes(this.root)).find((entry) => entry.sha === sha);
    if (!stash) return null;
    return { stash, files: await stashFiles(this.root, stash.index) };
  }

  async diff(spec: DiffSpec, whole: boolean): Promise<DiffResult> {
    let cwd = this.root;
    let parent: string | null = null;
    if ((spec.kind === 'staged' || spec.kind === 'unstaged') && spec.cwd) {
      const found = this.worktreePath(spec.cwd);
      if (!found) return { patch: null, reason: 'empty', lines: 0 };
      cwd = found;
    }
    if (spec.kind === 'commit') parent = (await readCommit(this.root, spec.sha))?.parents[0] ?? null;
    if (spec.kind === 'branch') {
      const base = baseRef(spec.base, this.refSet()) ?? spec.base;
      const branch = this.branchNamed(spec.branch) ? 'refs/heads/' + spec.branch : 'refs/remotes/' + spec.branch;
      spec = { ...spec, base, branch };
    }
    return whole ? fileDiffWhole(cwd, spec, parent) : fileDiff(cwd, spec, parent);
  }

  // ---- writes ----

  /** One write at a time; a refresh after each, whatever happened. */
  private write(run: () => Promise<WriteResult>): Promise<WriteResult> {
    const next = this.queue.then(async () => {
      try {
        return await run();
      } catch (error) {
        return fail(error);
      } finally {
        await this.refresh();
      }
    });
    this.queue = next.catch(() => {});
    return next;
  }

  private offerUndo(label: string, run: () => Promise<void>): number {
    const id = this.nextUndo++;
    const now = Date.now();
    for (const [key, undo] of this.undos) if (undo.until < now) this.undos.delete(key);
    this.undos.set(id, { label, run, until: now + UNDO_MS });
    return id;
  }

  private done(text: string, undo?: { label: string; run: () => Promise<void> }): WriteResult {
    return { ok: true, message: text, undo: undo ? this.offerUndo(undo.label, undo.run) : null };
  }

  undo(id: number): Promise<WriteResult> {
    return this.write(async () => {
      const undo = this.undos.get(id);
      this.undos.delete(id);
      if (!undo || undo.until < Date.now()) return { ok: false, error: 'Too late to undo that.' };
      await undo.run();
      return this.done('Undone: ' + undo.label);
    });
  }

  /** Fetches everything (git fetch --all --prune), then asks gh for the PRs. */
  async fetch(): Promise<WriteResult> {
    if (this.fetching) return { ok: true, message: 'Already fetching', undo: null };
    if (!this.snapshot?.hasOrigin && this.snapshot) return { ok: true, message: 'No remote to fetch from', undo: null };
    this.fetching = true;
    if (this.snapshot) this.host.changed({ ...this.snapshot, fetching: true });
    try {
      await ops.fetchAll(this.root);
      this.fetchedAt = Date.now();
      this.fetchError = null;
      await this.host.refreshPrs(this.root);
      return { ok: true, message: 'Fetched', undo: null };
    } catch (error) {
      this.fetchError = message(error);
      return fail(error);
    } finally {
      this.fetching = false;
      await this.refresh();
    }
  }

  /** A branch's menu opened: fetch just it when its count may be stale. */
  async fetchBranch(name: string): Promise<void> {
    const branch = this.branchNamed(name);
    if (!branch?.upstream?.startsWith('origin/') || branch.upstreamGone) return;
    const last = Math.max(this.branchFetchedAt.get(name) ?? 0, this.fetchedAt ?? 0);
    if (Date.now() - last < STALE_BRANCH_MS) return;
    this.branchFetchedAt.set(name, Date.now());
    try {
      await ops.fetchBranch(this.root, branch.upstream.slice('origin/'.length));
      await this.refresh();
    } catch {
      // the menu keeps its count; a real fetch says what's wrong
    }
  }

  switchTo(name: string): Promise<WriteResult> {
    return this.write(async () => {
      const branch = this.branchNamed(name);
      if (branch?.head) return this.done(`Already on ${name}`);
      if (branch?.worktree) {
        return { ok: false, code: 'elsewhere', error: `${name} is checked out in ${branch.worktree}.` };
      }
      const local = this.snapshot?.branches.find((entry) => entry.name === name.slice(name.indexOf('/') + 1));
      if (!branch && local?.worktree) {
        return { ok: false, code: 'elsewhere', error: `${local.name} is checked out in ${local.worktree}.` };
      }
      try {
        const switched = await ops.switchBranch(this.root, name);
        return this.done(
          branch ? `Checked out ${switched}` : `Checked out ${switched} (new local branch tracking ${name})`,
        );
      } catch (error) {
        const text = message(error);
        if (/already (checked out|used by worktree) at '([^']+)'/.test(text)) return fail(error, 'elsewhere');
        return fail(error);
      }
    });
  }

  create(name: string, from: string, checkout: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const undo = await ops.createBranch(this.root, name, from, checkout);
      return this.done(`Created ${name}${checkout ? ' and checked it out' : ''}`, {
        label: 'create ' + name,
        run: async () => {
          if (checkout) throw new Error(`${name} is checked out; switch away first.`);
          await undo();
        },
      });
    });
  }

  rename(from: string, to: string): Promise<WriteResult> {
    return this.write(async () => {
      if (!this.branchNamed(from)) return { ok: false, error: `There's no branch ${from}.` };
      const undo = await ops.renameBranch(this.root, from, to);
      return this.done(`Renamed ${from} to ${to}`, { label: 'rename', run: undo });
    });
  }

  async deletePreview(name: string): Promise<DeletePreview | null> {
    const branch = this.branchNamed(name);
    if (!branch || branch.head) return null;
    const lost = await ops.unmergedCommits(this.root, name);
    return {
      name,
      lost,
      worktree: branch.worktree,
      onOrigin: !!branch.upstream && !branch.upstreamGone,
      pr: branch.pr?.number ?? null,
    };
  }

  delete(name: string, force: boolean, alsoRemote: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const branch = this.branchNamed(name);
      if (!branch) return { ok: false, error: `There's no branch ${name}.` };
      if (branch.head) return { ok: false, error: `${name} is checked out here; switch away first.` };
      const undos: (() => Promise<void>)[] = [];
      if (branch.worktree) {
        const worktree = this.snapshot?.worktrees.find((entry) => entry.path === branch.worktree);
        if (worktree?.dirty)
          return { ok: false, error: `${name} is checked out in ${branch.worktree}, which has changes.` };
        await ops.removeWorktree(this.root, branch.worktree, false);
      }
      undos.push(await ops.deleteBranch(this.root, name, force));
      let remoteNote = '';
      if (alsoRemote && branch.upstream && !branch.upstreamGone) {
        await ops.deleteRemoteBranch(this.root, branch.upstream);
        remoteNote = ' and on origin';
      }
      return this.done(`Deleted ${name}${remoteNote}`, {
        label: 'delete ' + name,
        run: async () => {
          for (const undo of undos) await undo();
        },
      });
    });
  }

  pull(name: string, mode: 'ff' | 'rebase' | 'merge'): Promise<WriteResult> {
    return this.write(async () => {
      const branch = this.branchNamed(name);
      if (!branch) return { ok: false, error: `There's no branch ${name}.` };
      if (!branch.upstream) return { ok: false, error: `${name} doesn't track a branch on origin.` };
      if (branch.head || branch.worktree) {
        const cwd = branch.worktree ?? this.root;
        await ops.fetchAll(cwd).catch(() => {});
        if (mode === 'ff' && (await ops.hasDiverged(cwd))) {
          return { ok: false, code: 'diverged', error: `${name} and origin have each moved on.` };
        }
        const undo = await ops.pullCurrent(cwd, mode);
        return this.done(`Pulled ${name}`, { label: 'pull ' + name, run: undo });
      }
      try {
        const undo = await ops.pullOther(this.root, name);
        return this.done(`Pulled ${name}`, { label: 'pull ' + name, run: undo });
      } catch (error) {
        if (/non-fast-forward|rejected/.test(message(error))) {
          return {
            ok: false,
            code: 'diverged',
            error: `${name} and origin have each moved on: check it out to pull with a rebase or a merge.`,
          };
        }
        throw error;
      }
    });
  }

  async pushPreview(name: string): Promise<PushPreview | null> {
    const branch = this.branchNamed(name);
    if (!branch) return null;
    const force = !!branch.upstream && !branch.upstreamGone && branch.behind > 0 && branch.ahead > 0;
    return { name, force, ahead: branch.ahead, lost: force ? await ops.lostOnForcePush(this.root, name) : [] };
  }

  push(name: string, force: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const branch = this.branchNamed(name);
      if (!branch) return { ok: false, error: `There's no branch ${name}.` };
      if (!this.snapshot?.hasOrigin) return { ok: false, error: 'This repository has no origin to push to.' };
      try {
        await ops.push(this.root, name, force, !branch.upstream || branch.upstreamGone);
      } catch (error) {
        if (/rejected|non-fast-forward|stale info/.test(message(error)) && !force) {
          return { ok: false, code: 'force', error: `origin has commits ${name} doesn't. Pull first, or force push.` };
        }
        throw error;
      }
      return this.done(force ? `Force pushed ${name}` : `Pushed ${name}`);
    });
  }

  // ---- drag and drop ----

  /** Where a branch is checked out: this folder, another worktree, or nowhere. */
  private where(name: string): string | null {
    const branch = this.branchNamed(name);
    if (!branch) return null;
    return branch.head ? this.root : branch.worktree;
  }

  async dropPreview(a: string, b: string): Promise<DropPreview | null> {
    const branchA = this.branchNamed(a);
    const isRemoteB = this.snapshot?.remotes.some((remote) => remote.name === b);
    if (!branchA || (!this.branchNamed(b) && !isRemoteB) || a === b) return null;
    const refB = this.branchNamed(b) ? 'refs/heads/' + b : 'refs/remotes/' + b;
    const counts = await gitRaw(this.root, ['rev-list', '--left-right', '--count', `${refB}...refs/heads/${a}`]);
    const [behindA, aheadA] = counts.stdout.trim().split(/\s+/).map(Number);
    const dirty = this.snapshot!.unstaged + this.snapshot!.staged > 0;
    const whereA = this.where(a);
    const whereB = isRemoteB ? null : this.where(b);
    const busy = (where: string | null) =>
      (where ? (this.snapshot!.worktrees.find((w) => w.path === where)?.dirty ?? 0) : 0) > 0;
    const rebaseWhere = whereA ?? this.root;
    const rebaseBlocked = whereA ? busy(whereA) : dirty;
    const mergeWhere = whereB ?? this.root;
    const mergeBlocked = isRemoteB
      ? 'a remote branch can only be rebased onto'
      : whereB
        ? busy(whereB)
          ? `${whereB} has changes not committed`
          : null
        : dirty
          ? 'this folder has changes not committed'
          : null;
    const canFf = !isRemoteB && (await ops.canFastForward(this.root, refB, 'refs/heads/' + a));
    return {
      a,
      b,
      aheadA: aheadA || 0,
      behindA: behindA || 0,
      options: [
        {
          kind: 'rebase',
          possible: !rebaseBlocked && (behindA ?? 0) > 0,
          why: rebaseBlocked
            ? `${rebaseWhere === this.root ? 'this folder' : rebaseWhere} has changes not committed`
            : (behindA ?? 0) === 0
              ? `${a} already has every commit of ${b}`
              : null,
          where: whereA ? (whereA === this.root ? null : whereA) : null,
        },
        {
          kind: 'merge',
          possible: !mergeBlocked && (aheadA ?? 0) > 0,
          why: mergeBlocked ?? ((aheadA ?? 0) === 0 ? `${b} already has every commit of ${a}` : null),
          where: mergeWhere === this.root ? null : mergeWhere,
        },
        {
          kind: 'ff',
          possible: canFf && (aheadA ?? 0) > 0 && !(whereB && busy(whereB)),
          why: isRemoteB
            ? null
            : !canFf
              ? `${b} has commits ${a} doesn't`
              : (aheadA ?? 0) === 0
                ? 'nothing to move'
                : null,
          where: whereB && whereB !== this.root ? whereB : null,
        },
      ],
    };
  }

  drop(a: string, b: string, kind: DropKind): Promise<WriteResult> {
    return this.write(async () => {
      const preview = await this.dropPreview(a, b);
      const option = preview?.options.find((entry) => entry.kind === kind);
      if (!preview || !option?.possible) return { ok: false, error: option?.why ?? "That can't be done." };
      try {
        if (kind === 'rebase') {
          const whereA = this.where(a);
          const undo = await ops.rebase(whereA ?? this.root, a, b, whereA !== null);
          return this.done(`Rebased ${a} onto ${b}`, { label: 'rebase', run: undo });
        }
        if (kind === 'merge') {
          const whereB = this.where(b);
          let cwd = whereB;
          if (!cwd) {
            await ops.switchBranch(this.root, b);
            cwd = this.root;
          }
          const undo = await ops.merge(cwd, a);
          return this.done(`Merged ${a} into ${b}`, { label: 'merge', run: undo });
        }
        const undo = await ops.fastForward(this.root, b, 'refs/heads/' + a, this.where(b));
        return this.done(`Fast-forwarded ${b} to ${a}`, { label: 'fast-forward', run: undo });
      } catch (error) {
        const operation = await readOperation(this.where(kind === 'rebase' ? a : b) ?? this.root).catch(() => null);
        if (operation)
          return {
            ok: false,
            code: 'conflicts',
            error: `Stopped for conflicts in ${operation.conflicts.length} file${operation.conflicts.length === 1 ? '' : 's'}.`,
          };
        throw error;
      }
    });
  }

  operation(action: 'continue' | 'skip' | 'abort'): Promise<WriteResult> {
    return this.write(async () => {
      const operation = await readOperation(this.root);
      if (!operation) return { ok: false, error: 'Nothing is in progress here.' };
      if (action === 'continue') {
        try {
          await ops.continueOperation(this.root, operation.kind);
        } catch (error) {
          const next = await readOperation(this.root);
          if (next && next.conflicts.length)
            return { ok: false, code: 'conflicts', error: cleanMessage(message(error)) };
          throw error;
        }
        const next = await readOperation(this.root);
        return this.done(
          next ? `Continued: conflicts in ${next.conflicts.length} files` : `Finished the ${operation.kind}`,
        );
      }
      if (action === 'skip') {
        if (operation.kind === 'merge') return { ok: false, error: 'A merge has nothing to skip.' };
        await ops.skipOperation(this.root, operation.kind);
        return this.done('Skipped that commit');
      }
      await ops.abortOperation(this.root, operation.kind);
      return this.done(`Aborted the ${operation.kind}`);
    });
  }

  // ---- worktrees ----

  async worktreePreview(path: string): Promise<WorktreeRemovePreview | null> {
    const worktree = this.snapshot?.worktrees.find((entry) => entry.path === path);
    if (!worktree || worktree.main || worktree.current) return null;
    const dirty = worktree.prunable
      ? []
      : await readStatus(path).then(
          (status) => [...new Set([...status.staged, ...status.unstaged].map((file) => file.path))],
          () => [],
        );
    return { path, branch: worktree.branch, dirty };
  }

  removeWorktree(path: string, force: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const worktree = this.snapshot?.worktrees.find((entry) => entry.path === path);
      if (!worktree || worktree.main || worktree.current)
        return { ok: false, error: "That worktree can't be removed here." };
      if (worktree.prunable) await ops.pruneWorktrees(this.root);
      else await ops.removeWorktree(this.root, path, force);
      return this.done(`Removed worktree ${path.split('/').at(-1)}`);
    });
  }

  async branchCleanup(): Promise<CleanupPreview | null> {
    if (!this.snapshot) return null;
    const lost = new Map<string, string[]>();
    for (const branch of this.snapshot.branches) {
      if (branch.state === 'gone' || branch.state === 'stacked')
        lost.set(branch.name, await ops.unmergedCommits(this.root, branch.name));
    }
    return branchCandidates(this.snapshot, (name) => lost.get(name) ?? []);
  }

  worktreeCleanup(): { worktrees: WorktreeCandidate[]; skipped: string[] } | null {
    return this.snapshot ? worktreeCandidates(this.snapshot) : null;
  }

  cleanBranches(names: string[], alsoRemote: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const preview = await this.branchCleanup();
      const offered = new Map(preview?.branches.map((candidate) => [candidate.name, candidate]));
      const undos: (() => Promise<void>)[] = [];
      const failed: string[] = [];
      let done = 0;
      for (const name of names) {
        const candidate = offered.get(name);
        if (!candidate) continue;
        try {
          if (candidate.worktree) await ops.removeWorktree(this.root, candidate.worktree, false);
          undos.push(await ops.deleteBranch(this.root, name, true));
          if (alsoRemote && candidate.onOrigin) {
            const branch = this.branchNamed(name);
            if (branch?.upstream) await ops.deleteRemoteBranch(this.root, branch.upstream);
          }
          done++;
        } catch (error) {
          failed.push(`${name}: ${message(error)}`);
        }
      }
      if (failed.length && !done) return { ok: false, error: failed.join('\n') };
      const text = `Deleted ${done} branch${done === 1 ? '' : 'es'}${failed.length ? ` · ${failed.length} failed` : ''}`;
      return this.done(text, {
        label: 'cleanup',
        run: async () => {
          for (const undo of undos) await undo();
        },
      });
    });
  }

  cleanWorktrees(paths: string[], alsoBranches: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const offered = new Map(this.worktreeCleanup()?.worktrees.map((candidate) => [candidate.path, candidate]));
      let removed = 0;
      const branchUndos: (() => Promise<void>)[] = [];
      let pruned = false;
      for (const path of paths) {
        const candidate = offered.get(path);
        if (!candidate) continue;
        if (candidate.prunable) {
          if (!pruned) await ops.pruneWorktrees(this.root);
          pruned = true;
        } else await ops.removeWorktree(this.root, path, false);
        removed++;
        const branch = candidate.branch ? this.branchNamed(candidate.branch) : null;
        if (alsoBranches && branch && branch.state === 'merged' && !branch.protected && !branch.head) {
          branchUndos.push(await ops.deleteBranch(this.root, branch.name, true));
        }
      }
      return this.done(
        `Removed ${removed} worktree${removed === 1 ? '' : 's'}${branchUndos.length ? ` and ${branchUndos.length} branch${branchUndos.length === 1 ? '' : 'es'}` : ''}`,
        branchUndos.length
          ? {
              label: 'the branches',
              run: async () => {
                for (const undo of branchUndos) await undo();
              },
            }
          : undefined,
      );
    });
  }

  // ---- stashes ----

  dropStash(sha: string): Promise<WriteResult> {
    return this.write(async () => {
      const stash = this.snapshot?.stashes.find((entry) => entry.sha === sha);
      if (!stash) return { ok: false, error: 'That stash is gone.' };
      await dropStash(this.root, stash);
      return this.done('Dropped stash', { label: 'drop stash', run: () => restoreStash(this.root, stash) });
    });
  }

  clearStashes(): Promise<WriteResult> {
    return this.write(async () => {
      const stashes = await readStashes(this.root);
      // newest last, so they come back in their order
      for (const stash of stashes) await dropStash(this.root, stash);
      return this.done(`Dropped ${stashes.length} stash${stashes.length === 1 ? '' : 'es'}`, {
        label: 'clear stashes',
        run: async () => {
          for (const stash of [...stashes].reverse()) await restoreStash(this.root, stash);
        },
      });
    });
  }

  // ---- checks for the main process ----

  /** A folder sprig may hand to the Finder or an editor: the repository, or one of its worktrees. */
  knownFolder(path: string | null): string | null {
    return this.worktreePath(path);
  }

  prUrl(number: number): string | null {
    return this.snapshot?.branches.find((branch) => branch.pr?.number === number)?.pr?.url ?? null;
  }

  /** The top folder git knows this repository by (realpath'd). */
  static async resolveRoot(path: string): Promise<string | null> {
    const result = await gitRaw(path, ['rev-parse', '--show-toplevel']);
    if (result.code !== 0) return null;
    try {
      return realpathSync(result.stdout.trim());
    } catch {
      return null;
    }
  }

  /** For the tests and the status bar: git's version. */
  static async gitVersion(): Promise<string | null> {
    try {
      return /git version (\S+)/.exec(await git(process.cwd(), ['--version']))?.[1] ?? null;
    } catch {
      return null;
    }
  }
}
