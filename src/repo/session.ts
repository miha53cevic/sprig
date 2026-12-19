// One open repository (a tab): its snapshot, kept fresh while the tab is in front (the watcher, and
// a fetch every few minutes), and every read and write the page asks of it. Writes and fetches run one at a
// time (a queue), each followed by a refresh; one that can be undone leaves an Undo for 30 s.
// The page names branches, worktrees and stashes; each is checked against the snapshot here.
// No Electron: the main process gives it what it needs (settings, gh's PRs, the avatars).

import { realpathSync } from 'node:fs';
import { onBase, pickedFrom } from '../git/cherry.ts';
import { changedFiles, commitFiles, fileDiff } from '../git/diff.ts';
import { layoutLanes } from '../git/lanes.ts';
import { readCommit, readLog, readMessage, readMessages, readRange } from '../git/log.ts';
import * as ops from '../git/ops.ts';
import { aheadBehind, baseRef, defaultBranch, readBranches, readRefs, readTags } from '../git/refs.ts';
import { cleanMessage, git, gitRaw } from '../git/run.ts';
import { dropStash, readStashes, restoreStash, stashFiles } from '../git/stashes.ts';
import { changedPaths, dirtyCount, ignoredCount, readOperation, readStatus } from '../git/status.ts';
import { readWorktrees } from '../git/worktrees.ts';
import type {
  DeletePreview,
  DropKind,
  DropPreview,
  PushPreview,
  WorktreeRemovePreview,
  WriteResult,
} from '../shared/contract.ts';
import { worktreeName } from '../shared/paths.ts';
import { plural } from '../shared/plural.ts';
import type { RepoSettings } from '../shared/settings.ts';
import type {
  Branch,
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
  Worktree,
  WorktreeCandidate,
} from '../shared/types.ts';
import { branchCandidates, originCopy, worktreeCandidates } from './cleanup.ts';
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

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One undo for several steps, last first: each was taken against the state the next one left */
const undoAll = (undos: (() => Promise<void>)[]) => async (): Promise<void> => {
  for (const undo of [...undos].reverse()) await undo();
};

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
  /** the tab closed: a read still running ends quietly, its folder may be gone */
  private disposed = false;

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
      const folders = [{ path: this.root, prefix: '' }];
      if (common.code === 0 && !common.stdout.trim().startsWith(this.root + '/'))
        folders.push({ path: common.stdout.trim(), prefix: '.git/' });
      this.watcher = new Watcher(
        folders,
        () => void this.refresh(),
        (paths) => ignoredCount(this.root, paths),
      );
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
    this.disposed = true;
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
    if (this.disposed) return Promise.resolve();
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.again = false;
        try {
          const snapshot = await this.read();
          if (this.disposed) return;
          this.snapshot = snapshot;
          this.host.changed(snapshot);
        } catch (error) {
          if (!this.disposed) console.error('sprig: refresh failed', error);
        }
      } while (this.again && !this.disposed);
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
    const [{ branches, remotes }, stashes, tags, uncommitted, operation, headRaw, origin] = await Promise.all([
      readBranches(this.root, { mergedInto, compareWith, prs, protectedNames }, raw),
      readStashes(this.root),
      readTags(this.root),
      dirtyCount(this.root, 'all'),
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
      uncommitted: uncommitted ?? 0,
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

  private worktreeNamed(path: string): Worktree | null {
    return this.snapshot?.worktrees.find((worktree) => worktree.path === path) ?? null;
  }

  async status(worktree: string | null): Promise<StatusDetail> {
    const cwd = this.folder(worktree);
    if (!cwd) return { staged: [], unstaged: [] };
    return readStatus(cwd);
  }

  async commit(sha: string): Promise<CommitDetail | null> {
    const commit = await readCommit(this.root, sha);
    if (!commit) return null;
    const [text, files] = await Promise.all([readMessage(this.root, sha), commitFiles(this.root, sha, commit.parents)]);
    return { commit, message: text, files };
  }

  private branchNamed(name: string): Branch | null {
    return this.snapshot?.branches.find((branch) => branch.name === name) ?? null;
  }

  /** The branch a write names; a throw is the bar's error (write() catches it). */
  private needBranch(name: string): Branch {
    const branch = this.branchNamed(name);
    if (!branch) throw new Error(`There's no branch ${name}.`);
    return branch;
  }

  /** A local branch's ref, else origin's */
  private refOf(name: string): string {
    return (this.branchNamed(name) ? 'refs/heads/' : 'refs/remotes/') + name;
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
    const ref = this.refOf(name);
    const [commits, messages, picks, files] = await Promise.all([
      readRange(this.root, `${base}..${ref}`),
      readMessages(this.root, `${base}..${ref}`),
      onBase(this.root, base, ref),
      changedFiles(this.root, [`${base}...${ref}`]),
    ]);
    const withMarks = commits.map((commit) => ({
      ...commit,
      // on the base under another commit; found by patch but not matched to one: the same change
      onBaseAs: picks.has(commit.sha) ? (picks.get(commit.sha) ?? 'same change') : null,
      pickedFrom: pickedFrom(messages.get(commit.sha) ?? ''),
    }));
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
      const found = this.folder(spec.cwd);
      if (!found) return { patch: null, reason: 'empty', lines: 0 };
      cwd = found;
    }
    if (spec.kind === 'commit') parent = (await readCommit(this.root, spec.sha))?.parents[0] ?? null;
    if (spec.kind === 'branch') {
      // only a ref this repository has: the page's text never reaches git, where it could be an option
      const base = baseRef(spec.base, this.refSet());
      if (!base) return { patch: null, reason: 'empty', lines: 0 };
      spec = { ...spec, base, branch: this.refOf(spec.branch) };
    }
    return fileDiff(cwd, spec, parent, whole);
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

  /** A fetch of everything worked (Fetch, or the one a pull runs first): the toolbar's status says when. */
  private markFetched(): void {
    this.fetchedAt = Date.now();
    this.fetchError = null;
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

  /**
   * Fetches everything (git fetch --all --prune), then asks gh for the PRs. In the queue like a write: a fetch
   * updates refs, and a write beside it could meet its lock.
   */
  async fetch(): Promise<WriteResult> {
    if (this.fetching) return { ok: true, message: 'Already fetching', undo: null };
    if (this.snapshot && !this.snapshot.hasOrigin) return { ok: true, message: 'No remote to fetch from', undo: null };
    this.fetching = true;
    if (this.snapshot) this.host.changed({ ...this.snapshot, fetching: true });
    const result = await this.write(async () => {
      try {
        await ops.fetchAll(this.root);
        this.markFetched();
        return { ok: true, message: 'Fetched', undo: null };
      } catch (error) {
        this.fetchError = message(error);
        return fail(error);
      } finally {
        this.fetching = false;
      }
    });
    // gh after the queue: the next write doesn't wait on it (Fetch itself does, so the PRs come with it)
    if (result.ok)
      await this.host.refreshPrs(this.root).then(
        () => this.refresh(),
        () => {},
      );
    return result;
  }

  /** A branch's menu opened: fetch just it when its count may be stale. */
  async fetchBranch(name: string): Promise<void> {
    const branch = this.branchNamed(name);
    if (!branch?.upstream?.startsWith('origin/') || branch.upstreamGone) return;
    const last = Math.max(this.branchFetchedAt.get(name) ?? 0, this.fetchedAt ?? 0);
    if (Date.now() - last < STALE_BRANCH_MS) return;
    this.branchFetchedAt.set(name, Date.now());
    await this.write(async () => {
      // a failure keeps the menu's count; a real fetch says what's wrong
      await ops.fetchBranch(this.root, branch.upstream!.slice('origin/'.length)).catch(() => {});
      return { ok: true, message: '', undo: null };
    });
  }

  switchTo(name: string): Promise<WriteResult> {
    return this.write(async () => {
      // a remote branch (origin/x) checks out its local twin x
      const target = this.branchNamed(name) ?? this.branchNamed(name.slice(name.indexOf('/') + 1));
      if (target?.head) return this.done(`Already on ${target.name}`);
      if (target?.worktree) {
        return {
          ok: false,
          code: 'elsewhere',
          error: `${target.name} is checked out in ${worktreeName(this.root, target.worktree)}.`,
        };
      }
      try {
        const switched = await ops.switchBranch(this.root, name);
        return this.done(
          switched.created
            ? `Checked out ${switched.name} (new local branch tracking ${name})`
            : `Checked out ${switched.name}`,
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
      // checked out, it can't be deleted: Undo would always fail
      return this.done(`Created ${name}`, checkout ? undefined : { label: 'create ' + name, run: undo });
    });
  }

  rename(from: string, to: string): Promise<WriteResult> {
    return this.write(async () => {
      this.needBranch(from);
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
      lostWithOrigin: await this.lostWithOrigin(branch, lost),
      worktree: branch.worktree,
      onOrigin: !!originCopy(branch),
      pr: branch.pr?.number ?? null,
    };
  }

  /** What a delete also on origin would lose: origin's copy is no copy then. A merged branch's work is in its base. */
  private async lostWithOrigin(branch: Branch, lost: string[]): Promise<string[]> {
    const copy = originCopy(branch);
    if (!copy || branch.state === 'merged') return lost;
    return ops.unmergedCommits(this.root, branch.name, ['refs/remotes/' + copy]);
  }

  delete(name: string, force: boolean, alsoRemote: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const branch = this.needBranch(name);
      if (branch.head) return { ok: false, error: `Switch away from ${name} first.` };
      const copy = alsoRemote ? originCopy(branch) : null;
      if (copy && !force && (await this.lostWithOrigin(branch, [])).length) {
        return { ok: false, error: `${name} has commits only here and on origin: delete it anyway to lose them.` };
      }
      // before the worktree goes: a commit since the question would leave the folder gone and the branch there
      if (!force && (await ops.unmergedCommits(this.root, name)).length) {
        return { ok: false, error: `${name} has commits on no other branch: delete it anyway to lose them.` };
      }
      if (branch.worktree) {
        if (this.hasChanges(branch.worktree))
          return {
            ok: false,
            error: `${name} is checked out in ${worktreeName(this.root, branch.worktree)}, with changes.`,
          };
        await ops.removeWorktree(this.root, branch.worktree, false);
      }
      const undo = await ops.deleteBranch(this.root, name, force);
      let remoteNote = '';
      if (copy) {
        // the local delete stands either way: its Undo goes with what origin said
        try {
          await ops.deleteRemoteBranch(this.root, copy);
          remoteNote = ' and on origin';
        } catch (error) {
          remoteNote = /stale info/.test(message(error))
            ? ' · origin has new commits on it, so it stays'
            : ` · origin kept it: ${message(error)}`;
        }
      }
      return this.done(`Deleted ${name}${remoteNote}`, { label: 'delete ' + name, run: undo });
    });
  }

  pull(name: string, mode: 'ff' | 'rebase' | 'merge'): Promise<WriteResult> {
    return this.write(async () => {
      const branch = this.needBranch(name);
      if (!branch.upstream) return { ok: false, error: `${name} doesn't track a branch on origin.` };
      if (branch.head || branch.worktree) {
        const cwd = branch.worktree ?? this.root;
        // one fetch, then merge or rebase here: a failed fetch is the Pull's error, never a pull of a stale copy
        try {
          await ops.fetchAll(cwd);
        } catch (error) {
          this.fetchError = message(error);
          throw error;
        }
        this.markFetched();
        // as after any fetch; off the queue, so "Pulled" doesn't wait on gh
        void this.host.refreshPrs(this.root).then(
          () => this.refresh(),
          () => {},
        );
        if (mode === 'ff' && (await ops.hasDiverged(cwd, name))) {
          return { ok: false, code: 'diverged', error: `${name} has diverged from origin.` };
        }
        let undo: ops.Undo;
        try {
          undo = await ops.pullCurrent(cwd, name, mode);
        } catch (error) {
          const stopped = await this.stoppedFor(cwd);
          if (stopped) return stopped;
          throw error;
        }
        return this.done(`Pulled ${name}`, { label: 'pull ' + name, run: undo });
      }
      try {
        const undo = await ops.pullOther(this.root, name, branch.upstream);
        return this.done(`Pulled ${name}`, { label: 'pull ' + name, run: undo });
      } catch (error) {
        if (/non-fast-forward|rejected/.test(message(error))) {
          return {
            ok: false,
            code: 'diverged',
            error: `${name} has diverged: check it out to pull.`,
          };
        }
        throw error;
      }
    });
  }

  async pushPreview(name: string): Promise<PushPreview | null> {
    const branch = this.branchNamed(name);
    if (!branch) return null;
    // a push replaces origin/<name>, whatever the branch tracks: one it doesn't contain goes only by force,
    // and the list and the lease both come from this one sha
    const originSha = await ops.revParse(this.root, 'refs/remotes/origin/' + name);
    const force = !!originSha && !(await ops.canFastForward(this.root, originSha, 'refs/heads/' + name));
    if (!originSha || !force) return { name, force: false, ahead: branch.ahead, lost: [], originSha: null };
    return { name, force, ahead: branch.ahead, lost: await ops.lostOnForcePush(this.root, name, originSha), originSha };
  }

  /** `force` pushes lease against `expect`: origin's tip the force question listed */
  push(name: string, force: boolean, expect: string | null): Promise<WriteResult> {
    return this.write(async () => {
      const branch = this.needBranch(name);
      if (!this.snapshot?.hasOrigin) return { ok: false, error: 'This repository has no origin to push to.' };
      if (force && !expect) return { ok: false, error: "There's nothing on origin to force push over." };
      try {
        await ops.push(this.root, name, !branch.upstream || branch.upstreamGone, force ? expect : null);
      } catch (error) {
        if (/rejected|non-fast-forward|stale info/.test(message(error))) {
          // a rejected push (or a force push whose lease origin has moved past) leaves origin/x where it
          // was: fetch it, so the force question lists what origin would lose now, and leases against that
          await ops.fetchBranch(this.root, name).catch(() => {});
          return { ok: false, code: 'force', error: 'origin has newer commits: pull first.' };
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
    const remoteB = !this.branchNamed(b) && !!this.snapshot?.remotes.some((remote) => remote.name === b);
    if (!this.branchNamed(a) || a === b || (!this.branchNamed(b) && !remoteB)) return null;
    const refA = 'refs/heads/' + a;
    const refB = this.refOf(b);
    const [aheadA, behindA] = await aheadBehind(this.root, refB, refA);
    const canFf = !remoteB && (await ops.canFastForward(this.root, refB, refA));
    // a rebase runs where A is checked out; a merge where B is, or here after switching to it;
    // a fast-forward where B is checked out, else on the ref alone
    const rebaseIn = this.where(a) ?? this.root;
    const mergeIn = this.where(b) ?? this.root;
    const ffIn = this.where(b);
    const changes = (where: string | null) =>
      where && this.hasChanges(where)
        ? `${where === this.root ? 'this folder' : worktreeName(this.root, where)} has changes`
        : null;
    /** The first reason it can't run, if any: none, and it can */
    const option = (kind: DropKind, where: string | null, ...reasons: (string | null)[]) => {
      const why = reasons.find((reason) => reason !== null) ?? null;
      return { kind, possible: why === null, why, where: where === this.root ? null : where };
    };
    return {
      a,
      b,
      aheadA,
      behindA,
      options: [
        option('rebase', rebaseIn, changes(rebaseIn), behindA ? null : `${a} already has every commit of ${b}`),
        option(
          'merge',
          mergeIn,
          remoteB ? "Can't merge into a remote branch" : null,
          changes(mergeIn),
          aheadA ? null : `${b} already has every commit of ${a}`,
        ),
        // what can never fast-forward says so before a folder's changes, which only hold it up
        option(
          'ff',
          ffIn,
          remoteB ? "Can't fast-forward a remote branch" : null,
          canFf ? null : `${b} has commits ${a} doesn't`,
          aheadA ? null : 'nothing to move',
          changes(ffIn),
        ),
      ],
    };
  }

  /** Whether a folder (this one, or a worktree) has changes not committed */
  private hasChanges(where: string): boolean {
    if (where === this.root) return (this.snapshot?.uncommitted ?? 0) > 0;
    return (this.worktreeNamed(where)?.dirty ?? 0) > 0;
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
          const undo = await ops.merge(cwd, b, a);
          return this.done(`Merged ${a} into ${b}`, { label: 'merge', run: undo });
        }
        const undo = await ops.fastForward(this.root, b, 'refs/heads/' + a, this.where(b));
        return this.done(`Fast-forwarded ${b} to ${a}`, { label: 'fast-forward', run: undo });
      } catch (error) {
        const stopped = await this.stoppedFor(this.where(kind === 'rebase' ? a : b) ?? this.root);
        if (stopped) return stopped;
        throw error;
      }
    });
  }

  /**
   * A rebase or merge that stopped in `where` for conflicts: what the bar says, or null when nothing stopped
   * there. Another worktree is named: the banner is only for this folder, and that worktree's tab has its own.
   */
  private async stoppedFor(where: string): Promise<WriteResult | null> {
    const operation = await readOperation(where).catch(() => null);
    if (!operation) return null;
    const elsewhere = where === this.root ? '' : ` in ${worktreeName(this.root, where)}`;
    return {
      ok: false,
      code: 'conflicts',
      error: `Stopped for conflicts in ${plural(operation.conflicts.length, 'file')}${elsewhere}.`,
    };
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
          next ? `Continued: conflicts in ${plural(next.conflicts.length, 'file')}` : `Finished the ${operation.kind}`,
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
    const worktree = this.worktreeNamed(path);
    if (!worktree || worktree.main || worktree.current) return null;
    const dirty = worktree.prunable ? [] : await readStatus(path).then(changedPaths, () => []);
    return { path, branch: worktree.branch, dirty };
  }

  removeWorktree(path: string, force: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const worktree = this.worktreeNamed(path);
      if (!worktree || worktree.main || worktree.current)
        return { ok: false, error: "That worktree can't be removed here." };
      if (worktree.prunable) await ops.pruneWorktrees(this.root);
      else await ops.removeWorktree(this.root, path, force);
      return this.done(`Removed worktree ${worktreeName(this.root, path)}`);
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
          const branch = this.branchNamed(name);
          const copy = branch && originCopy(branch);
          if (alsoRemote && candidate.onOrigin && copy) await ops.deleteRemoteBranch(this.root, copy);
          done++;
        } catch (error) {
          failed.push(`${name}: ${message(error)}`);
        }
      }
      if (failed.length && !done) return { ok: false, error: failed.join('\n') };
      const text = `Deleted ${plural(done, 'branch', 'branches')}${failed.length ? ` · ${failed.length} failed` : ''}`;
      return this.done(text, { label: 'cleanup', run: undoAll(undos) });
    });
  }

  cleanWorktrees(paths: string[], alsoBranches: boolean): Promise<WriteResult> {
    return this.write(async () => {
      const offered = new Map(this.worktreeCleanup()?.worktrees.map((candidate) => [candidate.path, candidate]));
      let removed = 0;
      const branchUndos: (() => Promise<void>)[] = [];
      /** what didn't go: a worktree by its name, a branch as `branch x` */
      const failed: { name: string; error: string }[] = [];
      let pruned = false;
      for (const path of paths) {
        const candidate = offered.get(path);
        if (!candidate) continue;
        try {
          if (candidate.prunable) {
            if (!pruned) await ops.pruneWorktrees(this.root);
            pruned = true;
          } else await ops.removeWorktree(this.root, path, false);
          removed++;
        } catch (error) {
          failed.push({ name: worktreeName(this.root, path), error: message(error) });
          continue;
        }
        const branch = candidate.branch ? this.branchNamed(candidate.branch) : null;
        if (alsoBranches && branch && branch.state === 'merged' && !branch.protected && !branch.head) {
          try {
            branchUndos.push(await ops.deleteBranch(this.root, branch.name, true));
          } catch (error) {
            failed.push({ name: 'branch ' + branch.name, error: message(error) });
          }
        }
      }
      if (failed.length && !removed) return { ok: false, error: failed.map((f) => `${f.name}: ${f.error}`).join('\n') };
      const branches = branchUndos.length ? ` and ${plural(branchUndos.length, 'branch', 'branches')}` : '';
      const failures = failed.length ? ` · ${failed.map((f) => f.name).join(', ')} failed` : '';
      return this.done(
        `Removed ${plural(removed, 'worktree')}${branches}${failures}`,
        branchUndos.length ? { label: 'the branches', run: undoAll(branchUndos) } : undefined,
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
      for (const stash of stashes) await dropStash(this.root, stash);
      return this.done(`Dropped ${plural(stashes.length, 'stash', 'stashes')}`, {
        label: 'clear stashes',
        run: undoAll(stashes.map((stash) => () => restoreStash(this.root, stash))),
      });
    });
  }

  // ---- checks for the main process ----

  /** A folder sprig may hand to the Finder or an editor: the repository, or one of its worktrees. */
  folder(path: string | null): string | null {
    return path === null ? this.root : (this.worktreeNamed(path)?.path ?? null);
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

  /** git's version, for Settings' Integrations page */
  static async gitVersion(): Promise<string | null> {
    try {
      return /git version (\S+)/.exec(await git(process.cwd(), ['--version']))?.[1] ?? null;
    } catch {
      return null;
    }
  }
}
