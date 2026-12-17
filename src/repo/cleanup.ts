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
      skipped.push(`${branch.name}: checked out in ${branch.worktree} with changes not committed`);
      continue;
    }
    const pr = branch.pr ? `#${branch.pr.number}` : null;
    const where = branch.upstreamGone ? 'deleted on origin' : branch.upstream ? 'still on origin' : 'never pushed';
    const lost = branch.state === 'merged' ? [] : lostCommits(branch.name);
    let reason: string;
    if (branch.state === 'merged') {
      reason = `${pr ? `PR ${pr} merged` : `merged into ${snapshot.mergedInto[0] ?? 'main'}`} · ${where}`;
    } else if (branch.state === 'stacked') {
      reason = `PR ${pr} merged into ${branch.stackedInto}, which isn't in ${snapshot.mergedInto[0] ?? 'main'} yet`;
    } else {
      reason = `deleted on origin, no merged PR`;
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
        reason: "folder is gone · only git's record is left",
        prunable: true,
      });
      continue;
    }
    if (!worktree.merged) {
      skipped.push(
        `${worktreeName(snapshot.root, worktree.path)}: not merged${worktree.dirty ? `, ${worktree.dirty} changed files` : ''}`,
      );
      continue;
    }
    if (worktree.dirty) {
      worktrees.push({
        path: worktree.path,
        branch: worktree.branch,
        ticked: false,
        reason: `merged · ${plural(worktree.dirty, 'changed file')} would be lost`,
        prunable: false,
      });
      continue;
    }
    worktrees.push({
      path: worktree.path,
      branch: worktree.branch,
      ticked: !worktree.locked,
      reason: `${worktree.branch ?? 'detached'} · merged · clean${worktree.locked ? ' · locked' : ''}`,
      prunable: false,
    });
  }
  return { worktrees, skipped };
}
