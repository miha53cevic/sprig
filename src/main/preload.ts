// The page gets `window.sprig`: the contract's calls (shared/contract.ts) and its events, nothing
// of Node or Electron. The preload forwards only the names the contract lists.

import { contextBridge, ipcRenderer } from 'electron';
import { CALLS, type Bridge } from '../shared/contract.ts';

const allowed = new Set<string>(CALLS);
const EVENTS = new Set(['app:state', 'repo:changed', 'app:command', 'app:toast']);

const bridge: Bridge = {
  call: (name, ...args) => {
    if (!allowed.has(name)) return Promise.reject(new Error('no such call: ' + name));
    return ipcRenderer.invoke('sprig:' + name, ...args);
  },
  on: (name, listener) => {
    if (!EVENTS.has(name)) return () => {};
    const handler = (_event: unknown, payload: unknown) => listener(payload as never);
    ipcRenderer.on('sprig:' + name, handler);
    return () => ipcRenderer.removeListener('sprig:' + name, handler);
  },
};

contextBridge.exposeInMainWorld('sprig', bridge);
