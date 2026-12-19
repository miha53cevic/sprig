// Running git: the binary, spawned with an argument list (never a shell), in a repository's folder.
// Reads set GIT_OPTIONAL_LOCKS=0, so sprig looking never takes index.lock from an agent's git; no
// call ever prompts (GIT_TERMINAL_PROMPT=0, no editor, ssh in BatchMode), and output is in English (LC_ALL=C) so the
// few messages sprig reads are the ones it expects. Node only: the tests run it on temp repos.

import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

/** What a git call gave back. `code` is null when it didn't run at all. */
export interface GitResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

export class GitError extends Error {
  readonly stderr: string;
  readonly code: number | null;
  readonly args: string[];
  constructor(args: string[], result: GitResult) {
    super(cleanMessage(result.stderr) || `git ${args[0]} failed (code ${result.code})`);
    this.stderr = result.stderr;
    this.code = result.code;
    this.args = args;
  }
}

/** git's own words, without its hints: what the bar shows. */
export function cleanMessage(stderr: string): string {
  return stderr
    .split('\n')
    .filter((line) => line.trim() && !/^hint:/.test(line))
    .map((line) => line.replace(/^(fatal|error): /, ''))
    .join('\n')
    .trim();
}

export const pathKey = (env: NodeJS.ProcessEnv) =>
  Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';

/** Where installers put a CLI besides the PATH: an app started from the Finder gets a short PATH. */
export const installerDirs = (home: string = homedir()): string[] => [
  join(home, '.local', 'bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
];

/** The first of `names` on the PATH, else in the installers' folders; null when there is none. (lens's findBinary) */
export function findBinary(names: string[], dirs: string[] = installerDirs(), env = process.env): string | null {
  for (const dir of [...(env[pathKey(env)] ?? '').split(delimiter).filter(Boolean), ...dirs])
    for (const name of names) {
      const file = join(dir, name);
      if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    }
  return null;
}

let gitPath: string | null | undefined;

/** The git to run: SPRIG_GIT, else the PATH's, else Homebrew's or the system's. */
export function findGit(env = process.env): string | null {
  if (env.SPRIG_GIT) return env.SPRIG_GIT;
  if (gitPath === undefined) gitPath = findBinary(['git'], installerDirs(), env);
  return gitPath;
}

export interface RunOptions {
  /** Text written to git's stdin */
  input?: string;
  /** A write: takes locks as git normally does */
  write?: boolean;
  /** More environment (GIT_EDITOR for a rebase's continue) */
  env?: Record<string, string>;
  /** Kill it after this long (ms); reads default to 30 s, writes to 5 min */
  timeout?: number;
  /** Reaches a remote (fetch, push): ssh runs in BatchMode */
  network?: boolean;
}

/**
 * ssh never asks for a password in a window sprig can't show: an agent's key works, a prompt fails fast.
 * Not over the user's own ssh command (GIT_SSH, core.sshCommand): GIT_SSH_COMMAND would replace it.
 */
export async function sshEnv(cwd: string): Promise<Record<string, string>> {
  if (process.env.GIT_SSH_COMMAND || process.env.GIT_SSH) return {};
  const own = await gitRaw(cwd, ['config', '--get', 'core.sshCommand']);
  return own.code === 0 ? {} : { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' };
}

/** Runs git in `cwd`; never throws: the caller reads the code. */
export async function gitRaw(cwd: string, args: string[], options: RunOptions = {}): Promise<GitResult> {
  const git = findGit();
  if (!git) return { stdout: '', stderr: "git isn't installed or on the PATH", code: null };
  const ssh = options.network ? await sshEnv(cwd) : {};
  return new Promise((resolve) => {
    const child = spawn(git, args, {
      cwd,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_EDITOR: 'true',
        GIT_SEQUENCE_EDITOR: 'true',
        GIT_PAGER: 'cat',
        LC_ALL: 'C',
        ...(options.write ? {} : { GIT_OPTIONAL_LOCKS: '0' }),
        ...ssh,
        ...options.env,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    // SIGTERM first: git removes its lock files; SIGKILL would leave index.lock behind for every git after
    let kill: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(
      () => {
        child.kill('SIGTERM');
        kill = setTimeout(() => child.kill('SIGKILL'), 5_000);
      },
      options.timeout ?? (options.write ? 300_000 : 30_000),
    );
    child.on('error', (error) => {
      clearTimeout(timer);
      clearTimeout(kill);
      resolve({ stdout: '', stderr: error.message, code: null });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(kill);
      resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), code });
    });
    child.stdin.end(options.input ?? '');
  });
}

/** Runs git and gives its stdout; throws a GitError with git's message when it fails. */
export async function git(cwd: string, args: string[], options: RunOptions = {}): Promise<string> {
  let result = await gitRaw(cwd, args, options);
  // an agent's git holds the index for a moment: a read tries once more
  if (result.code !== 0 && !options.write && /index\.lock/.test(result.stderr)) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    result = await gitRaw(cwd, args, options);
  }
  if (result.code !== 0) throw new GitError(args, result);
  return result.stdout;
}

/** A write: git with locks, an error ready for the bar when it fails. "git is busy" when another git holds the lock. */
export async function gitWrite(cwd: string, args: string[], options: RunOptions = {}): Promise<string> {
  const result = await gitRaw(cwd, args, { ...options, write: true });
  if (result.code !== 0) {
    if (/index\.lock|\.lock': File exists/.test(result.stderr)) {
      throw new GitError(args, {
        ...result,
        stderr: 'git is busy: another git (an agent?) is working in this repository. Try again in a moment.',
      });
    }
    throw new GitError(args, result);
  }
  return result.stdout;
}

/** The field separator in sprig's --format strings */
export const SEP = '\x1f';

/** NUL-separated records, without the empty one after the last NUL. */
export const splitZ = (text: string): string[] => {
  const parts = text.split('\0');
  if (parts.at(-1) === '') parts.pop();
  return parts;
};

/** NUL-separated records of a --format, each without the newline git puts before it, none empty. */
export const records = (text: string): string[] =>
  splitZ(text)
    .map((record) => record.replace(/^\n/, ''))
    .filter(Boolean);

/** Lines, without a trailing empty one. */
export const lines = (text: string): string[] => text.split('\n').filter((line) => line !== '');
