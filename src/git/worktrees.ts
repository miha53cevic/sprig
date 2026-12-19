// The repository's worktrees (`git worktree list --porcelain -z`): each folder, its branch or
// detached commit, how many files are left uncommitted, and whether its folder is gone.

import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { Worktree } from '../shared/types.ts';
import { readCommit } from './log.ts';
import { git, splitZ } from './run.ts';
import { dirtyCount } from './status.ts';

export interface RawWorktree {
  path: string;
  sha: string;
  branch: string | null;
  bare: boolean;
  prunable: boolean;
  locked: boolean;
}

/**
 * The repository's main folder for a worktree's folder (realpath'd), or `root` itself when it is the main one.
 * Read from the worktree's `.git` file, with no git call, so it can be asked synchronously; a submodule's
 * `.git` file points elsewhere and keeps its own folder.
 */
export function mainFolder(root: string): string {
  let text: string;
  try {
    text = readFileSync(join(root, '.git'), 'utf8');
  } catch {
    return root; // a folder (the main worktree), or none
  }
  const gitdir = /^gitdir: (.+)$/m.exec(text)?.[1]?.trim();
  const at = gitdir?.lastIndexOf('/.git/worktrees/') ?? -1;
  if (!gitdir || at < 0) return root;
  try {
    return realpathSync(gitdir.slice(0, at));
  } catch {
    return root;
  }
}

export function parseWorktrees(out: string): RawWorktree[] {
  const worktrees: RawWorktree[] = [];
  let current: RawWorktree | null = null;
  for (const line of splitZ(out)) {
    if (line.startsWith('worktree ')) {
      current = { path: line.slice(9), sha: '', branch: null, bare: false, prunable: false, locked: false };
      worktrees.push(current);
    } else if (!current) continue;
    else if (line.startsWith('HEAD ')) current.sha = line.slice(5);
    else if (line.startsWith('branch ')) current.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (line === 'bare') current.bare = true;
    else if (line.startsWith('prunable')) current.prunable = true;
    else if (line.startsWith('locked')) current.locked = true;
  }
  return worktrees.filter((worktree) => !worktree.bare);
}

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** Every worktree, the main one first; `merged` says which branches (or commits) count as merged. */
export async function readWorktrees(
  root: string,
  isMerged: (branch: string | null, sha: string) => boolean,
): Promise<Worktree[]> {
  const raw = parseWorktrees(await git(root, ['worktree', 'list', '--porcelain', '-z']));
  const here = real(root);
  return Promise.all(
    raw.map(async (worktree, index) => {
      const commit = worktree.sha ? await readCommit(root, worktree.sha) : null;
      const dirty = worktree.prunable ? null : await dirtyCount(worktree.path);
      return {
        path: worktree.path,
        main: index === 0,
        current: real(worktree.path) === here,
        branch: worktree.branch,
        sha: worktree.sha,
        subject: commit?.subject ?? '',
        date: commit?.date ?? 0,
        dirty,
        merged: isMerged(worktree.branch, worktree.sha),
        prunable: worktree.prunable || dirty === null,
        locked: worktree.locked,
      };
    }),
  );
}
