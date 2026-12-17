// The page's way to the main process: window.sprig, which the preload exposes (shared/contract.ts).

import type { Bridge } from '../shared/contract.ts';

declare global {
  interface Window {
    sprig: Bridge;
  }
}

export const call: Bridge['call'] = (name, ...args) => window.sprig.call(name, ...args);
export const on: Bridge['on'] = (name, listener) => window.sprig.on(name, listener);
