// A repository's session against a real one: what a branch dropped on another offers (rebase, merge,
// fast-forward), where each runs, and why one can't.

import { afterEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { RepoSession } from '../src/repo/session.ts';
import { DEFAULT_REPO_SETTINGS } from '../src/shared/settings.ts';
import { fixture, sh, type Fixture } from './helpers.ts';

let f: Fixture;
afterEach(() => f?.cleanup());

async function open(root: string): Promise<RepoSession> {
  const session = new RepoSession(root, {
    repoSettings: () => DEFAULT_REPO_SETTINGS,
    protectedBranches: () => [],
    fetchMinutes: () => 0,
    ghKind: () => 'off',
    prs: () => null,
    refreshPrs: async () => {},
    authors: () => {},
    changed: () => {},
  });
  await session.refresh();
  return session;
}

/** Each option as `kind possible why where`, for one readable expectation */
async function options(session: RepoSession, a: string, b: string): Promise<string[]> {
  const preview = await session.dropPreview(a, b);
  return preview!.options.map((option) => `${option.kind} ${option.possible} ${option.why} ${option.where}`);
}

/** main and feat have each moved since feat left main */
function diverged(): void {
  sh(f.repo, 'checkout', '-q', '-b', 'feat');
  f.commit('on feat');
  sh(f.repo, 'checkout', '-q', 'main');
  f.commit('on main');
}

test('two branches that each moved: rebase and merge, no fast-forward', async () => {
  f = fixture();
  diverged();
  const session = await open(f.repo);
  const preview = await session.dropPreview('feat', 'main');
  expect([preview!.aheadA, preview!.behindA]).toEqual([1, 1]);
  expect(await options(session, 'feat', 'main')).toEqual([
    'rebase true null null',
    'merge true null null',
    "ff false main has commits feat doesn't null",
  ]);
});

test('a branch ahead of another: every kind, and the fast-forward', async () => {
  f = fixture();
  sh(f.repo, 'checkout', '-q', '-b', 'feat');
  f.commit('on feat');
  sh(f.repo, 'checkout', '-q', 'main');
  const session = await open(f.repo);
  expect(await options(session, 'feat', 'main')).toEqual([
    'rebase false feat already has every commit of main null',
    'merge true null null',
    'ff true null null',
  ]);
});

test('changes not committed here block what runs here', async () => {
  f = fixture();
  diverged();
  f.write('README.md', 'changed\n');
  const session = await open(f.repo);
  expect(await options(session, 'feat', 'main')).toEqual([
    'rebase false this folder has changes not committed null',
    'merge false this folder has changes not committed null',
    "ff false main has commits feat doesn't null",
  ]);
});

test('a branch checked out in a worktree: the rebase runs there', async () => {
  f = fixture();
  diverged();
  const tree = join(f.dir, 'tree');
  sh(f.repo, 'worktree', 'add', '-q', tree, 'feat');
  const session = await open(f.repo);
  expect(await options(session, 'feat', 'main')).toEqual([
    `rebase true null ${tree}`,
    'merge true null null',
    "ff false main has commits feat doesn't null",
  ]);
  f.write('x.txt', 'dirty\n', tree);
  await session.refresh();
  expect((await options(session, 'feat', 'main'))[0]).toBe(`rebase false ${tree} has changes not committed ${tree}`);
});

test('a fast-forward onto a worktree with changes says so', async () => {
  f = fixture();
  sh(f.repo, 'checkout', '-q', '-b', 'feat');
  f.commit('on feat');
  sh(f.repo, 'checkout', '-q', '--detach');
  const tree = join(f.dir, 'tree');
  sh(f.repo, 'worktree', 'add', '-q', tree, 'main');
  f.write('x.txt', 'dirty\n', tree);
  const session = await open(f.repo);
  expect((await options(session, 'feat', 'main'))[2]).toBe(`ff false ${tree} has changes not committed ${tree}`);
});

test('onto a remote branch: only a rebase', async () => {
  f = fixture();
  diverged();
  sh(f.repo, 'push', '-q', 'origin', 'main');
  const session = await open(f.repo);
  const [rebase, merge, ff] = await options(session, 'feat', 'origin/main');
  expect(rebase).toBe('rebase true null null');
  expect(merge).toBe('merge false a remote branch can only be rebased onto null');
  expect(ff).toBe('ff false a remote branch can only be rebased onto null');
});

test('nothing for a branch on itself, or one that is not there', async () => {
  f = fixture();
  diverged();
  const session = await open(f.repo);
  expect(await session.dropPreview('feat', 'feat')).toBeNull();
  expect(await session.dropPreview('feat', 'nope')).toBeNull();
  expect(await session.dropPreview('nope', 'main')).toBeNull();
});
