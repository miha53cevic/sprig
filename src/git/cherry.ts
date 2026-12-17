// Checking an agent's cherry-picks: which of a branch's commits are already on its base under
// another commit. `git cherry base branch` marks them (it compares patches, so a picked commit
// matches with a new sha); patch ids then say which commit on the base each one matches.
// A message with -x's "(cherry picked from commit …)" line names where it came from.

import { gitRaw, lines } from './run.ts';

/** The branch's commits whose change is already on `base`: sha → the base's matching commit (null if not found). */
export async function onBase(cwd: string, base: string, branch: string): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>();
  const cherry = await gitRaw(cwd, ['cherry', base, branch]);
  if (cherry.code !== 0) return found;
  const equivalent = lines(cherry.stdout)
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim());
  if (!equivalent.length) return found;

  const ids = async (args: string[]): Promise<Map<string, string>> => {
    const log = await gitRaw(cwd, ['log', '-p', '--no-color', '--format=commit %H', '-n', '500', ...args, '--']);
    if (log.code !== 0) return new Map();
    const patchIds = await gitRaw(cwd, ['patch-id', '--stable'], { input: log.stdout });
    // "<patch id> <commit>"
    return new Map(lines(patchIds.stdout).map((line) => line.split(' ') as [string, string]));
  };
  const onBaseIds = await ids([`${branch}..${base}`]);
  const byId = new Map([...onBaseIds].map(([id, sha]) => [id, sha]));
  const mine = await ids(['--no-walk', ...equivalent]);
  const idOf = new Map([...mine].map(([id, sha]) => [sha, id]));
  for (const sha of equivalent) {
    const id = idOf.get(sha);
    found.set(sha, (id && byId.get(id)) ?? null);
  }
  return found;
}

/** The commit a message says it was picked from (`git cherry-pick -x`). */
export function pickedFrom(message: string): string | null {
  return /\(cherry picked from commit ([0-9a-f]{7,64})\)/.exec(message)?.[1] ?? null;
}
