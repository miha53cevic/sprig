// The settings, both sides: the app's (~/.sprig/settings.json) and each repository's
// (~/.sprig/repos.json, by path). Every value read back is checked; anything off falls back to its default.

import { DEFAULT_THEME, isThemeName } from './theme.ts';

export const EDITOR_IDS = ['vscode', 'cursor', 'zed'] as const;
export type EditorId = (typeof EDITOR_IDS)[number];
export const EDITOR_NAMES: Record<EditorId, string> = { vscode: 'VS Code', cursor: 'Cursor', zed: 'Zed' };

/** Minutes between the front tab's fetches; 0: off */
export const FETCH_CHOICES = [2, 5, 15, 0] as const;
export type FetchMinutes = (typeof FETCH_CHOICES)[number];

export interface AppSettings {
  theme: string;
  editor: EditorId;
  fetchMinutes: FetchMinutes;
  /** Never offered by the cleanups, in any repository */
  protectedBranches: string[];
  useGh: boolean;
  dailyUpdateCheck: boolean;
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

/** One change to the app's settings, checked (a page's call). */
export function patchAppSettings(current: AppSettings, key: string, value: unknown): AppSettings | null {
  const next = readAppSettings({ ...current, [key]: value });
  return key in current && JSON.stringify((next as unknown as Record<string, unknown>)[key]) === JSON.stringify(value)
    ? next
    : null;
}

export function patchRepoSettings(current: RepoSettings, key: string, value: unknown): RepoSettings | null {
  const next = readRepoSettings({ ...current, [key]: value });
  return key in current && JSON.stringify((next as unknown as Record<string, unknown>)[key]) === JSON.stringify(value)
    ? next
    : null;
}
