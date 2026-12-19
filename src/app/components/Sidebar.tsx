// The left pane: a filter (search, and icon toggles for all / open / merged), the local branches
// with their state and PR marks, origin's branches no local one tracks, the worktrees and the
// stashes. A branch row is dragged onto another (only here, not in the graph) to rebase, merge or
// fast-forward; double-click switches to it; right-click opens its menu.

import {
  Archive,
  ChevronRight,
  Cloud,
  CloudOff,
  FolderGit2,
  FolderX,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  List,
  Search,
} from 'lucide-react';
import { useState, type DragEvent } from 'react';
import type { Branch, Pr, Worktree } from '../../shared/types.ts';
import { IconButton } from '../../ui/IconButton.tsx';
import { Kbd } from '../../ui/Kbd.tsx';
import { Pending, Skeleton } from '../../ui/Skeleton.tsx';
import { TextField } from '../../ui/TextField.tsx';
import { tipAttrs } from '../../ui/Tip.tsx';
import { askClearStashes, dropOn, openBranchMenu, openCleanup, select, switchTo } from '../actions.ts';
import { call } from '../bridge.ts';
import { ago, plural, worktreeName } from '../format.ts';
import { update, useFront, useStore, type Filter } from '../store.ts';

const DRAG_TYPE = 'application/x-sprig-branch';

/** Widths for the skeleton's names: ragged, as branch names are */
const NAME_WIDTHS = ['46%', '64%', '38%', '58%', '50%'];

/** The sidebar before the repository's first snapshot: the filter, and a section of branch rows. */
export function SidebarSkeleton() {
  return (
    <Pending label='Reading the branches'>
      <div className='filter'>
        <Skeleton size='sm' />
      </div>
      <div className='eyebrow-row'>
        <Skeleton width='60px' />
      </div>
      {NAME_WIDTHS.map((width, index) => (
        <div key={index} className='row'>
          <Skeleton size='icon' />
          <Skeleton width={width} />
        </div>
      ))}
    </Pending>
  );
}

export function Sidebar() {
  const { snapshot, selection, active } = useFront();
  const filter = useStore((state) => state.filter);
  const query = useStore((state) => state.query.trim().toLowerCase());
  const [closed, setClosed] = useState<Record<string, boolean>>({ remote: true });
  if (!snapshot) return null;
  const matches = (name: string) => !query || name.toLowerCase().includes(query);
  const local = snapshot.branches.filter(
    (branch) =>
      matches(branch.name) &&
      (filter === 'all' || (filter === 'open' ? branch.state === 'open' : branch.state !== 'open')),
  );
  const remotes =
    filter === 'merged' ? [] : snapshot.remotes.filter((remote) => remote.notLocal && matches(remote.name));
  const cleanable = snapshot.branches.filter((branch) => !branch.protected && !branch.head && branch.state !== 'open');
  const worktreesCleanable = snapshot.worktrees.filter(
    (tree) => !tree.main && !tree.current && (tree.merged || tree.prunable),
  );
  const section = (key: string, title: string, count: number, action?: React.ReactNode) => (
    <div className='eyebrow-row' onClick={() => setClosed((now) => ({ ...now, [key]: !now[key] }))}>
      <ChevronRight size={12} className={closed[key] ? 'caret' : 'caret open'} />
      <span>{title}</span>
      <span className='count'>{count}</span>
      <span className='grow' />
      {action}
    </div>
  );
  return (
    <>
      <FilterBar />
      <div className='scroll' data-part='sidebar'>
        {section(
          'local',
          'Local',
          local.length,
          cleanable.length > 0 ? (
            <CleanupMark
              part='branch-cleanup-mark'
              label={`Clean up ${cleanable.length}`}
              onClick={() => void openCleanup('branch-cleanup')}
            />
          ) : undefined,
        )}
        {!closed.local &&
          local.map((branch) => (
            <BranchRow
              key={branch.name}
              branch={branch}
              root={snapshot.root}
              selected={selection?.kind === 'branch' && selection.name === branch.name}
            />
          ))}
        {remotes.length > 0 && section('remote', 'Remote · origin', remotes.length)}
        {!closed.remote &&
          remotes.map((remote) => (
            <div
              key={remote.name}
              className='row'
              onDoubleClick={() => void switchTo(remote.name)}
              onContextMenu={(event) => {
                event.preventDefault();
                void openBranchMenu(event.clientX, event.clientY, remote.name, true);
              }}
            >
              <Cloud size={13} />
              <span className='name' {...tipAttrs(remote.short, { cut: true })}>
                {remote.short}
              </span>
            </div>
          ))}
        {filter !== 'merged' || worktreesCleanable.length > 0 ? (
          <>
            {section(
              'worktrees',
              'Worktrees',
              snapshot.worktrees.length,
              worktreesCleanable.length > 0 ? (
                <CleanupMark
                  part='worktree-cleanup-mark'
                  label={`Clean up ${worktreesCleanable.length}`}
                  onClick={() => void openCleanup('worktree-cleanup')}
                />
              ) : undefined,
            )}
            {!closed.worktrees &&
              snapshot.worktrees
                .filter((tree) => matches(worktreeName(snapshot.root, tree.path)) || matches(tree.branch ?? ''))
                .map((tree) => (
                  <WorktreeRow
                    key={tree.path}
                    tree={tree}
                    name={tree.main ? 'main folder' : worktreeName(snapshot.root, tree.path)}
                    selected={selection?.kind === 'worktree' && selection.path === tree.path}
                    onOpen={() => !tree.current && active !== null && void call('repo:openWorktree', active, tree.path)}
                  />
                ))}
          </>
        ) : null}
        {snapshot.stashes.length > 0 && filter !== 'merged' && (
          <>
            {section(
              'stashes',
              'Stashes',
              snapshot.stashes.length,
              <button
                className='act'
                onClick={(event) => {
                  event.stopPropagation();
                  askClearStashes();
                }}
              >
                Clear…
              </button>,
            )}
            {!closed.stashes &&
              snapshot.stashes
                .filter((stash) => matches(stash.message))
                .map((stash) => (
                  <div
                    key={stash.sha}
                    className={selection?.kind === 'stash' && selection.sha === stash.sha ? 'row sel' : 'row'}
                    onClick={() => select({ kind: 'stash', sha: stash.sha })}
                    {...tipAttrs(stash.message, { cut: true })}
                  >
                    <Archive size={13} />
                    <span className='name'>{stash.message}</span>
                    <span className='meta'>{ago(stash.date)}</span>
                  </div>
                ))}
          </>
        )}
      </div>
    </>
  );
}

/**
 * `tone`: the colour of the state it shows, always, so the icons tell the filters apart; the pressed ring
 * says which one is picked. It names IconButton's own variants, so `cn` replaces its colours rather than
 * stacking with them.
 */
const FILTERS: { value: Filter; label: string; icon: typeof List; tone: string }[] = [
  { value: 'all', label: 'All branches', icon: List, tone: 'aria-pressed:text-text' },
  {
    value: 'open',
    label: 'Open branches (not merged)',
    icon: GitBranch,
    tone: 'text-add not-disabled:not-aria-pressed:hover:text-add aria-pressed:text-add',
  },
  {
    value: 'merged',
    label: 'Merged, stacked and gone branches',
    icon: GitMerge,
    tone: 'text-breaks not-disabled:not-aria-pressed:hover:text-breaks aria-pressed:text-breaks',
  },
];

function FilterBar() {
  const filter = useStore((state) => state.filter);
  const query = useStore((state) => state.query);
  return (
    <div className='filter'>
      <TextField
        id='branch-filter'
        boxClassName='flex-1 pr-1'
        start={<Search size={13} />}
        end={!query && <Kbd size='sm' combo='⌘F' />}
        placeholder='Filter'
        value={query}
        onChange={(event) => update({ query: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            update({ query: '' });
            event.currentTarget.blur();
          }
        }}
      />
      {/* Segmented's track, with icon buttons that always wear the state they show */}
      <span
        className='inline-flex flex-none gap-[2px] rounded-full bg-surface-2 p-[2px]'
        role='group'
        aria-label='Show'
      >
        {FILTERS.map(({ value, label, icon: Icon, tone }) => (
          <IconButton
            key={value}
            data-filter={value}
            label={label}
            size='sm'
            tipSide='start'
            className={tone}
            aria-pressed={filter === value}
            onClick={() => update({ filter: value })}
          >
            <Icon size={14} />
          </IconButton>
        ))}
      </span>
    </div>
  );
}

function BranchRow({ branch, root, selected }: { branch: Branch; root: string; selected: boolean }) {
  const [over, setOver] = useState(false);
  // only when there's something to push or pull: an empty one would push the tags off the row's end
  const counts =
    branch.upstream && (branch.ahead > 0 || branch.behind > 0) ? (
      <span className='meta'>
        {branch.ahead > 0 && `↑${branch.ahead}`} {branch.behind > 0 && `↓${branch.behind}`}
      </span>
    ) : null;
  const dragProps = {
    draggable: true,
    onDragStart: (event: DragEvent) => {
      event.dataTransfer.setData(DRAG_TYPE, branch.name);
      event.dataTransfer.effectAllowed = 'move';
    },
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => {
      setOver(false);
      const from = event.dataTransfer.getData(DRAG_TYPE);
      if (from && from !== branch.name) void dropOn(from, branch.name);
    },
  };
  return (
    <div
      className={['row', selected && 'sel', branch.head && 'head', over && 'drop'].filter(Boolean).join(' ')}
      onClick={() => select({ kind: 'branch', name: branch.name })}
      onDoubleClick={() => !branch.head && void switchTo(branch.name)}
      onContextMenu={(event) => {
        event.preventDefault();
        void openBranchMenu(event.clientX, event.clientY, branch.name, false);
      }}
      data-branch={branch.name}
      {...dragProps}
    >
      {/* every branch the same icon, the checked-out one in the accent: its PR mark says how it stands */}
      <GitBranch size={13} className={branch.head ? 'text-accent' : undefined} />
      <span className='name' {...tipAttrs(branch.name, { cut: true })}>
        {branch.name}
      </span>
      {branch.worktree && (
        <span {...tipAttrs(`Checked out in ${worktreeName(root, branch.worktree)}`)}>
          <FolderGit2 size={12} className='muted' />
        </span>
      )}
      {branch.state === 'gone' && (
        <span
          className='gone'
          aria-label='Gone from origin'
          {...tipAttrs("origin deleted it, and it isn't merged into a Merged-into branch")}
        >
          <CloudOff size={13} />
        </span>
      )}
      {counts}
      {branch.pr && <PrMark pr={branch.pr} stacked={branch.state === 'stacked'} />}
    </div>
  );
}

/** A section header's way to its cleanup: a dot and a count, always shown while there's something to clean. */
function CleanupMark({ part, label, onClick }: { part: string; label: string; onClick: () => void }) {
  return (
    <button
      className='mark'
      data-part={part}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <i />
      {label}
    </button>
  );
}

/** A worktree on two lines: its folder's name, then its branch and commit; a dirty one says so. */
function WorktreeRow({
  tree,
  name,
  selected,
  onOpen,
}: {
  tree: Worktree;
  name: string;
  selected: boolean;
  onOpen: () => void;
}) {
  return (
    <div
      className={selected ? 'row tall sel' : 'row tall'}
      onClick={() => select({ kind: 'worktree', path: tree.path })}
      onDoubleClick={onOpen}
    >
      {tree.prunable ? (
        <span className='gone' aria-label='Folder gone' {...tipAttrs("Its folder is gone: only git's record is left")}>
          <FolderX size={13} />
        </span>
      ) : (
        <FolderGit2 size={13} />
      )}
      <span className='stack'>
        <span className='ellipsis'>
          {name}
          {tree.current && <span className='muted'> · this one</span>}
        </span>
        <span
          className='sub ellipsis'
          {...tipAttrs(`${tree.branch ?? 'detached'} · ${tree.sha.slice(0, 7)}`, { cut: true })}
        >
          {tree.branch ?? 'detached'} · {tree.sha.slice(0, 7)}
          {!tree.current && !tree.main && ` · ${ago(tree.date)}`}
        </span>
      </span>
      {!tree.prunable && !!tree.dirty && (
        <span className='meta dirty' {...tipAttrs(plural(tree.dirty, 'changed file'))}>
          ±{tree.dirty}
        </span>
      )}
      {tree.merged && !tree.main && (
        <span className='state merged wt-merged' {...tipAttrs('Its branch is merged')}>
          <GitMerge size={13} />
        </span>
      )}
    </div>
  );
}

const PR_ICONS = { open: GitPullRequest, draft: GitPullRequestDraft, merged: GitMerge, closed: GitPullRequestClosed };

/** What a PR mark stands for; stacked: merged, but into a branch outside Merged into (hence its fainter mark) */
function prTip(pr: Pr, stacked: boolean): string {
  if (stacked) return `PR ${pr.number} merged into ${pr.base}, which isn't in a Merged-into branch yet`;
  if (pr.state === 'merged') return `PR ${pr.number} merged into ${pr.base}`;
  if (pr.state === 'closed') return `PR ${pr.number} closed`;
  return `${pr.state === 'draft' ? 'Draft PR' : 'PR'} ${pr.number} into ${pr.base}`;
}

/** A PR's icon (its state) and number, no #: a link to it on GitHub, underlined under the pointer. */
export function PrMark({ pr, stacked }: { pr: Pr; stacked: boolean }) {
  const Icon = PR_ICONS[pr.state];
  const kind = stacked ? 'stacked' : pr.state;
  return (
    <span
      className={`pr ${kind}`}
      role='link'
      aria-label={`PR ${pr.number}, ${pr.state}`}
      {...tipAttrs(prTip(pr, stacked))}
      onClick={(event) => {
        event.stopPropagation();
        const tab = useStore.getState().app?.active;
        if (tab !== undefined) void call('repo:openPr', tab, pr.number);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Icon size={12} />
      <span>{pr.number}</span>
    </span>
  );
}
