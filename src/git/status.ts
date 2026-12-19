// What's left uncommitted in a folder: staged and unstaged files (porcelain v2), with their line
// counts (numstat), and any rebase or merge stopped there. Read-only: sprig never stages.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ChangeStatus, FileChange, Operation, StatusDetail } from '../shared/types.ts';
import { git, gitRaw, splitZ } from './run.ts';

const statusOf = (letter: string): ChangeStatus =>
  (['A', 'M', 'D', 'R', 'C', 'T', 'U'].includes(letter) ? letter : 'M') as ChangeStatus;

/** `git status --porcelain=v2 -z` → staged and unstaged files, without counts. */
export function parseStatus(out: string): StatusDetail {
  const staged: FileChange[] = [];
  const unstaged: FileChange[] = [];
  const records = splitZ(out);
  for (let index = 0; index < records.length; index++) {
    const record = records[index]!;
    const kind = record[0];
    if (kind === '1') {
      // 1 XY sub mH mI mW hH hI path
      const parts = record.split(' ');
      const xy = parts[1] ?? '..';
      const path = parts.slice(8).join(' ');
      if (xy[0] !== '.') staged.push({ path, oldPath: null, status: statusOf(xy[0]!), add: 0, del: 0 });
      if (xy[1] !== '.') unstaged.push({ path, oldPath: null, status: statusOf(xy[1]!), add: 0, del: 0 });
    } else if (kind === '2') {
      // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
      const parts = record.split(' ');
      const xy = parts[1] ?? '..';
      const path = parts.slice(9).join(' ');
      const oldPath = records[++index] ?? null;
      if (xy[0] !== '.') staged.push({ path, oldPath, status: statusOf(xy[0]!), add: 0, del: 0 });
      if (xy[1] !== '.') unstaged.push({ path, oldPath, status: statusOf(xy[1]!), add: 0, del: 0 });
    } else if (kind === 'u') {
      const parts = record.split(' ');
      unstaged.push({ path: parts.slice(10).join(' '), oldPath: null, status: 'U', add: null, del: null });
    } else if (kind === '?') {
      unstaged.push({ path: record.slice(2), oldPath: null, status: '?', add: null, del: null });
    }
  }
  return { staged, unstaged };
}

/** `git diff --numstat -z` → added and deleted lines by path (null: binary). */
export function parseNumstat(out: string): Map<string, [number | null, number | null]> {
  const counts = new Map<string, [number | null, number | null]>();
  const records = splitZ(out);
  for (let index = 0; index < records.length; index++) {
    const record = records[index]!.replace(/^\n/, '');
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(record);
    if (!match) continue;
    let path = match[3]!;
    // a rename: the path is empty and the old and new names follow
    if (path === '') {
      index++;
      path = records[++index] ?? '';
    }
    counts.set(path, [match[1] === '-' ? null : Number(match[1]), match[2] === '-' ? null : Number(match[2])]);
  }
  return counts;
}

export function withCounts(files: FileChange[], counts: Map<string, [number | null, number | null]>): FileChange[] {
  return files.map((file) => {
    const count = counts.get(file.path);
    return count ? { ...file, add: count[0], del: count[1] } : file;
  });
}

/** The folder's uncommitted files with their counts (untracked files count their lines when small). */
export async function readStatus(cwd: string): Promise<StatusDetail> {
  const [status, stagedCounts, unstagedCounts] = await Promise.all([
    git(cwd, ['status', '--porcelain=v2', '-z', '--untracked-files=all']),
    gitRaw(cwd, ['diff', '--cached', '--numstat', '-z', '-M']),
    gitRaw(cwd, ['diff', '--numstat', '-z']),
  ]);
  const parsed = parseStatus(status);
  return {
    staged: withCounts(parsed.staged, parseNumstat(stagedCounts.stdout)),
    unstaged: withCounts(parsed.unstaged, parseNumstat(unstagedCounts.stdout)).map((file) => {
      if (file.status !== '?') return file;
      try {
        // the size first: a big untracked file (a dump, a video) isn't read only to say it's big
        const size = statSync(join(cwd, file.path)).size;
        if (size > 2_000_000) return file;
        const text = readFileSync(join(cwd, file.path));
        if (text.includes(0)) return file;
        const count = text.toString('utf8').split('\n').length - (text.at(-1) === 10 ? 1 : 0);
        return { ...file, add: count, del: 0 };
      } catch {
        return file;
      }
    }),
  };
}

/** The paths left uncommitted: a file both staged and not counts once. */
export const changedPaths = (status: StatusDetail): string[] => [
  ...new Set([...status.staged, ...status.unstaged].map((file) => file.path)),
];

/**
 * How many files are left uncommitted in a folder, from git status alone (no counts, no file reads); null
 * when the folder is gone. `untracked: 'all'` counts each file in a new folder, as the Changes panel lists them.
 */
export async function dirtyCount(cwd: string, untracked: 'normal' | 'all' = 'normal'): Promise<number | null> {
  if (!existsSync(cwd)) return null;
  const result = await gitRaw(cwd, ['status', '--porcelain=v2', '-z', '--untracked-files=' + untracked]);
  if (result.code !== 0) return null;
  return changedPaths(parseStatus(result.stdout)).length;
}

/** How many of these paths git ignores (a tracked file never is). */
export async function ignoredCount(cwd: string, paths: string[]): Promise<number> {
  const result = await gitRaw(cwd, ['check-ignore', '-z', '--stdin'], { input: paths.join('\0') + '\0' });
  // 1: none of them
  if (result.code !== 0 && result.code !== 1) throw new Error(result.stderr);
  return splitZ(result.stdout).length;
}

const readText = (file: string) => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
};

const shortRef = (ref: string | null) => (ref ? ref.replace(/^refs\/heads\//, '') : null);

/** A rebase or merge stopped in this folder (its git dir), and the files in conflict. */
export async function readOperation(cwd: string): Promise<Operation | null> {
  const gitDir = (await git(cwd, ['rev-parse', '--absolute-git-dir'])).trim();
  let operation: Omit<Operation, 'conflicts'> | null = null;
  for (const folder of ['rebase-merge', 'rebase-apply']) {
    const dir = join(gitDir, folder);
    if (!existsSync(dir)) continue;
    const head = shortRef(readText(join(dir, 'head-name')));
    const onto = readText(join(dir, 'onto'));
    let ontoName = onto ? onto.slice(0, 7) : '?';
    if (onto) {
      const named = await gitRaw(cwd, [
        'name-rev',
        '--name-only',
        '--refs=refs/heads/*',
        '--refs=refs/remotes/*',
        onto,
      ]);
      const name = named.stdout.trim();
      if (named.code === 0 && name && name !== 'undefined' && !/[~^]/.test(name))
        ontoName = name.replace(/^remotes\//, '');
    }
    const step = Number(readText(join(dir, folder === 'rebase-merge' ? 'msgnum' : 'next'))) || null;
    const total = Number(readText(join(dir, folder === 'rebase-merge' ? 'end' : 'last'))) || null;
    operation = { kind: 'rebase', label: `${head ?? 'HEAD'} onto ${ontoName}`, step, total };
  }
  if (!operation && existsSync(join(gitDir, 'MERGE_HEAD'))) {
    const message = readText(join(gitDir, 'MERGE_MSG'))?.split('\n')[0] ?? 'merge';
    operation = { kind: 'merge', label: message, step: null, total: null };
  }
  if (!operation && existsSync(join(gitDir, 'CHERRY_PICK_HEAD'))) {
    operation = { kind: 'cherry-pick', label: 'cherry-pick', step: null, total: null };
  }
  if (!operation && existsSync(join(gitDir, 'REVERT_HEAD'))) {
    operation = { kind: 'revert', label: 'revert', step: null, total: null };
  }
  if (!operation) return null;
  const conflicts = await gitRaw(cwd, ['diff', '--name-only', '--diff-filter=U', '-z']);
  return { ...operation, conflicts: splitZ(conflicts.stdout) };
}
