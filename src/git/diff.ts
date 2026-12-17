// Files a change touches, and one file's diff: of a commit (against its first parent), of a branch
// against its base (from where they split, `base...branch`), of what's staged or not, of a stash.
// A diff past MAX_LINES, or of a binary file, comes back without its text and says why.

import type { DiffResult, DiffSpec, FileChange } from '../shared/types.ts';
import { gitRaw, records } from './run.ts';
import { parseNumstat, withCounts } from './status.ts';

/** More lines than a panel should render at once */
export const MAX_LINES = 2000;

/** `--name-status -z` → files. */
export function parseNameStatus(out: string): FileChange[] {
  const files: FileChange[] = [];
  const fields = records(out);
  for (let index = 0; index < fields.length; index++) {
    const code = fields[index]!;
    if (!/^[ACDMRTUX]\d*$/.test(code)) continue;
    const letter = code[0] as FileChange['status'];
    if (letter === 'R' || letter === 'C') {
      const oldPath = fields[++index] ?? '';
      const path = fields[++index] ?? '';
      files.push({ path, oldPath, status: letter, add: 0, del: 0 });
    } else {
      files.push({ path: fields[++index] ?? '', oldPath: null, status: letter, add: 0, del: 0 });
    }
  }
  return files;
}

/** The files between two trees (`args` name them), with their counts. */
export async function changedFiles(cwd: string, args: string[]): Promise<FileChange[]> {
  const [names, counts] = await Promise.all([
    gitRaw(cwd, ['diff', '--name-status', '-z', '-M', ...args, '--']),
    gitRaw(cwd, ['diff', '--numstat', '-z', '-M', ...args, '--']),
  ]);
  if (names.code !== 0) return [];
  return withCounts(parseNameStatus(names.stdout), parseNumstat(counts.stdout));
}

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** A commit's files, against its first parent (or nothing, for a root commit). */
export async function commitFiles(cwd: string, sha: string, parents: string[]): Promise<FileChange[]> {
  return changedFiles(cwd, [parents[0] ?? EMPTY_TREE, sha]);
}

/** What `git diff` args a spec is. */
export function diffArgs(spec: DiffSpec, parent: string | null = null): string[] {
  switch (spec.kind) {
    case 'commit':
      return ['diff', '-M', parent ?? EMPTY_TREE, spec.sha, '--', spec.path];
    case 'branch':
      return ['diff', '-M', `${spec.base}...${spec.branch}`, '--', spec.path];
    case 'staged':
      return ['diff', '--cached', '-M', '--', spec.path];
    case 'unstaged':
      return spec.untracked ? ['diff', '--no-index', '--', '/dev/null', spec.path] : ['diff', '--', spec.path];
    case 'stash':
      return ['diff', '-M', `stash@{${spec.index}}^1`, `stash@{${spec.index}}`, '--', spec.path];
  }
}

/** One file's diff as text, or why it isn't shown; `whole`: however long (the panel's "Show it"). */
export async function fileDiff(
  cwd: string,
  spec: DiffSpec,
  parent: string | null = null,
  whole = false,
): Promise<DiffResult> {
  let args = diffArgs(spec, parent);
  // a stash's untracked files live in its third parent
  if (spec.kind === 'stash') {
    const third = await gitRaw(cwd, ['rev-parse', '--verify', '--quiet', `stash@{${spec.index}}^3`]);
    if (third.code === 0) {
      const inThird = await gitRaw(cwd, ['cat-file', '-e', `stash@{${spec.index}}^3:${spec.path}`]);
      if (inThird.code === 0) args = ['diff', EMPTY_TREE, `stash@{${spec.index}}^3`, '--', spec.path];
    }
  }
  const result = await gitRaw(cwd, [
    '-c',
    'core.quotePath=false',
    ...args.slice(0, 1),
    '--no-color',
    '--no-ext-diff',
    ...args.slice(1),
  ]);
  // --no-index answers 1 when there is a difference
  if (result.code !== 0 && result.code !== 1) return { patch: null, reason: 'empty', lines: 0 };
  const text = result.stdout;
  if (!text.trim()) return { patch: null, reason: 'empty', lines: 0 };
  if (/^Binary files .* differ$/m.test(text) || /^GIT binary patch$/m.test(text)) {
    return { patch: null, reason: 'binary', lines: 0 };
  }
  const count = text.split('\n').length;
  if (!whole && count > MAX_LINES) return { patch: null, reason: 'large', lines: count };
  return { patch: text, reason: null, lines: count };
}
