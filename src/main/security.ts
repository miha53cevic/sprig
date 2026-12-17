// What the page may do, in one place. It's served from the app's own files under sprig-app://app
// with a strict CSP (no network, no remote script); avatars come from sprig-app://avatar/<login>,
// files the main process downloaded. No page opens windows, embeds others, or navigates away.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, protocol, session, type WebContents, type WebPreferences } from 'electron';

const SCHEME = 'sprig-app';
export const APP_ORIGIN = SCHEME + '://app';
export const APP_URL = APP_ORIGIN + '/app.html';

const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  // the diff renderer writes its own <style>s; React writes style attributes
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: sprig-app://avatar",
  "font-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const FILES: Record<string, string> = {
  'app.html': 'text/html; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'app.css': 'text/css; charset=utf-8',
};

/** Before the app is ready: the scheme behaves like https (its own origin, a CSP that means something). */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }]);
}

export function pagePreferences(preload: string): WebPreferences {
  return {
    preload,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    spellcheck: false,
    devTools: !app.isPackaged,
  };
}

const originOf = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return parsed.protocol + '//' + parsed.host;
  } catch {
    return null;
  }
};

/** Whether an IPC call comes from the app's own page. */
export function isAppPage(contents: WebContents | null | undefined, frameUrl: string | undefined): boolean {
  return !!contents && frameUrl !== undefined && originOf(frameUrl) === APP_ORIGIN;
}

/**
 * Once, when the app is ready: serve the page's files and the avatars, refuse every permission
 * but writing to the clipboard, and hold every page to its own origin. The page is served with the
 * theme's attributes, so its first paint is in the theme.
 */
export function lockDown(
  distDir: string,
  avatar: (login: string) => string | null,
  htmlAttributes: () => string,
): void {
  session.defaultSession.protocol.handle(SCHEME, (request) => {
    const { host, pathname } = new URL(request.url);
    if (host === 'avatar') {
      const file = avatar(decodeURIComponent(pathname.slice(1)));
      if (!file) return new Response('not found', { status: 404 });
      return new Response(readFileSync(file), {
        headers: { 'content-type': 'image/png', 'cache-control': 'max-age=86400' },
      });
    }
    const name = pathname.slice(1);
    const type = host === 'app' && Object.hasOwn(FILES, name) ? FILES[name] : null;
    if (!type) return new Response('not found', { status: 404 });
    const file = readFileSync(join(distDir, name));
    const body = name.endsWith('.html') ? file.toString().replace('<html', () => '<html' + htmlAttributes()) : file;
    return new Response(body, {
      headers: { 'content-type': type, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' },
    });
  });
  const allowed = (permission: string) => permission === 'clipboard-sanitized-write';
  session.defaultSession.setPermissionRequestHandler((_contents, permission, answer) => answer(allowed(permission)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed(permission));
  session.defaultSession.on('will-download', (event) => event.preventDefault());

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-attach-webview', (event) => event.preventDefault());
    const stayHome = (event: { preventDefault(): void }, url: string) => {
      if (originOf(url) !== APP_ORIGIN) event.preventDefault();
    };
    contents.on('will-navigate', stayHome);
    contents.on('will-redirect', stayHome);
    contents.on('will-frame-navigate', (event) => stayHome(event, event.url));
  });
}
