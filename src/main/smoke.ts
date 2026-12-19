// A scripted run of the real app, for `bun run app:smoke` (scripts/smoke.ts): it opens a fixture
// repository and visits each screen (Start, the graph and its loading skeleton, every detail panel, the bar's questions and
// results, the cleanup dialog, Settings, a light theme, the paused rebase and its Abort question), saving a picture of each,
// and what went wrong in the page.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';
import type { Call } from '../shared/contract.ts';
import type { AppWindow } from './window.ts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runSmoke(window: AppWindow, repo: string): Promise<void> {
  const out = process.env.SPRIG_SMOKE_OUT ?? join(app.getPath('temp'), 'sprig-smoke');
  mkdirSync(out, { recursive: true });
  const contents = window.win.webContents;
  const report: { ok: boolean; steps: string[]; errors: string[]; error?: string } = {
    ok: false,
    steps: [],
    errors: [],
  };
  contents.on('console-message', (event) => {
    if (event.level === 'error') report.errors.push(event.message);
  });
  const js = <T>(code: string) => contents.executeJavaScript(code, true) as Promise<T>;
  const until = async (what: string, code: string, timeout = 20_000) => {
    const deadline = Date.now() + timeout;
    while (!(await js<boolean>(code))) {
      if (Date.now() > deadline) throw new Error('timed out waiting for ' + what);
      await pause(100);
    }
  };
  const click = (selector: string) =>
    js(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('no ' + ${JSON.stringify(selector)}); el.click(); })()`,
    );
  const shot = async (name: string) => {
    await pause(500);
    for (let attempt = 0; ; attempt++) {
      try {
        writeFileSync(join(out, name + '.png'), (await contents.capturePage()).toPNG());
        break;
      } catch (error) {
        if (attempt === 5) throw error;
        await pause(300);
      }
    }
    report.steps.push(name);
  };
  // the dialog's close event comes a task later, and closes whatever dialog is open by then
  const escape = async () => {
    await js(`document.querySelector('dialog[open]')?.close()`);
    await pause(300);
  };
  /** Holds a call until the returned function is called: its loading state stays on screen meanwhile */
  const hold = (call: Call) => {
    let release = () => {};
    window.held.set(
      call,
      new Promise((resolve) => {
        release = () => {
          window.held.delete(call);
          resolve();
        };
      }),
    );
    return () => release();
  };
  const cancel = async () => {
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await until(
      'the bar to close its question',
      `!document.querySelector('[data-part="bar"] input, [data-part="bar-cancel"]')`,
    );
  };

  try {
    await until('the page', `!!document.querySelector('[data-part="tabs"]')`);
    await shot('01-start');

    // the history held back: the repository opens on its skeleton until the graph's first page is read too
    // (the skeleton shows once the wait passes 150ms: shot's own pause is longer)
    const graph = hold('repo:graph');
    await window.core.openRepository(repo);
    await until(
      'the opening skeleton',
      `!!document.querySelector('[data-part="opening"]') && !!document.querySelector('.grow-row.skel')`,
    );
    await shot('02a-graph-loading');
    graph();
    await until('the graph', `document.querySelectorAll('.grow-row:not(.skel)').length > 5`);
    await shot('02-graph');

    // the Graph column dragged to its narrowest: every commit pinned in one column; a double-click fits it again
    const edge = await js<{ x: number; y: number }>(
      `(() => { const r = document.querySelector('.gsplit').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + 200) }; })()`,
    );
    contents.sendInputEvent({ type: 'mouseDown', x: edge.x, y: edge.y, button: 'left', clickCount: 1 });
    for (const step of [20, 60, 120, 300])
      contents.sendInputEvent({ type: 'mouseMove', x: edge.x - step, y: edge.y, button: 'left' });
    contents.sendInputEvent({ type: 'mouseUp', x: edge.x - 300, y: edge.y, button: 'left', clickCount: 1 });
    await until(
      'the narrow graph',
      `document.querySelector('.ghead').offsetParent && parseInt(getComputedStyle(document.querySelector('.graph')).getPropertyValue('--lanes-w')) <= 40`,
    );
    await shot('02b-graph-narrow');
    await js(`document.querySelector('.gsplit').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await until(
      'the graph fitting its lanes',
      `parseInt(getComputedStyle(document.querySelector('.graph')).getPropertyValue('--lanes-w')) > 40`,
    );

    await click('.grow-row.wip');
    await until('the uncommitted files', `!!document.querySelector('.detail .file')`);
    await click('.detail .section:nth-child(2) .file');
    await until('a diff', `!!document.querySelector('.detail diffs-container, .detail .diff-wrap')`);
    await pause(800);
    await shot('03-uncommitted');

    // a commit from the graph opens on its row's header at once; only its files wait
    const commit = hold('repo:commit');
    await click('.grow-row:not(.wip):nth-child(3)');
    await until('the commit header', `!!document.querySelector('.detail .dhead .title')`);
    await until('its files skeleton', `!!document.querySelector('.detail [aria-label="Reading the files"]')`);
    await shot('04a-commit-loading');
    commit();
    await until('a commit', `!!document.querySelector('.detail .file')`);
    await shot('04-commit');

    // the next commit held back: the one before stays, dimmed, rather than turning into a skeleton
    const before = await js<string>(`document.querySelector('.detail .panel .title').textContent`);
    const next = hold('repo:commit');
    await click('.grow-row:not(.wip):nth-child(5)');
    await until(
      'the commit before, dimmed',
      `document.querySelector('.detail .panel.stale .title')?.textContent === ${JSON.stringify(before)}`,
    );
    await shot('04b-commit-switching');
    next();
    await until(
      'the next commit',
      `!document.querySelector('.detail .panel.stale') && document.querySelector('.detail .panel .title')?.textContent !== ${JSON.stringify(before)}`,
    );

    await click('[data-branch="feat/graph"]');
    await until('a branch', `document.querySelector('.detail .title')?.textContent === 'feat/graph'`);
    await until('its commits', `!!document.querySelector('.detail .commit-row')`);
    await shot('05-branch');

    await js(
      `[...document.querySelectorAll('.side .row')].find((row) => row.textContent.includes('repo-agent')).click()`,
    );
    await until('a worktree', `document.querySelector('.detail .title')?.textContent === 'repo-agent'`);
    await pause(600);
    await shot('06-worktree');

    await js(
      `[...document.querySelectorAll('.side .row')].find((row) => row.textContent.includes('bigger window')).click()`,
    );
    await until('a stash', `!!document.querySelector('.detail .file')`);
    await shot('07-stash');

    // drag feat/avatars onto main: the drop's choice, in the bar
    await js(`(() => {
      const data = new DataTransfer();
      data.setData('application/x-sprig-branch', 'feat/avatars');
      document.querySelector('[data-branch="main"]').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true }));
    })()`);
    await until('the drop', `!!document.querySelector('[data-part="drop"]')`);
    await shot('08-drop');
    await cancel();

    // delete a gone branch: the confirm
    await js(
      `document.querySelector('[data-branch="fix/old-idea"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 200 }))`,
    );
    await until('the menu', `!!document.querySelector('[data-part="menu"]:popover-open [role="menuitem"]')`);
    await shot('09-menu');
    await js(
      `[...document.querySelectorAll('[data-part="menu"]:popover-open [role="menuitem"]')].find((b) => b.textContent.includes('Delete')).click()`,
    );
    await until('the confirm', `!!document.querySelector('[data-part="bar-go"]')`);
    await shot('10-confirm-delete');
    // delete it for real: the result with its Undo, then Undo brings it back
    // a gone branch's commits may be on no other branch: the required tick first
    await js(
      `document.querySelectorAll('[data-part="bar"] [data-part="checkbox"] input').forEach((tick) => tick.checked || tick.click())`,
    );
    // ⌘⏎ answers the question, as the go button's keycap says
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }))`);
    await until('the result', `!!document.querySelector('[data-part="bar-undo"]')`);
    await shot('10b-deleted-undo');
    await click('[data-part="bar-undo"]');
    await until('the branch back', `!!document.querySelector('[data-branch="fix/old-idea"]')`);
    // delete a pushed branch also on origin: origin's copy was its commit's last other copy
    await js(
      `document.querySelector('[data-branch="feat/avatars"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 200 }))`,
    );
    await until('the menu', `!!document.querySelector('[data-part="menu"]:popover-open [role="menuitem"]')`);
    await js(
      `[...document.querySelectorAll('[data-part="menu"]:popover-open [role="menuitem"]')].find((b) => b.textContent.includes('Delete')).click()`,
    );
    await until('the confirm', `!!document.querySelector('[data-part="bar-go"]')`);
    await js(`document.querySelector('[data-part="bar"] [data-part="checkbox"] input').click()`);
    await until('the warning', `!!document.querySelector('[data-part="bar"] .warn')`);
    await shot('10c-confirm-delete-origin');
    await cancel();

    await click('[data-part="branch-cleanup-mark"]');
    await until(
      'the cleanup',
      `!!document.querySelector('dialog[data-part="branch-cleanup"][open] [data-part="choice"]')`,
    );
    await shot('11-branch-cleanup');
    await escape();

    // New branch from the toolbar: the switch inside the field
    await js(
      `[...document.querySelectorAll('[data-part="toolbar"] button')].find((b) => b.textContent.includes('Branch')).click()`,
    );
    await until('new branch', `!!document.querySelector('[data-part="new-branch"]')`);
    await js(`(() => {
      const input = document.querySelector('[data-part="new-branch"] input:not([type])');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'feat/');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await shot('11b-new-branch');
    await cancel();

    await click('#theme-btn');
    await until('the theme menu', `!!document.querySelector('[popover]:popover-open')`);
    await shot('12-theme-menu');
    await js(`document.querySelector('[popover]:popover-open')?.hidePopover()`);
    await pause(200);

    window.core.command('settings');
    await until('settings', `!!document.querySelector('[data-part="settings"]')`);
    await shot('13-settings-repo');
    await js(`[...document.querySelectorAll('.settings nav button')].find((b) => b.textContent === 'General').click()`);
    await shot('14-settings-general');
    // Text size and Code size, the window zoomed: then back, for the pictures after
    await window.core.handlers['app:setSetting']('uiZoom', 125);
    await window.core.handlers['app:setSetting']('codeSize', 14);
    await pause(300);
    await shot('14b-settings-general-125');
    window.core.command('settings');
    await until('the graph at 125%', `!!document.querySelector('.graph')`);
    await shot('14c-graph-125');
    await window.core.handlers['app:setSetting']('uiZoom', 100);
    await window.core.handlers['app:setSetting']('codeSize', null);
    window.core.command('settings');
    await until('settings again', `!!document.querySelector('[data-part="settings"]')`);
    await js(`[...document.querySelectorAll('.settings nav button')].find((b) => b.textContent === 'General').click()`);
    await js(
      `[...document.querySelectorAll('.settings nav button')].find((b) => b.textContent === 'Integrations').click()`,
    );
    await shot('15-settings-integrations');
    await js(`[...document.querySelectorAll('.settings nav button')].find((b) => b.textContent === 'Updates').click()`);
    await shot('15b-settings-updates');
    window.core.command('settings');
    await until('the graph again', `!!document.querySelector('.graph')`);
    // the theme is the toolbar's swatch
    await click('#theme-btn');
    await until('the theme menu', `!!document.querySelector('[popover]:popover-open')`);
    await js(`[...document.querySelectorAll('[id^="theme-"]')].find((b) => b.id.includes('light')).click()`);
    await pause(600);
    await shot('16-light');

    // Push while it's on its way: the button's spinner, and the bar's line
    const pushing = hold('repo:push');
    await js(
      `[...document.querySelectorAll('[data-part="toolbar"] button')].find((b) => b.textContent.includes('Push')).click()`,
    );
    await until('the push on its way', `!!document.querySelector('[data-part="toolbar"] [aria-busy]')`);
    await shot('16b-pushing');
    pushing();
    await until('the push done', `!document.querySelector('[data-part="toolbar"] [aria-busy]')`);

    // a rebase that stops on a conflict: the banner
    execFileSync('git', ['stash', 'push', '--quiet', '--include-untracked', '-m', 'before the rebase'], { cwd: repo });
    execFileSync('git', ['checkout', '--quiet', 'fix/readme'], { cwd: repo });
    try {
      execFileSync('git', ['-c', 'core.editor=true', 'rebase', 'main'], { cwd: repo, stdio: 'ignore' });
    } catch {
      // the conflict is the point
    }
    await until('the banner', `!!document.querySelector('[data-part="banner"]')`);
    await shot('17-conflict');
    // Abort throws away what's resolved: it asks first
    await js(
      `[...document.querySelectorAll('[data-part="banner"] button')].find((b) => b.textContent.includes('Abort')).click()`,
    );
    await until('the confirm', `!!document.querySelector('[data-part="bar-go"]')`);
    await shot('17b-confirm-abort');
    await cancel();
    await until('the banner again', `!!document.querySelector('[data-part="banner"]')`);
    report.ok = report.errors.length === 0;
  } catch (error) {
    report.error = (error as Error).stack ?? String(error);
    (report as Record<string, unknown>).detail = await js<string>(
      `document.querySelector('.detail')?.innerHTML.slice(0, 4000) ?? ''`,
    ).catch(() => '');
    await shot('99-failed').catch(() => {});
  }
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  window.win.close();
}
