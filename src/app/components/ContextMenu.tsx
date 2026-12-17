// The right-click menu for a branch, a remote branch or a commit: ui/Menu's panel, opened at the
// pointer. The popover closes itself (Esc, a click outside, a pick); the store's `menu` follows it.

import { ArrowDown, ArrowRightLeft, ArrowUp, Copy, GitBranchPlus, GitMerge, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { MenuItem, MenuPanel, MenuSection, MenuSeparator, openAt } from '../../ui/Menu.tsx';
import { ask, askDelete, pull, push, switchTo } from '../actions.ts';
import { call } from '../bridge.ts';
import { short } from '../format.ts';
import { getState, update, useFront, useStore, type Menu } from '../store.ts';

export function ContextMenu() {
  const menu = useStore((state) => state.menu);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (menu) openAt(panel.current, menu.x, menu.y, () => update({ menu: null }));
    else if (panel.current?.matches(':popover-open')) panel.current.hidePopover();
  }, [menu]);
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    // before it closes, at once: a right-click elsewhere closes this one (its pointerdown) before
    // it opens the next, and `toggle` would come after that and close the new one too
    const closing = (event: Event) => {
      if ((event as ToggleEvent).newState === 'closed' && getState().menu) update({ menu: null });
    };
    element.addEventListener('beforetoggle', closing);
    return () => element.removeEventListener('beforetoggle', closing);
  }, []);
  return (
    <MenuPanel panelRef={panel} className='w-auto min-w-[240px] origin-top-left text-sm'>
      {menu && <Items menu={menu} />}
    </MenuPanel>
  );
}

function Items({ menu }: { menu: Menu }): ReactNode {
  const { active, snapshot } = useFront();
  if (!snapshot || active === null) return null;
  const target = menu.target;
  if (target.kind === 'branch') {
    const branch = snapshot.branches.find((entry) => entry.name === target.name && !entry.remote);
    if (!branch) return null;
    const ahead = branch.upstream ? branch.ahead : branch.aheadBase;
    return (
      <MenuSection title={branch.name}>
        <MenuItem
          icon={<ArrowRightLeft size={14} />}
          hint='double-click'
          disabled={branch.head}
          onSelect={() => void switchTo(branch.name)}
        >
          Switch to {branch.name}
        </MenuItem>
        <MenuItem
          icon={<ArrowDown size={14} />}
          hint={branch.upstream ? branch.behind : '–'}
          disabled={!branch.upstream || branch.behind === 0}
          onSelect={() => void pull(branch.name)}
        >
          Pull
        </MenuItem>
        <MenuItem
          icon={<ArrowUp size={14} />}
          hint={ahead}
          disabled={snapshot.hasOrigin ? !!branch.upstream && ahead === 0 : true}
          onSelect={() => void push(branch.name)}
        >
          {branch.upstream ? 'Push' : 'Publish'}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon={<GitBranchPlus size={14} />}
          onSelect={() => ask({ kind: 'new-branch', from: branch.name, label: branch.name })}
        >
          New branch from here…
        </MenuItem>
        <MenuItem icon={<Pencil size={14} />} onSelect={() => ask({ kind: 'rename', name: branch.name })}>
          Rename…
        </MenuItem>
        {branch.pr && (
          <MenuItem icon={<GitMerge size={14} />} onSelect={() => void call('repo:openPr', active, branch.pr!.number)}>
            Open PR #{branch.pr.number}
          </MenuItem>
        )}
        <MenuItem icon={<Copy size={14} />} onSelect={() => void call('app:copy', branch.name)}>
          Copy name
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon={<Trash2 size={14} />}
          danger
          disabled={branch.head}
          onSelect={() => void askDelete(branch.name)}
        >
          Delete…
        </MenuItem>
      </MenuSection>
    );
  }
  if (target.kind === 'remote') {
    return (
      <MenuSection title={target.name}>
        <MenuItem icon={<ArrowRightLeft size={14} />} hint='double-click' onSelect={() => void switchTo(target.name)}>
          Switch to {target.name.replace(/^[^/]+\//, '')}
        </MenuItem>
        <MenuItem
          icon={<GitBranchPlus size={14} />}
          onSelect={() => ask({ kind: 'new-branch', from: target.name, label: target.name })}
        >
          New branch from here…
        </MenuItem>
        <MenuItem icon={<Copy size={14} />} onSelect={() => void call('app:copy', target.name)}>
          Copy name
        </MenuItem>
      </MenuSection>
    );
  }
  return (
    <MenuSection title={short(target.sha)}>
      <MenuItem
        icon={<GitBranchPlus size={14} />}
        onSelect={() => ask({ kind: 'new-branch', from: target.sha, label: short(target.sha) })}
      >
        New branch from this commit…
      </MenuItem>
      <MenuItem icon={<Copy size={14} />} onSelect={() => void call('app:copy', target.sha)}>
        Copy sha
      </MenuItem>
    </MenuSection>
  );
}
