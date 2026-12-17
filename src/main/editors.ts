// Open in editor: a hand-off of a file or folder to the editor picked in Settings, through its
// own CLI, with an argument list (never a shell). The same three as lens (its editors.ts).

import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { findBinary, installerDirs } from '../git/run.ts';
import { EDITOR_NAMES, type EditorId } from '../shared/settings.ts';

interface Editor {
  bin: string;
  /** Where its app keeps the CLI, for when it isn't on the PATH */
  bundled: (home: string) => string[];
}

const macApp = (home: string, app: string, ...inside: string[]) => [
  join('/Applications', app, ...inside),
  join(home, 'Applications', app, ...inside),
];

const EDITORS: Record<EditorId, Editor> = {
  vscode: {
    bin: 'code',
    bundled: (home) => macApp(home, 'Visual Studio Code.app', 'Contents', 'Resources', 'app', 'bin', 'code'),
  },
  cursor: {
    bin: 'cursor',
    bundled: (home) => macApp(home, 'Cursor.app', 'Contents', 'Resources', 'app', 'bin', 'cursor'),
  },
  zed: { bin: 'zed', bundled: (home) => macApp(home, 'Zed.app', 'Contents', 'MacOS', 'cli') },
};

export function editorBinary(id: EditorId, env = process.env, home = homedir()): string | null {
  if (env.SPRIG_EDITOR) return env.SPRIG_EDITOR;
  return (
    findBinary([EDITORS[id].bin], installerDirs(home), env) ??
    EDITORS[id].bundled(home).find((file) => statSync(file, { throwIfNoEntry: false })?.isFile()) ??
    null
  );
}

/** Opens `targets` (a folder, then a file in it) in the editor; rejects with what to do when it can't. */
export function openInEditor(id: EditorId, targets: string[]): Promise<void> {
  const bin = editorBinary(id);
  if (!bin) {
    return Promise.reject(
      new Error(`${EDITOR_NAMES[id]}'s \`${EDITORS[id].bin}\` command isn't installed or on the PATH.`),
    );
  }
  return new Promise((resolve, reject) => {
    const child = spawn(bin, targets, { stdio: 'ignore', detached: true });
    child.once('error', (error) => reject(new Error(`${EDITOR_NAMES[id]} couldn't be started: ${error.message}`)));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}
