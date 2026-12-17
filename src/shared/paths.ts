/** A worktree's folder as sprig shows it: relative inside the repository, else its last part. */
export function worktreeName(root: string, path: string): string {
  const prefix = root.endsWith('/') ? root : root + '/';
  if (path.startsWith(prefix)) return path.slice(prefix.length);
  return path.split('/').at(-1) ?? path;
}
