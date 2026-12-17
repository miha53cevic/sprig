// The context menu for a branch, a remote branch or a commit. (The paused-operation banner, the
// status line and the results are the bar's: Bar.tsx.)

import { Copy, GitBranchPlus, GitMerge, Pencil, Trash2, ArrowDown, ArrowUp, ArrowRightLeft } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { ask, askDelete, pull, push, switchTo } from '../actions.ts';
import { call } from '../bridge.ts';
import { short } from '../format.ts';
import { update, useFront, useStore } from '../store.ts';

export function ContextMenu() {
  const menu = useStore((state) => state.menu);
  const { active, snapshot } = useFront();
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!menu || !ref.current) return setPlace(null);
    const { width, height } = ref.current.getBoundingClientRect();
    setPlace({
      x: Math.min(menu.x, window.innerWidth - width - 8),
      y: Math.min(menu.y, window.innerHeight - height - 8),
    });
  }, [menu]);
  if (!menu || !snapshot || active === null) return null;
  const close = () => update({ menu: null });
  const run = (fn: () => unknown) => () => {
    close();
    void fn();
  };
  const target = menu.target;
  let items: React.ReactNode;
  if (target.kind === 'branch') {
    const branch = snapshot.branches.find((entry) => entry.name === target.name && !entry.remote);
    if (!branch) return null;
    const ahead = branch.upstream ? branch.ahead : branch.aheadBase;
    items = (
      <>
        <div className='label'>{branch.name}</div>
        <button disabled={branch.head} onClick={run(() => switchTo(branch.name))}>
          <ArrowRightLeft size={14} /> Switch to {branch.name}
          <span className='hint'>double-click</span>
        </button>
        <button disabled={!branch.upstream || branch.behind === 0} onClick={run(() => pull(branch.name))}>
          <ArrowDown size={14} /> Pull <span className='hint'>{branch.upstream ? branch.behind : '–'}</span>
        </button>
        <button
          disabled={snapshot.hasOrigin ? !!branch.upstream && ahead === 0 : true}
          onClick={run(() => push(branch.name))}
        >
          <ArrowUp size={14} /> {branch.upstream ? 'Push' : 'Publish'} <span className='hint'>{ahead}</span>
        </button>
        <hr />
        <button onClick={run(() => ask({ kind: 'new-branch', from: branch.name, label: branch.name }))}>
          <GitBranchPlus size={14} /> New branch from here…
        </button>
        <button onClick={run(() => ask({ kind: 'rename', name: branch.name }))}>
          <Pencil size={14} /> Rename…
        </button>
        {branch.pr && (
          <button onClick={run(() => call('repo:openPr', active, branch.pr!.number))}>
            <GitMerge size={14} /> Open PR #{branch.pr.number}
          </button>
        )}
        <button onClick={run(() => call('app:copy', branch.name))}>
          <Copy size={14} /> Copy name
        </button>
        <hr />
        <button className='danger' disabled={branch.head} onClick={run(() => askDelete(branch.name))}>
          <Trash2 size={14} /> Delete…
        </button>
      </>
    );
  } else if (target.kind === 'remote') {
    items = (
      <>
        <div className='label'>{target.name}</div>
        <button onClick={run(() => switchTo(target.name))}>
          <ArrowRightLeft size={14} /> Switch to {target.name.replace(/^[^/]+\//, '')}
          <span className='hint'>double-click</span>
        </button>
        <button onClick={run(() => ask({ kind: 'new-branch', from: target.name, label: target.name }))}>
          <GitBranchPlus size={14} /> New branch from here…
        </button>
        <button onClick={run(() => call('app:copy', target.name))}>
          <Copy size={14} /> Copy name
        </button>
      </>
    );
  } else {
    items = (
      <>
        <div className='label mono'>{short(target.sha)}</div>
        <button onClick={run(() => ask({ kind: 'new-branch', from: target.sha, label: short(target.sha) }))}>
          <GitBranchPlus size={14} /> New branch from this commit…
        </button>
        <button onClick={run(() => call('app:copy', target.sha))}>
          <Copy size={14} /> Copy sha
        </button>
      </>
    );
  }
  return (
    <>
      <div
        className='fixed inset-0 z-[calc(var(--z-float)-1)]'
        onMouseDown={close}
        onContextMenu={(event) => (event.preventDefault(), close())}
      />
      <div
        ref={ref}
        className='ctx'
        role='menu'
        data-part='context-menu'
        style={{ left: place?.x ?? menu.x, top: place?.y ?? menu.y, visibility: place ? 'visible' : 'hidden' }}
      >
        {items}
      </div>
    </>
  );
}
