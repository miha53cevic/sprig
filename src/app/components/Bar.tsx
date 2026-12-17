// The bar under the toolbar: the one place sprig asks, works and answers. One thing at a time, in
// this order: a question (it waits for you: a confirm, a new branch's name, a rename, the drop's
// choice, a pull that can't fast-forward), then a paused rebase, merge or cherry-pick, then the
// writes on their way, then the last result (with Undo while the session offers it), then, idle,
// the old status bar's line: the last fetch, gh, git. A paused operation keeps its row while a
// write or a result shows under it, so its buttons' answers aren't hidden.

import {
  ArrowRightLeft,
  Check,
  CircleAlert,
  CircleCheck,
  GitBranchPlus,
  GitMerge,
  GitPullRequestArrow,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DropKind } from '../../shared/contract.ts';
import { isValidBranchName } from '../../shared/branchName.ts';
import { Button } from '../../ui/Button.tsx';
import { Kbd } from '../../ui/Kbd.tsx';
import { tipAttrs } from '../../ui/Tip.tsx';
import { closeAsk, dismiss, openInEditor, operation, pullWith, runDrop, undo, write } from '../actions.ts';
import { call } from '../bridge.ts';
import { plural, short } from '../format.ts';
import { useFront, useStore, type Ask, type ConfirmAsk } from '../store.ts';
import { FetchState } from './Toolbar.tsx';

/** `idle`: show the status line when there's nothing else (the repository's screen) */
export function Bar({ idle }: { idle: boolean }) {
  const ask = useStore((state) => state.ask);
  const working = useStore((state) => state.working);
  const note = useStore((state) => state.note);
  const { snapshot } = useFront();
  const op = snapshot?.operation ?? null;
  useEscape(ask !== null);
  if (ask) {
    return (
      <div className='say' data-part='bar'>
        <Question key={askKey(ask)} ask={ask} />
      </div>
    );
  }
  const under = working.length ? <Working /> : note ? <Result /> : !op && idle ? <Idle /> : null;
  if (!op && !under) return null;
  return (
    <div className='say' data-part='bar' aria-live='polite'>
      {op && <Paused />}
      {under}
    </div>
  );
}

/** A new question gets fresh fields and focus */
const askKey = (ask: Ask) =>
  ask.kind === 'confirm'
    ? 'confirm:' + ask.title
    : ask.kind === 'drop'
      ? `drop:${ask.preview.a}:${ask.preview.b}`
      : ask.kind === 'new-branch'
        ? 'new:' + ask.from
        : `${ask.kind}:${ask.name}`;

/** Esc cancels the question, unless a menu is open (it closes first) */
function useEscape(open: boolean) {
  useEffect(() => {
    if (!open) return;
    const down = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('.ctx')) closeAsk();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [open]);
}

function Question({ ask }: { ask: Ask }) {
  switch (ask.kind) {
    case 'confirm':
      return <Confirm ask={ask} />;
    case 'new-branch':
      return <NewBranch from={ask.from} label={ask.label} />;
    case 'rename':
      return <Rename name={ask.name} />;
    case 'drop':
      return <Drop ask={ask} />;
    case 'diverged':
      return <Diverged name={ask.name} />;
  }
}

/** Cancel comes first and takes the focus: Enter on a confirm never does the destructive thing */
function Cancel() {
  return (
    <Button size='xs' autoFocus onClick={closeAsk} data-part='bar-cancel'>
      Cancel
    </Button>
  );
}

function Confirm({ ask }: { ask: ConfirmAsk }) {
  const [tick, setTick] = useState(false);
  const [option, setOption] = useState(false);
  const go = () => {
    closeAsk();
    void ask.run(option);
  };
  return (
    <>
      <div
        className={ask.safe ? 'say-row' : 'say-row tone'}
        style={{ '--tone': 'var(--danger)' } as React.CSSProperties}
      >
        <span className='ic'>{ask.safe ? <ArrowRightLeft size={15} /> : <Trash2 size={15} />}</span>
        <span className='grow text'>
          <b>{ask.title}</b> <span className='muted'>{ask.body}</span>
        </span>
        {ask.tick && (
          <label className='tick'>
            <input type='checkbox' checked={tick} onChange={(event) => setTick(event.target.checked)} />
            {ask.tick}
          </label>
        )}
        {ask.option && (
          <label className='tick'>
            <input type='checkbox' checked={option} onChange={(event) => setOption(event.target.checked)} />
            {ask.option}
          </label>
        )}
        <Cancel />
        <Button
          size='xs'
          variant={ask.safe ? 'primary' : 'danger'}
          disabled={!!ask.tick && !tick}
          onClick={go}
          data-part='bar-go'
        >
          {ask.go}
        </Button>
      </div>
      {(ask.warning || ask.list.length > 0) && (
        <div className='say-more'>
          {ask.warning && <p className='warn'>{ask.warning}</p>}
          {ask.list.length > 0 && (
            <ul className='list'>
              {ask.list.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

function NewBranch({ from, label }: { from: string; label: string }) {
  const { active, snapshot } = useFront();
  const [name, setName] = useState('');
  const [checkout, setCheckout] = useState(true);
  const taken = !!snapshot?.branches.some((branch) => !branch.remote && branch.name === name.trim());
  const valid = isValidBranchName(name.trim()) && !taken;
  const create = () => {
    if (!valid || active === null) return;
    closeAsk();
    const branch = name.trim();
    void write(active, `Creating ${branch}…`, () => call('repo:create', active, branch, from, checkout));
  };
  return (
    <div className='say-row' data-part='new-branch'>
      <span className='ic'>
        <GitBranchPlus size={15} />
      </span>
      <span className='text'>
        New branch from <b>{label}</b>
      </span>
      {/* one field: the name, and at its right end whether to switch to it (⌘⏎ flips it) */}
      <div className={name && !valid ? 'namefield bad' : 'namefield'}>
        <input
          autoFocus
          placeholder='feat/something'
          spellCheck={false}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            if (event.metaKey) setCheckout((now) => !now);
            else create();
          }}
        />
        <label className='tick' {...tipAttrs('', { shortcut: '⌘⏎', side: 'end' })}>
          <input type='checkbox' checked={checkout} onChange={(event) => setCheckout(event.target.checked)} />
          switch to it
        </label>
      </div>
      <span className='grow warn'>
        {name && taken
          ? "There's a branch with that name already."
          : name && !valid
            ? "git doesn't allow that name."
            : ''}
      </span>
      <Button size='xs' onClick={closeAsk}>
        Cancel
      </Button>
      <Button size='xs' variant='primary' disabled={!valid} onClick={create}>
        {checkout ? 'Create and switch' : 'Create'}
      </Button>
    </div>
  );
}

function Rename({ name: old }: { name: string }) {
  const { active, snapshot } = useFront();
  const [name, setName] = useState(old);
  const branch = snapshot?.branches.find((entry) => !entry.remote && entry.name === old);
  const taken = !!snapshot?.branches.some((entry) => !entry.remote && entry.name === name.trim() && entry.name !== old);
  const valid = isValidBranchName(name.trim()) && !taken && name.trim() !== old;
  const rename = () => {
    if (!valid || active === null) return;
    closeAsk();
    const next = name.trim();
    void write(active, `Renaming ${old} to ${next}…`, () => call('repo:rename', active, old, next));
  };
  return (
    <div className='say-row' data-part='rename'>
      <span className='ic'>
        <Pencil size={15} />
      </span>
      <span className='text'>
        Rename <b>{old}</b>
      </span>
      <input
        autoFocus
        className={name && !valid && name !== old ? 'field bad' : 'field'}
        spellCheck={false}
        value={name}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && rename()}
      />
      <span className='grow muted text'>
        {taken ? (
          <span className='warn'>There's a branch with that name already.</span>
        ) : branch?.upstream ? (
          `Only the local branch: ${branch.upstream} keeps its name.`
        ) : (
          ''
        )}
      </span>
      <Button size='xs' onClick={closeAsk}>
        Cancel
      </Button>
      <Button size='xs' variant='primary' disabled={!valid} onClick={rename}>
        Rename
      </Button>
    </div>
  );
}

const DROP_WORDS: Record<DropKind, { button: string; detail: string; command: (a: string, b: string) => string }> = {
  rebase: {
    button: 'Rebase',
    detail: 'Replays its commits on top. Branches stacked on it move too (--update-refs).',
    command: (a, b) => `git rebase --update-refs ${b} ${a}`,
  },
  merge: {
    button: 'Merge',
    detail: 'A merge commit on the target, even when it could fast-forward.',
    command: (a, b) => `git merge --no-ff ${a}  (on ${b})`,
  },
  ff: {
    button: 'Fast-forward',
    detail: 'Moves the target up to it: no new commits.',
    command: (a, b) => `git merge --ff-only ${a}  (on ${b})`,
  },
};

function Drop({ ask }: { ask: Extract<Ask, { kind: 'drop' }> }) {
  const { preview } = ask;
  const first = preview.options.find((option) => option.possible)?.kind;
  return (
    <div className='say-row' data-part='drop'>
      <span className='ic'>
        <GitMerge size={15} />
      </span>
      <span className='grow text'>
        <b>{preview.a}</b> on <b>{preview.b}</b>{' '}
        <span className='muted'>
          · {plural(preview.aheadA, 'commit')} ahead, {preview.behindA} behind
        </span>
      </span>
      <Cancel />
      {preview.options.map((option) => {
        const words = DROP_WORDS[option.kind];
        const tip = option.possible
          ? `${words.detail}${option.where ? ` Runs in ${option.where}.` : ''} ${words.command(preview.a, preview.b)}`
          : option.why;
        return (
          // a disabled button gets no pointer events: its wrapper carries the reason
          <span key={option.kind} className='inline-flex' {...tipAttrs(tip ?? undefined, { side: 'end' })}>
            <Button
              size='xs'
              variant={option.kind === first ? 'primary' : 'default'}
              disabled={!option.possible}
              onClick={() => void runDrop(preview.a, preview.b, option.kind)}
            >
              {words.button}
            </Button>
          </span>
        );
      })}
    </div>
  );
}

function Diverged({ name }: { name: string }) {
  const { snapshot } = useFront();
  const branch = snapshot?.branches.find((entry) => !entry.remote && entry.name === name);
  const upstream = branch?.upstream ?? 'origin';
  return (
    <div className='say-row' data-part='diverged'>
      <span className='ic'>
        <GitPullRequestArrow size={15} />
      </span>
      <span className='grow text'>
        <b>{name}</b> and <b>{upstream}</b> have both moved{' '}
        {branch && (
          <span className='muted'>
            · {plural(branch.ahead, 'commit')} here, {plural(branch.behind, 'commit')} on origin
          </span>
        )}
      </span>
      <Cancel />
      <span className='inline-flex' {...tipAttrs('Keeps both lines, with a merge commit', { side: 'end' })}>
        <Button size='xs' onClick={() => void pullWith(name, 'merge')}>
          Merge
        </Button>
      </span>
      <span
        className='inline-flex'
        {...tipAttrs(`Puts your commits on top of origin's (${short(branch?.sha ?? '')} moves)`, { side: 'end' })}
      >
        <Button size='xs' variant='primary' onClick={() => void pullWith(name, 'rebase')}>
          Rebase on {upstream}
        </Button>
      </span>
    </div>
  );
}

function Paused() {
  const { snapshot } = useFront();
  const op = snapshot?.operation;
  if (!op) return null;
  const word = op.kind === 'cherry-pick' ? 'Cherry-pick' : op.kind[0]!.toUpperCase() + op.kind.slice(1);
  const conflicts = op.conflicts.length;
  return (
    <div
      className='say-row tone'
      role='alert'
      data-part='banner'
      style={{ '--tone': 'var(--risk)' } as React.CSSProperties}
    >
      <span className='ic'>
        <CircleAlert size={15} />
      </span>
      <span className='grow text ellipsis'>
        <b>{word} paused</b>
        {op.label && <> · {op.label}</>}
        {op.step !== null && op.total !== null && (
          <span className='muted'>
            {' '}
            · step {op.step} of {op.total}
          </span>
        )}
        {conflicts > 0 ? (
          <span> · {plural(conflicts, 'file has', 'files have')} conflicts</span>
        ) : (
          <span className='muted'> · conflicts resolved: continue</span>
        )}
      </span>
      <Button size='xs' onClick={() => void openInEditor(null, op.conflicts[0] ?? null)}>
        Open in editor
      </Button>
      <span className='inline-flex' {...tipAttrs(conflicts ? 'Resolve and stage the conflicts first' : undefined)}>
        <Button size='xs' variant='primary' disabled={conflicts > 0} onClick={() => void operation('continue')}>
          Continue
        </Button>
      </span>
      {op.kind === 'rebase' && (
        <Button size='xs' onClick={() => void operation('skip')}>
          Skip
        </Button>
      )}
      <Button size='xs' variant='danger' onClick={() => void operation('abort')}>
        Abort
      </Button>
    </div>
  );
}

function Working() {
  const working = useStore((state) => state.working);
  const first = working[0];
  if (!first) return null;
  return (
    <div className='say-row' data-part='working'>
      <span className='ic accent'>
        <RefreshCw size={14} className='spin' />
      </span>
      <span className='grow text ellipsis'>{first.label}</span>
      {working.length > 1 && <span className='muted text-xs'>then {plural(working.length - 1, 'more')}</span>}
    </div>
  );
}

function Result() {
  const note = useStore((state) => state.note);
  if (!note) return null;
  return (
    <div
      className={note.error ? 'say-row tone' : 'say-row'}
      data-part={note.error ? 'bar-error' : 'bar-result'}
      style={{ '--tone': 'var(--del)' } as React.CSSProperties}
    >
      <span className={note.error ? 'ic' : 'ic add'}>
        {note.error ? <CircleAlert size={15} /> : <CircleCheck size={15} />}
      </span>
      <span className='grow text msg'>{note.message}</span>
      {note.undo && (
        <button className='link' onClick={() => void undo(note.undo!.tab, note.undo!.id)} data-part='bar-undo'>
          Undo <Kbd combo='⌘Z' />
        </button>
      )}
      <button className='muted x' aria-label='Dismiss' onClick={() => dismiss(note.id)}>
        <X size={13} />
      </button>
    </div>
  );
}

/** Nothing going on: the last fetch, gh and git, as the status bar had them */
function Idle() {
  const { snapshot } = useFront();
  const app = useStore((state) => state.app);
  if (!snapshot || !app) return null;
  const ok = snapshot.gh === 'ok';
  const why =
    snapshot.gh === 'ok'
      ? `gh signed in as ${app.gh.login ?? 'you'}`
      : snapshot.gh === 'off'
        ? 'Turned off in Settings'
        : snapshot.gh === 'not-github'
          ? 'Not a GitHub repository'
          : snapshot.gh === 'logged-out'
            ? "gh isn't signed in: run gh auth login"
            : "gh isn't installed: brew install gh";
  return (
    <div className='say-row idle' data-part='status'>
      <FetchState />
      <span className='grow' />
      <span className='gh' data-part='gh-state' aria-label={why} {...tipAttrs(why, { side: 'end' })}>
        gh{ok ? <Check size={12} className='text-add' /> : <X size={12} className='faint' />}
      </span>
      <span>git {app.git.version ?? '?'}</span>
    </div>
  );
}
