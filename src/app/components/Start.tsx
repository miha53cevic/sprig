// A tab with no repository: the mark, Open (⌘O), and the repositories opened before.

import { FolderGit2, FolderOpen, X } from 'lucide-react';
import { Brand } from '../../ui/Brand.tsx';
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
      <Mark />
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
                {...tipAttrs('Remove from Recent')}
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

/** sprig's mark: a stem with a yellow leaf (src/icons/icon.svg). */
export function Mark({ size = 64 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox='0 0 64 64' aria-hidden>
      <rect x='2' y='2' width='60' height='60' rx='14' fill='#f4efe2' />
      <path d='M30 52V30c0-6 2-11 6-15' stroke='#23262e' strokeWidth='4' strokeLinecap='round' fill='none' />
      <path
        d='M31 34c-1-8 4-15 14-16 1 9-5 16-14 16z'
        fill='#e6c63a'
        stroke='#23262e'
        strokeWidth='2.5'
        strokeLinejoin='round'
      />
      <circle cx='30' cy='52' r='3.5' fill='#23262e' />
    </svg>
  );
}
