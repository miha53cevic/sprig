// GitHub's CLI, read-only, as lens uses it: gh's status, and the repository's PRs (their numbers,
// states and bases: the marks on branches and squash-merge detection). Always with --repo, a
// timeout, and no prompts. SPRIG_GH points the tests at a fake.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { findBinary, gitRaw, installerDirs } from '../git/run.ts';
import type { GhStatus, Pr, PrState } from '../shared/types.ts';

const TIMEOUT_MS = 10_000;
const execFileAsync = promisify(execFile);

export function findGh(env = process.env): string | null {
  if (env.SPRIG_GH) return env.SPRIG_GH;
  return findBinary(['gh'], installerDirs(), env);
}

async function run(args: string[], cwd?: string): Promise<{ stdout: string; code: number | null }> {
  const path = findGh();
  if (!path) return { stdout: '', code: null };
  try {
    const { stdout } = await execFileAsync(path, args, {
      cwd,
      timeout: TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_PAGER: '', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' },
    });
    return { stdout, code: 0 };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { stdout: '', code: typeof code === 'number' ? code : null };
  }
}

/** Where gh is, its version, and who's logged in. */
export async function ghStatus(): Promise<GhStatus> {
  const path = findGh();
  if (!path) return { kind: 'missing', login: null, path: null, version: null };
  const version = /gh version (\S+)/.exec((await run(['--version'])).stdout)?.[1] ?? null;
  const user = await run(['api', 'user', '--jq', '.login']);
  if (user.code !== 0 || !user.stdout.trim()) return { kind: 'logged-out', login: null, path, version };
  return { kind: 'ok', login: user.stdout.trim(), path, version };
}

/** origin's GitHub owner and name, from its URL; null when origin isn't on github.com. */
export function parseGithubRemote(url: string): { owner: string; repo: string } | null {
  const match =
    /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(
      url.trim(),
    );
  if (!match) return null;
  return { owner: match[1]!, repo: match[2]! };
}

export async function githubRepo(cwd: string): Promise<{ owner: string; repo: string } | null> {
  const result = await gitRaw(cwd, ['remote', 'get-url', 'origin']);
  return result.code === 0 ? parseGithubRemote(result.stdout) : null;
}

const STATE: Record<string, PrState> = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' };

/** `gh pr list --json …` → the latest PR for each head branch of this repository (not forks'). */
export function parsePrs(raw: unknown): Map<string, Pr> {
  const prs = new Map<string, Pr>();
  if (!Array.isArray(raw)) return prs;
  for (const entry of raw as Record<string, unknown>[]) {
    const head = entry?.headRefName;
    const base = entry?.baseRefName;
    const number = entry?.number;
    const state = STATE[String(entry?.state)];
    const url = entry?.url;
    const sha = entry?.headRefOid;
    // a fork's PR: its head branch is someone else's, whatever it's called here
    if (entry?.isCrossRepository !== false) continue;
    if (typeof sha !== 'string' || !/^[0-9a-f]{40,64}$/.test(sha)) continue;
    if (typeof head !== 'string' || typeof base !== 'string' || !Number.isInteger(number) || !state) continue;
    if (typeof url !== 'string' || !url.startsWith('https://github.com/')) continue;
    const pr: Pr = {
      number: number as number,
      state: state === 'open' && entry.isDraft === true ? 'draft' : state,
      base,
      head: sha,
      url,
    };
    // an open PR wins over closed or merged ones; among the same kind, the newest
    const known = prs.get(head);
    const rank = (one: Pr) => (one.state === 'open' || one.state === 'draft' ? 1 : 0);
    if (!known || rank(pr) > rank(known) || (rank(pr) === rank(known) && pr.number > known.number)) prs.set(head, pr);
  }
  return prs;
}

/** The repository's last 100 PRs (any state); null when gh can't answer. */
export async function listPrs(cwd: string, repo: { owner: string; repo: string }): Promise<Map<string, Pr> | null> {
  const result = await run(
    [
      'pr',
      'list',
      '--repo',
      `${repo.owner}/${repo.repo}`,
      '--state',
      'all',
      '--limit',
      '100',
      '--json',
      'number,headRefName,headRefOid,isCrossRepository,baseRefName,state,isDraft,url',
    ],
    cwd,
  );
  if (result.code !== 0) return null;
  try {
    return parsePrs(JSON.parse(result.stdout));
  } catch {
    return null;
  }
}

/** Who made a commit on GitHub: the account's login and avatar address; null when GitHub doesn't know. */
export async function commitAuthor(
  repo: { owner: string; repo: string },
  sha: string,
): Promise<{ login: string; avatar: string } | null> {
  const result = await run([
    'api',
    `repos/${repo.owner}/${repo.repo}/commits/${sha}`,
    '--jq',
    '.author | [.login, .avatar_url] | @tsv',
  ]);
  if (result.code !== 0) return null;
  const [login, avatar] = result.stdout.trim().split('\t');
  if (!login || !avatar || login === 'null' || !avatar.startsWith('https://avatars.githubusercontent.com/'))
    return null;
  return { login, avatar };
}
