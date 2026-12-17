// A name git accepts for a branch (git check-ref-format's rules), checked before git is asked:
// the page checks it as the reader types, the main process again before it runs.

export function isValidBranchName(name: string): boolean {
  if (!name || name.length > 250) return false;
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  if (name.endsWith('.lock') || name.includes('..') || name.includes('//') || name.includes('@{')) return false;
  if (name === '@' || name === 'HEAD') return false;
  // no control characters, space, ~ ^ : ? * [ \
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) return false;
  return name.split('/').every((part) => part !== '' && !part.startsWith('.'));
}
