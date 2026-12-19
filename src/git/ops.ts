// The git sprig writes: switch, create, rename, delete, pull, push, fetch, rebase, merge,
// fast-forward, the conflict banner's steps, worktree remove/prune. Each takes the folder it runs in
// (the caller finds where a branch is checked out) and returns what Undo needs, when there is an undo.
// Branch names are checked before they reach git, and come after `--` where git allows it.

import { isValidBranchName } from '../shared/branchName.ts';
import { aheadBehind } from './refs.ts';
import { git, gitRaw, gitWrite, lines } from './run.ts';

/** What puts a write back: run by the session's undo list while the bar offers it. */
export type Undo = () => Promise<void>;

function checkName(name: string): void {
  if (!isValidBranchName(name)) throw new Error(`"${name}" isn't a branch name git allows.`);
}

export async function revParse(cwd: string, ref: string): Promise<string | null> {
  const result = await gitRaw(cwd, ['rev-parse', '--verify', '--quiet', ref + '^{commit}']);
  return result.code === 0 ? result.stdout.trim() : null;
}

/** The branch checked out in `cwd`; null when HEAD is detached. */
async function currentBranch(cwd: string): Promise<string | null> {
  const result = await gitRaw(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  return result.code === 0 ? result.stdout.trim() : null;
}

/**
 * Runs a write that moves `ref` (checked out in `cwd`, or about to be); Undo resets it back (--keep), but
 * only while `cwd` is still on that branch where the write left it: an agent's commit or a switch since
 * would otherwise be what goes.
 */
async function resetUndo(cwd: string, ref: string, run: () => Promise<unknown>): Promise<Undo> {
  const before = await revParse(cwd, ref);
  await run();
  const branch = await currentBranch(cwd);
  const after = await revParse(cwd, 'HEAD');
  return async () => {
    if ((await currentBranch(cwd)) !== branch || (await revParse(cwd, 'HEAD')) !== after)
      throw new Error(`${branch ?? 'HEAD'} has moved since; it stays.`);
    if (before) await gitWrite(cwd, ['reset', '--keep', before]);
  };
}

/** Every local branch's sha. */
async function branchShas(cwd: string): Promise<Map<string, string>> {
  const out = await git(cwd, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads']);
  return new Map(lines(out).map((line) => line.split(' ') as [string, string]));
}

/** `%h %s` of up to 50 commits in `revs`; none when git can't say. */
async function oneLines(cwd: string, revs: string[]): Promise<string[]> {
  const result = await gitRaw(cwd, ['log', '--format=%h %s', '-n', '50', ...revs, '--']);
  return result.code === 0 ? lines(result.stdout) : [];
}

export async function refExists(cwd: string, ref: string): Promise<boolean> {
  return (await gitRaw(cwd, ['show-ref', '--verify', '--quiet', ref])).code === 0;
}

/** Checks out a local branch, or makes a local branch tracking a remote one (`origin/x` → `x`). */
export async function switchBranch(cwd: string, name: string): Promise<string> {
  if (await refExists(cwd, 'refs/heads/' + name)) {
    checkName(name);
    await gitWrite(cwd, ['switch', '--no-guess', name]);
    return name;
  }
  if (await refExists(cwd, 'refs/remotes/' + name)) {
    const local = name.slice(name.indexOf('/') + 1);
    checkName(local);
    if (await refExists(cwd, 'refs/heads/' + local)) {
      await gitWrite(cwd, ['switch', '--no-guess', local]);
      return local;
    }
    await gitWrite(cwd, ['switch', '--track', '-c', local, name]);
    return local;
  }
  throw new Error(`There's no branch ${name}.`);
}

export async function createBranch(cwd: string, name: string, from: string, checkout: boolean): Promise<Undo> {
  checkName(name);
  const sha = await revParse(cwd, from);
  if (!sha) throw new Error(`${from} isn't a commit.`);
  if (await refExists(cwd, 'refs/heads/' + name)) throw new Error(`A branch ${name} already exists.`);
  await gitWrite(cwd, ['branch', '--no-track', name, sha]);
  if (checkout) await gitWrite(cwd, ['switch', '--no-guess', name]);
  return async () => {
    // only while it still points where it was made, and isn't checked out
    const now = await revParse(cwd, 'refs/heads/' + name);
    if (now !== sha) throw new Error(`${name} has new commits since; it stays.`);
    await gitWrite(cwd, ['branch', '-D', name]);
  };
}

export async function renameBranch(cwd: string, from: string, to: string): Promise<Undo> {
  checkName(from);
  checkName(to);
  if (await refExists(cwd, 'refs/heads/' + to)) throw new Error(`A branch ${to} already exists.`);
  await gitWrite(cwd, ['branch', '-m', from, to]);
  return async () => {
    await gitWrite(cwd, ['branch', '-m', to, from]);
  };
}

/** The commits a delete would lose: on the branch, and on no other branch, local or remote (`also`: refs that go too). */
export async function unmergedCommits(cwd: string, name: string, also: string[] = []): Promise<string[]> {
  checkName(name);
  const others = await otherRefs(cwd, ['refs/heads/' + name, ...also]);
  return oneLines(cwd, ['refs/heads/' + name, '--not', ...others]);
}

async function otherRefs(cwd: string, except: string[]): Promise<string[]> {
  const out = await git(cwd, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']);
  return lines(out).filter((ref) => !except.includes(ref) && !ref.endsWith('/HEAD'));
}

/** Deletes a local branch; `force` is -D (its commits may be lost). Undo puts it back where it was. */
export async function deleteBranch(cwd: string, name: string, force: boolean): Promise<Undo> {
  checkName(name);
  const sha = await revParse(cwd, 'refs/heads/' + name);
  if (!sha) throw new Error(`There's no branch ${name}.`);
  const upstream = (await gitRaw(cwd, ['rev-parse', '--abbrev-ref', name + '@{upstream}'])).stdout.trim();
  if (!force && (await unmergedCommits(cwd, name)).length) {
    throw new Error(`${name} has commits on no other branch: delete it anyway to lose them.`);
  }
  // -D: sprig checked what's lost itself (git's -d only looks at HEAD and the upstream)
  await gitWrite(cwd, ['branch', '-D', name]);
  return async () => {
    await gitWrite(cwd, ['branch', '--no-track', name, sha]);
    if (upstream && !upstream.includes(' '))
      await gitRaw(cwd, ['branch', '--set-upstream-to=' + upstream, name], { write: true });
  };
}

export async function deleteRemoteBranch(cwd: string, remoteName: string): Promise<void> {
  const slash = remoteName.indexOf('/');
  const remote = remoteName.slice(0, slash);
  const branch = remoteName.slice(slash + 1);
  checkName(branch);
  await gitWrite(cwd, ['push', remote, '--delete', branch]);
}

export async function fetchAll(cwd: string): Promise<void> {
  await gitWrite(cwd, ['fetch', '--all', '--prune', '--quiet'], { timeout: 120_000 });
}

/** Fetches one branch from origin (what a branch's menu does when its count may be stale). */
export async function fetchBranch(cwd: string, branch: string): Promise<void> {
  checkName(branch);
  await gitWrite(cwd, ['fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], {
    timeout: 60_000,
  });
}

/** The current branch: fetch, then fast-forward only. Diverged: `mode` says rebase or merge. */
export async function pullCurrent(cwd: string, mode: 'ff' | 'rebase' | 'merge'): Promise<Undo> {
  const flag = mode === 'ff' ? '--ff-only' : mode === 'rebase' ? '--rebase' : '--no-rebase';
  return resetUndo(cwd, 'HEAD', () => gitWrite(cwd, ['pull', '--quiet', flag], { timeout: 180_000 }));
}

/** Whether the current branch and its upstream have each moved: Pull then asks rebase or merge. */
export async function hasDiverged(cwd: string): Promise<boolean> {
  const [ahead, behind] = await aheadBehind(cwd, '@{upstream}', 'HEAD');
  return ahead > 0 && behind > 0;
}

/** A branch that isn't checked out, fast-forwarded to its upstream (`origin/x`; refuses anything else). */
export async function pullOther(cwd: string, branch: string, upstream: string): Promise<Undo> {
  checkName(branch);
  const slash = upstream.indexOf('/');
  const remote = upstream.slice(0, slash);
  const from = upstream.slice(slash + 1);
  checkName(from);
  const before = await revParse(cwd, 'refs/heads/' + branch);
  await gitWrite(cwd, ['fetch', '--quiet', remote, `refs/heads/${from}:refs/heads/${branch}`], {
    timeout: 120_000,
  });
  const after = await revParse(cwd, 'refs/heads/' + branch);
  return async () => {
    // with the old value: git refuses when the branch has moved since
    if (before && after) await gitWrite(cwd, ['update-ref', 'refs/heads/' + branch, before, after]);
  };
}

/**
 * Pushes a branch to origin (sets the upstream when it has none); `force` is --force-with-lease, against
 * `expect` when given: origin's tip the question listed, so a fetch since can't widen what it replaces.
 */
export async function push(
  cwd: string,
  branch: string,
  force: boolean,
  setUpstream: boolean,
  expect: string | null = null,
): Promise<void> {
  checkName(branch);
  const lease = expect ? `--force-with-lease=refs/heads/${branch}:${expect}` : '--force-with-lease';
  const args = ['push', '--quiet', ...(force ? [lease] : []), ...(setUpstream ? ['-u'] : [])];
  await gitWrite(cwd, [...args, 'origin', `refs/heads/${branch}:refs/heads/${branch}`], { timeout: 180_000 });
}

/** What a force push would take off origin: its commits the local branch doesn't have. */
export async function lostOnForcePush(cwd: string, branch: string): Promise<string[]> {
  checkName(branch);
  return oneLines(cwd, [`refs/heads/${branch}..refs/remotes/origin/${branch}`]);
}

/**
 * Rebases `branch` onto `onto` in `cwd`, where it is (or will be) checked out. Undo resets it back, and puts
 * back the branches stacked on it that --update-refs moved (each only while it's where the rebase left it).
 */
export async function rebase(cwd: string, branch: string, onto: string, checkedOutHere: boolean): Promise<Undo> {
  checkName(branch);
  const args = checkedOutHere ? ['rebase', '--update-refs', onto] : ['rebase', '--update-refs', onto, branch];
  const before = await branchShas(cwd);
  const undo = await resetUndo(cwd, 'refs/heads/' + branch, () => gitWrite(cwd, args, { timeout: 300_000 }));
  const after = await branchShas(cwd);
  const moved = [...after].filter(
    ([ref, sha]) => ref !== 'refs/heads/' + branch && before.has(ref) && before.get(ref) !== sha,
  );
  return async () => {
    await undo();
    for (const [ref, sha] of moved) await gitWrite(cwd, ['update-ref', ref, before.get(ref)!, sha]);
  };
}

/** Merges `from` into the branch checked out in `cwd` (a merge commit). */
export async function merge(cwd: string, from: string): Promise<Undo> {
  return resetUndo(cwd, 'HEAD', () => gitWrite(cwd, ['merge', '--no-ff', '--no-edit', from], { timeout: 300_000 }));
}

/** Whether `target` can be fast-forwarded to `to` (target is an ancestor of to). */
export async function canFastForward(cwd: string, target: string, to: string): Promise<boolean> {
  return (await gitRaw(cwd, ['merge-base', '--is-ancestor', target, to])).code === 0;
}

/** Moves `target` up to `to`: in its worktree when it's checked out, else the ref itself. */
export async function fastForward(cwd: string, target: string, to: string, checkedOutIn: string | null): Promise<Undo> {
  checkName(target);
  const before = await revParse(cwd, 'refs/heads/' + target);
  if (!(await canFastForward(cwd, 'refs/heads/' + target, to)))
    throw new Error(`${target} can't be fast-forwarded to ${to}.`);
  const sha = await revParse(cwd, to);
  if (!sha || !before) throw new Error(`${to} isn't a commit.`);
  if (checkedOutIn) await gitWrite(checkedOutIn, ['merge', '--ff-only', sha]);
  else await gitWrite(cwd, ['update-ref', 'refs/heads/' + target, sha, before]);
  return async () => {
    if (checkedOutIn) await gitWrite(checkedOutIn, ['reset', '--keep', before]);
    else await gitWrite(cwd, ['update-ref', 'refs/heads/' + target, before, sha]);
  };
}

/** The conflict banner's steps, in the folder where the rebase or merge stopped. */
export async function continueOperation(
  cwd: string,
  kind: 'rebase' | 'merge' | 'cherry-pick' | 'revert',
): Promise<void> {
  // files left in conflict: git would refuse anyway, with a vaguer message
  const unresolved = await gitRaw(cwd, ['diff', '--name-only', '--diff-filter=U']);
  if (lines(unresolved.stdout).length) {
    throw new Error('Some files still have conflicts. Resolve them in your editor and stage them (git add) first.');
  }
  if (kind === 'merge') await gitWrite(cwd, ['commit', '--no-edit']);
  else await gitWrite(cwd, [kind, '--continue']);
}

export async function skipOperation(cwd: string, kind: 'rebase' | 'cherry-pick' | 'revert'): Promise<void> {
  await gitWrite(cwd, [kind, '--skip']);
}

export async function abortOperation(cwd: string, kind: 'rebase' | 'merge' | 'cherry-pick' | 'revert'): Promise<void> {
  await gitWrite(cwd, [kind, '--abort']);
}

export async function removeWorktree(cwd: string, path: string, force: boolean): Promise<void> {
  await gitWrite(cwd, ['worktree', 'remove', ...(force ? ['--force'] : []), '--', path]);
}

export async function pruneWorktrees(cwd: string): Promise<void> {
  await gitWrite(cwd, ['worktree', 'prune']);
}
