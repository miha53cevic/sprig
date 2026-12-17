// How the page writes times, counts and paths, and what a branch's Push does.

import type { Branch } from '../shared/types.ts';

/** "12 min", "2 h", "yesterday", "3 days", "2 w", "4 mo", from seconds since the epoch. */
export function ago(seconds: number, now = Date.now() / 1000): string {
  const elapsed = Math.max(0, now - seconds);
  if (elapsed < 45) return 'now';
  const minutes = elapsed / 60;
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.floor(hours)} h`;
  const days = hours / 24;
  if (days < 2) return 'yesterday';
  if (days < 7) return `${Math.floor(days)} days`;
  if (days < 35) return `${Math.floor(days / 7)} w`;
  if (days < 365) return `${Math.floor(days / 30.4)} mo`;
  return `${Math.floor(days / 365)} y`;
}

/** "just now", "3 min ago", from ms. */
export function agoMs(ms: number | null): string {
  if (ms === null) return 'not yet';
  const elapsed = Math.max(0, (Date.now() - ms) / 1000);
  if (elapsed < 60) return 'just now';
  const text = ago(ms / 1000);
  return text === 'yesterday' ? text : text + ' ago';
}

export { plural } from '../shared/plural.ts';

export const short = (sha: string) => sha.slice(0, 7);

/**
 * What Push does for a branch: `publish` it (origin hasn't got it), or send its `ahead` commits (against
 * its upstream, else its base); `can`: there's an origin and something to do.
 */
export function pushInfo(branch: Branch, hasOrigin: boolean): { publish: boolean; ahead: number; can: boolean } {
  const publish = !branch.upstream && hasOrigin;
  const ahead = branch.upstream ? branch.ahead : branch.aheadBase;
  return { publish, ahead, can: hasOrigin && (publish || ahead > 0) };
}

/** A copy of `set` with `key` in it (`on`) or not; without `on`, flipped. */
export function toggled<T>(set: Set<T>, key: T, on = !set.has(key)): Set<T> {
  const next = new Set(set);
  if (on) next.add(key);
  else next.delete(key);
  return next;
}

/** A path split into its file name and its folder, as the file lists show it. */
export function splitPath(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? { name: path, folder: '' } : { name: path.slice(slash + 1), folder: path.slice(0, slash) };
}

export { worktreeName } from '../shared/paths.ts';

export function tilde(path: string, home: string | null): string {
  return home && path.startsWith(home + '/') ? '~' + path.slice(home.length) : path;
}
