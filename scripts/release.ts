// `bun run release <patch|minor|major>`: makes a release from this Mac, by hand (no CI).
//
//   1. Checks: macOS, on main, nothing uncommitted, level with origin/main, gh logged in.
//   2. `bun run test`.
//   3. Bumps package.json's version and packs and zips the app (`bun run app:zip`), checking the
//      packed Sprig.app says the new version; a failure puts package.json back.
//   4. Commits `chore: release v<x.y.z>`, tags it, pushes main and the tag.
//   5. `gh release create` with release/Sprig-darwin-arm64.zip and notes: the commit subjects since
//      the last tag. install.sh and the app's updater download that zip.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { APP_ASSET } from '../src/shared/release.ts';

const REPO = resolve(import.meta.dir, '..');
const RELEASE = join(REPO, 'release');
const ZIP = join(RELEASE, APP_ASSET);
const PLIST = join(RELEASE, 'Sprig-darwin-arm64', 'Sprig.app', 'Contents', 'Info.plist');
const PACKAGE = join(REPO, 'package.json');
const LEVELS = ['patch', 'minor', 'major'] as const;
type Level = (typeof LEVELS)[number];

/** package.json as it was before the bump, while a failure must put it back; null otherwise. */
let unbumped: string | null = null;

function fail(message: string): never {
  if (unbumped !== null) writeFileSync(PACKAGE, unbumped);
  console.error(`release: ${message}`);
  process.exit(1);
}

/** Runs a command where the user sees it; stops the release when it fails. */
function run(command: string, args: string[]): void {
  console.log(`$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { cwd: REPO, stdio: 'inherit' });
  if (result.status !== 0) fail(`${command} ${args[0]} failed`);
}

/** A command's output, trimmed; null when it fails. */
function output(command: string, args: string[]): string | null {
  const result = spawnSync(command, args, { cwd: REPO, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

export function bump(version: string, level: Level): string {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) fail(`package.json's version isn't x.y.z: ${version}`);
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The packed, zipped app, checked to carry `version`: an Electron app can't answer --version headless. */
function build(version: string): void {
  run('bun', ['run', 'app:zip']);
  const said = output('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', PLIST]);
  if (said !== version) fail(`the app says ${said ?? 'nothing'}, not ${version}`);
  console.log(`Built ${ZIP} (${version}).`);
}

/** The commit subjects since the last release, as a list. */
function notes(): string {
  const last = output('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*']);
  const log = output('git', ['log', '--no-merges', '--format=- %s', ...(last ? [`${last}..HEAD`] : [])]) ?? '';
  const lines = log.split('\n').filter((line) => line && !/^- chore: release v/.test(line));
  return lines.length ? lines.join('\n') : '- No changes listed.';
}

function release(level: Level): void {
  if (process.platform !== 'darwin') fail('releases are made on macOS (the app is packed and zipped there)');
  if (output('git', ['branch', '--show-current']) !== 'main') fail('not on main');
  if (output('git', ['status', '--porcelain']) !== '') fail('there are uncommitted changes');
  run('git', ['fetch', 'origin', 'main']);
  if (output('git', ['rev-parse', 'HEAD']) !== output('git', ['rev-parse', 'origin/main'])) {
    fail('main and origin/main differ; pull or push first');
  }
  if (output('gh', ['auth', 'status']) === null) fail('gh is not logged in (gh auth login)');

  run('bun', ['run', 'test']);

  const before = readFileSync(PACKAGE, 'utf8');
  const current = (JSON.parse(before) as { version: string }).version;
  const next = bump(current, level);
  const tag = `v${next}`;
  if (output('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]) !== null) fail(`${tag} already exists`);
  const body = notes();

  unbumped = before;
  writeFileSync(PACKAGE, before.replace(`"version": "${current}"`, `"version": "${next}"`));
  try {
    build(next);
  } catch (error) {
    writeFileSync(PACKAGE, before);
    throw error;
  }
  run('git', ['add', 'package.json']);
  run('git', ['commit', '-m', `chore: release ${tag}`]);
  // committed: from here a failure leaves the bump in place
  unbumped = null;

  run('git', ['tag', '-a', tag, '-m', tag]);
  run('git', ['push', 'origin', 'main', `refs/tags/${tag}`]);
  const notesFile = join(RELEASE, 'notes.md');
  writeFileSync(notesFile, `${body}\n`);
  run('gh', ['release', 'create', tag, ZIP, '--title', tag, '--notes-file', notesFile, '--verify-tag']);
  console.log(`Released ${tag}. The app offers it on its next update check.`);
}

if (import.meta.main) {
  const arg = process.argv[2];
  if ((LEVELS as readonly string[]).includes(arg ?? '')) release(arg as Level);
  else fail('usage: bun run release <patch|minor|major>');
}
