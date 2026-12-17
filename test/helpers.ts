// Real repositories for the tests: a bare "origin" and a clone of it, in a temp folder, with a
// fixed identity and dates so shas and orders don't depend on the machine.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

let tick = 1_700_000_000;

/** Where the commits' clock starts (seconds); each git call moves it a minute on. */
export function setClock(seconds: number): void {
  tick = seconds;
}

export function sh(cwd: string, ...args: string[]): string {
  tick += 60;
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      GIT_AUTHOR_DATE: `${tick} +0000`,
      GIT_COMMITTER_DATE: `${tick} +0000`,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  });
}

export interface Fixture {
  dir: string;
  origin: string;
  repo: string;
  write(path: string, text: string, cwd?: string): void;
  commit(message: string, files?: Record<string, string>, cwd?: string): string;
  cleanup(): void;
}

/** A bare origin with `main` (one commit), and a clone of it at `repo`. */
export function fixture(): Fixture {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sprig-test-')));
  const origin = join(dir, 'origin.git');
  const repo = join(dir, 'repo');
  sh(dir, 'init', '--quiet', '--bare', '-b', 'main', origin);
  sh(dir, 'clone', '--quiet', origin, repo);
  sh(repo, 'config', 'user.name', 'Test');
  sh(repo, 'config', 'user.email', 'test@example.com');
  sh(repo, 'config', 'commit.gpgsign', 'false');
  sh(repo, 'checkout', '--quiet', '-b', 'main');
  const write = (path: string, text: string, cwd = repo) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const commit = (message: string, files: Record<string, string> = { [`f${tick}.txt`]: message }, cwd = repo) => {
    for (const [path, text] of Object.entries(files)) write(path, text, cwd);
    sh(cwd, 'add', '-A');
    sh(cwd, 'commit', '--quiet', '-m', message);
    return sh(cwd, 'rev-parse', 'HEAD').trim();
  };
  commit('init', { 'README.md': 'hello\n' });
  sh(repo, 'push', '--quiet', '-u', 'origin', 'main');
  sh(origin, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  sh(repo, 'remote', 'set-head', 'origin', 'main');
  return { dir, origin, repo, write, commit, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
