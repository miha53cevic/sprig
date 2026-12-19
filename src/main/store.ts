// What the app remembers between runs (~/.sprig/state.json): the recent repositories, the tabs
// that were open and which was in front, where the window was, the panes' widths, and the daily
// update check's last ask. Nothing read back is trusted: a tab whose folder is gone isn't reopened.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PANE_WIDTHS, type Panes } from '../shared/contract.ts';
import { writeJson } from './settings.ts';

export interface WindowState {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

export interface Visit {
  at: number;
  branch: string | null;
}

interface Stored {
  recents: string[];
  visits: Record<string, Visit>;
  /** Repository roots of the open tabs, in order; null: a Start tab */
  tabs: (string | null)[];
  active: number;
  window: WindowState | null;
  panes: Panes;
  updateCheckedAt: number | null;
}

const MAX_RECENTS = 16;
const MAX_TABS = 30;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function readWindow(raw: unknown): WindowState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { x, y, width, height, maximized } = raw as Record<string, unknown>;
  if (![x, y, width, height].every(finite)) return null;
  return {
    x: x as number,
    y: y as number,
    width: width as number,
    height: height as number,
    maximized: maximized === true,
  };
}

function read(file: string): Stored {
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(readFileSync(file, 'utf8')) ?? {};
  } catch {
    // first run
  }
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
  const visits: Record<string, Visit> = {};
  if (typeof raw.visits === 'object' && raw.visits) {
    for (const [root, visit] of Object.entries(raw.visits as Record<string, Record<string, unknown>>)) {
      if (finite(visit?.at))
        visits[root] = { at: visit.at, branch: typeof visit.branch === 'string' ? visit.branch : null };
    }
  }
  const tabs = Array.isArray(raw.tabs)
    ? raw.tabs.slice(0, MAX_TABS).filter((tab) => tab === null || typeof tab === 'string')
    : [];
  const panes = (raw.panes ?? {}) as Record<string, unknown>;
  const width = (value: unknown, { min, max, initial }: { min: number; max: number; initial: number }) =>
    finite(value) ? Math.min(max, Math.max(min, value)) : initial;
  return {
    recents: strings(raw.recents),
    visits,
    tabs,
    active: Number.isInteger(raw.active) ? (raw.active as number) : 0,
    window: readWindow(raw.window),
    panes: {
      side: width(panes.side, PANE_WIDTHS.side),
      detail: width(panes.detail, PANE_WIDTHS.detail),
      detailOpen: panes.detailOpen !== false,
      graph: finite(panes.graph) ? Math.min(PANE_WIDTHS.graph.max, Math.max(PANE_WIDTHS.graph.min, panes.graph)) : null,
    },
    updateCheckedAt: finite(raw.updateCheckedAt) ? raw.updateCheckedAt : null,
  };
}

export class Store {
  private readonly file: string;
  private stored: Stored;

  constructor(home: string) {
    this.file = join(home, 'state.json');
    this.stored = read(this.file);
  }

  private save(): void {
    writeJson(this.file, this.stored);
  }

  recents(): { root: string; visit: Visit | null }[] {
    const existing = this.stored.recents.filter((root) => existsSync(root));
    if (existing.length !== this.stored.recents.length) {
      this.stored.recents = existing;
      this.save();
    }
    return existing.map((root) => ({ root, visit: this.stored.visits[root] ?? null }));
  }

  touch(root: string, branch: string | null): void {
    this.stored.recents = [root, ...this.stored.recents.filter((other) => other !== root)].slice(0, MAX_RECENTS);
    this.stored.visits = Object.fromEntries(
      Object.entries({ ...this.stored.visits, [root]: { at: Date.now(), branch } }).filter(([key]) =>
        this.stored.recents.includes(key),
      ),
    );
    this.save();
  }

  forget(root: string): void {
    this.stored.recents = this.stored.recents.filter((other) => other !== root);
    delete this.stored.visits[root];
    this.save();
  }

  tabs(): { tabs: (string | null)[]; active: number } {
    return {
      tabs: this.stored.tabs.filter((root) => root === null || existsSync(root)),
      active: this.stored.active,
    };
  }

  setTabs(tabs: (string | null)[], active: number): void {
    if (JSON.stringify(tabs) === JSON.stringify(this.stored.tabs) && active === this.stored.active) return;
    this.stored.tabs = tabs;
    this.stored.active = active;
    this.save();
  }

  window(): WindowState | null {
    return this.stored.window;
  }

  setWindow(state: WindowState): void {
    if (JSON.stringify(state) === JSON.stringify(this.stored.window)) return;
    this.stored.window = state;
    this.save();
  }

  panes(): Panes {
    return this.stored.panes;
  }

  setPanes(panes: Panes): void {
    this.stored.panes = panes;
    this.save();
  }

  updateCheckedAt(): number | null {
    return this.stored.updateCheckedAt;
  }

  setUpdateCheckedAt(at: number): void {
    this.stored.updateCheckedAt = at;
    this.save();
  }
}
