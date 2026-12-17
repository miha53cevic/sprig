// What the two cleanups offer, and why: pure, from a snapshot (and, for branches that might lose
// commits, the commits they'd lose). Never the current branch, a protected one, or the main worktree;
// anything that could lose work is listed unticked, with what would be lost.

import { worktreeName } from '../shared/paths.ts';
import { plural } from '../shared/plural.ts';
import type { BranchCandidate, CleanupPreview, RepoSnapshot, WorktreeCandidate } from '../shared/types.ts';

const dirtyWorktree = (snapshot: RepoSnapshot, path: string | null) =>
  path ? (snapshot.worktrees.find((worktree) => worktree.path === path)?.dirty ?? 0) > 0 : false;

export function branchCandidates(snapshot: RepoSnapshot, lostCommits: (name: string) => string[]): CleanupPreview {
  const branches: BranchCandidate[] = [];
  const skipped: string[] = [];
  for (const branch of snapshot.branches) {
    if (branch.head || branch.protected || branch.state === 'open') continue;
    if (branch.worktree && dirtyWorktree(snapshot, branch.worktree)) {
      skipped.push(`${branch.name}: has changes`);
      continue;
    }
    // the PR is in the row's label, so the reason leaves it out
    const where = branch.upstreamGone ? 'deleted on origin' : branch.upstream ? 'on origin' : 'never pushed';
    const lost = branch.state === 'merged' ? [] : lostCommits(branch.name);
    let reason: string;
    if (branch.state === 'merged') {
      reason = `merged · ${where}`;
    } else if (branch.state === 'stacked') {
      reason = `stacked on ${branch.stackedInto}`;
    } else {
      reason = 'deleted on origin';
    }
    branches.push({
      name: branch.name,
      ticked: branch.state === 'merged',
      reason,
      lost,
      worktree: branch.worktree,
      onOrigin: !!branch.upstream && !branch.upstreamGone,
      state: branch.state,
      pr: branch.pr?.number ?? null,
    });
  }
  return { branches, skipped };
}

export function worktreeCandidates(snapshot: RepoSnapshot): { worktrees: WorktreeCandidate[]; skipped: string[] } {
  const worktrees: WorktreeCandidate[] = [];
  const skipped: string[] = [];
  for (const worktree of snapshot.worktrees) {
    if (worktree.main || worktree.current) continue;
    if (worktree.prunable) {
      worktrees.push({
        path: worktree.path,
        branch: worktree.branch,
        ticked: true,
        reason: 'folder gone',
        prunable: true,
      });
      continue;
    }
    if (!worktree.merged) {
      skipped.push(`${worktreeName(snapshot.root, worktree.path)}: not merged`);
      continue;
    }
    if (worktree.dirty) {
      worktrees.push({
        path: worktree.path,
        branch: worktree.branch,
        ticked: false,
        reason: `merged · ${plural(worktree.dirty, 'uncommitted file')}`,
        prunable: false,
      });
      continue;
    }
    worktrees.push({
      path: worktree.path,
      branch: worktree.branch,
      ticked: !worktree.locked,
      // the branch is in the row's label
      reason: worktree.locked ? 'merged · locked' : 'merged',
      prunable: false,
    });
  }
  return { worktrees, skipped };
}
