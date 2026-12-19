// The settings, both sides: the app's (~/.sprig/settings.json) and each repository's
// (~/.sprig/repos.json, by path). Every value read back is checked; anything off falls back to its default.

import { DEFAULT_THEME, isThemeName } from './theme.ts';

export const EDITOR_IDS = ['vscode', 'cursor', 'zed'] as const;
export type EditorId = (typeof EDITOR_IDS)[number];
export const EDITOR_NAMES: Record<EditorId, string> = { vscode: 'VS Code', cursor: 'Cursor', zed: 'Zed' };

/** Minutes between the front tab's fetches; 0: off */
export const FETCH_CHOICES = [2, 5, 15, 0] as const;
export type FetchMinutes = (typeof FETCH_CHOICES)[number];

/** The window's size steps, in percent: floorplan's and lens's (the browser's own) */
export const UI_ZOOMS = [80, 90, 100, 110, 125, 150];
/** The diffs' size steps, in px, before the window's zoom: lens's smaller ones */
export const CODE_SIZES = [10, 11, 12, 13, 14, 15, 16];
/** --text-code in ui/styles/tokens.css: the diffs' size while it's the same as the text */
export const CODE_SIZE_TEXT = 12;

/** The step `delta` away from `value`, within `steps`; `fallback` for a value that isn't one. */
export function stepped(steps: readonly number[], value: number, delta: number, fallback: number): number {
  const at = steps.indexOf(value);
  if (at < 0) return fallback;
  return steps[Math.max(0, Math.min(steps.length - 1, at + delta))]!;
}

export interface AppSettings {
  theme: string;
  editor: EditorId;
  fetchMinutes: FetchMinutes;
  /** Never offered by the cleanups, in any repository */
  protectedBranches: string[];
  useGh: boolean;
  dailyUpdateCheck: boolean;
  /** The whole window's size in percent, one of UI_ZOOMS */
  uiZoom: number;
  /** The diffs' size in px, one of CODE_SIZES; null: the same as the text (CODE_SIZE_TEXT, zoomed with it) */
  codeSize: number | null;
}

export interface RepoSettings {
  /** What branches are compared with; null: origin's default */
  compareWith: string | null;
  /** Besides origin's default, which is always one */
  mergedInto: string[];
  protectedBranches: string[];
  /** null: the app's */
  fetchMinutes: FetchMinutes | null;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: DEFAULT_THEME,
  editor: 'vscode',
  fetchMinutes: 5,
  protectedBranches: ['main', 'master', 'develop'],
  useGh: true,
  dailyUpdateCheck: true,
  uiZoom: 100,
  codeSize: null,
};

export const DEFAULT_REPO_SETTINGS: RepoSettings = {
  compareWith: null,
  mergedInto: [],
  protectedBranches: [],
  fetchMinutes: null,
};

const BRANCH = /^[^\s~^:?*[\\]{1,200}$/;
const names = (value: unknown): string[] | null =>
  Array.isArray(value) && value.length <= 50 && value.every((name) => typeof name === 'string' && BRANCH.test(name))
    ? [...new Set(value as string[])]
    : null;
const isFetch = (value: unknown): value is FetchMinutes => FETCH_CHOICES.includes(value as FetchMinutes);
const isEditor = (value: unknown): value is EditorId => EDITOR_IDS.includes(value as EditorId);

export function readAppSettings(raw: unknown): AppSettings {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    theme: typeof value.theme === 'string' && isThemeName(value.theme) ? value.theme : DEFAULT_SETTINGS.theme,
    editor: isEditor(value.editor) ? value.editor : DEFAULT_SETTINGS.editor,
    fetchMinutes: isFetch(value.fetchMinutes) ? value.fetchMinutes : DEFAULT_SETTINGS.fetchMinutes,
    protectedBranches: names(value.protectedBranches) ?? DEFAULT_SETTINGS.protectedBranches,
    useGh: typeof value.useGh === 'boolean' ? value.useGh : DEFAULT_SETTINGS.useGh,
    dailyUpdateCheck: typeof value.dailyUpdateCheck === 'boolean' ? value.dailyUpdateCheck : true,
    uiZoom: UI_ZOOMS.includes(value.uiZoom as number) ? (value.uiZoom as number) : DEFAULT_SETTINGS.uiZoom,
    // the text's own size saved as a number is the same as null
    codeSize:
      CODE_SIZES.includes(value.codeSize as number) && value.codeSize !== CODE_SIZE_TEXT
        ? (value.codeSize as number)
        : null,
  };
}

export function readRepoSettings(raw: unknown): RepoSettings {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    compareWith: typeof value.compareWith === 'string' && BRANCH.test(value.compareWith) ? value.compareWith : null,
    mergedInto: names(value.mergedInto) ?? [],
    protectedBranches: names(value.protectedBranches) ?? [],
    fetchMinutes: isFetch(value.fetchMinutes) ? value.fetchMinutes : null,
  };
}

/** One change, checked (a page's call): the settings with it, or null when `read` doesn't take it as given. */
function patch<T extends object>(read: (raw: unknown) => T, current: T, key: string, value: unknown): T | null {
  const next = read({ ...current, [key]: value });
  return key in current && JSON.stringify(next[key as keyof T]) === JSON.stringify(value) ? next : null;
}

export const patchAppSettings = (current: AppSettings, key: string, value: unknown) =>
  patch(readAppSettings, current, key, value);
export const patchRepoSettings = (current: RepoSettings, key: string, value: unknown) =>
  patch(readRepoSettings, current, key, value);
