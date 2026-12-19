// Every call between the page and the main process, in one place: its arguments' parser and its
// answer's type. The preload forwards these names and nothing else; the main process runs a call
// only once its parser took the arguments (anything a page sends is checked), and checks what the
// arguments name (a tab, a branch, a worktree) against its own state in the handler.

import { EDITOR_IDS } from './settings.ts';
import type { AppSettings, RepoSettings } from './settings.ts';
import type { ThemeSwatch } from './theme.ts';
import type {
  BranchDetail,
  CleanupPreview,
  CommitDetail,
  DiffResult,
  DiffSpec,
  GhStatus,
  GraphRow,
  RepoSnapshot,
  StashDetail,
  StatusDetail,
  WorktreeCandidate,
} from './types.ts';

export interface Tab {
  id: number;
  /** null: the Start screen */
  root: string | null;
  title: string;
}

export interface Recent {
  root: string;
  name: string;
  /** Last opened (ms) */
  at: number;
  branch: string | null;
}

export type UpdateState =
  | { kind: 'source' }
  | { kind: 'unsupported' }
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; version: string; canApply: boolean; folder: string; notes: string | null }
  | { kind: 'applying'; version: string; progress: number | null }
  | { kind: 'failed'; label: string; detail: string };

export interface AppState {
  tabs: Tab[];
  active: number;
  recents: Recent[];
  settings: AppSettings;
  /** The front tab's repository settings; null on Start */
  repoSettings: RepoSettings | null;
  theme: ThemeSwatch;
  themes: ThemeSwatch[];
  gh: GhStatus;
  git: { path: string | null; version: string | null };
  update: UpdateState;
  version: string;
  /** email → GitHub login with a picture on disk */
  avatars: Record<string, string>;
  panes: Panes;
}

export interface Panes {
  side: number;
  detail: number;
  detailOpen: boolean;
  /** The graph's Graph column, as dragged; null: fit the lanes */
  graph: number | null;
}

/** Each pane's width: how narrow and wide a drag may make it, and where it starts (and a double-click resets it) */
export const PANE_WIDTHS = {
  side: { min: 170, max: 420, initial: 230 },
  detail: { min: 280, max: 720, initial: 380 },
  graph: { min: 36, max: 1200 },
} as const;

/** What the app menu asks of the page */
export type Command = 'settings' | 'toggle-detail' | 'filter' | 'fetch';

/** A write's answer: what the bar says, and its Undo's id when it has one. */
export type WriteResult =
  | { ok: true; message: string; undo: number | null }
  | { ok: false; error: string; code?: 'diverged' | 'conflicts' | 'elsewhere' | 'force' };

export type DropKind = 'rebase' | 'merge' | 'ff';

export interface DropPreview {
  a: string;
  b: string;
  aheadA: number;
  behindA: number;
  /** Which kinds can run, and why not when one can't */
  options: { kind: DropKind; possible: boolean; why: string | null; where: string | null }[];
}

export interface DeletePreview {
  name: string;
  lost: string[];
  /** What it would lose when origin's copy goes too (Also on origin) */
  lostWithOrigin: string[];
  /** Checked out in this worktree (clean): it goes too */
  worktree: string | null;
  onOrigin: boolean;
  pr: number | null;
}

export interface PushPreview {
  name: string;
  /** origin's branch of that name has commits this one doesn't: only a force push goes */
  force: boolean;
  /** What a force push would take off origin */
  lost: string[];
  /** origin's tip that list was read from (set when `force`): the force push leases against it */
  originSha: string | null;
  /** Commits it sends */
  ahead: number;
}

export interface WorktreeRemovePreview {
  path: string;
  branch: string | null;
  dirty: string[];
}

/** What every call takes and gives. */
export interface Api {
  'app:state': () => AppState;
  'app:openFolder': () => void;
  'app:openRecent': (root: string) => void;
  'app:forgetRecent': (root: string) => void;
  'app:newTab': () => void;
  'app:closeTab': (id: number) => void;
  'app:selectTab': (id: number) => void;
  /** A tab dragged to this index along the strip */
  'app:moveTab': (id: number, to: number) => void;
  'app:setSetting': (key: string, value: unknown) => void;
  'app:setRepoSetting': (tab: number, key: string, value: unknown) => void;
  'app:forgetRepo': (tab: number) => void;
  'app:checkUpdate': () => void;
  'app:applyUpdate': () => void;
  'app:openReleaseNotes': () => void;
  'app:recheckGh': () => void;
  'app:setPanes': (panes: Panes) => void;
  'app:copy': (text: string) => void;

  'repo:snapshot': (tab: number) => RepoSnapshot | null;
  'repo:graph': (tab: number, limit: number) => { rows: GraphRow[]; more: boolean };
  'repo:status': (tab: number, worktree: string | null) => StatusDetail;
  'repo:commit': (tab: number, sha: string) => CommitDetail | null;
  'repo:branch': (tab: number, name: string) => BranchDetail | null;
  'repo:stash': (tab: number, sha: string) => StashDetail | null;
  'repo:diff': (tab: number, spec: DiffSpec, whole: boolean) => DiffResult;
  'repo:fetch': (tab: number) => WriteResult;
  'repo:fetchBranch': (tab: number, name: string) => void;
  'repo:switch': (tab: number, name: string) => WriteResult;
  'repo:create': (tab: number, name: string, from: string, checkout: boolean) => WriteResult;
  'repo:rename': (tab: number, from: string, to: string) => WriteResult;
  'repo:deletePreview': (tab: number, name: string) => DeletePreview | null;
  'repo:delete': (tab: number, name: string, force: boolean, alsoRemote: boolean) => WriteResult;
  'repo:pull': (tab: number, name: string, mode: 'ff' | 'rebase' | 'merge') => WriteResult;
  'repo:pushPreview': (tab: number, name: string) => PushPreview | null;
  'repo:push': (tab: number, name: string, force: boolean, expect: string | null) => WriteResult;
  'repo:dropPreview': (tab: number, a: string, b: string) => DropPreview | null;
  'repo:drop': (tab: number, a: string, b: string, kind: DropKind) => WriteResult;
  'repo:operation': (tab: number, action: 'continue' | 'skip' | 'abort') => WriteResult;
  'repo:worktreePreview': (tab: number, path: string) => WorktreeRemovePreview | null;
  'repo:removeWorktree': (tab: number, path: string, force: boolean) => WriteResult;
  'repo:branchCleanup': (tab: number) => CleanupPreview | null;
  'repo:worktreeCleanup': (tab: number) => { worktrees: WorktreeCandidate[]; skipped: string[] } | null;
  'repo:cleanBranches': (tab: number, names: string[], alsoRemote: boolean) => WriteResult;
  'repo:cleanWorktrees': (tab: number, paths: string[], alsoBranches: boolean) => WriteResult;
  'repo:dropStash': (tab: number, sha: string) => WriteResult;
  'repo:clearStashes': (tab: number) => WriteResult;
  'repo:undo': (tab: number, id: number) => WriteResult;
  'repo:openInEditor': (tab: number, folder: string | null, path: string | null) => WriteResult;
  'repo:openWorktree': (tab: number, path: string) => void;
  'repo:reveal': (tab: number, path: string | null) => void;
  'repo:openPr': (tab: number, number: number) => void;
}

export type Call = keyof Api;
export type Args<C extends Call> = Parameters<Api[C]>;
export type Result<C extends Call> = ReturnType<Api[C]>;

/** What the main process pushes to the page. */
export interface Events {
  'app:state': AppState;
  'repo:changed': { tab: number; snapshot: RepoSnapshot };
  'app:command': Command;
  /** Something the main process wants said in the bar (a folder that isn't a repository) */
  'app:toast': { message: string; error: boolean };
}

const isId = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isText = (value: unknown, max = 4096): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !value.includes('\0');
const isSha = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{7,64}$/.test(value);
const isPath = (value: unknown): value is string => isText(value) && !value.split('/').includes('..');
const isBool = (value: unknown): value is boolean => typeof value === 'boolean';
/** A branch's name as the page sends it (git checks the rest); never a leading `-`, which git would read as an option */
const isName = (value: unknown): value is string => isText(value, 250) && !value.startsWith('-');
/** Up to 200 of something, each passing `check` */
const isList = (value: unknown, check: (item: unknown) => boolean): value is string[] =>
  Array.isArray(value) && value.length <= 200 && value.every(check);

function isSpec(value: unknown): value is DiffSpec {
  if (typeof value !== 'object' || value === null) return false;
  const spec = value as Record<string, unknown>;
  if (!isPath(spec.path) || (spec.path as string).startsWith('/')) return false;
  switch (spec.kind) {
    case 'commit':
      return isSha(spec.sha);
    case 'branch':
      return isName(spec.base) && isName(spec.branch);
    case 'staged':
      return spec.cwd === undefined || isText(spec.cwd);
    case 'unstaged':
      return isBool(spec.untracked) && (spec.cwd === undefined || isText(spec.cwd));
    case 'stash':
      return isId(spec.index);
    default:
      return false;
  }
}

type Parser<C extends Call> = (args: unknown[]) => Args<C> | null;

const none = (): [] => [];
const tab = ([id]: unknown[]): [number] | null => (isId(id) ? [id] : null);
const tabName = ([id, name]: unknown[]): [number, string] | null => (isId(id) && isName(name) ? [id, name] : null);
const tabSha = ([id, sha]: unknown[]): [number, string] | null => (isId(id) && isSha(sha) ? [id, sha] : null);

/** One parser per call: the arguments as the call's types, or null to drop it. */
export const PARSERS: { [C in Call]: Parser<C> } = {
  'app:state': none,
  'app:openFolder': none,
  'app:openRecent': ([root]) => (isText(root) ? [root] : null),
  'app:forgetRecent': ([root]) => (isText(root) ? [root] : null),
  'app:newTab': none,
  'app:closeTab': tab,
  'app:selectTab': tab,
  'app:moveTab': ([id, to]) => (isId(id) && isId(to) ? [id, to] : null),
  'app:setSetting': ([key, value]) => (isText(key, 64) ? [key, value] : null),
  'app:setRepoSetting': ([id, key, value]) => (isId(id) && isText(key, 64) ? [id, key, value] : null),
  'app:forgetRepo': tab,
  'app:checkUpdate': none,
  'app:applyUpdate': none,
  'app:openReleaseNotes': none,
  'app:recheckGh': none,
  'app:setPanes': ([panes]) => {
    const value = (panes ?? {}) as Record<string, unknown>;
    const width = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x > 0 && x < 4000;
    const graph = value.graph ?? null;
    return width(value.side) && width(value.detail) && isBool(value.detailOpen) && (graph === null || width(graph))
      ? [
          {
            side: value.side as number,
            detail: value.detail as number,
            detailOpen: value.detailOpen as boolean,
            graph: graph as number | null,
          },
        ]
      : null;
  },
  'app:copy': ([text]) => (isText(text, 10_000) ? [text] : null),

  'repo:snapshot': tab,
  'repo:graph': ([id, limit]) => (isId(id) && isId(limit) && (limit as number) <= 100_000 ? [id, limit] : null),
  'repo:status': ([id, worktree]) => (isId(id) && (worktree === null || isText(worktree)) ? [id, worktree] : null),
  'repo:commit': tabSha,
  'repo:branch': tabName,
  'repo:stash': tabSha,
  'repo:diff': ([id, spec, whole]) => (isId(id) && isSpec(spec) && isBool(whole) ? [id, spec, whole] : null),
  'repo:fetch': tab,
  'repo:fetchBranch': tabName,
  'repo:switch': tabName,
  'repo:create': ([id, name, from, checkout]) =>
    isId(id) && isName(name) && isName(from) && isBool(checkout) ? [id, name, from, checkout] : null,
  'repo:rename': ([id, from, to]) => (isId(id) && isName(from) && isName(to) ? [id, from, to] : null),
  'repo:deletePreview': tabName,
  'repo:delete': ([id, name, force, alsoRemote]) =>
    isId(id) && isName(name) && isBool(force) && isBool(alsoRemote) ? [id, name, force, alsoRemote] : null,
  'repo:pull': ([id, name, mode]) =>
    isId(id) && isName(name) && (mode === 'ff' || mode === 'rebase' || mode === 'merge') ? [id, name, mode] : null,
  'repo:pushPreview': tabName,
  'repo:push': ([id, name, force, expect]) =>
    // a force push always names the tip it replaces
    isId(id) && isName(name) && isBool(force) && (expect === null || isSha(expect)) && force === (expect !== null)
      ? [id, name, force, expect]
      : null,
  'repo:dropPreview': ([id, a, b]) => (isId(id) && isName(a) && isName(b) ? [id, a, b] : null),
  'repo:drop': ([id, a, b, kind]) =>
    isId(id) && isName(a) && isName(b) && (kind === 'rebase' || kind === 'merge' || kind === 'ff')
      ? [id, a, b, kind]
      : null,
  'repo:operation': ([id, action]) =>
    isId(id) && (action === 'continue' || action === 'skip' || action === 'abort') ? [id, action] : null,
  'repo:worktreePreview': ([id, path]) => (isId(id) && isText(path) ? [id, path] : null),
  'repo:removeWorktree': ([id, path, force]) => (isId(id) && isText(path) && isBool(force) ? [id, path, force] : null),
  'repo:branchCleanup': tab,
  'repo:worktreeCleanup': tab,
  'repo:cleanBranches': ([id, names, alsoRemote]) =>
    isId(id) && isList(names, isName) && isBool(alsoRemote) ? [id, names, alsoRemote] : null,
  'repo:cleanWorktrees': ([id, paths, alsoBranches]) =>
    isId(id) && isList(paths, (path) => isText(path)) && isBool(alsoBranches) ? [id, paths, alsoBranches] : null,
  'repo:dropStash': tabSha,
  'repo:clearStashes': tab,
  'repo:undo': ([id, undo]) => (isId(id) && isId(undo) ? [id, undo] : null),
  'repo:openInEditor': ([id, folder, path]) =>
    isId(id) && (folder === null || isText(folder)) && (path === null || (isPath(path) && !path.startsWith('/')))
      ? [id, folder, path]
      : null,
  'repo:openWorktree': ([id, path]) => (isId(id) && isText(path) ? [id, path] : null),
  'repo:reveal': ([id, path]) => (isId(id) && (path === null || isText(path)) ? [id, path] : null),
  'repo:openPr': ([id, number]) => (isId(id) && isId(number) ? [id, number] : null),
};

export const CALLS = Object.keys(PARSERS) as Call[];

/** What the preload exposes as window.sprig. */
export interface Bridge {
  call<C extends Call>(name: C, ...args: Args<C>): Promise<Result<C>>;
  on<E extends keyof Events>(name: E, listener: (payload: Events[E]) => void): () => void;
}

export { EDITOR_IDS };
