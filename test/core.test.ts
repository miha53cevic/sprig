// The app's controller without Electron: tabs, opening a repository, calls against a tab, and the
// tabs coming back on the next start.

import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Core, type Platform } from '../src/main/core.ts';
import { Settings } from '../src/main/settings.ts';
import { Store } from '../src/main/store.ts';
import { fixture, sh, type Fixture } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() =>
  cleanups
    .splice(0)
    .reverse()
    .forEach((fn) => fn()),
);

function makeCore(home: string, hiddenGraceMs?: number) {
  const events: string[] = [];
  const zooms: number[] = [];
  const platform: Platform = {
    pickFolder: async () => null,
    openExternal: () => {},
    reveal: () => {},
    copy: () => {},
    version: '0.0.0',
    emit: (name) => void events.push(name),
    setTitle: () => {},
    setZoom: (factor) => void zooms.push(factor),
  };
  const settings = new Settings(home);
  settings.set({ ...settings.get(), useGh: false, fetchMinutes: 0 });
  const core = new Core(settings, new Store(home), platform, null, { hiddenGraceMs });
  cleanups.push(() => core.dispose());
  return { core, events, zooms };
}

function setup(): { f: Fixture; home: string } {
  const f = fixture();
  const home = mkdtempSync(join(tmpdir(), 'sprig-home-'));
  cleanups.push(() => {
    f.cleanup();
    rmSync(home, { recursive: true, force: true });
  });
  return { f, home };
}

test('opening: the Start tab takes it, a second open selects it, a folder outside git is refused', async () => {
  const { f, home } = setup();
  const { core } = makeCore(home);
  await core.start();
  expect(core.state().tabs.map((tab) => tab.root)).toEqual([null]);
  expect(await core.openRepository(f.repo + '/')).toBeNull();
  expect(core.state().tabs.map((tab) => tab.root)).toEqual([f.repo]);
  await core.newTab();
  expect(core.state().tabs).toHaveLength(2);
  await core.openRepository(f.repo);
  // the open tab is picked; the empty Start tab stays
  expect(core.state().tabs.map((tab) => tab.root)).toEqual([f.repo, null]);
  expect(core.state().active).toBe(core.state().tabs[0]!.id);
  expect(await core.openRepository(f.dir)).toContain("isn't inside a git repository");
});

test('calls name a tab: its session answers, a Start tab refuses', async () => {
  const { f, home } = setup();
  const { core } = makeCore(home);
  await core.start();
  await core.openRepository(f.repo);
  const tab = core.state().active;
  // README.md partly staged (in both lists), new.txt untracked: two files, not three
  f.write('README.md', 'hello\nstaged\n');
  sh(f.repo, 'add', 'README.md');
  f.write('README.md', 'hello\nstaged\nand not\n');
  f.write('new.txt', 'new\n');
  await Bun.sleep(300);
  const snapshot = await core.handlers['repo:snapshot'](tab);
  expect(snapshot?.head).toBe('main');
  expect(snapshot?.uncommitted).toBe(2);
  expect((await core.handlers['repo:create'](tab, 'feat/x', 'main', false)).ok).toBe(true);
  expect((await core.handlers['repo:switch'](tab, 'feat/x')).ok).toBe(true);
  await core.newTab();
  expect(() => core.handlers['repo:fetch'](core.state().active)).toThrow('no repository');
});

test('the tabs come back on the next start', async () => {
  const { f, home } = setup();
  const first = makeCore(home).core;
  await first.start();
  await first.openRepository(f.repo);
  first.dispose();
  const second = makeCore(home).core;
  // before start(): the page's first state already has them, so it opens on their skeleton, not Start
  expect(second.state().tabs.map((tab) => tab.root)).toEqual([f.repo]);
  await second.start();
  expect(second.state().tabs.map((tab) => tab.root)).toEqual([f.repo]);
});

test('a tab dragged to another place moves there, keeps the front tab, and comes back there', async () => {
  const { f, home } = setup();
  const first = makeCore(home).core;
  await first.start();
  await first.openRepository(f.repo);
  await first.newTab();
  const [repo, start] = first.state().tabs.map((tab) => tab.id);
  first.moveTab(start!, 0);
  expect(first.state().tabs.map((tab) => tab.root)).toEqual([null, f.repo]);
  expect(first.state().active).toBe(start!);
  first.moveTab(start!, 99);
  expect(first.state().tabs.map((tab) => tab.id)).toEqual([repo!, start!]);
  first.moveTab(start!, 0);
  first.moveTab(42, 1);
  expect(first.state().tabs.map((tab) => tab.id)).toEqual([start!, repo!]);
  first.dispose();
  const second = makeCore(home).core;
  expect(second.state().tabs.map((tab) => tab.root)).toEqual([null, f.repo]);
});

test("the graph column's width comes back; an older state file reads as fitting the lanes", () => {
  const home = mkdtempSync(join(tmpdir(), 'sprig-store-'));
  try {
    const store = new Store(home);
    expect(store.panes().graph).toBeNull();
    store.setPanes({ ...store.panes(), graph: 140 });
    expect(new Store(home).panes().graph).toBe(140);
    writeFileSync(join(home, 'state.json'), JSON.stringify({ panes: { side: 300, detail: 400, detailOpen: true } }));
    expect(new Store(home).panes()).toEqual({ side: 300, detail: 400, detailOpen: true, graph: null });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a repository's worktrees share its settings, saved under its main folder", async () => {
  const { f, home } = setup();
  const tree = join(f.dir, 'tree');
  sh(f.repo, 'branch', 'staging');
  sh(f.repo, 'worktree', 'add', '-q', '-b', 'feat/tree', tree);
  const { core } = makeCore(home);
  await core.start();
  await core.openRepository(f.repo);
  const main = core.state().active;
  await core.newTab();
  await core.openRepository(tree);
  const worktree = core.state().active;
  expect(worktree).not.toBe(main);
  await core.handlers['app:setRepoSetting'](worktree, 'compareWith', 'staging');
  expect((await core.handlers['repo:snapshot'](worktree))?.compareWith).toBe('staging');
  await core.selectTab(main);
  expect((await core.handlers['repo:snapshot'](main))?.compareWith).toBe('staging');
  expect(new Settings(home).hasRepo(core.state().tabs.find((tab) => tab.id === main)!.root!)).toBe(true);
});

test('Text size: a step goes to the window, stops at the ends, and Actual Size is 100%', async () => {
  const { home } = setup();
  const { core, zooms } = makeCore(home);
  core.applyZoom();
  expect(zooms).toEqual([1]);
  await core.handlers['app:setSetting']('uiZoom', 125);
  expect(zooms.at(-1)).toBe(1.25);
  await core.handlers['app:setSetting']('uiZoom', 130);
  expect(zooms.at(-1)).toBe(1.25);
  for (let i = 0; i < 5; i++) core.stepZoom(1);
  await Bun.sleep(0);
  expect(zooms.at(-1)).toBe(1.5);
  core.stepZoom(0);
  await Bun.sleep(0);
  expect(zooms.at(-1)).toBe(1);
  // the next start reads it back
  await core.handlers['app:setSetting']('uiZoom', 90);
  const again = makeCore(home);
  again.core.applyZoom();
  expect(again.zooms).toEqual([0.9]);
});

test('out of sight past the grace, the front tab stops watching; back in sight, it reads again', async () => {
  const { f, home } = setup();
  const { core, events } = makeCore(home, 0);
  await core.start();
  await core.openRepository(f.repo);
  core.hidden();
  // a refresh already on its way still lands
  await Bun.sleep(1000);
  events.length = 0;
  f.commit('while hidden', { 'hidden.txt': 'x' });
  await Bun.sleep(1500);
  expect(events).not.toContain('repo:changed');
  core.shown();
  await Bun.sleep(500);
  expect(events).toContain('repo:changed');
});

test('back in sight within the grace, the front tab never stopped watching', async () => {
  const { f, home } = setup();
  const { core, events } = makeCore(home, 200);
  await core.start();
  await core.openRepository(f.repo);
  core.hidden();
  core.shown();
  await Bun.sleep(300);
  events.length = 0;
  f.commit('while shown', { 'shown.txt': 'x' });
  await Bun.sleep(1500);
  expect(events).toContain('repo:changed');
});
