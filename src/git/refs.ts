// Branches and where each stands: local and remote refs (for-each-ref), ahead/behind against the
// upstream and against the compared branch, and the plan's states (merged, stacked, gone?, open).
// "Merged" is git's own --merged against each Merged-into branch, or a PR merged into one of them
// (gh, which catches squash merges). A PR merged into another branch is "stacked"; a branch whose
// origin twin was deleted with no proof of a merge is "gone". git ≥ 2.38.

import type { Branch, BranchState, Pr, RemoteBranch, Tag } from '../shared/types.ts';
import { git, gitRaw, lines, records, SEP } from './run.ts';

interface RawRef {
  ref: string;
  sha: string;
  upstream: string;
  track: string;
  head: boolean;
  worktree: string;
  date: number;
  subject: string;
}

export async function readRefs(root: string): Promise<RawRef[]> {
  const format = [
    '%(refname)',
    '%(objectname)',
    '%(upstream)',
    '%(upstream:track)',
    '%(HEAD)',
    '%(worktreepath)',
    '%(committerdate:unix)',
    '%(contents:subject)',
  ].join(SEP);
  const out = await git(root, ['for-each-ref', '--format=' + format + '%00', 'refs/heads', 'refs/remotes']);
  return records(out).map((record) => {
    const [ref, sha, upstream, track, head, worktree, date, subject] = record.split(SEP);
    return {
      ref: ref ?? '',
      sha: sha ?? '',
      upstream: upstream ?? '',
      track: track ?? '',
      head: head === '*',
      worktree: worktree ?? '',
      date: Number(date) || 0,
      subject: subject ?? '',
    };
  });
}

/** The tags, each at its commit: `*objectname` peels an annotated tag, and is empty for a lightweight one. */
export async function readTags(root: string): Promise<Tag[]> {
  const format = ['%(refname:strip=2)', '%(objectname)', '%(*objectname)'].join(SEP);
  const out = await git(root, ['for-each-ref', '--format=' + format + '%00', 'refs/tags']);
  return records(out)
    .map((record) => {
      const [name, sha, peeled] = record.split(SEP);
      return { name: name ?? '', sha: peeled || sha || '' };
    })
    .filter((tag) => tag.name && tag.sha);
}

/** `origin/main`'s local name from origin/HEAD, else main or master if there is one; null in a repo with neither. */
export async function defaultBranch(root: string, locals: string[]): Promise<string | null> {
  const result = await gitRaw(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  const remote = result.code === 0 ? result.stdout.trim() : '';
  if (remote.startsWith('origin/')) return remote.slice('origin/'.length);
  return ['main', 'master'].find((name) => locals.includes(name)) ?? locals[0] ?? null;
}

/** The ref a base name is counted against: origin's copy when there is one (always up to date after a fetch), else the local branch. */
export function baseRef(name: string, refs: Set<string>): string | null {
  if (refs.has('refs/remotes/origin/' + name)) return 'origin/' + name;
  if (refs.has('refs/heads/' + name)) return name;
  if (refs.has('refs/remotes/' + name)) return name;
  return null;
}

/** [ahead, behind] of `ref` against `against`. */
export async function aheadBehind(root: string, against: string, ref: string): Promise<[number, number]> {
  const result = await gitRaw(root, ['rev-list', '--left-right', '--count', `${against}...${ref}`]);
  if (result.code !== 0) return [0, 0];
  const [behind, ahead] = result.stdout.trim().split(/\s+/).map(Number);
  return [ahead || 0, behind || 0];
}

/** "[ahead 1, behind 2]" / "[gone]" → numbers. */
export function parseTrack(track: string): { ahead: number; behind: number; gone: boolean } {
  return {
    ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
    gone: track.includes('gone'),
  };
}

/** Whether `sha` is `head` or behind it. */
async function upTo(root: string, sha: string, head: string): Promise<boolean> {
  if (sha === head) return true;
  return (await gitRaw(root, ['merge-base', '--is-ancestor', sha, head])).code === 0;
}

/** The local branches whose tip is in `target`. */
export async function mergedInto(root: string, target: string): Promise<Set<string>> {
  const result = await gitRaw(root, [
    'for-each-ref',
    '--merged=' + target,
    '--format=%(refname:lstrip=2)',
    'refs/heads',
  ]);
  return new Set(result.code === 0 ? lines(result.stdout) : []);
}

export interface BranchInputs {
  /** The Merged-into branches (local names) */
  mergedInto: string[];
  /** What branches are compared with when their PR doesn't say */
  compareWith: string;
  /** PRs by head branch: the latest for each */
  prs: Map<string, Pr>;
  protectedNames: string[];
}

/** Which state a branch is in, from the facts (pure: the tests run the plan's table through it). */
export function branchState(facts: {
  merged: boolean;
  pr: Pr | null;
  mergedInto: string[];
  upstreamGone: boolean;
  /** No commits of its own and never pushed: just created, not merged, though git's --merged lists it */
  fresh?: boolean;
}): {
  state: BranchState;
  stackedInto: string | null;
} {
  if (facts.fresh && !facts.pr) return { state: 'open', stackedInto: null };
  if (facts.merged) return { state: 'merged', stackedInto: null };
  if (facts.pr?.state === 'merged') {
    if (facts.mergedInto.includes(facts.pr.base)) return { state: 'merged', stackedInto: null };
    return { state: 'stacked', stackedInto: facts.pr.base };
  }
  if (facts.upstreamGone) return { state: 'gone', stackedInto: null };
  return { state: 'open', stackedInto: null };
}

/** Every branch, local and remote, with its state. */
export async function readBranches(
  root: string,
  inputs: BranchInputs,
  raw?: RawRef[],
): Promise<{ branches: Branch[]; remotes: RemoteBranch[] }> {
  const all = raw ?? (await readRefs(root));
  const refs = new Set(all.map((ref) => ref.ref));
  const locals = all.filter((ref) => ref.ref.startsWith('refs/heads/'));
  const remoteRefs = all.filter((ref) => ref.ref.startsWith('refs/remotes/') && !ref.ref.endsWith('/HEAD'));

  // which local branches are in each Merged-into branch (its origin copy when there is one, and the local one)
  const merged = new Set<string>();
  for (const name of inputs.mergedInto) {
    for (const target of new Set([baseRef(name, refs), refs.has('refs/heads/' + name) ? name : null])) {
      if (!target) continue;
      for (const branch of await mergedInto(root, target)) merged.add(branch);
    }
  }

  const branches: Branch[] = await Promise.all(
    locals.map(async (ref) => {
      const name = ref.ref.slice('refs/heads/'.length);
      const upstream = ref.upstream.startsWith('refs/remotes/') ? ref.upstream.slice('refs/remotes/'.length) : null;
      const track = parseTrack(ref.track);
      const isBase = inputs.mergedInto.includes(name);
      const named = inputs.prs.get(name) ?? null;
      // a merged PR by this name speaks for the branch only up to its head: new work since (or a name used
      // again) is no merge. A head that isn't here can't be checked, so it doesn't count.
      const latest = named?.state === 'merged' && !(await upTo(root, ref.sha, named.head)) ? null : named;
      const open = !!latest && (latest.state === 'open' || latest.state === 'draft');
      // a base branch's merged or closed PR is an old promotion, not where the branch stands now
      const pr = isBase && !open ? null : latest;
      // a branch with an open PR is counted against the PR's base
      const baseName = pr && open ? pr.base : inputs.compareWith;
      const base = baseRef(baseName, refs);
      const [aheadBase, behindBase] = base && baseName !== name ? await aheadBehind(root, base, name) : [0, 0];
      const { state, stackedInto } = isBase
        ? { state: 'open' as const, stackedInto: null }
        : branchState({
            merged: merged.has(name),
            pr,
            mergedInto: inputs.mergedInto,
            upstreamGone: track.gone,
            fresh: aheadBase === 0 && !ref.upstream,
          });
      return {
        name,
        sha: ref.sha,
        date: ref.date,
        subject: ref.subject,
        head: ref.head,
        worktree: !ref.head && ref.worktree ? ref.worktree : null,
        upstream,
        upstreamGone: track.gone,
        ahead: track.ahead,
        behind: track.behind,
        base: baseName,
        aheadBase,
        behindBase,
        state,
        stackedInto,
        pr,
        protected: isBase || inputs.protectedNames.includes(name),
      };
    }),
  );

  const tracked = new Set(branches.map((branch) => branch.upstream).filter(Boolean));
  const localNames = new Set(branches.map((branch) => branch.name));
  const remotes: RemoteBranch[] = remoteRefs.map((ref) => {
    const name = ref.ref.slice('refs/remotes/'.length);
    const short = name.slice(name.indexOf('/') + 1);
    return { name, short, sha: ref.sha, notLocal: !tracked.has(name) && !localNames.has(short) };
  });

  // newest first, and not the current one first: a checkout moves nothing
  branches.sort((one, other) => other.date - one.date || one.name.localeCompare(other.name));
  return { branches, remotes };
}
