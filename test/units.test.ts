// The pure parts: lane layout, the cleanups' candidates, settings, gh's parsers, the IPC parsers.

import { expect, test } from 'bun:test';
import { pushInfo } from '../src/app/format.ts';
import { columnWidth, dotX, laneX } from '../src/app/graphColumn.ts';
import { parseGithubRemote, parsePrs } from '../src/gh/gh.ts';
import { layoutLanes } from '../src/git/lanes.ts';
import { branchCandidates, worktreeCandidates } from '../src/repo/cleanup.ts';
import { PARSERS } from '../src/shared/contract.ts';
import {
  DEFAULT_REPO_SETTINGS,
  DEFAULT_SETTINGS,
  patchAppSettings,
  patchRepoSettings,
  readAppSettings,
} from '../src/shared/settings.ts';
import type { Branch, Commit, RepoSnapshot, Worktree } from '../src/shared/types.ts';

const commit = (sha: string, ...parents: string[]): Commit => ({
  sha,
  parents,
  author: 'A',
  email: 'a@x',
  date: 0,
  subject: sha,
});

test('lanes: a line keeps its column, a merge joins, a freed column is reused', () => {
  // m (merge of a, b) · b · a · base
  const rows = layoutLanes([commit('m', 'a', 'b'), commit('b', 'base'), commit('a', 'base'), commit('base')]);
  expect(rows.map((row) => row.lane)).toEqual([0, 1, 0, 0]);
  expect(rows[0]!.bottom).toContainEqual([0, 1]);
  // b's line runs down beside a's, and bends into it at base
  expect(rows[2]!.bottom).toEqual([
    [0, 0],
    [1, 1],
  ]);
  expect(rows[3]!.top).toContainEqual([1, 0]);
  expect(rows[3]!.width).toBe(2);
  // a later branch takes the freed column
  const more = layoutLanes([commit('x', 'y'), commit('z', 'y'), commit('y')]);
  expect(more.map((row) => row.lane)).toEqual([0, 1, 0]);
});

const branch = (name: string, extra: Partial<Branch> = {}): Branch => ({
  name,
  sha: 's',
  date: 0,
  subject: '',
  head: false,
  worktree: null,
  upstream: null,
  upstreamGone: false,
  ahead: 0,
  behind: 0,
  base: 'main',
  aheadBase: 0,
  behindBase: 0,
  state: 'open',
  stackedInto: null,
  pr: null,
  protected: false,
  ...extra,
});
const tree = (path: string, extra: Partial<Worktree> = {}): Worktree => ({
  path,
  main: false,
  current: false,
  branch: null,
  sha: 's',
  subject: '',
  date: 0,
  dirty: 0,
  merged: false,
  prunable: false,
  locked: false,
  ...extra,
});
const snapshot = (branches: Branch[], worktrees: Worktree[]) =>
  ({ root: '/r', mergedInto: ['main'], branches, worktrees }) as unknown as RepoSnapshot;

test('branch cleanup: merged ticked, gone offered unticked with its lost commits, open and protected never', () => {
  const { branches, skipped } = branchCandidates(
    snapshot(
      [
        branch('main', { head: true, protected: true }),
        branch('done', { state: 'merged', upstream: 'origin/done', upstreamGone: true }),
        branch('idea', { state: 'gone', upstream: 'origin/idea', upstreamGone: true }),
        branch('wip'),
        branch('release', { state: 'merged', protected: true }),
        branch('busy', { state: 'merged', worktree: '/r-busy' }),
      ],
      [tree('/r', { main: true }), tree('/r-busy', { dirty: 2, branch: 'busy' })],
    ),
    (name) => (name === 'idea' ? ['abc wip'] : []),
  );
  expect(branches.map((c) => [c.name, c.ticked, c.lost.length])).toEqual([
    ['done', true, 0],
    ['idea', false, 1],
  ]);
  expect(skipped[0]).toContain('busy');
});

test('worktree cleanup: merged clean worktrees and gone folders, never the main or current one', () => {
  const { worktrees } = worktreeCandidates(
    snapshot(
      [],
      [
        tree('/r', { main: true, merged: true }),
        tree('/r-a', { merged: true, branch: 'a' }),
        tree('/r-b', { prunable: true, dirty: null }),
        tree('/r-c', { branch: 'c' }),
      ],
    ),
  );
  expect(worktrees.map((w) => w.path).sort()).toEqual(['/r-a', '/r-b']);
});

test("worktree cleanup: a merged worktree with changes isn't offered (a removal never forces)", () => {
  const { worktrees, skipped } = worktreeCandidates(
    snapshot([], [tree('/r', { main: true }), tree('/r-a', { merged: true, branch: 'a', dirty: 2 })]),
  );
  expect(worktrees).toEqual([]);
  expect(skipped).toEqual(['r-a: has changes']);
});

test('settings: unknown or wrong values fall back, patches take only what they can', () => {
  expect(readAppSettings({ theme: 'nope', fetchMinutes: 7, editor: 'vim' })).toEqual({
    ...DEFAULT_SETTINGS,
    theme: DEFAULT_SETTINGS.theme,
  });
  expect(patchAppSettings(DEFAULT_SETTINGS, 'fetchMinutes', 15)?.fetchMinutes).toBe(15);
  expect(patchAppSettings(DEFAULT_SETTINGS, 'fetchMinutes', 3)).toBeNull();
  expect(patchAppSettings(DEFAULT_SETTINGS, 'nope', 1)).toBeNull();
  expect(readAppSettings({ uiZoom: 130, codeSize: 17 })).toMatchObject({ uiZoom: 100, codeSize: null });
  expect(readAppSettings({ uiZoom: 125, codeSize: 14 })).toMatchObject({ uiZoom: 125, codeSize: 14 });
  // the text's own size is the same as null
  expect(readAppSettings({ codeSize: 12 }).codeSize).toBeNull();
  expect(patchAppSettings(DEFAULT_SETTINGS, 'codeSize', 'big')).toBeNull();
  expect(patchAppSettings({ ...DEFAULT_SETTINGS, codeSize: 14 }, 'codeSize', null)?.codeSize).toBeNull();
  expect(patchRepoSettings(DEFAULT_REPO_SETTINGS, 'mergedInto', ['develop'])?.mergedInto).toEqual(['develop']);
  expect(patchRepoSettings(DEFAULT_REPO_SETTINGS, 'compareWith', 42)).toBeNull();
});

test('gh: remotes and PR lists', () => {
  for (const url of ['git@github.com:me/sprig.git', 'https://github.com/me/sprig', 'ssh://git@github.com/me/sprig.git'])
    expect(parseGithubRemote(url)).toEqual({ owner: 'me', repo: 'sprig' });
  expect(parseGithubRemote('git@gitlab.com:me/sprig.git')).toBeNull();
  const prs = parsePrs([
    {
      number: 3,
      headRefName: 'feat',
      baseRefName: 'main',
      state: 'CLOSED',
      isDraft: false,
      headRefOid: 'a'.repeat(40),
      isCrossRepository: false,
      url: 'https://github.com/me/sprig/pull/3',
    },
    {
      number: 5,
      headRefName: 'feat',
      baseRefName: 'main',
      state: 'OPEN',
      isDraft: true,
      headRefOid: 'b'.repeat(40),
      isCrossRepository: false,
      url: 'https://github.com/me/sprig/pull/5',
    },
    {
      number: 9,
      headRefName: 'old',
      baseRefName: 'feat',
      state: 'MERGED',
      isDraft: false,
      headRefOid: 'c'.repeat(40),
      isCrossRepository: false,
      url: 'https://github.com/me/sprig/pull/9',
    },
    {
      number: 11,
      headRefName: 'patch-1',
      baseRefName: 'main',
      state: 'MERGED',
      isDraft: false,
      headRefOid: 'd'.repeat(40),
      isCrossRepository: true,
      url: 'https://github.com/me/sprig/pull/11',
    },
    { bogus: true },
  ]);
  expect(prs.get('feat')).toMatchObject({ number: 5, state: 'draft' });
  expect(prs.get('old')).toMatchObject({ number: 9, state: 'merged', base: 'feat', head: 'c'.repeat(40) });
  // a fork's PR names someone else's branch
  expect(prs.size).toBe(2);
});

test('IPC parsers refuse what the contract does not allow', () => {
  expect(PARSERS['app:selectTab']([1])).toEqual([1]);
  expect(PARSERS['app:selectTab'](['1'])).toBeNull();
  expect(PARSERS['app:moveTab']([1, 0])).toEqual([1, 0]);
  expect(PARSERS['app:moveTab']([1, -1])).toBeNull();
  expect(PARSERS['app:moveTab']([1])).toBeNull();
  expect(PARSERS['repo:switch']([1, 'feat/x'])).toEqual([1, 'feat/x']);
  expect(PARSERS['repo:switch']([1, 42])).toBeNull();
  expect(PARSERS['repo:diff']([1, { kind: 'nope', path: 'a' }, false])).toBeNull();
  expect(PARSERS['repo:diff']([1, { kind: 'commit', sha: 'a'.repeat(40), path: 'a.ts' }, false])).not.toBeNull();
  expect(PARSERS['repo:drop']([1, 'a', 'b', 'squash'])).toBeNull();
  // a name git would read as an option never gets through
  expect(
    PARSERS['repo:diff']([1, { kind: 'branch', base: '--output=/tmp/x', branch: 'feat', path: 'a' }, false]),
  ).toBeNull();
  expect(PARSERS['repo:switch']([1, '-f'])).toBeNull();
  // a force push names the tip it replaces; a plain one names none
  expect(PARSERS['repo:push']([1, 'feat', true, null])).toBeNull();
  expect(PARSERS['repo:push']([1, 'feat', false, 'a'.repeat(40)])).toBeNull();
  expect(PARSERS['repo:push']([1, 'feat', true, 'a'.repeat(40)])).toEqual([1, 'feat', true, 'a'.repeat(40)]);
  const panes = { side: 230, detail: 380, detailOpen: true };
  expect(PARSERS['app:setPanes']([{ ...panes, graph: 120 }])).toEqual([{ ...panes, graph: 120 }]);
  expect(PARSERS['app:setPanes']([{ ...panes, graph: null }])).toEqual([{ ...panes, graph: null }]);
  // a page from before the graph's width: fit the lanes
  expect(PARSERS['app:setPanes']([panes])).toEqual([{ ...panes, graph: null }]);
  expect(PARSERS['app:setPanes']([{ ...panes, graph: '120' }])).toBeNull();
  expect(PARSERS['app:setPanes']([{ ...panes, graph: -5 }])).toBeNull();
});

test('graph column: fits the lanes up to 260, a dragged width cuts them off and pins their commits', () => {
  expect(columnWidth(3, null)).toBe(laneX(2) + 18);
  expect(columnWidth(30, null)).toBe(260);
  // never wider than the lanes need, never narrower than one avatar
  expect(columnWidth(3, 900)).toBe(columnWidth(3, null));
  expect(columnWidth(30, 10)).toBe(36);
  // on its lane while it fits; past the edge, pinned inside it
  expect(dotX(2, 200)).toBe(laneX(2));
  expect(dotX(12, 200)).toBe(200 - 18);
  // the narrowest: every commit in one column
  expect(new Set([0, 1, 5, 20].map((lane) => dotX(lane, 36)))).toEqual(new Set([18]));
});

test("push: publish a branch origin hasn't got, push one ahead, nothing without an origin", () => {
  const ahead = branch('feat', { upstream: 'origin/feat', ahead: 2 });
  expect(pushInfo(ahead, true)).toEqual({ publish: false, ahead: 2, can: true });
  expect(pushInfo(branch('feat', { upstream: 'origin/feat' }), true).can).toBe(false);
  expect(pushInfo(branch('new', { aheadBase: 3 }), true)).toEqual({ publish: true, ahead: 3, can: true });
  expect(pushInfo(branch('new', { aheadBase: 3 }), false)).toEqual({ publish: false, ahead: 3, can: false });
});
