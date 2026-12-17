// The history the graph draws: every local and remote branch's commits, newest first in
// topological order (a commit before its parents), as many as the page asked for.

import type { Commit } from '../shared/types.ts';
import { git, gitRaw, splitZ } from './run.ts';

const SEP = '\x1f';
const FORMAT = ['%H', '%P', '%an', '%ae', '%at', '%s'].join(SEP);

export function parseCommit(record: string): Commit | null {
  const [sha, parents, author, email, date, subject] = record.replace(/^\n/, '').split(SEP);
  if (!sha || !/^[0-9a-f]{40,64}$/.test(sha)) return null;
  return {
    sha,
    parents: parents ? parents.split(' ').filter(Boolean) : [],
    author: author ?? '',
    email: email ?? '',
    date: Number(date) || 0,
    subject: subject ?? '',
  };
}

/** Up to `limit` commits of every branch (local and remote) and HEAD. */
export async function readLog(root: string, limit: number): Promise<Commit[]> {
  const result = await gitRaw(root, [
    'log',
    '--topo-order',
    '--branches',
    '--remotes',
    'HEAD',
    '-z',
    '--format=' + FORMAT,
    '-n',
    String(limit),
    '--',
  ]);
  // a repository with no commits yet has no history to show
  if (result.code !== 0) return [];
  return splitZ(result.stdout).flatMap((record) => parseCommit(record) ?? []);
}

/** Commits in `range` (`base..branch`), newest first. */
export async function readRange(root: string, range: string, limit = 500): Promise<Commit[]> {
  const out = await git(root, ['log', '-z', '--format=' + FORMAT, '-n', String(limit), range, '--']);
  return splitZ(out).flatMap((record) => parseCommit(record) ?? []);
}

/** One commit's whole message. */
export async function readMessage(root: string, sha: string): Promise<string> {
  return (await git(root, ['show', '-s', '--format=%B', sha, '--'])).trimEnd();
}

/** One commit. */
export async function readCommit(root: string, sha: string): Promise<Commit | null> {
  const result = await gitRaw(root, ['show', '-s', '-z', '--format=' + FORMAT, sha, '--']);
  return result.code === 0 ? parseCommit(splitZ(result.stdout)[0] ?? '') : null;
}
