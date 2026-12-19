// The repository the smoke run (scripts/smoke.ts) opens: a bit of everything sprig shows. An open
// branch ahead of origin, one stacked on it, a merged one, a gone one, a worktree, a stash, a tag,
// a cherry-picked commit, staged, unstaged and untracked changes, and a branch that conflicts with main.

import { fixture, setClock, sh, type Fixture } from '../helpers.ts';

export function makeSmokeRepo(): Fixture {
  setClock(Math.floor(Date.now() / 1000) - 6 * 86400);
  const f = fixture();
  const { repo, commit } = f;
  commit('feat: tab strip with ⌘1–9', { 'src/tabs.ts': 'export const tabs = [];\n' });
  commit('fix: keep the window on screen', { 'src/window.ts': 'export const window = 1;\n' });
  sh(repo, 'push', '--quiet', 'origin', 'main');

  // merged: into main, then deleted on origin
  sh(repo, 'checkout', '--quiet', '-b', 'feat/settings');
  commit('feat: settings page', { 'src/settings.ts': 'export const settings = {};\n' });
  sh(repo, 'push', '--quiet', '-u', 'origin', 'feat/settings');
  sh(repo, 'checkout', '--quiet', 'main');
  sh(repo, 'merge', '--quiet', '--no-ff', '-m', "Merge branch 'feat/settings'", 'feat/settings');
  sh(repo, 'push', '--quiet', 'origin', 'main', ':feat/settings');

  // gone?: pushed, deleted on origin, never merged
  sh(repo, 'checkout', '--quiet', '-b', 'fix/old-idea');
  commit('wip: an idea that went nowhere', { 'src/idea.ts': 'export const idea = 0;\n' });
  sh(repo, 'push', '--quiet', '-u', 'origin', 'fix/old-idea');
  sh(repo, 'push', '--quiet', 'origin', ':fix/old-idea');

  // open, two ahead of origin
  sh(repo, 'checkout', '--quiet', '-b', 'feat/graph', 'main');
  commit('feat: lanes for the graph', { 'src/lanes.ts': 'export function lanes() {\n  return [];\n}\n' });
  sh(repo, 'push', '--quiet', '-u', 'origin', 'feat/graph');
  commit('feat: virtual rows', {
    'src/rows.ts': 'export const rows = 30;\n',
    'src/lanes.ts': 'export function lanes(rows: number) {\n  return Array(rows);\n}\n',
  });
  commit('test: lanes keep their columns', { 'test/lanes.test.ts': "import { lanes } from '../src/lanes';\n" });

  // stacked on feat/graph, pushed: its commit is only here and on origin (the delete's Also on origin)
  sh(repo, 'checkout', '--quiet', '-b', 'feat/avatars');
  commit('feat: avatars through gh', { 'src/avatars.ts': 'export const avatars = new Map();\n' });
  sh(repo, 'push', '--quiet', '-u', 'origin', 'feat/avatars');

  // conflicts with main
  sh(repo, 'checkout', '--quiet', '-b', 'fix/readme', 'main');
  commit('docs: a longer README', { 'README.md': 'hello from the branch\n' });

  // main moves on
  sh(repo, 'checkout', '--quiet', 'main');
  commit('docs: README says what sprig is', { 'README.md': 'sprig: a small visual git\n' });
  sh(repo, 'tag', '--annotate', '--message', 'v0.1.0', 'v0.1.0');
  // one of feat/graph's commits, picked onto main (and pushed: branches compare with origin/main): the
  // branch's detail marks it "on main as …"
  sh(repo, 'cherry-pick', '-x', 'feat/graph');
  sh(repo, 'push', '--quiet', 'origin', 'main');
  commit('chore: bump version', { 'package.json': '{ "version": "0.1.1" }\n' });

  // a worktree for an agent
  sh(repo, 'worktree', 'add', '--quiet', '-b', 'agent/cleanup', f.dir + '/repo-agent', 'main');
  commit('refactor: tidy the session', { 'src/session.ts': 'export class Session {}\n' }, f.dir + '/repo-agent');
  f.write('src/session.ts', 'export class Session {\n  open = true;\n}\n', f.dir + '/repo-agent');

  // a stash, then work in progress
  f.write('src/window.ts', 'export const window = 2;\n');
  sh(repo, 'stash', 'push', '--quiet', '-m', 'try a bigger window');
  f.write('src/tabs.ts', 'export const tabs: string[] = [];\nexport const MAX = 9;\n');
  sh(repo, 'add', 'src/tabs.ts');
  f.write('src/window.ts', 'export const window = 3;\n');
  f.write('notes.md', '# notes\n\n- try the drop dialog\n');
  return f;
}
