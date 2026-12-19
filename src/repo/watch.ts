// Watching a repository while its tab is in front: its folder (FSEvents, recursive) and git's
// common dir (refs, HEAD, worktrees), so an agent's commit, checkout or new worktree shows up
// within a second. Events are debounced; object writes don't count, and a burst whose every path
// git ignores (a build into dist/) is asked about once and then dropped.

import { watch, type FSWatcher } from 'node:fs';

const QUIET_MS = 250;
const MAX_WAIT_MS = 1200;
/** More paths than this in one burst: refresh without asking which are ignored */
const MAX_PATHS = 5000;
/** Paths whose changes say nothing sprig shows */
const NOISE = /(^|\/)(\.git\/objects|\.git\/logs|node_modules|\.DS_Store)(\/|$)|\.git\/[^/]*\.lock$|index\.lock$/;

export interface WatchedFolder {
  path: string;
  /** Put before its events' paths: `.git/` for a common dir outside the folder, so NOISE reads them alike */
  prefix: string;
}

export class Watcher {
  private watchers: FSWatcher[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private first = 0;
  /** The burst's paths in the work tree, for `ignored`; null: one that must refresh (git's own files, too many) */
  private paths: Set<string> | null = new Set();

  private readonly folders: WatchedFolder[];
  private readonly changed: () => void;
  private readonly ignored: (paths: string[]) => Promise<number>;

  /** `ignored`: how many of these work-tree paths git ignores */
  constructor(folders: WatchedFolder[], changed: () => void, ignored: (paths: string[]) => Promise<number>) {
    this.folders = folders;
    this.changed = changed;
    this.ignored = ignored;
  }

  start(): void {
    this.stop();
    for (const folder of this.folders) {
      try {
        const watcher = watch(folder.path, { recursive: true }, (_event, file) =>
          this.event(folder.prefix + String(file ?? '')),
        );
        watcher.on('error', () => {});
        this.watchers.push(watcher);
      } catch {
        // a folder that's gone: the next refresh says so
      }
    }
  }

  private event(file: string): void {
    if (NOISE.test(file)) return;
    if (!file || file === '.git' || file.startsWith('.git/') || (this.paths && this.paths.size >= MAX_PATHS))
      this.paths = null;
    else this.paths?.add(file);
    const now = Date.now();
    if (!this.timer) this.first = now;
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.min(QUIET_MS, Math.max(0, MAX_WAIT_MS - (now - this.first)));
    this.timer = setTimeout(() => {
      this.timer = null;
      const paths = this.paths;
      this.paths = new Set();
      if (!paths) return this.changed();
      void this.ignored([...paths]).then(
        (count) => {
          if (count < paths.size) this.changed();
        },
        () => this.changed(),
      );
    }, wait);
  }

  stop(): void {
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.paths = new Set();
  }
}
