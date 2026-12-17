// What the main process tells the page about a repository: plain data, both sides import it.
// Every list is complete (nothing cut); the page decides what to show.

/** A PR's state as GitHub shows it, draft apart from open. */
export type PrState = 'open' | 'draft' | 'merged' | 'closed';

export interface Pr {
  number: number;
  state: PrState;
  /** The branch the PR goes into */
  base: string;
  url: string;
}

/**
 * Where a branch stands (the plan's table):
 * merged: in one of the Merged-into branches, or its PR merged into one;
 * stacked: its PR was merged into another branch, which isn't in a Merged-into one yet;
 * gone: deleted on origin and sprig can't prove it was merged;
 * open: work in progress.
 */
export type BranchState = 'merged' | 'stacked' | 'gone' | 'open';

export interface Branch {
  /** refs/heads/<name> or refs/remotes/<remote>/<name>, shortened: `feat/x`, `origin/feat/x` */
  name: string;
  remote: boolean;
  sha: string;
  /** Commit time (s) */
  date: number;
  subject: string;
  /** The checked-out branch of this repository's folder */
  head: boolean;
  /** Checked out in another worktree: its folder */
  worktree: string | null;
  /** origin/<x> it tracks; null: none */
  upstream: string | null;
  /** It tracked one that's deleted on origin */
  upstreamGone: boolean;
  /** Against its upstream: what Push and Pull move */
  ahead: number;
  behind: number;
  /** The branch its commits are counted against (Compare with, or its PR's base) */
  base: string;
  aheadBase: number;
  behindBase: number;
  state: BranchState;
  /** stacked: the branch it was merged into */
  stackedInto: string | null;
  pr: Pr | null;
  /** Never offered by the cleanups */
  protected: boolean;
}

/** A local branch with no local twin: a remote branch the sidebar lists under Remote. */
export interface RemoteBranch {
  name: string;
  /** Without the remote: what a switch creates */
  short: string;
  sha: string;
  /** No local branch tracks it */
  notLocal: boolean;
}

export type ChangeStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | '?';

export interface FileChange {
  path: string;
  /** Renamed or copied from */
  oldPath: string | null;
  status: ChangeStatus;
  /** null: binary */
  add: number | null;
  del: number | null;
}

export interface Worktree {
  path: string;
  /** The repository's main folder */
  main: boolean;
  /** The folder sprig has open in this tab */
  current: boolean;
  /** null: detached */
  branch: string | null;
  sha: string;
  subject: string;
  date: number;
  /** Files with changes not committed; null: its folder is gone */
  dirty: number | null;
  /** Its branch (or commit) is merged */
  merged: boolean;
  /** Its folder is gone: only git's record is left */
  prunable: boolean;
  locked: boolean;
}

/** A tag, at the commit it names (an annotated tag's commit, not the tag object) */
export interface Tag {
  name: string;
  sha: string;
}

export interface Stash {
  index: number;
  sha: string;
  message: string;
  /** The branch it was made on, from git's own message */
  branch: string | null;
  date: number;
}

export interface Commit {
  sha: string;
  parents: string[];
  author: string;
  email: string;
  date: number;
  subject: string;
}

/** A graph row's drawing: the lanes around the commit, which `lanes.ts` works out. */
export interface GraphRow {
  commit: Commit;
  /** The commit's lane */
  lane: number;
  /** Lines through the top half: [from lane at the top, to lane at the middle] */
  top: [number, number][];
  /** Lines through the bottom half: [from lane at the middle, to lane at the bottom] */
  bottom: [number, number][];
  /** How many lanes the row is wide */
  width: number;
}

/** A rebase or merge stopped for conflicts, in this folder. */
export interface Operation {
  kind: 'rebase' | 'merge' | 'cherry-pick' | 'revert';
  /** What it's doing: "feat/tabs onto main" */
  label: string;
  /** rebase: step / total */
  step: number | null;
  total: number | null;
  conflicts: string[];
}

export interface GhStatus {
  kind: 'ok' | 'missing' | 'logged-out' | 'off' | 'not-github';
  login: string | null;
  path: string | null;
  version: string | null;
}

export interface RepoSnapshot {
  root: string;
  name: string;
  /** The branch checked out here; null: detached */
  head: string | null;
  headSha: string;
  /** origin's default branch (origin/HEAD), as a local name: `main` */
  defaultBranch: string | null;
  /** What branches are compared with, before a PR's own base */
  compareWith: string;
  mergedInto: string[];
  branches: Branch[];
  remotes: RemoteBranch[];
  worktrees: Worktree[];
  stashes: Stash[];
  tags: Tag[];
  /** Uncommitted here: counts for the graph's top row */
  staged: number;
  unstaged: number;
  /** Distinct files among them: a partly staged file is in both lists and counts once here */
  uncommitted: number;
  operation: Operation | null;
  /** When the last fetch finished (ms); null: not in this run */
  fetchedAt: number | null;
  fetching: boolean;
  fetchError: string | null;
  hasOrigin: boolean;
  gh: GhStatus['kind'];
}

/** What a detail panel needs about a branch. */
export interface BranchDetail {
  name: string;
  base: string;
  behindBase: number;
  commits: (Commit & { onBaseAs: string | null; pickedFrom: string | null })[];
  files: FileChange[];
  add: number;
  del: number;
}

export interface CommitDetail {
  commit: Commit;
  /** The full message */
  message: string;
  files: FileChange[];
}

export interface StatusDetail {
  staged: FileChange[];
  unstaged: FileChange[];
}

export interface StashDetail {
  stash: Stash;
  files: FileChange[];
}

/** Which diff the page wants: from a commit, a branch against its base, the uncommitted files, a stash. */
export type DiffSpec =
  | { kind: 'commit'; sha: string; path: string }
  | { kind: 'branch'; base: string; branch: string; path: string }
  | { kind: 'staged'; path: string; cwd?: string }
  | { kind: 'unstaged'; path: string; untracked: boolean; cwd?: string }
  | { kind: 'stash'; index: number; path: string };

export interface DiffResult {
  /** A unified diff of one file; null when it isn't shown (binary, too big) */
  patch: string | null;
  /** Why there's no patch */
  reason: 'binary' | 'large' | 'empty' | null;
  lines: number;
}

/** The cleanups' rows (repo/cleanup.ts works them out). */
export interface BranchCandidate {
  name: string;
  ticked: boolean;
  /** Why it's offered, one line */
  reason: string;
  /** Commits on no other branch (gone? ones) */
  lost: string[];
  /** Its clean worktree goes with it */
  worktree: string | null;
  /** origin still has it: "also delete on origin" applies */
  onOrigin: boolean;
  state: BranchState;
  pr: number | null;
}

export interface WorktreeCandidate {
  path: string;
  branch: string | null;
  ticked: boolean;
  reason: string;
  prunable: boolean;
}

export interface CleanupPreview {
  branches: BranchCandidate[];
  /** Merged branches not offered, and why (checked out with changes) */
  skipped: string[];
}
