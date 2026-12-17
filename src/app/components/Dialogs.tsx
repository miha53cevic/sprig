// The two cleanups, the only dialogs left: each is a list with a tick per row, too tall for the
// bar (Bar.tsx), where every other question is asked. Cancel is focused; the red button names the action.

import { useEffect, useState, type ReactNode } from 'react';
import type { CleanupPreview, WorktreeCandidate } from '../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { Choice } from '../../ui/Choice.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { Skeleton } from '../../ui/Skeleton.tsx';
import { closeDialog, write } from '../actions.ts';
import { call } from '../bridge.ts';
import { plural, worktreeName } from '../format.ts';
import { useFront, useStore, type Dialog } from '../store.ts';

export function Dialogs() {
  return (
    <>
      <BranchCleanup />
      <WorktreeCleanup />
    </>
  );
}

/** The keys ticked in a list, and a setter for one of them */
function useTicked() {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const tick = (key: string, on: boolean) =>
    setTicked((now) => {
      const next = new Set(now);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  return { ticked, setTicked, tick };
}

interface CleanupProps {
  part: Dialog['kind'];
  title: string;
  description: string;
  /** The red button's words, for how many are ticked */
  go: string;
  count: number;
  onGo: () => void;
  /** null: still looking */
  rows: ReactNode[] | null;
  skipped: string[];
  /** Under the list: a warning, an option */
  children?: ReactNode;
}

function Cleanup({ part, title, description, go, count, onGo, rows, skipped, children }: CleanupProps) {
  const open = useStore((state) => state.dialog?.kind === part);
  return (
    <Modal
      open={open}
      onClose={closeDialog}
      part={part}
      width='md'
      title={title}
      description={description}
      footer={
        <>
          <Button data-autofocus onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant='danger' disabled={!count} onClick={onGo}>
            {go}
          </Button>
        </>
      }
    >
      {!rows ? (
        <div className='flex flex-col gap-1' aria-label='Looking'>
          {['40%', '55%', '33%'].map((width) => (
            <div key={width} className='flex items-center gap-3 rounded-md border border-line px-3 py-3'>
              <Skeleton size='icon' />
              <div className='flex grow flex-col gap-2'>
                <Skeleton width={width} />
                <Skeleton width='60%' />
              </div>
            </div>
          ))}
        </div>
      ) : !rows.length ? (
        <p className='muted text-sm'>Nothing to clean up.</p>
      ) : (
        <div className='flex flex-col gap-1'>{rows}</div>
      )}
      {skipped.length > 0 && <p className='muted text-xs'>Not offered: {skipped.join(' · ')}</p>}
      {children}
      <div className='pb-2' />
    </Modal>
  );
}

function BranchCleanup() {
  const open = useStore((state) => state.dialog?.kind === 'branch-cleanup');
  const { active, snapshot } = useFront();
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const { ticked, setTicked, tick } = useTicked();
  const [remote, setRemote] = useState(false);
  useEffect(() => {
    if (!open || active === null) return setPreview(null);
    void call('repo:branchCleanup', active).then((result) => {
      setPreview(result);
      setTicked(new Set(result?.branches.filter((candidate) => candidate.ticked).map((candidate) => candidate.name)));
      setRemote(false);
    });
  }, [open]);
  const run = () => {
    if (active === null) return;
    closeDialog();
    void write(active, `Deleting ${plural(ticked.size, 'branch', 'branches')}…`, () =>
      call('repo:cleanBranches', active, [...ticked], remote),
    );
  };
  const anyOnOrigin = preview?.branches.some((candidate) => candidate.onOrigin && ticked.has(candidate.name));
  const losing =
    preview?.branches.filter((candidate) => ticked.has(candidate.name) && candidate.lost.length).length ?? 0;
  return (
    <Cleanup
      part='branch-cleanup'
      title='Clean up branches'
      description={`Merged into ${snapshot?.mergedInto.join(', ') || 'the default branch'}, stacked, or gone from origin. Protected branches are never offered. Undo brings them back for 30 s.`}
      go={`Delete ${plural(ticked.size, 'branch', 'branches')}`}
      count={ticked.size}
      onGo={run}
      skipped={preview?.skipped ?? []}
      rows={
        preview?.branches.map((candidate) => (
          <Choice
            key={candidate.name}
            type='checkbox'
            checked={ticked.has(candidate.name)}
            onChange={(on) => tick(candidate.name, on)}
            label={
              <>
                <span className='mono'>{candidate.name}</span>
                {candidate.pr !== null && <span className='muted font-normal'>PR #{candidate.pr}</span>}
              </>
            }
            hint={
              candidate.reason +
              (candidate.worktree
                ? ` · its worktree ${snapshot ? worktreeName(snapshot.root, candidate.worktree) : candidate.worktree} goes too`
                : '')
            }
            meta={
              candidate.lost.length > 0 ? (
                <span className='text-risk'>{plural(candidate.lost.length, 'commit')} only here</span>
              ) : undefined
            }
          />
        )) ?? null
      }
    >
      {losing > 0 && (
        <p className='warn'>
          {plural(losing, 'ticked branch has', 'ticked branches have')} commits on no other branch: they'd be lost.
        </p>
      )}
      {anyOnOrigin && (
        <Checkbox checked={remote} onChange={setRemote}>
          Also delete them on origin
        </Checkbox>
      )}
    </Cleanup>
  );
}

function WorktreeCleanup() {
  const open = useStore((state) => state.dialog?.kind === 'worktree-cleanup');
  const { active, snapshot } = useFront();
  const [list, setList] = useState<{ worktrees: WorktreeCandidate[]; skipped: string[] } | null>(null);
  const { ticked, setTicked, tick } = useTicked();
  const [branches, setBranches] = useState(false);
  useEffect(() => {
    if (!open || active === null) return setList(null);
    void call('repo:worktreeCleanup', active).then((result) => {
      setList(result);
      setTicked(new Set(result?.worktrees.filter((candidate) => candidate.ticked).map((candidate) => candidate.path)));
      setBranches(false);
    });
  }, [open]);
  const run = () => {
    if (active === null) return;
    closeDialog();
    void write(active, `Removing ${plural(ticked.size, 'worktree')}…`, () =>
      call('repo:cleanWorktrees', active, [...ticked], branches),
    );
  };
  return (
    <Cleanup
      part='worktree-cleanup'
      title='Clean up worktrees'
      description='Worktrees whose branch is merged, and records of folders that are gone. Only clean ones are offered: nothing uncommitted is lost.'
      go={`Remove ${plural(ticked.size, 'worktree')}`}
      count={ticked.size}
      onGo={run}
      skipped={list?.skipped ?? []}
      rows={
        list?.worktrees.map((candidate) => (
          <Choice
            key={candidate.path}
            type='checkbox'
            checked={ticked.has(candidate.path)}
            onChange={(on) => tick(candidate.path, on)}
            label={
              <>
                <span className='mono'>{snapshot ? worktreeName(snapshot.root, candidate.path) : candidate.path}</span>
                {candidate.branch && <span className='muted font-normal'>{candidate.branch}</span>}
              </>
            }
            hint={candidate.reason}
          />
        )) ?? null
      }
    >
      {list?.worktrees.some((candidate) => candidate.branch && ticked.has(candidate.path)) && (
        <Checkbox checked={branches} onChange={setBranches}>
          Also delete their merged branches
        </Checkbox>
      )}
    </Cleanup>
  );
}
