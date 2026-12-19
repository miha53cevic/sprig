// The history the graph draws: every local and remote branch's commits, newest first in
// topological order (a commit before its parents), as many as the page asked for.

import type { Commit } from '../shared/types.ts';
import { git, gitRaw, records, SEP } from './run.ts';
const FORMAT = ['%H', '%P', '%an', '%ae', '%at', '%s'].join(SEP);

export function parseCommit(record: string): Commit | null {
  const [sha, parents, author, email, date, subject] = record.split(SEP);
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
  return records(result.stdout).flatMap((record) => parseCommit(record) ?? []);
}

/** Commits in `range` (`base..branch`), newest first. */
export async function readRange(root: string, range: string, limit = 500): Promise<Commit[]> {
  const out = await git(root, ['log', '-z', '--format=' + FORMAT, '-n', String(limit), range, '--']);
  return records(out).flatMap((record) => parseCommit(record) ?? []);
}

/** Each commit's whole message in `range`, by sha (one git call, however many commits). */
export async function readMessages(root: string, range: string, limit = 500): Promise<Map<string, string>> {
  const out = await git(root, ['log', '-z', '--format=%H' + SEP + '%B', '-n', String(limit), range, '--']);
  return new Map(
    records(out).map((record) => {
      const at = record.indexOf(SEP);
      return [record.slice(0, at), record.slice(at + 1).trimEnd()];
    }),
  );
}

/** One commit's whole message. */
export async function readMessage(root: string, sha: string): Promise<string> {
  return (await git(root, ['show', '-s', '--format=%B', sha, '--'])).trimEnd();
}

/** One commit. */
export async function readCommit(root: string, sha: string): Promise<Commit | null> {
  const result = await gitRaw(root, ['show', '-s', '-z', '--format=' + FORMAT, sha, '--']);
  return result.code === 0 ? parseCommit(records(result.stdout)[0] ?? '') : null;
}
