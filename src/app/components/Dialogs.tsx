// The two cleanups, the only dialogs left: each is a list with a tick per row, too tall for the
// bar (Bar.tsx), where every other question is asked. Cancel is focused; the red button names the action.

import { useEffect, useState } from 'react';
import type { CleanupPreview, WorktreeCandidate } from '../../shared/types.ts';
import { Button } from '../../ui/Button.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { closeDialog, write } from '../actions.ts';
import { call } from '../bridge.ts';
import { plural, worktreeName } from '../format.ts';
import { useFront, useStore } from '../store.ts';

export function Dialogs() {
  return (
    <>
      <BranchCleanup />
      <WorktreeCleanup />
    </>
  );
}

function BranchCleanup() {
  const dialog = useStore((state) => state.dialog);
  const { active, snapshot } = useFront();
  const open = dialog?.kind === 'branch-cleanup';
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [remote, setRemote] = useState(false);
  useEffect(() => {
    if (!open || active === null) return setPreview(null);
    void call('repo:branchCleanup', active).then((result) => {
      setPreview(result);
      setTicked(new Set(result?.branches.filter((candidate) => candidate.ticked).map((candidate) => candidate.name)));
      setRemote(false);
    });
  }, [open]);
  const run = async () => {
    if (active === null) return;
    closeDialog();
    await write(active, `Deleting ${plural(ticked.size, 'branch', 'branches')}…`, () =>
      call('repo:cleanBranches', active, [...ticked], remote),
    );
  };
  const anyOnOrigin = preview?.branches.some((candidate) => candidate.onOrigin && ticked.has(candidate.name));
  const losing =
    preview?.branches.filter((candidate) => ticked.has(candidate.name) && candidate.lost.length).length ?? 0;
  return (
    <Modal
      open={open}
      onClose={closeDialog}
      part='branch-cleanup'
      width='md'
      title='Clean up branches'
      description={`Merged into ${snapshot?.mergedInto.join(', ') || 'the default branch'}, stacked, or gone from origin. Protected branches are never offered. Undo brings them back for 30 s.`}
      footer={
        <>
          <Button data-autofocus onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant='danger' disabled={!ticked.size} onClick={() => void run()}>
            Delete {plural(ticked.size, 'branch', 'branches')}
          </Button>
        </>
      }
    >
      {!preview ? (
        <p className='muted text-sm'>Looking…</p>
      ) : !preview.branches.length ? (
        <p className='muted text-sm'>Nothing to clean up.</p>
      ) : (
        preview.branches.map((candidate) => (
          <label key={candidate.name} className='cand'>
            <input
              type='checkbox'
              checked={ticked.has(candidate.name)}
              onChange={(event) =>
                setTicked((now) => {
                  const next = new Set(now);
                  if (event.target.checked) next.add(candidate.name);
                  else next.delete(candidate.name);
                  return next;
                })
              }
            />
            <span className='grow'>
              <span className='mono'>{candidate.name}</span>
              {candidate.pr !== null && <span className='muted'> · PR #{candidate.pr}</span>}
              <small>
                {candidate.reason}
                {candidate.worktree &&
                  ` · its worktree ${snapshot ? worktreeName(snapshot.root, candidate.worktree) : candidate.worktree} goes too`}
              </small>
              {candidate.lost.length > 0 && (
                <small className='text-risk'>
                  {plural(candidate.lost.length, 'commit')} on no other branch would be lost
                </small>
              )}
            </span>
          </label>
        ))
      )}
      {preview && preview.skipped.length > 0 && (
        <p className='muted text-xs'>Not offered: {preview.skipped.join(' · ')}</p>
      )}
      {losing > 0 && (
        <p className='warn'>
          {plural(losing, 'ticked branch has', 'ticked branches have')} commits on no other branch.
        </p>
      )}
      {anyOnOrigin && (
        <label className='tick'>
          <input type='checkbox' checked={remote} onChange={(event) => setRemote(event.target.checked)} />
          Also delete them on origin
        </label>
      )}
      <div className='pb-2' />
    </Modal>
  );
}

function WorktreeCleanup() {
  const dialog = useStore((state) => state.dialog);
  const { active, snapshot } = useFront();
  const open = dialog?.kind === 'worktree-cleanup';
  const [list, setList] = useState<{ worktrees: WorktreeCandidate[]; skipped: string[] } | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [branches, setBranches] = useState(false);
  useEffect(() => {
    if (!open || active === null) return setList(null);
    void call('repo:worktreeCleanup', active).then((result) => {
      setList(result);
      setTicked(new Set(result?.worktrees.filter((candidate) => candidate.ticked).map((candidate) => candidate.path)));
      setBranches(false);
    });
  }, [open]);
  const run = async () => {
    if (active === null) return;
    closeDialog();
    await write(active, `Removing ${plural(ticked.size, 'worktree')}…`, () =>
      call('repo:cleanWorktrees', active, [...ticked], branches),
    );
  };
  return (
    <Modal
      open={open}
      onClose={closeDialog}
      part='worktree-cleanup'
      width='md'
      title='Clean up worktrees'
      description='Worktrees whose branch is merged, and records of folders that are gone. Only clean ones are offered: nothing uncommitted is lost.'
      footer={
        <>
          <Button data-autofocus onClick={closeDialog}>
            Cancel
          </Button>
          <Button variant='danger' disabled={!ticked.size} onClick={() => void run()}>
            Remove {plural(ticked.size, 'worktree')}
          </Button>
        </>
      }
    >
      {!list ? (
        <p className='muted text-sm'>Looking…</p>
      ) : !list.worktrees.length ? (
        <p className='muted text-sm'>Nothing to clean up.</p>
      ) : (
        list.worktrees.map((candidate) => (
          <label key={candidate.path} className='cand'>
            <input
              type='checkbox'
              checked={ticked.has(candidate.path)}
              onChange={(event) =>
                setTicked((now) => {
                  const next = new Set(now);
                  if (event.target.checked) next.add(candidate.path);
                  else next.delete(candidate.path);
                  return next;
                })
              }
            />
            <span className='grow'>
              <span className='mono'>{snapshot ? worktreeName(snapshot.root, candidate.path) : candidate.path}</span>
              {candidate.branch && <span className='muted'> · {candidate.branch}</span>}
              <small>{candidate.reason}</small>
            </span>
          </label>
        ))
      )}
      {list && list.skipped.length > 0 && <p className='muted text-xs'>Not offered: {list.skipped.join(' · ')}</p>}
      {list?.worktrees.some((candidate) => candidate.branch && ticked.has(candidate.path)) && (
        <label className='tick'>
          <input type='checkbox' checked={branches} onChange={(event) => setBranches(event.target.checked)} />
          Also delete their merged branches
        </label>
      )}
      <div className='pb-2' />
    </Modal>
  );
}
