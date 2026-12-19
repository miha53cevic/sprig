// The page's state (Zustand): the app's state as the main process last sent it, each tab's
// snapshot and graph, what's selected, the open menu or cleanup dialog, and what the bar shows (a
// question, the writes running, the last result). Only the main
// process changes the repository; this holds what it said and what the reader is looking at.

import { create } from 'zustand';
import { PANE_WIDTHS, type AppState, type DropPreview, type Panes } from '../shared/contract.ts';
import type { CleanupPreview, GraphRow, RepoSnapshot, WorktreeCandidate } from '../shared/types.ts';

export type Selection =
  | { kind: 'wip' }
  | { kind: 'commit'; sha: string }
  | { kind: 'branch'; name: string }
  | { kind: 'worktree'; path: string }
  | { kind: 'stash'; sha: string };

export type Filter = 'all' | 'open' | 'merged';

export interface ConfirmAsk {
  kind: 'confirm';
  title: string;
  /** One short line, or '': what else goes, what stays */
  body: string;
  /** Lines listed under it (files, commits) */
  list: string[];
  /** A line in the warning color: what can't be undone */
  warning: string | null;
  /** The red button's word */
  go: string;
  /** A tick the reader must set before the red button works ("Remove anyway (--force)") */
  tick: string | null;
  /** A tick that's offered, not required ("Also delete on origin") */
  option: string | null;
  /** What's at stake while the option is ticked, in place of `list` and `warning`; `tick` is then required when its list isn't empty */
  withOption?: { list: string[]; warning: string | null };
  /** Not destructive (open a worktree as a tab): the button is the accent's, not red */
  safe?: boolean;
  run: (option: boolean) => Promise<void>;
}

/** A question in the bar; it holds the bar until it's answered or cancelled. */
export type Ask =
  | ConfirmAsk
  | { kind: 'drop'; preview: DropPreview }
  | { kind: 'new-branch'; from: string; label: string }
  | { kind: 'rename'; name: string }
  | { kind: 'diverged'; name: string };

/**
 * The cleanups keep a dialog: a list with a tick per row is too tall for the bar. Each opens with what it
 * offers once that's read (undefined: still looking; null: it couldn't look).
 */
export type Dialog =
  | { kind: 'branch-cleanup'; preview?: CleanupPreview | null }
  | { kind: 'worktree-cleanup'; preview?: { worktrees: WorktreeCandidate[]; skipped: string[] } | null };

/** A write's result in the bar */
export interface Note {
  id: number;
  message: string;
  error: boolean;
  /** The tab and the session's undo id */
  undo: { tab: number; id: number } | null;
}

/** A write on its way, in the bar: "Pushing feat/tabs…" */
export interface Work {
  id: number;
  label: string;
  /** Which button it came from, so that button shows it's busy: `pull:main` in tab 1 */
  tab: number;
  key: string | null;
}

export type SettingsPage = 'general' | 'integrations' | 'updates' | 'repo';

export interface Menu {
  x: number;
  y: number;
  /** A local branch, a remote one (origin/x), or a commit */
  target: { kind: 'branch'; name: string } | { kind: 'remote'; name: string } | { kind: 'commit'; sha: string };
}

export interface GraphState {
  rows: GraphRow[];
  more: boolean;
  limit: number;
  /** What the rows were read for: refs and HEAD */
  key: string;
}

export interface State {
  app: AppState | null;
  snapshots: Record<number, RepoSnapshot>;
  graphs: Record<number, GraphState>;
  selection: Record<number, Selection | null>;
  filter: Filter;
  query: string;
  settingsOpen: boolean;
  /** The page Settings opens on, once; null: its usual first page */
  settingsPage: SettingsPage | null;
  dialog: Dialog | null;
  menu: Menu | null;
  ask: Ask | null;
  working: Work[];
  note: Note | null;
  /** ⌘ held: the tabs show their numbers */
  hints: boolean;
  panes: Panes;
}

export const useStore = create<State>(() => ({
  app: null,
  snapshots: {},
  graphs: {},
  selection: {},
  filter: 'all',
  query: '',
  settingsOpen: false,
  settingsPage: null,
  dialog: null,
  menu: null,
  ask: null,
  working: [],
  note: null,
  hints: false,
  panes: { side: PANE_WIDTHS.side.initial, detail: PANE_WIDTHS.detail.initial, detailOpen: true, graph: null },
}));

export const getState = useStore.getState;
export const update = (partial: Partial<State> | ((state: State) => Partial<State>)) => useStore.setState(partial);

/** The front tab's id, snapshot and selection. */
export function useFront() {
  const active = useStore((state) => state.app?.active ?? null);
  const tab = useStore((state) => state.app?.tabs.find((entry) => entry.id === state.app?.active) ?? null);
  const snapshot = useStore((state) => (active === null ? null : (state.snapshots[active] ?? null)));
  const selection = useStore((state) => (active === null ? null : (state.selection[active] ?? null)));
  return { active, tab, snapshot, selection };
}
