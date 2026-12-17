// The bar over the repository: sprig's wordmark (the tab says the repository and branch), Pull and
// Push for HEAD (with their counts, disabled at 0), New branch; at the right, gh's state when it's in the
// way, when the last fetch was, Fetch now, the code theme and the detail panel.

import { ArrowDown, ArrowUp, GitBranchPlus, PanelRight, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Wordmark } from '../../ui/Brand.tsx';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { ThemeMenu } from '../../ui/ThemeMenu.tsx';
import { ask, fetchNow, openSettings, pull, push, toggleDetail, useBusy } from '../actions.ts';
import { call } from '../bridge.ts';
import { agoMs } from '../format.ts';
import { useFront, useStore } from '../store.ts';

export function Toolbar() {
  const { snapshot } = useFront();
  const detailOpen = useStore((state) => state.panes.detailOpen);
  const app = useStore((state) => state.app);
  const headName = snapshot?.head ?? '';
  const pulling = useBusy('pull:' + headName);
  const pushing = useBusy('push:' + headName);
  if (!snapshot) return null;
  const head = snapshot.branches.find((branch) => !branch.remote && branch.head) ?? null;
  const behind = head?.upstream ? head.behind : 0;
  // a branch origin doesn't have yet: Push publishes it
  const publish = !!head && !head.upstream && snapshot.hasOrigin;
  const ahead = head ? (head.upstream ? head.ahead : head.aheadBase) : 0;
  const busy = snapshot.operation !== null;
  return (
    <div className='bar' data-part='toolbar'>
      <Wordmark className='mr-2' />
      <Button
        size='sm'
        busy={pulling}
        disabled={!head || behind === 0 || busy}
        onClick={() => head && void pull(head.name)}
        tip={head?.upstream ? `Pull ${head.upstream} into ${head.name}` : 'Nothing to pull: no upstream'}
      >
        <ArrowDown size={14} /> Pull <span className='n'>{behind}</span>
      </Button>
      <Button
        size='sm'
        busy={pushing}
        disabled={!head || busy || (!publish && ahead === 0)}
        onClick={() => head && void push(head.name)}
        tip={
          publish
            ? `Publish ${head?.name} to origin`
            : head?.upstream
              ? `Push ${head.name} to ${head.upstream}`
              : 'Nothing to push'
        }
      >
        <ArrowUp size={14} /> {publish ? 'Publish' : 'Push'} <span className='n'>{ahead}</span>
      </Button>
      <Button
        size='sm'
        variant='ghost'
        onClick={() =>
          ask({
            kind: 'new-branch',
            from: head?.name ?? snapshot.headSha,
            label: head?.name ?? snapshot.headSha.slice(0, 7),
          })
        }
        tip='New branch from HEAD'
      >
        <GitBranchPlus size={14} /> Branch
      </Button>
      <span className='grow' />
      <span className='status'>
        <GhState />
        <FetchState />
      </span>
      <IconButton
        label='Fetch now'
        shortcut='⌘⇧F'
        onClick={() => void fetchNow()}
        busy={snapshot.fetching}
        disabled={!snapshot.hasOrigin}
      >
        <RefreshCw size={14} />
      </IconButton>
      {app && (
        <ThemeMenu
          theme={app.settings.theme}
          themes={app.themes}
          onPick={(name) => void call('app:setSetting', 'theme', name)}
        />
      )}
      <IconButton
        label={detailOpen ? 'Hide detail panel' : 'Show detail panel'}
        shortcut='⌘\'
        tipSide='end'
        onClick={toggleDetail}
      >
        <PanelRight size={14} />
      </IconButton>
    </div>
  );
}

/**
 * gh, only when it's in the way: missing or signed out on a GitHub repository (not when it's turned off,
 * or the repository isn't on GitHub). A click opens Settings on Integrations, which says how to fix it.
 */
function GhState() {
  const { snapshot } = useFront();
  if (snapshot?.gh !== 'missing' && snapshot?.gh !== 'logged-out') return null;
  const missing = snapshot.gh === 'missing';
  const tip = missing
    ? "gh isn't installed, so no PRs or avatars: brew install gh"
    : "gh isn't signed in, so no PRs or avatars: gh auth login";
  return (
    <>
      <button className='fetch' data-part='gh-state' data-tip={tip} onClick={() => openSettings('integrations')}>
        <i className='live warn' />
        {missing ? 'gh not installed' : 'gh signed out'}
      </button>
      <span className='sep' />
    </>
  );
}

/** When the last fetch was, with a live dot; a click fetches. */
export function FetchState() {
  const { snapshot } = useFront();
  const app = useStore((state) => state.app);
  useTick(15_000);
  if (!snapshot || !app) return null;
  if (!snapshot.hasOrigin) return <span className='fetch'>no origin</span>;
  const minutes = app.repoSettings?.fetchMinutes ?? app.settings.fetchMinutes;
  const every = minutes ? `fetches every ${minutes} min while this tab is in front` : 'auto-fetch is off';
  return (
    <button
      className='fetch'
      data-part='fetch-state'
      disabled={snapshot.fetching}
      data-tip={snapshot.fetchError ?? every[0]!.toUpperCase() + every.slice(1)}
      onClick={() => void fetchNow()}
    >
      <i className={snapshot.fetchError ? 'live err' : minutes ? 'live' : 'live off'} />
      {snapshot.fetchError ? 'fetch failed' : snapshot.fetching ? 'fetching…' : `fetched ${agoMs(snapshot.fetchedAt)}`}
    </button>
  );
}

/** Redraws every `ms`: relative times stay true. */
export function useTick(ms: number) {
  const [, set] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
}
