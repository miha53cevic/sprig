// The left pane: a filter (search, and icon toggles for all / open / merged), the local branches
// with their state and PR marks, origin's branches no local one tracks, the worktrees and the
// stashes. A branch row is dragged onto another (only here, not in the graph) to rebase, merge or
// fast-forward; double-click switches to it; right-click opens its menu.

import {
  Archive,
  ChevronRight,
  Cloud,
  FolderGit2,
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
import { Skeleton } from '../../ui/Skeleton.tsx';
import { TextField } from '../../ui/TextField.tsx';
import { tipAttrs } from '../../ui/Tip.tsx';
import { askClearStashes, dropOn, openBranchMenu, select, switchTo } from '../actions.ts';
import { call } from '../bridge.ts';
import { ago, plural, worktreeName } from '../format.ts';
import { update, useFront, useStore, type Filter } from '../store.ts';

const DRAG_TYPE = 'application/x-sprig-branch';

/** Widths for the skeleton's names: ragged, as branch names are */
const NAME_WIDTHS = ['46%', '64%', '38%', '58%', '50%'];

/** The sidebar before the repository's first snapshot: the filter, and a section of branch rows. */
export function SidebarSkeleton() {
  return (
    <div aria-label='Reading the branches'>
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
    </div>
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
      !branch.remote &&
      matches(branch.name) &&
      (filter === 'all' || (filter === 'open' ? branch.state === 'open' : branch.state !== 'open')),
  );
  const remotes =
    filter === 'merged' ? [] : snapshot.remotes.filter((remote) => remote.notLocal && matches(remote.name));
  const cleanable = snapshot.branches.filter(
    (branch) => !branch.remote && !branch.protected && !branch.head && branch.state !== 'open',
  );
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
              label={cleanupLabel(cleanable.length)}
              onClick={() => update({ dialog: { kind: 'branch-cleanup' } })}
            />
          ) : undefined,
        )}
        {!closed.local &&
          local.map((branch) => (
            <BranchRow
              key={branch.name}
              branch={branch}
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
                  label={cleanupLabel(worktreesCleanable.length)}
                  onClick={() => update({ dialog: { kind: 'worktree-cleanup' } })}
                />
              ) : undefined,
            )}
            {!closed.worktrees &&
              snapshot.worktrees
                .filter((tree) => matches(tree.path) || matches(tree.branch ?? ''))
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

/** `pressed`: the colour of the state it shows, once picked (All keeps the accent) */
const FILTERS: { value: Filter; label: string; icon: typeof List; pressed?: string }[] = [
  { value: 'all', label: 'All branches', icon: List },
  { value: 'open', label: 'Open branches (not merged)', icon: GitBranch, pressed: 'aria-pressed:text-add' },
  { value: 'merged', label: 'Merged, stacked and gone branches', icon: GitMerge, pressed: 'aria-pressed:text-breaks' },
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
      {/* Segmented's track, with icon buttons that wear the state they show once pressed */}
      <span
        className='inline-flex flex-none gap-[2px] rounded-full bg-surface-2 p-[2px]'
        role='group'
        aria-label='Show'
      >
        {FILTERS.map(({ value, label, icon: Icon, pressed }) => (
          <IconButton
            key={value}
            data-filter={value}
            label={label}
            size='sm'
            className={pressed}
            aria-pressed={filter === value}
            {...tipAttrs(label)}
            onClick={() => update({ filter: value })}
          >
            <Icon size={14} />
          </IconButton>
        ))}
      </span>
    </div>
  );
}

function BranchRow({ branch, selected }: { branch: Branch; selected: boolean }) {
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
      className={['row', selected && 'sel', branch.head && 'head', over && 'drop', branch.state !== 'open' && 'faded']
        .filter(Boolean)
        .join(' ')}
      onClick={() => select({ kind: 'branch', name: branch.name })}
      onDoubleClick={() => !branch.head && void switchTo(branch.name)}
      onContextMenu={(event) => {
        event.preventDefault();
        void openBranchMenu(event.clientX, event.clientY, branch.name, false);
      }}
      data-branch={branch.name}
      {...dragProps}
    >
      <StateIcon branch={branch} />
      <span className='name' {...tipAttrs(branch.name, { cut: true })}>
        {branch.name}
      </span>
      {branch.worktree && (
        <span {...tipAttrs(`Checked out in ${branch.worktree}`)}>
          <FolderGit2 size={12} className='muted' />
        </span>
      )}
      {branch.state === 'gone' && (
        <span className='tag gone' {...tipAttrs("origin deleted it, and it isn't merged into a Merged-into branch")}>
          gone?
        </span>
      )}
      {counts}
      {branch.pr && <PrMark pr={branch.pr} stacked={branch.state === 'stacked'} />}
    </div>
  );
}

/**
 * A branch's state, in its icon: the merge icon for merged (and, fainter, stacked), the branch icon
 * otherwise. Gone keeps its tag: it's a question, not a state.
 */
function StateIcon({ branch }: { branch: Branch }) {
  if (branch.state === 'merged' || branch.state === 'stacked') {
    const tip =
      branch.state === 'merged'
        ? 'Merged: its commits are in a Merged-into branch'
        : `Stacked: merged into ${branch.stackedInto ?? 'another branch'}, not into a Merged-into branch`;
    return (
      <span className={`state ${branch.state}`} {...tipAttrs(tip)}>
        <GitMerge size={13} />
      </span>
    );
  }
  return <GitBranch size={13} className={branch.head ? 'text-accent' : undefined} />;
}

/** The same in both sections whatever the mix of merged and gone: the dialog says why each one can go. */
const cleanupLabel = (count: number) => `Clean up ${count}`;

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
      <FolderGit2 size={13} />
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
      {tree.prunable ? (
        <span className='tag gone' {...tipAttrs("Its folder is gone: only git's record is left")}>
          gone
        </span>
      ) : tree.dirty ? (
        <span className='tag gone' {...tipAttrs(plural(tree.dirty, 'changed file'))}>
          dirty
        </span>
      ) : null}
      {tree.merged && !tree.main && (
        <span className='state merged wt-merged' {...tipAttrs('Its branch is merged')}>
          <GitMerge size={13} />
        </span>
      )}
    </div>
  );
}

const PR_ICONS = { open: GitPullRequest, draft: GitPullRequestDraft, merged: GitMerge, closed: GitPullRequestClosed };

/** A PR's icon (its state) and number, no #: a link to it on GitHub, underlined under the pointer. */
export function PrMark({ pr, stacked }: { pr: Pr; stacked: boolean }) {
  const Icon = PR_ICONS[pr.state];
  const kind = stacked ? 'stacked' : pr.state;
  return (
    <span
      className={`pr ${kind}`}
      role='link'
      aria-label={`PR ${pr.number}, ${pr.state}`}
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
