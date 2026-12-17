// Authors' GitHub avatars. An email is looked up once: a GitHub noreply address names its account
// without asking; any other is asked of GitHub through one of its commits (gh api). The answer
// (or "unknown") is kept in ~/.sprig/avatars.json and the picture in ~/.sprig/avatars/<login>.png,
// so each is fetched once. The page shows them through sprig-app://avatar/<login>: the main
// process serves the file, and the page's CSP still blocks the network.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitAuthor } from './gh.ts';

/** Claude's commits: the agent's own mark, no lookup */
export const AGENT_EMAIL = /^noreply@anthropic\.com$/i;
const NOREPLY = /^(?:\d+\+)?([A-Za-z0-9-]+)@users\.noreply\.github\.com$/i;
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;
/** How many unknown emails one refresh asks GitHub about */
const PER_REFRESH = 12;

export interface AvatarStore {
  /** email → login, or null when GitHub doesn't know it */
  logins: Record<string, string | null>;
}

export class Avatars {
  private readonly file: string;
  private readonly dir: string;
  private store: AvatarStore;
  private busy = false;

  constructor(home: string) {
    this.file = join(home, 'avatars.json');
    this.dir = join(home, 'avatars');
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'));
      this.store = { logins: typeof raw?.logins === 'object' && raw.logins ? raw.logins : {} };
    } catch {
      this.store = { logins: {} };
    }
  }

  /** The picture's path for a login, when it has been downloaded. */
  picture(login: string): string | null {
    if (!LOGIN.test(login)) return null;
    const file = join(this.dir, login + '.png');
    return existsSync(file) ? file : null;
  }

  /** email → login for every known one whose picture is on disk. */
  known(): Record<string, string> {
    const known: Record<string, string> = {};
    for (const [email, login] of Object.entries(this.store.logins)) {
      if (login && this.picture(login)) known[email.toLowerCase()] = login;
    }
    return known;
  }

  /**
   * Looks up the emails not known yet (a few per call), from a commit of each, and downloads their
   * pictures. Calls `changed` when something new is known.
   */
  async resolve(
    repo: { owner: string; repo: string } | null,
    authors: { email: string; sha: string }[],
    changed: () => void,
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      let learned = false;
      const seen = new Set<string>();
      const todo = authors.filter(({ email }) => {
        const key = email.toLowerCase();
        if (seen.has(key) || key in this.store.logins || AGENT_EMAIL.test(key)) return false;
        seen.add(key);
        return true;
      });
      for (const { email, sha } of todo.slice(0, PER_REFRESH)) {
        const key = email.toLowerCase();
        const noreply = NOREPLY.exec(key)?.[1];
        let login: string | null = null;
        let url: string | null = null;
        if (noreply) {
          login = noreply;
          url = `https://github.com/${noreply}.png?size=64`;
        } else if (repo) {
          const author = await commitAuthor(repo, sha);
          if (author) {
            login = author.login;
            url = author.avatar + (author.avatar.includes('?') ? '&' : '?') + 's=64';
          }
        } else continue;
        if (login && !LOGIN.test(login)) login = null;
        if (login && url && !this.picture(login)) {
          const ok = await this.download(login, url);
          if (!ok) continue; // try again another time
        }
        this.store.logins[key] = login;
        learned = true;
      }
      if (learned) {
        mkdirSync(this.dir, { recursive: true });
        writeFileSync(this.file, JSON.stringify(this.store, null, 2) + '\n');
        changed();
      }
    } finally {
      this.busy = false;
    }
  }

  private async download(login: string, url: string): Promise<boolean> {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'sprig-app' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return false;
      const bytes = new Uint8Array(await response.arrayBuffer());
      // PNG or JPEG only, and small
      const png = bytes[0] === 0x89 && bytes[1] === 0x50;
      const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
      if ((!png && !jpeg) || bytes.length > 512_000) return false;
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(join(this.dir, login + '.png'), bytes);
      return true;
    } catch {
      return false;
    }
  }
}
