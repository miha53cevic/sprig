// A repository's session against a real one: what a branch dropped on another offers (rebase, merge,
// fast-forward), where each runs, and why one can't.

import { afterEach, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ignoredCount } from '../src/git/status.ts';
import { RepoSession, type SessionHost } from '../src/repo/session.ts';
import { Watcher } from '../src/repo/watch.ts';
import { DEFAULT_REPO_SETTINGS } from '../src/shared/settings.ts';
import { fixture, sh, type Fixture } from './helpers.ts';

let f: Fixture;
afterEach(() => f?.cleanup());

async function open(root: string, host: Partial<SessionHost> = {}): Promise<RepoSession> {
  const session = new RepoSession(root, {
    repoSettings: () => DEFAULT_REPO_SETTINGS,
    protectedBranches: () => [],
    fetchMinutes: () => 0,
    ghKind: () => 'off',
    prs: () => null,
    refreshPrs: async () => {},
    authors: () => {},
    changed: () => {},
    ...host,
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
    'rebase false this folder has changes null',
    'merge false this folder has changes null',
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
  expect((await options(session, 'feat', 'main'))[0]).toBe(`rebase false tree has changes ${tree}`);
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
  expect((await options(session, 'feat', 'main'))[2]).toBe(`ff false tree has changes ${tree}`);
});

test('onto a remote branch: only a rebase', async () => {
  f = fixture();
  diverged();
  sh(f.repo, 'push', '-q', 'origin', 'main');
  const session = await open(f.repo);
  const [rebase, merge, ff] = await options(session, 'feat', 'origin/main');
  expect(rebase).toBe('rebase true null null');
  expect(merge).toBe("merge false Can't merge into a remote branch null");
  expect(ff).toBe("ff false Can't fast-forward a remote branch null");
});

test('nothing for a branch on itself, or one that is not there', async () => {
  f = fixture();
  diverged();
  const session = await open(f.repo);
  expect(await session.dropPreview('feat', 'feat')).toBeNull();
  expect(await session.dropPreview('feat', 'nope')).toBeNull();
  expect(await session.dropPreview('nope', 'main')).toBeNull();
});

/** Someone else's clone of origin: what they push, this repository hasn't fetched */
function otherClone(): string {
  const other = join(f.dir, 'other');
  sh(f.dir, 'clone', '-q', f.origin, other);
  return other;
}

test('a push origin rejects: the force question lists what origin has, and the force push goes', async () => {
  f = fixture();
  const other = otherClone();
  f.commit('theirs', undefined, other);
  sh(other, 'push', '-q', 'origin', 'main');
  f.commit('mine');
  const session = await open(f.repo);
  expect(await session.push('main', false)).toMatchObject({ ok: false, code: 'force' });
  const preview = await session.pushPreview('main');
  expect(preview?.force).toBe(true);
  expect(preview?.lost).toHaveLength(1);
  expect(preview?.lost[0]).toContain('theirs');
  expect(await session.push('main', true)).toMatchObject({ ok: true });
});

test("a pull's fetch counts as a fetch: the time is set and the PRs are asked again", async () => {
  f = fixture();
  const other = otherClone();
  f.commit('theirs', undefined, other);
  sh(other, 'push', '-q', 'origin', 'main');
  let asked = 0;
  const session = await open(f.repo, { refreshPrs: async () => void asked++ });
  expect(session.snapshot?.fetchedAt).toBeNull();
  expect(await session.pull('main', 'ff')).toMatchObject({ ok: true });
  expect(session.snapshot?.fetchedAt).toBeNumber();
  expect(asked).toBe(1);
});

/** feat, one commit ahead of main, pushed; main checked out */
function pushedFeat(): void {
  sh(f.repo, 'checkout', '-q', '-b', 'feat');
  f.commit('on feat');
  sh(f.repo, 'push', '-q', '-u', 'origin', 'feat');
  sh(f.repo, 'checkout', '-q', 'main');
}

test('delete also on origin: commits only there are what it would lose, and it asks for force', async () => {
  f = fixture();
  pushedFeat();
  const session = await open(f.repo);
  const preview = await session.deletePreview('feat');
  expect(preview?.lost).toEqual([]);
  expect(preview?.lostWithOrigin).toHaveLength(1);
  expect(preview?.lostWithOrigin[0]).toContain('on feat');
  expect(await session.delete('feat', false, true)).toMatchObject({ ok: false });
  expect(sh(f.origin, 'branch', '--list', 'feat')).not.toBe('');
  expect(await session.delete('feat', true, true)).toMatchObject({ ok: true });
  expect(sh(f.origin, 'branch', '--list', 'feat')).toBe('');
});

test('delete also on origin: a merged PR is no loss', async () => {
  f = fixture();
  pushedFeat();
  const pr = {
    number: 1,
    state: 'merged' as const,
    base: 'main',
    head: sh(f.repo, 'rev-parse', 'feat').trim(),
    url: '',
  };
  const session = await open(f.repo, { prs: () => new Map([['feat', pr]]) });
  expect(session.snapshot?.branches.find((branch) => branch.name === 'feat')?.state).toBe('merged');
  expect((await session.deletePreview('feat'))?.lostWithOrigin).toEqual([]);
});

/** develop on origin only, and fix made from it the way git sets it up: tracking origin/develop */
function fixFromDevelop(): void {
  sh(f.repo, 'checkout', '-q', '-b', 'develop');
  f.commit('on develop');
  sh(f.repo, 'push', '-q', '-u', 'origin', 'develop');
  sh(f.repo, 'checkout', '-q', 'main');
  sh(f.repo, 'branch', '-q', '-D', 'develop');
  sh(f.repo, 'switch', '-q', '-c', 'fix', 'origin/develop');
  f.commit('on fix');
  sh(f.repo, 'checkout', '-q', 'main');
}

test("an upstream by another name isn't the branch's copy: delete and the cleanup leave origin's develop", async () => {
  f = fixture();
  fixFromDevelop();
  const session = await open(f.repo);
  expect((await session.deletePreview('fix'))?.onOrigin).toBe(false);
  expect(await session.delete('fix', true, true)).toMatchObject({ ok: true, message: 'Deleted fix' });
  expect(sh(f.origin, 'branch', '--list', 'develop')).not.toBe('');
});

test("a push of a branch tracking another name doesn't ask to force", async () => {
  f = fixture();
  fixFromDevelop();
  sh(f.repo, 'checkout', '-q', 'main');
  const other = otherClone();
  sh(other, 'checkout', '-q', 'develop');
  f.commit('more on develop', undefined, other);
  sh(other, 'push', '-q', 'origin', 'develop');
  sh(f.repo, 'fetch', '-q');
  const session = await open(f.repo);
  expect(session.snapshot?.branches.find((branch) => branch.name === 'fix')).toMatchObject({ ahead: 1, behind: 1 });
  expect((await session.pushPreview('fix'))?.force).toBe(false);
});

test('origin refusing the delete keeps the local Undo', async () => {
  f = fixture();
  pushedFeat();
  writeFileSync(join(f.origin, 'hooks', 'pre-receive'), '#!/bin/sh\necho "no deletes" >&2\nexit 1\n', { mode: 0o755 });
  const session = await open(f.repo);
  const result = await session.delete('feat', true, true);
  expect(result).toMatchObject({ ok: true });
  expect(result.ok && result.message).toStartWith('Deleted feat · origin kept it');
  expect(sh(f.origin, 'branch', '--list', 'feat')).not.toBe('');
  expect(await session.undo(result.ok ? result.undo! : 0)).toMatchObject({ ok: true });
  expect(sh(f.repo, 'branch', '--list', 'feat')).not.toBe('');
});

test('a force push takes only what its question listed: a fetch since makes it ask again', async () => {
  f = fixture();
  const other = otherClone();
  f.commit('theirs', undefined, other);
  sh(other, 'push', '-q', 'origin', 'main');
  f.commit('mine');
  sh(f.repo, 'fetch', '-q');
  const session = await open(f.repo);
  const preview = await session.pushPreview('main');
  expect(preview?.lost).toHaveLength(1);
  // while the question is open: a teammate pushes, and a fetch brings it in
  f.commit('theirs, later', undefined, other);
  sh(other, 'push', '-q', 'origin', 'main');
  sh(f.repo, 'fetch', '-q');
  expect(await session.push('main', true, preview!.originSha)).toMatchObject({ ok: false, code: 'force' });
  expect(sh(f.origin, 'log', '-1', '--format=%s', 'main').trim()).toBe('theirs, later');
  const again = await session.pushPreview('main');
  expect(again?.lost).toHaveLength(2);
  expect(await session.push('main', true, again!.originSha)).toMatchObject({ ok: true });
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('the watcher drops a burst git ignores, and refreshes for one it does not', async () => {
  f = fixture();
  f.write('.gitignore', 'dist/\n');
  f.write('dist/old.js', 'x');
  let changed = 0;
  const watcher = new Watcher(
    [{ path: f.repo, prefix: '' }],
    () => void changed++,
    (paths) => ignoredCount(f.repo, paths),
  );
  watcher.start();
  await wait(800);
  changed = 0;
  f.write('dist/app.js', 'built');
  f.write('dist/app.js.map', 'built');
  await wait(1500);
  expect(changed).toBe(0);
  f.write('src.ts', 'mine');
  for (let tries = 0; tries < 30 && !changed; tries++) await wait(100);
  watcher.stop();
  expect(changed).toBe(1);
});

test("a branch's commits say which were picked with -x, from one read of their messages", async () => {
  f = fixture();
  const picked = f.commit('on main', { 'p.txt': 'p\n' });
  sh(f.repo, 'checkout', '-q', '-b', 'feat', 'main~1');
  sh(f.repo, 'cherry-pick', '-x', picked);
  f.commit('plain', { 'q.txt': 'q\n' });
  sh(f.repo, 'checkout', '-q', 'main');
  const session = await open(f.repo);
  const detail = await session.branch('feat');
  expect(detail?.commits.map((commit) => [commit.subject, commit.pickedFrom])).toEqual([
    ['plain', null],
    ['on main', picked],
  ]);
});

test('a rebase that stops in another worktree says which', async () => {
  f = fixture();
  sh(f.repo, 'checkout', '-q', '-b', 'feat');
  f.commit('feat side', { 'README.md': 'feat\n' });
  sh(f.repo, 'checkout', '-q', 'main');
  f.commit('main side', { 'README.md': 'main\n' });
  const tree = join(f.dir, 'tree');
  sh(f.repo, 'worktree', 'add', '-q', tree, 'feat');
  const session = await open(f.repo);
  expect(await session.drop('feat', 'main', 'rebase')).toEqual({
    ok: false,
    code: 'conflicts',
    error: 'Stopped for conflicts in 1 file in tree.',
  });
});

test('a pull that stops for conflicts here says so, not git', async () => {
  f = fixture();
  const other = otherClone();
  f.commit('theirs', { 'README.md': 'theirs\n' }, other);
  sh(other, 'push', '-q', 'origin', 'main');
  f.commit('mine', { 'README.md': 'mine\n' });
  const session = await open(f.repo);
  expect(await session.pull('main', 'merge')).toEqual({
    ok: false,
    code: 'conflicts',
    error: 'Stopped for conflicts in 1 file.',
  });
});
