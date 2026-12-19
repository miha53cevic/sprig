// The one window: its page, where it sits (kept between runs), and the IPC wiring. Every call
// from the page is checked twice before Core runs it: it must come from the app's own page, and its
// arguments must pass the contract's parser.

import { BrowserWindow, clipboard, dialog, ipcMain, screen, shell } from 'electron';
import { join } from 'node:path';
import { CALLS, PARSERS, type Call, type Events } from '../shared/contract.ts';
import { themeAttrs, themeNamed } from '../shared/theme.ts';
import { Core, type Platform } from './core.ts';
import { APP_URL, isAppPage, pagePreferences } from './security.ts';
import type { Settings } from './settings.ts';
import type { Store, WindowState } from './store.ts';
import type { Updater } from './update.ts';

const MIN = { width: 900, height: 560 };
const HEX = /^#[0-9a-f]{3,8}$/i;

/** The theme as <html> attributes, for the page's first paint (only plain hex colors are written). */
export function themeHtml(name: string): string {
  const { appearance, properties } = themeAttrs(themeNamed(name));
  const style = properties
    .filter((entry): entry is [string, string] => entry[1] !== null && HEX.test(entry[1]))
    .map(([key, value]) => `${key}:${value}`)
    .join(';');
  return ` data-appearance="${appearance}" style="${style}"`;
}

/** A saved place that's still on a display, else null (the window then centers). */
function onScreen(state: WindowState | null): WindowState | null {
  if (!state) return null;
  const visible = screen.getAllDisplays().some(({ workArea }) => {
    const x = Math.max(workArea.x, state.x);
    const y = Math.max(workArea.y, state.y);
    const right = Math.min(workArea.x + workArea.width, state.x + state.width);
    const bottom = Math.min(workArea.y + workArea.height, state.y + state.height);
    return right - x > 100 && bottom - y > 60;
  });
  return visible ? state : null;
}

export class AppWindow {
  readonly win: BrowserWindow;
  readonly core: Core;
  /** The smoke run only: a call waits for its promise before it runs, so its loading state can be photographed */
  readonly held = new Map<Call, Promise<void>>();

  constructor(distDir: string, settings: Settings, store: Store, updater: Updater | null, version: string) {
    const saved = onScreen(store.window());
    this.win = new BrowserWindow({
      width: saved?.width ?? 1280,
      height: saved?.height ?? 820,
      ...(saved && { x: saved.x, y: saved.y }),
      minWidth: MIN.width,
      minHeight: MIN.height,
      title: 'sprig',
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 14, y: 13 },
      backgroundColor: themeNamed(settings.get().theme).bg,
      show: false,
      webPreferences: pagePreferences(join(distDir, 'preload.cjs')),
    });
    if (saved?.maximized) this.win.maximize();

    const platform: Platform = {
      pickFolder: async () => {
        const result = await dialog.showOpenDialog(this.win, {
          title: 'Open a repository',
          properties: ['openDirectory'],
        });
        return result.canceled ? null : (result.filePaths[0] ?? null);
      },
      openExternal: (url) => {
        if (/^https:\/\/github\.com\//.test(url)) void shell.openExternal(url);
      },
      reveal: (path) => shell.showItemInFolder(path),
      copy: (text) => clipboard.writeText(text),
      version,
      emit: <E extends keyof Events>(name: E, payload: Events[E]) => {
        if (!this.win.isDestroyed()) this.win.webContents.send('sprig:' + name, payload);
      },
      setTitle: (title) => this.win.setTitle(title),
      setZoom: (factor) => {
        if (!this.win.isDestroyed()) this.win.webContents.setZoomFactor(factor);
      },
    };
    this.core = new Core(settings, store, platform, updater);

    for (const call of CALLS) {
      ipcMain.handle('sprig:' + call, async (event, ...raw: unknown[]) => {
        if (event.sender !== this.win.webContents || !isAppPage(event.sender, event.senderFrame?.url)) {
          throw new Error('refused');
        }
        const parsed = (PARSERS[call] as (args: unknown[]) => unknown[] | null)(raw);
        if (!parsed) throw new Error('bad arguments for ' + call);
        await this.held.get(call as Call);
        const handler = this.core.handlers[call as Call] as (...args: unknown[]) => unknown;
        return handler(...parsed);
      });
    }

    const saveBounds = () => {
      if (this.win.isDestroyed() || this.win.isMinimized() || this.win.isFullScreen()) return;
      const bounds = this.win.isMaximized() ? (store.window() ?? this.win.getNormalBounds()) : this.win.getBounds();
      store.setWindow({ ...bounds, maximized: this.win.isMaximized() });
    };
    this.win.on('moved', saveBounds);
    this.win.on('resized', saveBounds);
    this.win.on('maximize', saveBounds);
    this.win.on('unmaximize', saveBounds);
    this.win.on('close', saveBounds);
    this.win.on('focus', () => this.core.focused());
    // on macOS hide/show also follow occlusion: minimised, ⌘H, another Space, fully covered
    this.win.on('hide', () => this.core.hidden());
    this.win.on('minimize', () => this.core.hidden());
    this.win.on('show', () => this.core.shown());
    this.win.on('restore', () => this.core.shown());
    this.win.once('ready-to-show', () => this.win.show());
    this.win.on('closed', () => this.core.dispose());

    // Text size is Settings' alone: a pinch would leave the window at a size Settings doesn't show
    void this.win.webContents.setVisualZoomLevelLimits(1, 1);
    // before the first paint, and again after a reload (Chromium may keep the zoom across one, or not)
    this.win.webContents.on('dom-ready', () => this.core.applyZoom());
    void this.win.loadURL(APP_URL);
    this.win.webContents.once('did-finish-load', () => void this.core.start());
  }
}
