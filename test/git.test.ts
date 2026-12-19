// The git layer on real repositories: branch states, ahead/behind, cherry-picks, worktrees,
// stashes, status, diffs, and the writes with their undos.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { onBase, pickedFrom } from '../src/git/cherry.ts';
import { commitFiles, fileDiff } from '../src/git/diff.ts';
import { readLog } from '../src/git/log.ts';
import {
  createBranch,
  deleteBranch,
  fastForward,
  merge,
  pullOther,
  rebase,
  removeWorktree,
  renameBranch,
  switchBranch,
  unmergedCommits,
} from '../src/git/ops.ts';
import { branchState, defaultBranch, readBranches, readTags } from '../src/git/refs.ts';
import { isValidBranchName } from '../src/shared/branchName.ts';
import { dropStash, readStashes, restoreStash, stashFiles } from '../src/git/stashes.ts';
import { readOperation, readStatus } from '../src/git/status.ts';
import { readWorktrees } from '../src/git/worktrees.ts';
import { sshEnv } from '../src/git/run.ts';
import type { Pr } from '../src/shared/types.ts';
import { fixture, sh, type Fixture } from './helpers.ts';

let f: Fixture;
beforeEach(() => {
  f = fixture();
});
afterEach(() => f.cleanup());

const inputs = (prs = new Map<string, Pr>()) => ({
  mergedInto: ['main'],
  compareWith: 'main',
  prs,
  protectedNames: ['main'],
});

describe('branch states', () => {
  test('merged, gone, open, and the current branch', async () => {
    // merged: in main, pushed and deleted on origin
    sh(f.repo, 'checkout', '-q', '-b', 'feat/done');
    f.commit('done');
    sh(f.repo, 'push', '-q', '-u', 'origin', 'feat/done');
    sh(f.repo, 'checkout', '-q', 'main');
    sh(f.repo, 'merge', '-q', '--ff-only', 'feat/done');
    sh(f.repo, 'push', '-q', 'origin', 'main');
    sh(f.repo, 'push', '-q', 'origin', '--delete', 'feat/done');
    // gone: pushed, deleted on origin, never merged
    sh(f.repo, 'checkout', '-q', '-b', 'fix/old');
    f.commit('old');
    sh(f.repo, 'push', '-q', '-u', 'origin', 'fix/old');
    sh(f.repo, 'push', '-q', 'origin', '--delete', 'fix/old');
    // open: one commit ahead of main, not pushed
    sh(f.repo, 'checkout', '-q', 'main');
    sh(f.repo, 'checkout', '-q', '-b', 'feat/wip');
    f.commit('wip 1');
    f.commit('wip 2');
    sh(f.repo, 'fetch', '-q', '--prune');

    const { branches } = await readBranches(f.repo, inputs());
    const by = Object.fromEntries(branches.map((branch) => [branch.name, branch]));
    expect(by['feat/done']!.state).toBe('merged');
    expect(by['fix/old']!.state).toBe('gone');
    expect(by['fix/old']!.upstreamGone).toBe(true);
    expect(by['feat/wip']!.state).toBe('open');
    expect(by['feat/wip']!.aheadBase).toBe(2);
    expect(by['feat/wip']!.head).toBe(true);
    expect(by['main']!.protected).toBe(true);
    expect(branches.map((branch) => branch.date)).toEqual(branches.map((branch) => branch.date).sort((a, b) => b - a));
  });

  test('checking out an older branch leaves the order as it was', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'feat/old');
    f.commit('old');
    sh(f.repo, 'checkout', '-q', 'main');
    sh(f.repo, 'checkout', '-q', '-b', 'feat/new');
    f.commit('new');
    const before = (await readBranches(f.repo, inputs())).branches.map((branch) => branch.name);
    expect(before.slice(0, 2)).toEqual(['feat/new', 'feat/old']);
    sh(f.repo, 'checkout', '-q', 'main');
    const after = await readBranches(f.repo, inputs());
    expect(after.branches.map((branch) => branch.name)).toEqual(before);
    expect(after.branches.find((branch) => branch.head)!.name).toBe('main');
  });

  test('a PR merged into main makes a squash-merged branch merged; into another branch, stacked', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'feat/squashed');
    f.commit('squash me');
    sh(f.repo, 'checkout', '-q', '-b', 'feat/stacked');
    f.commit('stacked');
    sh(f.repo, 'checkout', '-q', 'main');
    const pr = (base: string, n: number, head: string): Pr => ({
      number: n,
      state: 'merged',
      base,
      head: sh(f.repo, 'rev-parse', head).trim(),
      url: 'https://github.com/o/r/pull/' + n,
    });
    const prs = new Map([
      ['feat/squashed', pr('main', 1, 'feat/squashed')],
      ['feat/stacked', pr('feat/squashed', 2, 'feat/stacked')],
    ]);
    const { branches } = await readBranches(f.repo, inputs(prs));
    const by = Object.fromEntries(branches.map((branch) => [branch.name, branch]));
    expect(by['feat/squashed']!.state).toBe('merged');
    expect(by['feat/stacked']!.state).toBe('stacked');
    expect(by['feat/stacked']!.stackedInto).toBe('feat/squashed');
  });

  test("a merged PR doesn't speak for commits past its head, or a head that isn't here", async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'fix-ci');
    const head = f.commit('the PR');
    f.commit('new work, same name');
    sh(f.repo, 'checkout', '-q', 'main');
    const pr = (sha: string): Pr => ({ number: 1, state: 'merged', base: 'main', head: sha, url: '' });
    const state = async (sha: string) =>
      (await readBranches(f.repo, inputs(new Map([['fix-ci', pr(sha)]])))).branches.find(
        (branch) => branch.name === 'fix-ci',
      );
    expect(await state(head)).toMatchObject({ state: 'open', pr: null });
    expect(await state('f'.repeat(40))).toMatchObject({ state: 'open', pr: null });
    expect((await state(sh(f.repo, 'rev-parse', 'fix-ci').trim()))?.state).toBe('merged');
  });

  test('the table, as a function', () => {
    const merged: Pr = { number: 1, state: 'merged', base: 'develop', head: '', url: '' };
    expect(branchState({ merged: true, pr: null, mergedInto: ['main'], upstreamGone: true }).state).toBe('merged');
    expect(branchState({ merged: false, pr: merged, mergedInto: ['main', 'develop'], upstreamGone: true }).state).toBe(
      'merged',
    );
    expect(branchState({ merged: false, pr: merged, mergedInto: ['main'], upstreamGone: false }).state).toBe('stacked');
    expect(branchState({ merged: false, pr: null, mergedInto: ['main'], upstreamGone: true }).state).toBe('gone');
    expect(branchState({ merged: false, pr: null, mergedInto: ['main'], upstreamGone: false }).state).toBe('open');
    expect(branchState({ merged: true, pr: null, mergedInto: ['main'], upstreamGone: false, fresh: true }).state).toBe(
      'open',
    );
    expect(
      branchState({ merged: true, pr: merged, mergedInto: ['main'], upstreamGone: false, fresh: true }).state,
    ).toBe('merged');
  });

  test('a branch just created at main, with nothing of its own, is open', async () => {
    sh(f.repo, 'branch', 'feat/new');
    const { branches } = await readBranches(f.repo, inputs());
    expect(branches.find((entry) => entry.name === 'feat/new')!.state).toBe('open');
  });

  test('origin/HEAD names the default branch', async () => {
    expect(await defaultBranch(f.repo, ['main'])).toBe('main');
  });

  test('an open PR is compared against its own base', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'develop');
    f.commit('dev');
    sh(f.repo, 'checkout', '-q', '-b', 'feat/on-dev');
    f.commit('on dev');
    const prs = new Map<string, Pr>([
      ['feat/on-dev', { number: 3, state: 'open', base: 'develop', head: '', url: '' }],
    ]);
    const { branches } = await readBranches(f.repo, inputs(prs));
    const branch = branches.find((entry) => entry.name === 'feat/on-dev')!;
    expect(branch.base).toBe('develop');
    expect(branch.aheadBase).toBe(1);
  });

  test('a base branch shows only an open PR: a merged one is an old promotion', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'staging');
    f.commit('staging');
    sh(f.repo, 'checkout', '-q', '-b', 'qa');
    f.commit('qa');
    sh(f.repo, 'checkout', '-q', '-b', 'feat/done');
    f.commit('done');
    sh(f.repo, 'checkout', '-q', 'main');
    const pr = (state: Pr['state'], base: string, number: number, head: string): Pr => ({
      number,
      state,
      base,
      head: sh(f.repo, 'rev-parse', head).trim(),
      url: '',
    });
    const prs = new Map<string, Pr>([
      ['staging', pr('merged', 'main', 1, 'staging')],
      ['qa', pr('open', 'staging', 2, 'qa')],
      ['feat/done', pr('merged', 'qa', 3, 'feat/done')],
    ]);
    const { branches } = await readBranches(f.repo, { ...inputs(prs), mergedInto: ['main', 'staging', 'qa'] });
    const by = Object.fromEntries(branches.map((branch) => [branch.name, branch]));
    expect(by['staging']!.pr).toBeNull();
    expect(by['qa']!.pr?.number).toBe(2);
    expect(by['qa']!.base).toBe('staging');
    expect(by['feat/done']!.pr?.number).toBe(3);
  });
});

describe('history', () => {
  test('tags: lightweight and annotated, each at its commit', async () => {
    const first = f.commit('one', { 'a.txt': '1\n' });
    const second = f.commit('two', { 'a.txt': '2\n' });
    sh(f.repo, 'tag', 'v0.1.0', first);
    sh(f.repo, 'tag', '-a', '-m', 'release', 'v0.2.0', second);
    expect(await readTags(f.repo)).toEqual([
      { name: 'v0.1.0', sha: first },
      { name: 'v0.2.0', sha: second },
    ]);
  });

  test("log and a commit's files", async () => {
    const sha = f.commit('two files', { 'a.txt': 'a\n', 'b/c.txt': 'c\n' });
    const log = await readLog(f.repo, 100);
    expect(log[0]!.sha).toBe(sha);
    expect(log[0]!.subject).toBe('two files');
    const files = await commitFiles(f.repo, sha, log[0]!.parents);
    expect(files.map((file) => file.path).sort()).toEqual(['a.txt', 'b/c.txt']);
    expect(files[0]!.add).toBe(1);
  });

  test('a cherry-picked commit is found on the base under its new sha', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'feat/pick');
    const picked = f.commit('pick me', { 'p.txt': 'picked\n' });
    f.commit('not picked', { 'q.txt': 'q\n' });
    sh(f.repo, 'checkout', '-q', 'main');
    sh(f.repo, 'cherry-pick', '-x', picked);
    const onMain = sh(f.repo, 'rev-parse', 'HEAD').trim();
    const found = await onBase(f.repo, 'main', 'feat/pick');
    expect(found.get(picked)).toBe(onMain);
    expect(found.size).toBe(1);
    const message = sh(f.repo, 'show', '-s', '--format=%B', 'HEAD');
    expect(pickedFrom(message)).toBe(picked);
  });
});

describe('status and diffs', () => {
  test('staged, unstaged and untracked files with counts', async () => {
    f.write('README.md', 'hello\nmore\n');
    sh(f.repo, 'add', 'README.md');
    f.write('README.md', 'hello\nmore\nand more\n');
    f.write('new.txt', 'one\ntwo\n');
    const status = await readStatus(f.repo);
    expect(status.staged).toEqual([{ path: 'README.md', oldPath: null, status: 'M', add: 1, del: 0 }]);
    expect(status.unstaged.find((file) => file.path === 'README.md')!.add).toBe(1);
    expect(status.unstaged.find((file) => file.path === 'new.txt')).toEqual({
      path: 'new.txt',
      oldPath: null,
      status: '?',
      add: 2,
      del: 0,
    });
    const diff = await fileDiff(f.repo, { kind: 'unstaged', path: 'new.txt', untracked: true });
    expect(diff.patch).toContain('+one');
    const staged = await fileDiff(f.repo, { kind: 'staged', path: 'README.md' });
    expect(staged.patch).toContain('+more');
  });

  test('a big diff comes back without its text', async () => {
    f.write('big.txt', Array.from({ length: 2500 }, (_, i) => 'line ' + i).join('\n'));
    const diff = await fileDiff(f.repo, { kind: 'unstaged', path: 'big.txt', untracked: true });
    expect(diff.reason).toBe('large');
    expect(diff.patch).toBeNull();
  });

  test('a big untracked file in a stash, whole, diffs its third parent', async () => {
    f.write('big.txt', Array.from({ length: 2500 }, (_, i) => 'line ' + i).join('\n'));
    sh(f.repo, 'stash', 'push', '-q', '-u', '-m', 'big');
    const spec = { kind: 'stash', index: 0, path: 'big.txt' } as const;
    expect((await fileDiff(f.repo, spec)).reason).toBe('large');
    const whole = await fileDiff(f.repo, spec, null, true);
    expect(whole.reason).toBeNull();
    expect(whole.patch).toContain('+line 2499');
  });

  test('a stopped rebase shows as an operation with its conflicts', async () => {
    f.commit('base', { 'x.txt': 'one\n' });
    sh(f.repo, 'checkout', '-q', '-b', 'feat/conflict');
    f.commit('mine', { 'x.txt': 'mine\n' });
    sh(f.repo, 'checkout', '-q', 'main');
    f.commit('theirs', { 'x.txt': 'theirs\n' });
    sh(f.repo, 'checkout', '-q', 'feat/conflict');
    await expect(rebase(f.repo, 'feat/conflict', 'main', true)).rejects.toThrow();
    const operation = await readOperation(f.repo);
    expect(operation?.kind).toBe('rebase');
    expect(operation?.conflicts).toEqual(['x.txt']);
    expect(operation?.label).toBe('feat/conflict onto main');
  });
});

describe('worktrees and stashes', () => {
  test('worktrees with their branch and dirty count; remove', async () => {
    sh(f.repo, 'branch', 'feat/wt');
    const path = join(f.dir, 'wt');
    sh(f.repo, 'worktree', 'add', '-q', path, 'feat/wt');
    f.write('dirty.txt', 'x', path);
    const worktrees = await readWorktrees(f.repo, (branch) => branch === 'feat/wt');
    expect(worktrees.length).toBe(2);
    expect(worktrees[0]!.main).toBe(true);
    expect(worktrees[0]!.current).toBe(true);
    expect(worktrees[1]!.branch).toBe('feat/wt');
    expect(worktrees[1]!.dirty).toBe(1);
    expect(worktrees[1]!.merged).toBe(true);
    const { branches } = await readBranches(f.repo, inputs());
    expect(branches.find((branch) => branch.name === 'feat/wt')!.worktree).toBe(path);
    await expect(removeWorktree(f.repo, path, false)).rejects.toThrow();
    await removeWorktree(f.repo, path, true);
    expect((await readWorktrees(f.repo, () => false)).length).toBe(1);
  });

  test('stashes: list, files, drop and restore', async () => {
    f.write('README.md', 'changed\n');
    f.write('loose.txt', 'loose\n');
    sh(f.repo, 'stash', 'push', '-q', '-u', '-m', 'try lanes');
    const [stash] = await readStashes(f.repo);
    expect(stash!.message).toBe('On main: try lanes');
    expect(stash!.branch).toBe('main');
    const files = await stashFiles(f.repo, 0);
    expect(files.map((file) => file.path).sort()).toEqual(['README.md', 'loose.txt']);
    const diff = await fileDiff(f.repo, { kind: 'stash', index: 0, path: 'loose.txt' });
    expect(diff.patch).toContain('+loose');
    await dropStash(f.repo, stash!);
    expect(await readStashes(f.repo)).toEqual([]);
    await restoreStash(f.repo, stash!);
    expect((await readStashes(f.repo))[0]!.sha).toBe(stash!.sha);
  });
});

describe('writes', () => {
  test('create, rename, delete with undo', async () => {
    const undoCreate = await createBranch(f.repo, 'feat/new', 'main', false);
    const undoRename = await renameBranch(f.repo, 'feat/new', 'feat/renamed');
    await undoRename();
    expect(sh(f.repo, 'branch', '--list', 'feat/new').trim()).toContain('feat/new');
    await undoCreate();
    expect(sh(f.repo, 'branch', '--list', 'feat/new').trim()).toBe('');

    sh(f.repo, 'checkout', '-q', '-b', 'feat/unmerged');
    f.commit('only here');
    sh(f.repo, 'checkout', '-q', 'main');
    expect((await unmergedCommits(f.repo, 'feat/unmerged')).length).toBe(1);
    await expect(deleteBranch(f.repo, 'feat/unmerged', false)).rejects.toThrow(/no other branch/);
    const undo = await deleteBranch(f.repo, 'feat/unmerged', true);
    expect(sh(f.repo, 'branch', '--list', 'feat/unmerged').trim()).toBe('');
    await undo();
    expect(sh(f.repo, 'branch', '--list', 'feat/unmerged').trim()).toContain('feat/unmerged');
  });

  test('switching to a remote-only branch makes a tracking one', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'feat/remote');
    f.commit('remote');
    sh(f.repo, 'push', '-q', 'origin', 'feat/remote');
    sh(f.repo, 'checkout', '-q', 'main');
    sh(f.repo, 'branch', '-q', '-D', 'feat/remote');
    expect(await switchBranch(f.repo, 'origin/feat/remote')).toEqual({ name: 'feat/remote', created: true });
    expect(sh(f.repo, 'rev-parse', '--abbrev-ref', '@{upstream}').trim()).toBe('origin/feat/remote');
  });

  test('rebase, merge and fast-forward, each undone', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'feat/a');
    f.commit('a');
    sh(f.repo, 'checkout', '-q', 'main');
    f.commit('main moved');
    const before = sh(f.repo, 'rev-parse', 'feat/a').trim();
    const undoRebase = await rebase(f.repo, 'feat/a', 'main', false);
    expect(sh(f.repo, 'merge-base', '--is-ancestor', 'main', 'feat/a')).toBe('');
    await undoRebase();
    expect(sh(f.repo, 'rev-parse', 'feat/a').trim()).toBe(before);

    sh(f.repo, 'checkout', '-q', 'main');
    const mainBefore = sh(f.repo, 'rev-parse', 'main').trim();
    const undoMerge = await merge(f.repo, 'main', 'feat/a');
    expect(sh(f.repo, 'log', '-1', '--format=%P', 'main').trim().split(' ').length).toBe(2);
    await undoMerge();
    expect(sh(f.repo, 'rev-parse', 'main').trim()).toBe(mainBefore);

    sh(f.repo, 'branch', 'behind', 'main~1');
    const undoFf = await fastForward(f.repo, 'behind', 'main', null);
    expect(sh(f.repo, 'rev-parse', 'behind').trim()).toBe(mainBefore);
    await undoFf();
    expect(sh(f.repo, 'rev-parse', 'behind').trim()).not.toBe(mainBefore);
  });

  test('an undo leaves what moved since: a commit after the merge, or a switch to another branch', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'feat/a');
    f.commit('a');
    sh(f.repo, 'checkout', '-q', 'main');
    const undoMerge = await merge(f.repo, 'main', 'feat/a');
    const agents = f.commit('an agent, right after');
    await expect(undoMerge()).rejects.toThrow('main has moved since; it stays.');
    expect(sh(f.repo, 'rev-parse', 'main').trim()).toBe(agents);

    const undoAgain = await merge(f.repo, 'main', 'feat/a~0');
    sh(f.repo, 'checkout', '-q', 'feat/a');
    await expect(undoAgain()).rejects.toThrow('has moved since');
    expect(sh(f.repo, 'log', '-1', '--format=%s', 'feat/a').trim()).toBe('a');
  });

  test("undoing a fast-forward in a worktree leaves an agent's commit made since", async () => {
    sh(f.repo, 'branch', 'behind');
    f.commit('main moved');
    const tree = join(f.dir, 'tree');
    sh(f.repo, 'worktree', 'add', '-q', tree, 'behind');
    const undo = await fastForward(f.repo, 'behind', 'refs/heads/main', tree);
    const agents = f.commit('an agent, right after', undefined, tree);
    await expect(undo()).rejects.toThrow('has moved since');
    expect(sh(tree, 'rev-parse', 'HEAD').trim()).toBe(agents);
  });

  test('a worktree that switched away since the snapshot: merge, fast-forward and rebase there refuse', async () => {
    sh(f.repo, 'branch', 'feat');
    f.commit('main moved');
    const tree = join(f.dir, 'tree');
    sh(f.repo, 'worktree', 'add', '-q', tree, 'feat');
    // an agent switches the worktree to its own branch
    sh(tree, 'switch', '-q', '-c', 'agent');
    const agent = sh(tree, 'rev-parse', 'HEAD').trim();
    await expect(merge(tree, 'feat', 'main')).rejects.toThrow("feat isn't checked out in that folder any more.");
    await expect(fastForward(f.repo, 'feat', 'refs/heads/main', tree)).rejects.toThrow("isn't checked out");
    await expect(rebase(tree, 'feat', 'main', true)).rejects.toThrow("isn't checked out");
    expect(sh(tree, 'rev-parse', 'HEAD').trim()).toBe(agent);
    expect(sh(tree, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('agent');
  });

  test('fast-forwarding a branch a worktree checked out since the snapshot refuses, and leaves it', async () => {
    sh(f.repo, 'branch', 'behind');
    f.commit('main moved');
    const tree = join(f.dir, 'tree');
    const before = sh(f.repo, 'rev-parse', 'behind').trim();
    sh(f.repo, 'worktree', 'add', '-q', tree, 'behind');
    await expect(fastForward(f.repo, 'behind', 'refs/heads/main', null)).rejects.toThrow(
      'behind is checked out in tree now.',
    );
    expect(sh(f.repo, 'rev-parse', 'behind').trim()).toBe(before);
  });

  test("ssh's BatchMode stays out of the way of the user's own ssh command", async () => {
    if (process.env.GIT_SSH_COMMAND || process.env.GIT_SSH) return;
    expect(await sshEnv(f.repo)).toEqual({ GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' });
    sh(f.repo, 'config', 'core.sshCommand', 'ssh -i ~/.ssh/work');
    expect(await sshEnv(f.repo)).toEqual({});
  });

  test('switching to a remote branch whose local twin exists checks that out', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'feat/twin');
    sh(f.repo, 'push', '-q', '-u', 'origin', 'feat/twin');
    sh(f.repo, 'checkout', '-q', 'main');
    expect(await switchBranch(f.repo, 'origin/feat/twin')).toEqual({ name: 'feat/twin', created: false });
  });

  test('undoing a rebase puts back the stacked branches it moved', async () => {
    sh(f.repo, 'checkout', '-q', '-b', 'feat/base');
    f.commit('base');
    sh(f.repo, 'checkout', '-q', '-b', 'feat/top');
    f.commit('top');
    sh(f.repo, 'checkout', '-q', 'main');
    f.commit('main moved');
    const base = sh(f.repo, 'rev-parse', 'feat/base').trim();
    const top = sh(f.repo, 'rev-parse', 'feat/top').trim();
    const undo = await rebase(f.repo, 'feat/top', 'main', false);
    expect(sh(f.repo, 'rev-parse', 'feat/base').trim()).not.toBe(base);
    await undo();
    expect(sh(f.repo, 'rev-parse', 'feat/top').trim()).toBe(top);
    expect(sh(f.repo, 'rev-parse', 'feat/base').trim()).toBe(base);
  });

  test("pulling a branch that isn't checked out fast-forwards it", async () => {
    sh(f.repo, 'branch', 'other');
    sh(f.repo, 'push', '-q', 'origin', 'other');
    // someone else pushes to other
    const clone = join(f.dir, 'clone2');
    sh(f.dir, 'clone', '-q', f.origin, clone);
    sh(clone, 'config', 'user.email', 't@e.com');
    sh(clone, 'config', 'user.name', 'T');
    sh(clone, 'checkout', '-q', 'other');
    f.commit('elsewhere', { 'e.txt': 'e' }, clone);
    sh(clone, 'push', '-q', 'origin', 'other');
    const undo = await pullOther(f.repo, 'other', 'origin/other');
    expect(sh(f.repo, 'log', '-1', '--format=%s', 'other').trim()).toBe('elsewhere');
    await undo();
    expect(sh(f.repo, 'log', '-1', '--format=%s', 'other').trim()).toBe('init');
  });

  test('branch names', () => {
    expect(isValidBranchName('feat/x')).toBe(true);
    expect(isValidBranchName('-x')).toBe(false);
    expect(isValidBranchName('a..b')).toBe(false);
    expect(isValidBranchName('a b')).toBe(false);
    expect(isValidBranchName('a/.b')).toBe(false);
  });
});
