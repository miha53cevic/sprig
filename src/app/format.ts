// How the page writes times, counts and paths.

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

/** "40 s ago", from ms. */
export function agoMs(ms: number | null): string {
  if (ms === null) return 'not yet';
  const elapsed = Math.max(0, (Date.now() - ms) / 1000);
  if (elapsed < 60) return `${Math.max(1, Math.round(elapsed))} s ago`;
  const text = ago(ms / 1000);
  return text === 'yesterday' ? text : text + ' ago';
}

export const plural = (count: number, word: string, many = word + 's') => `${count} ${count === 1 ? word : many}`;

export const short = (sha: string) => sha.slice(0, 7);

/** A path split into its file name and its folder, as the file lists show it. */
export function splitPath(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? { name: path, folder: '' } : { name: path.slice(slash + 1), folder: path.slice(0, slash) };
}

/** A worktree's folder as the sidebar shows it: relative inside the repository, else its last part. */
export function worktreeName(root: string, path: string): string {
  const prefix = root.endsWith('/') ? root : root + '/';
  if (path.startsWith(prefix)) return path.slice(prefix.length);
  return path.split('/').at(-1) ?? path;
}

export function tilde(path: string, home: string | null): string {
  return home && path.startsWith(home + '/') ? '~' + path.slice(home.length) : path;
}
