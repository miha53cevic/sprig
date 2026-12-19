// The app's state and every call's handler, without Electron: the tabs and their sessions (only
// the front one is active), the settings, gh's status and each repository's PRs, the avatars, the
// update. window.ts wires it to the window; the tests drive it directly. A call naming a tab, a
// branch, a worktree or a PR is checked against what this knows before anything runs.

import { basename } from 'node:path';
import { Avatars } from '../gh/avatars.ts';
import { ghStatus, githubRepo, listPrs } from '../gh/gh.ts';
import { findGit } from '../git/run.ts';
import { mainFolder } from '../git/worktrees.ts';
import { RepoSession } from '../repo/session.ts';
import type { AppState, Args, Call, Command, Events, Recent, Result, Tab } from '../shared/contract.ts';
import { releaseUrl } from '../shared/release.ts';
import { DEFAULT_SETTINGS, UI_ZOOMS, patchAppSettings, patchRepoSettings, stepped } from '../shared/settings.ts';
import { THEMES, themeNamed } from '../shared/theme.ts';
import type { GhStatus, Pr, RepoSnapshot } from '../shared/types.ts';
import { openInEditor } from './editors.ts';
import type { Settings } from './settings.ts';
import type { Store } from './store.ts';
import type { Updater } from './update.ts';

export interface Platform {
  /** Asks for a folder (the system's dialog); null: cancelled */
  pickFolder(): Promise<string | null>;
  openExternal(url: string): void;
  reveal(path: string): void;
  copy(text: string): void;
  version: string;
  /** Something for the page */
  emit<E extends keyof Events>(name: E, payload: Events[E]): void;
  /** The window's title follows the front tab */
  setTitle(title: string): void;
  /** The whole window's zoom (Settings' Text size): 1 is none */
  setZoom(factor: number): void;
}

/** How long the window may be out of sight before its front tab pauses: a window passing over it changes nothing */
const HIDDEN_GRACE_MS = 30_000;

interface TabEntry {
  id: number;
  root: string | null;
}

export class Core {
  private tabs: TabEntry[] = [];
  private active = 0;
  private nextId = 1;
  private readonly sessions = new Map<number, RepoSession>();
  private gh: GhStatus = { kind: 'missing', login: null, path: null, version: null };
  private gitVersion: string | null = null;
  private readonly prs = new Map<string, Map<string, Pr>>();
  private readonly repos = new Map<string, { owner: string; repo: string } | null>();
  readonly avatars: Avatars;

  private readonly settings: Settings;
  private readonly store: Store;
  private readonly platform: Platform;
  readonly updater: Updater | null;
  private readonly hiddenGraceMs: number;

  private visible = true;
  /** The window has been out of sight past the grace: the front tab's session is deactivated until it's back */
  private paused = false;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    settings: Settings,
    store: Store,
    platform: Platform,
    updater: Updater | null,
    options: { hiddenGraceMs?: number } = {},
  ) {
    this.settings = settings;
    this.store = store;
    this.platform = platform;
    this.updater = updater;
    this.hiddenGraceMs = options.hiddenGraceMs ?? HIDDEN_GRACE_MS;
    this.avatars = new Avatars(settings.home);
    // the tabs that were open (or Start), before anything else: the page's first state has them, so it
    // opens on their skeleton rather than on Start
    const saved = store.tabs();
    for (const root of saved.tabs) this.tabs.push({ id: this.nextId++, root });
    if (!this.tabs.length) this.tabs.push({ id: this.nextId++, root: null });
    this.active = this.tabs[Math.min(Math.max(saved.active, 0), this.tabs.length - 1)]!.id;
  }

  /** At start: the front tab's session, with gh's status checked alongside (it asks GitHub, so its PRs follow). */
  async start(): Promise<void> {
    this.gitVersion = await RepoSession.gitVersion();
    const gh = this.recheckGh().then(async () => {
      const front = this.front();
      if (!front?.root) return;
      await this.refreshPrs(front.root);
      await this.session(front.id)?.refresh();
    });
    await Promise.all([this.activate(), gh]);
  }

  // ---- state ----

  state(): AppState {
    const settings = this.settings.get();
    const front = this.front();
    return {
      tabs: this.tabs.map((tab): Tab => ({
        id: tab.id,
        root: tab.root,
        title: tab.root ? basename(tab.root) : 'Start',
      })),
      active: this.active,
      recents: this.store.recents().map(({ root, visit }): Recent => ({
        root,
        name: basename(root),
        at: visit?.at ?? 0,
        branch: visit?.branch ?? null,
      })),
      settings,
      repoSettings: front?.root ? this.repoSettings(front.root) : null,
      theme: themeNamed(settings.theme),
      themes: THEMES,
      gh: this.gh,
      git: { path: findGit(), version: this.gitVersion },
      update: this.updater?.state ?? { kind: 'source' },
      version: this.platform.version,
      avatars: this.avatars.known(),
      panes: this.store.panes(),
    };
  }

  /** The page needs to hear about it. */
  changed(): void {
    this.store.setTabs(
      this.tabs.map((tab) => tab.root),
      this.tabs.findIndex((tab) => tab.id === this.active),
    );
    const front = this.front();
    this.platform.setTitle(front?.root ? basename(front.root) : 'sprig');
    this.platform.emit('app:state', this.state());
  }

  /** The saved Text size, on the window: each time the page loads, and when it changes. */
  applyZoom(): void {
    this.platform.setZoom(this.settings.get().uiZoom / 100);
  }

  /** The View menu's Bigger (1), Smaller (-1) and Actual Size (0). */
  stepZoom(by: -1 | 0 | 1): void {
    const current = this.settings.get().uiZoom;
    const next = by === 0 ? DEFAULT_SETTINGS.uiZoom : stepped(UI_ZOOMS, current, by, DEFAULT_SETTINGS.uiZoom);
    if (next !== current) void this.handlers['app:setSetting']('uiZoom', next);
  }

  command(command: Command): void {
    this.platform.emit('app:command', command);
  }

  /**
   * A repository's settings, one set for all its worktrees: saved under its main folder. One saved under a
   * worktree's folder (before they were shared) is read until the main folder has its own.
   */
  private repoSettings(root: string) {
    const main = mainFolder(root);
    return this.settings.hasRepo(main) || main === root ? this.settings.repo(main) : this.settings.repo(root);
  }

  private front(): TabEntry | undefined {
    return this.tabs.find((tab) => tab.id === this.active);
  }

  /** The window got the focus. */
  focused(): void {
    // a focused window is on screen, whatever its last show/hide said
    this.shown();
    this.sessions.get(this.active)?.focused();
  }

  /** The window went out of sight (minimised, hidden, another Space, fully covered). */
  hidden(): void {
    if (!this.visible) return;
    this.visible = false;
    this.graceTimer = setTimeout(() => {
      this.graceTimer = null;
      this.paused = true;
      this.sessions.get(this.active)?.deactivate();
    }, this.hiddenGraceMs);
  }

  /** The window is in sight again: a paused front tab refreshes, and fetches if one is due. */
  shown(): void {
    if (this.visible) return;
    this.visible = true;
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
    if (!this.paused) return;
    this.paused = false;
    void this.activate().catch((error) => console.error('sprig: resume failed', error));
  }

  // ---- tabs ----

  private session(tab: number): RepoSession | null {
    return this.sessions.get(tab) ?? null;
  }

  private sessionFor(entry: TabEntry): RepoSession | null {
    if (!entry.root) return null;
    let session = this.sessions.get(entry.id);
    if (!session) {
      const root = entry.root;
      session = new RepoSession(root, {
        repoSettings: () => this.repoSettings(root),
        protectedBranches: () => this.settings.get().protectedBranches,
        fetchMinutes: () => this.repoSettings(root).fetchMinutes ?? this.settings.get().fetchMinutes,
        ghKind: () => this.ghKindFor(root),
        prs: (where) => this.prs.get(where) ?? null,
        refreshPrs: (where) => this.refreshPrs(where),
        authors: (where, authors) => {
          if (!this.settings.get().useGh || this.gh.kind !== 'ok') {
            // GitHub's noreply addresses need no gh
            void this.avatars.resolve(null, authors, () => this.changed());
            return;
          }
          void this.repoOf(where).then((repo) => this.avatars.resolve(repo, authors, () => this.changed()));
        },
        changed: (snapshot) => this.snapshotChanged(entry.id, snapshot),
      });
      this.sessions.set(entry.id, session);
    }
    return session;
  }

  private snapshotChanged(tab: number, snapshot: RepoSnapshot): void {
    this.platform.emit('repo:changed', { tab, snapshot });
    if (tab === this.active) this.store.touch(snapshot.root, snapshot.head);
  }

  private async activate(): Promise<void> {
    for (const [id, session] of this.sessions) if (id !== this.active) session.deactivate();
    const front = this.front();
    this.changed();
    // paused: the next shown() activates the front tab
    if (front?.root && !this.paused) {
      const session = this.sessionFor(front)!;
      if (!this.prs.has(front.root)) void this.refreshPrs(front.root).then(() => session.refresh());
      await session.activate();
    }
  }

  async selectTab(id: number): Promise<void> {
    if (!this.tabs.some((tab) => tab.id === id) || id === this.active) return;
    this.active = id;
    await this.activate();
  }

  /** Moves a tab to this index (clamped); the front tab and its session are untouched. */
  moveTab(id: number, to: number): void {
    const from = this.tabs.findIndex((tab) => tab.id === id);
    const at = Math.min(to, this.tabs.length - 1);
    if (from === -1 || from === at) return;
    const [tab] = this.tabs.splice(from, 1);
    this.tabs.splice(at, 0, tab!);
    this.changed();
  }

  async newTab(): Promise<void> {
    const start = this.tabs.find((tab) => tab.root === null);
    if (start) return this.selectTab(start.id);
    const id = this.nextId++;
    this.tabs.push({ id, root: null });
    this.active = id;
    await this.activate();
  }

  async closeTab(id: number): Promise<void> {
    const index = this.tabs.findIndex((tab) => tab.id === id);
    if (index === -1) return;
    this.sessions.get(id)?.dispose();
    this.sessions.delete(id);
    this.tabs.splice(index, 1);
    if (!this.tabs.length) this.tabs.push({ id: this.nextId++, root: null });
    if (this.active === id) this.active = this.tabs[Math.min(index, this.tabs.length - 1)]!.id;
    await this.activate();
  }

  /** Opens a repository: its tab if one is open, else in the Start tab in front, else a new tab. */
  async openRepository(path: string): Promise<string | null> {
    const root = await RepoSession.resolveRoot(path);
    if (!root) return `${path} isn't inside a git repository.`;
    const open = this.tabs.find((tab) => tab.root === root);
    if (open) {
      await this.selectTab(open.id);
      return null;
    }
    const front = this.front();
    if (front && front.root === null) {
      front.root = root;
    } else {
      const id = this.nextId++;
      this.tabs.push({ id, root });
      this.active = id;
    }
    this.store.touch(root, null);
    await this.activate();
    return null;
  }

  /** Opens a repository, or says in the bar why it can't. */
  private async openOrSay(path: string): Promise<void> {
    const error = await this.openRepository(path);
    if (error) this.platform.emit('app:toast', { message: error, error: true });
  }

  // ---- gh ----

  async recheckGh(): Promise<void> {
    this.gh = this.settings.get().useGh ? await ghStatus() : { kind: 'off', login: null, path: null, version: null };
    this.changed();
  }

  private ghKindFor(root: string): GhStatus['kind'] {
    if (!this.settings.get().useGh) return 'off';
    if (this.gh.kind !== 'ok') return this.gh.kind;
    return this.repos.get(root) === null ? 'not-github' : 'ok';
  }

  private async repoOf(root: string): Promise<{ owner: string; repo: string } | null> {
    if (!this.repos.has(root)) this.repos.set(root, await githubRepo(root));
    return this.repos.get(root) ?? null;
  }

  private async refreshPrs(root: string): Promise<void> {
    if (!this.settings.get().useGh || this.gh.kind !== 'ok') {
      this.prs.delete(root);
      return;
    }
    const repo = await this.repoOf(root);
    if (!repo) return;
    const prs = await listPrs(root, repo);
    if (prs) this.prs.set(root, prs);
  }

  // ---- calls ----

  private tabSession(tab: number): RepoSession {
    const session = this.session(tab);
    if (!session) throw new Error('That tab has no repository.');
    return session;
  }

  /** Every call's handler. */
  readonly handlers: { [C in Call]: (...args: Args<C>) => Promise<Result<C>> | Result<C> } = {
    'app:state': () => this.state(),
    'app:openFolder': async () => {
      const path = await this.platform.pickFolder();
      if (path) await this.openOrSay(path);
    },
    'app:openRecent': async (root) => {
      if (this.store.recents().some((recent) => recent.root === root)) await this.openOrSay(root);
    },
    'app:forgetRecent': (root) => {
      this.store.forget(root);
      this.changed();
    },
    'app:newTab': () => this.newTab(),
    'app:closeTab': (id) => this.closeTab(id),
    'app:selectTab': (id) => this.selectTab(id),
    'app:moveTab': (id, to) => this.moveTab(id, to),
    'app:setSetting': async (key, value) => {
      const next = patchAppSettings(this.settings.get(), key, value);
      if (!next) return;
      this.settings.set(next);
      if (key === 'useGh') {
        this.prs.clear();
        await this.recheckGh();
        const front = this.front();
        if (front?.root) await this.refreshPrs(front.root);
      }
      if (key === 'uiZoom') this.applyZoom();
      if (key === 'fetchMinutes') for (const session of this.sessions.values()) session.restartFetchTimer();
      this.changed();
      if (key === 'protectedBranches' || key === 'useGh') await this.session(this.active)?.refresh();
    },
    'app:setRepoSetting': async (tab, key, value) => {
      const session = this.tabSession(tab);
      const next = patchRepoSettings(this.repoSettings(session.root), key, value);
      if (!next) return;
      this.settings.setRepo(mainFolder(session.root), next);
      session.restartFetchTimer();
      this.changed();
      await session.refresh();
    },
    'app:forgetRepo': async (tab) => {
      const session = this.tabSession(tab);
      this.settings.forgetRepo(mainFolder(session.root));
      this.settings.forgetRepo(session.root);
      this.store.forget(session.root);
      await this.closeTab(tab);
    },
    'app:checkUpdate': () => this.updater?.check(),
    'app:applyUpdate': () => this.updater?.apply(),
    'app:openReleaseNotes': () => {
      const state = this.updater?.state;
      const version = state?.kind === 'available' ? state.version : this.platform.version;
      const url = releaseUrl(version);
      if (url) this.platform.openExternal(url);
    },
    'app:recheckGh': () => this.recheckGh(),
    'app:setPanes': (panes) => this.store.setPanes(panes),
    'app:copy': (text) => this.platform.copy(text),

    'repo:snapshot': (tab) => this.session(tab)?.snapshot ?? null,
    'repo:graph': (tab, limit) => this.tabSession(tab).graph(limit),
    'repo:status': (tab, worktree) => this.tabSession(tab).status(worktree),
    'repo:commit': (tab, sha) => this.tabSession(tab).commit(sha),
    'repo:branch': (tab, name) => this.tabSession(tab).branch(name),
    'repo:stash': (tab, sha) => this.tabSession(tab).stash(sha),
    'repo:diff': (tab, spec, whole) => this.tabSession(tab).diff(spec, whole),
    'repo:fetch': (tab) => this.tabSession(tab).fetch(),
    'repo:fetchBranch': (tab, name) => this.tabSession(tab).fetchBranch(name),
    'repo:switch': (tab, name) => this.tabSession(tab).switchTo(name),
    'repo:create': (tab, name, from, checkout) => this.tabSession(tab).create(name, from, checkout),
    'repo:rename': (tab, from, to) => this.tabSession(tab).rename(from, to),
    'repo:deletePreview': (tab, name) => this.tabSession(tab).deletePreview(name),
    'repo:delete': (tab, name, force, alsoRemote) => this.tabSession(tab).delete(name, force, alsoRemote),
    'repo:pull': (tab, name, mode) => this.tabSession(tab).pull(name, mode),
    'repo:pushPreview': (tab, name) => this.tabSession(tab).pushPreview(name),
    'repo:push': (tab, name, force, expect) => this.tabSession(tab).push(name, force, expect),
    'repo:dropPreview': (tab, a, b) => this.tabSession(tab).dropPreview(a, b),
    'repo:drop': (tab, a, b, kind) => this.tabSession(tab).drop(a, b, kind),
    'repo:operation': (tab, action) => this.tabSession(tab).operation(action),
    'repo:worktreePreview': (tab, path) => this.tabSession(tab).worktreePreview(path),
    'repo:removeWorktree': (tab, path, force) => this.tabSession(tab).removeWorktree(path, force),
    'repo:branchCleanup': (tab) => this.tabSession(tab).branchCleanup(),
    'repo:worktreeCleanup': (tab) => this.tabSession(tab).worktreeCleanup(),
    'repo:cleanBranches': (tab, names, alsoRemote) => this.tabSession(tab).cleanBranches(names, alsoRemote),
    'repo:cleanWorktrees': (tab, paths, alsoBranches) => this.tabSession(tab).cleanWorktrees(paths, alsoBranches),
    'repo:dropStash': (tab, sha) => this.tabSession(tab).dropStash(sha),
    'repo:clearStashes': (tab) => this.tabSession(tab).clearStashes(),
    'repo:undo': (tab, id) => this.tabSession(tab).undo(id),
    'repo:openInEditor': async (tab, folder, path) => {
      const session = this.tabSession(tab);
      const cwd = session.folder(folder);
      if (!cwd) return { ok: false, error: "That folder isn't part of this repository." };
      try {
        await openInEditor(this.settings.get().editor, path ? [cwd, cwd + '/' + path] : [cwd]);
        return { ok: true, message: 'Opened in your editor', undo: null };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    },
    'repo:openWorktree': async (tab, path) => {
      const session = this.tabSession(tab);
      const folder = session.folder(path);
      if (folder) await this.openRepository(folder);
    },
    'repo:reveal': (tab, path) => {
      const folder = this.tabSession(tab).folder(path);
      if (folder) this.platform.reveal(folder);
    },
    'repo:openPr': (tab, number) => {
      const url = this.tabSession(tab).prUrl(number);
      if (url) this.platform.openExternal(url);
    },
  };

  dispose(): void {
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
    for (const session of this.sessions.values()) session.dispose();
  }
}
