// Stashes: listed (message, branch, age), their files, dropped one at a time. A dropped stash's
// commit stays in git until it's collected, so Undo stores it back (`git stash store`).

import type { FileChange, Stash } from '../shared/types.ts';
import { changedFiles } from './diff.ts';
import { gitRaw, gitWrite, splitZ } from './run.ts';

const SEP = '\x1f';

export function parseStashes(out: string): Stash[] {
  return splitZ(out).flatMap((record) => {
    const [selector, sha, date, message] = record.replace(/^\n/, '').split(SEP);
    const index = Number(/^stash@\{(\d+)\}$/.exec(selector ?? '')?.[1]);
    if (!Number.isInteger(index) || !sha) return [];
    // git writes "WIP on <branch>: …" or "On <branch>: …"
    const branch = /^(?:WIP on|On) ([^:]+):/.exec(message ?? '')?.[1] ?? null;
    return [{ index, sha, message: message ?? '', branch, date: Number(date) || 0 }];
  });
}

export async function readStashes(root: string): Promise<Stash[]> {
  const result = await gitRaw(root, ['stash', 'list', '-z', '--format=' + ['%gd', '%H', '%ct', '%gs'].join(SEP)]);
  return result.code === 0 ? parseStashes(result.stdout) : [];
}

/** A stash's files: its tracked changes, and the untracked files it kept (its third parent). */
export async function stashFiles(root: string, index: number): Promise<FileChange[]> {
  const ref = `stash@{${index}}`;
  const tracked = await changedFiles(root, [ref + '^1', ref]);
  const third = await gitRaw(root, ['rev-parse', '--verify', '--quiet', ref + '^3']);
  if (third.code !== 0) return tracked;
  const untracked = await changedFiles(root, ['4b825dc642cb6eb9a060e54bf8d69288fbee4904', ref + '^3']);
  return [...tracked, ...untracked.map((file) => ({ ...file, status: '?' as const }))];
}

export async function dropStash(root: string, stash: Stash): Promise<void> {
  // by sha, so a stash pushed meanwhile doesn't shift which one goes
  const current = await readStashes(root);
  const found = current.find((entry) => entry.sha === stash.sha);
  if (!found) throw new Error('That stash is already gone.');
  await gitWrite(root, ['stash', 'drop', `stash@{${found.index}}`]);
}

/** Puts a dropped stash back (Undo). */
export async function restoreStash(root: string, stash: Stash): Promise<void> {
  await gitWrite(root, ['stash', 'store', '-m', stash.message, stash.sha]);
}
