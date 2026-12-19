// What the page does: listens to the main process, loads the graph when refs move, and turns the
// reader's clicks into calls. Every write shows in the bar while it runs and ends there as a result
// (with Undo when the session offers one); every destructive one asks first, in the bar's confirm.

import type { DropKind, WriteResult } from '../shared/contract.ts';
import type { RepoSnapshot } from '../shared/types.ts';
import { slideOut } from '../ui/motion.ts';
import { call, on } from './bridge.ts';
import { plural, worktreeName } from './format.ts';
import {
  getState,
  update,
  useStore,
  type Ask,
  type ConfirmAsk,
  type Dialog,
  type Selection,
  type SettingsPage,
} from './store.ts';

const GRAPH_PAGE = 1500;
/** How long a result without Undo stays before the bar goes back to its idle line */
const NOTE_MS = 6000;
/** A result with Undo stays while the session still offers it (session.ts: UNDO_MS) */
const UNDO_NOTE_MS = 30_000;
let nextId = 1;

export function init(): void {
  on('app:state', (app) => {
    // a question belongs to the tab it was asked in
    update((state) => ({
      app,
      panes: state.app ? state.panes : app.panes,
      ask: state.app && state.app.active !== app.active ? null : state.ask,
    }));
  });
  on('repo:changed', ({ tab, snapshot }) => {
    update((state) => ({ snapshots: { ...state.snapshots, [tab]: snapshot } }));
    void maybeLoadGraph(tab, snapshot);
  });
  on('app:toast', ({ message, error }) => toast(message, error));
  on('app:command', (command) => {
    if (command === 'settings') update((state) => ({ settingsOpen: !state.settingsOpen }));
    if (command === 'toggle-detail') toggleDetail();
    if (command === 'filter') document.getElementById('branch-filter')?.focus();
    if (command === 'fetch') void fetchNow();
  });
  void call('app:state').then(async (app) => {
    update({ app, panes: app.panes });
    for (const tab of app.tabs) {
      const snapshot = await call('repo:snapshot', tab.id).catch(() => null);
      if (snapshot) {
        update((state) => ({ snapshots: { ...state.snapshots, [tab.id]: snapshot } }));
        void maybeLoadGraph(tab.id, snapshot);
      }
    }
  });
}

/** What the graph depends on: every ref's sha and HEAD. */
const graphKey = (snapshot: RepoSnapshot) =>
  [
    snapshot.headSha,
    ...snapshot.branches.map((b) => b.name + b.sha),
    ...snapshot.remotes.map((r) => r.name + r.sha),
  ].join(',');

async function maybeLoadGraph(tab: number, snapshot: RepoSnapshot): Promise<void> {
  const key = graphKey(snapshot);
  const known = getState().graphs[tab];
  if (known?.key === key) return;
  await loadGraph(tab, known?.limit ?? GRAPH_PAGE, key);
}

export async function loadGraph(tab: number, limit: number, key?: string): Promise<void> {
  const { rows, more } = await call('repo:graph', tab, limit);
  const snapshot = getState().snapshots[tab];
  update((state) => ({
    graphs: { ...state.graphs, [tab]: { rows, more, limit, key: key ?? (snapshot ? graphKey(snapshot) : '') } },
  }));
}

export function loadMore(tab: number): void {
  const graph = getState().graphs[tab];
  if (graph?.more) void loadGraph(tab, graph.limit + GRAPH_PAGE);
}

// ---- selection and panes ----

export function select(selection: Selection | null): void {
  const tab = getState().app?.active;
  if (tab === undefined) return;
  update((state) => ({
    selection: { ...state.selection, [tab]: selection },
    panes: selection && !state.panes.detailOpen ? { ...state.panes, detailOpen: true } : state.panes,
  }));
}

/**
 * A graph row's click: picks it, or, when it's already picked and shown, closes the panel. Only a
 * single click closes: the second click of a double-click is ignored, so a fast one leaves it open.
 */
export function clickSelect(selection: Selection, event: { detail: number }): void {
  const tab = getState().app?.active;
  if (tab === undefined) return;
  const current = getState().selection[tab];
  const same = current && JSON.stringify(current) === JSON.stringify(selection);
  if (!same || !getState().panes.detailOpen) return select(selection);
  if (event.detail !== 1) return;
  select(null);
  toggleDetail();
}

let panesTimer: ReturnType<typeof setTimeout> | undefined;
export function setPanes(next: Partial<ReturnType<typeof getState>['panes']>): void {
  update((state) => ({ panes: { ...state.panes, ...next } }));
  clearTimeout(panesTimer);
  panesTimer = setTimeout(() => void call('app:setPanes', getState().panes), 400);
}

export function toggleDetail(): void {
  if (!getState().panes.detailOpen) return setPanes({ detailOpen: true });
  holdMessages(() =>
    slideOut(document.querySelector<HTMLElement>('.pane.detail'), 'right', () => setPanes({ detailOpen: false })),
  );
}

/**
 * While the detail pane slides, the graph's messages keep the width they have now (opening: the one
 * they end at), so their text is cut once, not again in every frame; the columns after them still
 * move with the pane's edge.
 */
export function holdMessages(slide: () => Animation | null): void {
  const graph = document.querySelector<HTMLElement>('.graph');
  const width = graph?.querySelector<HTMLElement>('.grow-row .msg')?.offsetWidth;
  const animation = slide();
  if (!graph || !width || !animation) return;
  graph.style.setProperty('--msg-hold', width + 'px');
  graph.classList.add('sliding');
  const release = () => {
    graph.classList.remove('sliding');
    graph.style.removeProperty('--msg-hold');
  };
  void animation.finished.then(release, release);
}

// ---- the bar: results, writes on their way, questions ----

/** A result in the bar, replacing the last one. Errors stay until dismissed or replaced. */
export function toast(message: string, error = false, undo: { tab: number; id: number } | null = null): void {
  const id = nextId++;
  update({ note: { id, message, error, undo } });
  if (!error) setTimeout(() => dismiss(id), undo ? UNDO_NOTE_MS : NOTE_MS);
}

export function dismiss(id: number): void {
  update((state) => (state.note?.id === id ? { note: null } : {}));
}

/** Shows "label" in the bar while `run` is on its way. */
async function working<T>(tab: number, label: string, key: string | null, run: () => Promise<T>): Promise<T> {
  const id = nextId++;
  update((state) => ({ working: [...state.working, { id, label, tab, key }] }));
  try {
    return await run();
  } finally {
    update((state) => ({ working: state.working.filter((entry) => entry.id !== id) }));
  }
}

const front = () => getState().app?.active ?? -1;

/** A write's answer in the bar. Returns it for callers that react to a failure's code. */
export function report(tab: number, result: WriteResult): WriteResult {
  if (result.ok) toast(result.message, false, result.undo !== null ? { tab, id: result.undo } : null);
  else toast(result.error, true);
  return result;
}

/**
 * Runs a write with its label in the bar, then reports its answer. `key` names the button it came from
 * (`pull:main`), which shows it's busy meanwhile (`useBusy`).
 */
export async function write(
  tab: number,
  label: string,
  run: () => Promise<WriteResult>,
  key: string | null = null,
): Promise<WriteResult> {
  return report(tab, await working(tab, label, key, run));
}

/** Whether a write with this key is on its way in the front tab */
export function useBusy(key: string): boolean {
  return useStore((state) => state.working.some((work) => work.tab === state.app?.active && work.key === key));
}

export async function undo(tab: number, id: number): Promise<void> {
  update({ note: null });
  await write(tab, 'Undoing…', () => call('repo:undo', tab, id));
}

/** ⌘Z: the last result's Undo, while it's offered */
export function undoLast(): boolean {
  const undoable = getState().note?.undo;
  if (!undoable) return false;
  void undo(undoable.tab, undoable.id);
  return true;
}

export async function fetchNow(): Promise<void> {
  const tab = front();
  if (tab < 0 || !getState().snapshots[tab]) return;
  const result = await call('repo:fetch', tab);
  if (!result.ok) toast(result.error, true);
}

export function ask(question: Ask): void {
  update({ ask: question, menu: null });
}

type Optional = 'body' | 'list' | 'warning' | 'tick' | 'option';

/** A confirm in the bar; what it leaves out it doesn't have (no line, no list, no warning, no ticks). */
export function confirm(question: Omit<ConfirmAsk, 'kind' | Optional> & Partial<Pick<ConfirmAsk, Optional>>): void {
  ask({ kind: 'confirm', body: '', list: [], warning: null, tick: null, option: null, ...question });
}

export const closeAsk = () => update({ ask: null });
export const closeDialog = () => update({ dialog: null });

/** How long a cleanup waits for its list before it opens without it (on the list's skeleton) */
const CLEANUP_WAIT = 150;
let cleanupOpening = 0;

/**
 * Opens a cleanup on what it offers: a quick read opens straight onto its list, at its own height, and a
 * slow one opens at CLEANUP_WAIT on a skeleton that the list then replaces.
 */
export async function openCleanup(kind: Dialog['kind']): Promise<void> {
  const tab = getState().app?.active;
  if (tab === undefined) return;
  const opening = ++cleanupOpening;
  let opened = false;
  const timer = setTimeout(() => {
    opened = true;
    update({ dialog: { kind } });
  }, CLEANUP_WAIT);
  const read = kind === 'branch-cleanup' ? call('repo:branchCleanup', tab) : call('repo:worktreeCleanup', tab);
  const preview = await read.catch(() => null);
  clearTimeout(timer);
  // a later opening took over, or the dialog was closed while it looked
  if (opening !== cleanupOpening || (opened && getState().dialog?.kind !== kind)) return;
  update({ dialog: { kind, preview } as Dialog });
}

// ---- branches ----

export async function switchTo(name: string): Promise<void> {
  const tab = front();
  const result = await write(tab, `Switching to ${name}…`, () => call('repo:switch', tab, name));
  if (!result.ok && result.code === 'elsewhere') {
    const snapshot = getState().snapshots[tab];
    const branch = snapshot?.branches.find(
      (entry) => entry.name === name || entry.name === name.replace(/^[^/]+\//, ''),
    );
    // the question says it all, and Cancel leaves no error behind
    if (branch?.worktree) {
      update({ note: null });
      confirmOpenWorktree(tab, branch.name, branch.worktree);
    }
  }
}

/** A worktree by its name under the repository, else its folder's */
const wtName = (tab: number, path: string) => {
  const root = getState().snapshots[tab]?.root;
  return root ? worktreeName(root, path) : (path.split('/').at(-1) ?? path);
};

function confirmOpenWorktree(tab: number, name: string, path: string): void {
  confirm({
    title: `${name} is open in ${wtName(tab, path)}`,
    go: 'Open as tab',
    safe: true,
    run: async () => {
      await call('repo:openWorktree', tab, path);
    },
  });
}

export async function pull(name: string): Promise<void> {
  const tab = front();
  const result = await write(tab, `Pulling ${name}…`, () => call('repo:pull', tab, name, 'ff'), 'pull:' + name);
  if (!result.ok && result.code === 'diverged') {
    const snapshot = getState().snapshots[tab];
    const branch = snapshot?.branches.find((entry) => entry.name === name);
    // the question says it all: no error above it
    if (branch?.head || branch?.worktree) {
      update({ note: null });
      ask({ kind: 'diverged', name });
    }
  }
}

export async function pullWith(name: string, mode: 'rebase' | 'merge'): Promise<void> {
  const tab = front();
  closeAsk();
  await write(
    tab,
    `${mode === 'rebase' ? 'Rebasing' : 'Merging'} ${name} with origin…`,
    () => call('repo:pull', tab, name, mode),
    'pull:' + name,
  );
}

export async function push(name: string): Promise<void> {
  const tab = front();
  const preview = await call('repo:pushPreview', tab, name);
  if (!preview) return;
  if (preview.force && preview.originSha) return confirmForcePush(tab, name, preview.lost, preview.originSha);
  const result = await write(tab, `Pushing ${name}…`, () => call('repo:push', tab, name, false, null), 'push:' + name);
  await askAgain(tab, name, result);
}

/** origin refused (or moved past the lease): the force question again, with what origin has now. */
async function askAgain(tab: number, name: string, result: WriteResult): Promise<void> {
  if (result.ok || result.code !== 'force') return;
  const again = await call('repo:pushPreview', tab, name);
  // nothing to force over (origin's copy unknown): origin's error stays in the bar
  if (!again?.force || !again.originSha) return;
  // as with switchTo: the question replaces the error, so Cancel leaves none behind
  update({ note: null });
  confirmForcePush(tab, name, again.lost, again.originSha);
}

/** `originSha`: origin's tip `lost` was read from; the push leases against it, so it takes only what's listed */
function confirmForcePush(tab: number, name: string, lost: string[], originSha: string): void {
  confirm({
    title: `Force push ${name}?`,
    body: "Replaces origin's copy.",
    list: lost,
    warning: lost.length ? `origin would lose ${plural(lost.length, 'commit')}:` : null,
    go: 'Force push',
    run: async () => {
      const result = await write(
        tab,
        `Force pushing ${name}…`,
        () => call('repo:push', tab, name, true, originSha),
        'push:' + name,
      );
      await askAgain(tab, name, result);
    },
  });
}

export async function askDelete(name: string): Promise<void> {
  const tab = front();
  const preview = await call('repo:deletePreview', tab, name);
  if (!preview) return;
  const wouldLose = (lost: string[]) => (lost.length ? `Would lose ${plural(lost.length, 'commit')}:` : null);
  // ticking Also on origin can take the last copy of commits: the bar then lists those instead
  const withOrigin = preview.onOrigin ? preview.lostWithOrigin : preview.lost;
  confirm({
    title: `Delete ${name}?`,
    body: preview.worktree ? `Its worktree ${wtName(tab, preview.worktree)} goes too.` : '',
    list: preview.lost,
    warning: wouldLose(preview.lost),
    go: 'Delete',
    tick: preview.lost.length || withOrigin.length ? 'Delete anyway' : null,
    option: preview.onOrigin ? 'Also on origin' : null,
    withOption: { list: withOrigin, warning: wouldLose(withOrigin) },
    run: async (alsoRemote) => {
      const force = (alsoRemote ? withOrigin : preview.lost).length > 0;
      await write(tab, `Deleting ${name}…`, () => call('repo:delete', tab, name, force, alsoRemote));
    },
  });
}

export async function openBranchMenu(x: number, y: number, name: string, remote: boolean): Promise<void> {
  update({ menu: { x, y, target: remote ? { kind: 'remote', name } : { kind: 'branch', name } } });
  // the counts may be stale: fetch just this branch (the session skips it when it's fresh)
  if (!remote) void call('repo:fetchBranch', front(), name);
}

// ---- drag and drop ----

export async function dropOn(a: string, b: string): Promise<void> {
  const tab = front();
  if (a === b) return;
  const preview = await call('repo:dropPreview', tab, a, b);
  if (!preview) return;
  ask({ kind: 'drop', preview });
}

const DROP_LABELS: Record<DropKind, (a: string, b: string) => string> = {
  rebase: (a, b) => `Rebasing ${a} onto ${b}…`,
  merge: (a, b) => `Merging ${a} into ${b}…`,
  ff: (a, b) => `Fast-forwarding ${b} to ${a}…`,
};

export async function runDrop(a: string, b: string, kind: DropKind): Promise<void> {
  const tab = front();
  closeAsk();
  await write(tab, DROP_LABELS[kind](a, b), () => call('repo:drop', tab, a, b, kind));
}

// ---- worktrees and stashes ----

export async function askRemoveWorktree(path: string): Promise<void> {
  const tab = front();
  const preview = await call('repo:worktreePreview', tab, path);
  if (!preview) return;
  const dirty = preview.dirty.length > 0;
  const name = wtName(tab, path);
  confirm({
    title: `Remove worktree ${name}?`,
    body: preview.branch ? `${preview.branch} stays.` : '',
    list: preview.dirty,
    warning: dirty ? `Would lose ${plural(preview.dirty.length, 'uncommitted file')}:` : null,
    go: 'Remove',
    tick: dirty ? 'Remove anyway' : null,
    run: async () => {
      const result = await write(tab, `Removing ${name}…`, () => call('repo:removeWorktree', tab, path, dirty));
      if (result.ok) select(null);
    },
  });
}

export function askDropStash(sha: string): void {
  const tab = front();
  const stash = getState().snapshots[tab]?.stashes.find((entry) => entry.sha === sha);
  if (!stash) return;
  confirm({
    title: `Drop stash "${stash.message}"?`,
    go: 'Drop',
    run: async () => {
      const result = await write(tab, 'Dropping the stash…', () => call('repo:dropStash', tab, sha));
      if (result.ok) select(null);
    },
  });
}

export function askClearStashes(): void {
  const tab = front();
  const stashes = getState().snapshots[tab]?.stashes ?? [];
  if (!stashes.length) return;
  confirm({
    title: `Drop ${stashes.length === 1 ? 'the stash' : `all ${stashes.length} stashes`}?`,
    list: stashes.map((stash) => stash.message),
    go: stashes.length === 1 ? 'Drop' : `Drop ${stashes.length}`,
    run: async () => {
      await write(tab, 'Dropping the stashes…', () => call('repo:clearStashes', tab));
    },
  });
}

export async function openInEditor(folder: string | null, path: string | null): Promise<void> {
  const tab = front();
  const result = await call('repo:openInEditor', tab, folder, path);
  if (!result.ok) toast(result.error, true);
}

const OPERATION_LABELS = { continue: 'Continuing…', skip: 'Skipping this commit…', abort: 'Aborting…' };

export async function operation(action: 'continue' | 'skip' | 'abort'): Promise<void> {
  const tab = front();
  await write(tab, OPERATION_LABELS[action], () => call('repo:operation', tab, action));
}

/** Abort throws away the conflicts resolved so far; Skip leaves a commit's changes out: both ask first. */
export function askOperation(action: 'skip' | 'abort', kind: string): void {
  confirm(
    action === 'abort'
      ? {
          title: `Abort the ${kind}?`,
          body: 'Resolved conflicts are lost.',
          go: 'Abort',
          run: () => operation('abort'),
        }
      : { title: 'Skip this commit?', body: 'Its changes are left out.', go: 'Skip', run: () => operation('skip') },
  );
}

/** Settings, open on one of its pages */
export function openSettings(page: SettingsPage): void {
  update({ settingsOpen: true, settingsPage: page });
}
