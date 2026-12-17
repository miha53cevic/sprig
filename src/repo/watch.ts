// Watching a repository while its tab is in front: its folder (FSEvents, recursive) and git's
// common dir (refs, HEAD, worktrees), so an agent's commit, checkout or new worktree shows up
// within a second. Events are debounced; object writes and ignored build folders don't count.

import { watch, type FSWatcher } from 'node:fs';

const QUIET_MS = 250;
const MAX_WAIT_MS = 1200;
/** Paths whose changes say nothing sprig shows */
const NOISE = /(^|\/)(\.git\/objects|\.git\/logs|node_modules|\.DS_Store)(\/|$)|\.git\/[^/]*\.lock$|index\.lock$/;

export class Watcher {
  private watchers: FSWatcher[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private first = 0;

  private readonly folders: string[];
  private readonly changed: () => void;

  constructor(folders: string[], changed: () => void) {
    this.folders = folders;
    this.changed = changed;
  }

  start(): void {
    this.stop();
    for (const folder of new Set(this.folders)) {
      try {
        const watcher = watch(folder, { recursive: true }, (_event, file) => this.event(String(file ?? '')));
        watcher.on('error', () => {});
        this.watchers.push(watcher);
      } catch {
        // a folder that's gone: the next refresh says so
      }
    }
  }

  private event(file: string): void {
    if (NOISE.test(file)) return;
    const now = Date.now();
    if (!this.timer) this.first = now;
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.min(QUIET_MS, Math.max(0, MAX_WAIT_MS - (now - this.first)));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.changed();
    }, wait);
  }

  stop(): void {
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
