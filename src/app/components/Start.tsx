// A tab with no repository: the mark, Open (⌘O), and the repositories opened before.

import { FolderGit2, FolderOpen, X } from 'lucide-react';
import { AppIcon, Brand } from '../../ui/Brand.tsx';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { tipAttrs } from '../../ui/Tip.tsx';
import { call } from '../bridge.ts';
import { ago } from '../format.ts';
import { useStore } from '../store.ts';

export function Start() {
  const recents = useStore((state) => state.app?.recents ?? []);
  return (
    <div className='start' data-part='start'>
      <AppIcon />
      <Brand as='h1' className='text-3xl' />
      <p className='muted m-0 text-sm'>What state did the agents leave the repository in?</p>
      <Button variant='primary' shortcut='⌘O' onClick={() => void call('app:openFolder')}>
        <FolderOpen size={15} /> Open a repository
      </Button>
      {recents.length > 0 && (
        <div className='recents'>
          <div className='eyebrow-row'>Recent</div>
          {recents.map((recent) => (
            <div
              key={recent.root}
              className='recent'
              onClick={() => void call('app:openRecent', recent.root)}
              {...tipAttrs(recent.root)}
            >
              <FolderGit2 size={16} className='muted' />
              <span className='grow'>
                <span className='block text-sm font-medium'>{recent.name}</span>
                <span className='block muted text-xs ellipsis'>
                  {recent.branch ? `${recent.branch} · ` : ''}
                  {recent.at ? ago(recent.at / 1000) : ''}
                </span>
              </span>
              <IconButton
                className='x'
                size='sm'
                label='Remove from Recent'
                tip={false}
                onClick={(event) => {
                  event.stopPropagation();
                  void call('app:forgetRecent', recent.root);
                }}
              >
                <X size={13} />
              </IconButton>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
