// The tabs along the window's top, in the title bar, as lens draws them (ui/Tab): a pill per tab with
// the repository's name and its branch; ⌘ held shows each one's number as a keycap over its icon. A tab
// dragged along the strip moves there (ui/tabSort).

import { Folder, Plus, Settings as Gear } from 'lucide-react';
import { flushSync } from 'react-dom';
import { IconButton } from '../../ui/IconButton.tsx';
import { Kbd } from '../../ui/Kbd.tsx';
import { narrowOut, widenIn } from '../../ui/motion.ts';
import { Tab } from '../../ui/Tab.tsx';
import { startTabDrag } from '../../ui/tabSort.ts';
import { call } from '../bridge.ts';
import { update, useStore } from '../store.ts';

/** The number that picks the tab at this index: ⌘1–⌘8, and ⌘9 the last one, as in a browser. */
function hintOf(index: number, count: number): string | null {
  if (index < 8) return String(index + 1);
  return index === count - 1 ? '9' : null;
}

/**
 * A tab dropped at a new index: the strip draws the new order at once (the drag's styles come off right
 * after), then the main process, whose next state has the same order, keeps it.
 */
function moveTab(id: string, to: number) {
  const tabId = Number(id);
  flushSync(() =>
    update(({ app }) => {
      const tab = app?.tabs.find((each) => each.id === tabId);
      if (!app || !tab) return {};
      const tabs = app.tabs.filter((each) => each !== tab);
      tabs.splice(to, 0, tab);
      return { app: { ...app, tabs } };
    }),
  );
  void call('app:moveTab', tabId, to);
}

export function TabStrip() {
  const tabs = useStore((state) => state.app?.tabs ?? []);
  const active = useStore((state) => state.app?.active);
  const hints = useStore((state) => state.hints);
  const settingsOpen = useStore((state) => state.settingsOpen);
  const branches = useStore((state) => state.snapshots);
  const pick = (id: number) => {
    update({ settingsOpen: false });
    void call('app:selectTab', id);
  };
  return (
    <div className='strip' data-part='tabs'>
      <div className='tabs' role='tablist'>
        {tabs.map((tab, index) => {
          const hint = hints ? hintOf(index, tabs.length) : null;
          const snapshot = branches[tab.id];
          const branch = snapshot ? (snapshot.head ?? snapshot.headSha.slice(0, 7)) : null;
          return (
            <Tab
              key={tab.id}
              data-tab={tab.id}
              active={tab.id === active && !settingsOpen}
              floatButtons
              onSelect={() => pick(tab.id)}
              onPointerDown={(event) => startTabDrag(event.nativeEvent, event.currentTarget, { onMove: moveTab })}
              tabRef={widenIn}
              onClose={() =>
                narrowOut(
                  document.querySelector(`[data-part="tab"][data-tab="${tab.id}"]`),
                  () => void call('app:closeTab', tab.id),
                )
              }
              closeLabel={'Close ' + tab.title}
            >
              {/* the number over the icon, which keeps its place: the tabs don't move while ⌘ is held */}
              <span className='relative inline-flex'>
                <span className={hint ? 'invisible inline-flex' : 'inline-flex'}>
                  {tab.root ? <Folder size={13} /> : <Plus size={13} />}
                </span>
                {hint && (
                  <span className='absolute inset-0 flex items-center justify-center'>
                    <Kbd size='sm' combo={hint} />
                  </span>
                )}
              </span>
              <span className='font-semibold'>{tab.title}</span>
              {branch && <span className='overflow-hidden text-ellipsis text-muted'>{branch}</span>}
            </Tab>
          );
        })}
      </div>
      <IconButton label='New tab' shortcut='⌘T' onClick={() => void call('app:newTab')}>
        <Plus size={14} />
      </IconButton>
      <span className='grow' />
      <IconButton
        label='Settings'
        shortcut='⌘,'
        tipSide='end'
        aria-pressed={settingsOpen}
        onClick={() => update((state) => ({ settingsOpen: !state.settingsOpen }))}
      >
        <Gear size={14} />
      </IconButton>
    </div>
  );
}
