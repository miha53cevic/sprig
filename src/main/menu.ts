// The application menu: the system's own (copy, paste, quit, About), and sprig's few keys.
// ⌘1–⌘9 pick a tab in the page itself (one page holds the tabs), as do the panel and filter keys.

import { Menu, app, type MenuItemConstructorOptions } from 'electron';
import type { AppWindow } from './window.ts';

export function setAppMenu(window: AppWindow): void {
  const core = window.core;
  const template: MenuItemConstructorOptions[] = [
    {
      role: 'appMenu',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: () => core.command('settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        { label: 'New Tab', accelerator: 'Cmd+T', click: () => void core.newTab() },
        { label: 'Open Repository…', accelerator: 'Cmd+O', click: () => void core.handlers['app:openFolder']() },
        { type: 'separator' },
        { label: 'Fetch', accelerator: 'Cmd+Shift+F', click: () => core.command('fetch') },
        { type: 'separator' },
        {
          label: 'Close Tab',
          accelerator: 'Cmd+W',
          click: () => void core.closeTab(core.state().active),
        },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Filter Branches', accelerator: 'Cmd+F', click: () => core.command('filter') },
        { label: 'Toggle Detail Panel', accelerator: 'Cmd+I', click: () => core.command('toggle-detail') },
        { type: 'separator' },
        // no keys: + and - are punctuation (CLAUDE.md's keys)
        { label: 'Bigger', click: () => core.stepZoom(1) },
        { label: 'Smaller', click: () => core.stepZoom(-1) },
        { label: 'Actual Size', click: () => core.stepZoom(0) },
        ...(app.isPackaged
          ? []
          : [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }, { role: 'reload' as const }]),
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
