// The settings on disk: ~/.sprig/settings.json (the app's) and ~/.sprig/repos.json (each
// repository's, by path), read once and written whole on each change. SPRIG_HOME moves the folder
// (the tests do). No Electron here.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readAppSettings, readRepoSettings, type AppSettings, type RepoSettings } from '../shared/settings.ts';

export const sprigHome = (env = process.env) => env.SPRIG_HOME ?? join(homedir(), '.sprig');

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Written to a temp file and renamed: a crash never leaves half a file. */
export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = file + '.tmp';
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n');
  renameSync(temp, file);
}

export class Settings {
  readonly home: string;
  private app: AppSettings;
  private repos: Record<string, RepoSettings>;

  constructor(home = sprigHome()) {
    this.home = home;
    this.app = readAppSettings(readJson(join(home, 'settings.json')));
    const raw = readJson(join(home, 'repos.json'));
    this.repos = {};
    if (typeof raw === 'object' && raw !== null) {
      for (const [path, value] of Object.entries(raw)) this.repos[path] = readRepoSettings(value);
    }
  }

  get(): AppSettings {
    return this.app;
  }

  set(next: AppSettings): void {
    this.app = next;
    writeJson(join(this.home, 'settings.json'), next);
  }

  repo(root: string): RepoSettings {
    return this.repos[root] ?? readRepoSettings(null);
  }

  hasRepo(root: string): boolean {
    return root in this.repos;
  }

  setRepo(root: string, next: RepoSettings): void {
    this.repos = { ...this.repos, [root]: next };
    writeJson(join(this.home, 'repos.json'), this.repos);
  }

  forgetRepo(root: string): void {
    const { [root]: _gone, ...rest } = this.repos;
    this.repos = rest;
    writeJson(join(this.home, 'repos.json'), this.repos);
  }
}
