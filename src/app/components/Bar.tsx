// The bar under the toolbar: the one place sprig asks, works and answers. One thing at a time, in
// this order: a question (it waits for you: a confirm, a new branch's name, a rename, the drop's
// choice, a pull that can't fast-forward), then a paused rebase, merge or cherry-pick, then the
// writes on their way, then the last result (with Undo while the session offers it). With none of
// those it isn't there: the last fetch and gh's state are in the toolbar. A paused operation keeps its
// row while a write or a result shows under it, so its buttons' answers aren't hidden.

import {
  ArrowRightLeft,
  CircleAlert,
  CircleCheck,
  GitBranchPlus,
  GitMerge,
  GitPullRequestArrow,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DropKind } from '../../shared/contract.ts';
import { isValidBranchName } from '../../shared/branchName.ts';
import { Button } from '../../ui/Button.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Kbd } from '../../ui/Kbd.tsx';
import { Spinner } from '../../ui/Spinner.tsx';
import { TextField } from '../../ui/TextField.tsx';
import { tipAttrs } from '../../ui/Tip.tsx';
import {
  askOperation,
  closeAsk,
  dismiss,
  openInEditor,
  operation,
  pullWith,
  runDrop,
  undo,
  write,
} from '../actions.ts';
import { call } from '../bridge.ts';
import { plural, short, worktreeName } from '../format.ts';
import { useFront, useStore, type Ask, type ConfirmAsk } from '../store.ts';

export function Bar() {
  const ask = useStore((state) => state.ask);
  const working = useStore((state) => state.working);
  const note = useStore((state) => state.note);
  const { snapshot } = useFront();
  const op = snapshot?.operation ?? null;
  useAskKeys(ask !== null);
  if (ask) {
    return (
      <div className='say' data-part='bar'>
        <Question key={askKey(ask)} ask={ask} />
      </div>
    );
  }
  const under = working.length ? <Working /> : note ? <Result /> : null;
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

/** Esc cancels the question and ⌘⏎ gives its main answer (the bar-go button, once it's on), unless a menu
 * is open (it closes first). New branch and Rename have no bar-go: their field keeps ⏎ and ⌘⏎. */
function useAskKeys(open: boolean) {
  useEffect(() => {
    if (!open) return;
    const down = (event: KeyboardEvent) => {
      if (document.querySelector('[popover]:popover-open')) return;
      if (event.key === 'Escape') closeAsk();
      else if (event.key === 'Enter' && event.metaKey && !event.shiftKey && !event.altKey) {
        const go = document.querySelector<HTMLButtonElement>('[data-part="bar-go"]:not(:disabled)');
        if (!go) return;
        event.preventDefault();
        go.click();
      }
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

/** Cancel comes first and takes the focus: Enter on a confirm never does the destructive thing (⌘⏎ does) */
function Cancel() {
  return (
    <Button size='xs' autoFocus onClick={closeAsk} data-part='bar-cancel'>
      Cancel <Kbd size='sm' combo='Esc' />
    </Button>
  );
}

function Confirm({ ask }: { ask: ConfirmAsk }) {
  const [tick, setTick] = useState(false);
  const [option, setOption] = useState(false);
  const { list, warning } = option && ask.withOption ? ask.withOption : ask;
  // with a withOption, the tick follows whichever list is shown: required only when that one loses something
  const needsTick = !!ask.tick && (!ask.withOption || list.length > 0);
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
        {needsTick && (
          <Checkbox checked={tick} onChange={setTick}>
            {ask.tick}
          </Checkbox>
        )}
        {ask.option && (
          <Checkbox checked={option} onChange={setOption}>
            {ask.option}
          </Checkbox>
        )}
        <Cancel />
        <Button
          size='xs'
          variant={ask.safe ? 'primary' : 'danger'}
          disabled={needsTick && !tick}
          onClick={go}
          data-part='bar-go'
        >
          {ask.go} <Kbd size='sm' combo='⌘⏎' />
        </Button>
      </div>
      {(warning || list.length > 0) && (
        <div className='say-more'>
          {warning && <p className='warn'>{warning}</p>}
          {list.length > 0 && (
            <ul className='list'>
              {list.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/** A branch name being typed: `taken` by another branch, `valid` when git allows it, it's free and it isn't `old` */
function useBranchName(old: string | null) {
  const { snapshot } = useFront();
  const [name, setName] = useState(old ?? '');
  const trimmed = name.trim();
  const taken = trimmed !== old && !!snapshot?.branches.some((branch) => branch.name === trimmed);
  const valid = isValidBranchName(trimmed) && !taken && trimmed !== old;
  return { name, setName, trimmed, taken, valid };
}

function NewBranch({ from, label }: { from: string; label: string }) {
  const { active } = useFront();
  const { name, setName, trimmed, taken, valid } = useBranchName(null);
  const [checkout, setCheckout] = useState(true);
  const create = () => {
    if (!valid || active === null) return;
    closeAsk();
    void write(active, `Creating ${trimmed}…`, () => call('repo:create', active, trimmed, from, checkout));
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
      <TextField
        autoFocus
        boxClassName='w-[300px] flex-none'
        invalid={!!name && !valid}
        placeholder='feat/something'
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          if (event.metaKey) setCheckout((now) => !now);
          else create();
        }}
        end={
          <Checkbox checked={checkout} onChange={setCheckout} shortcut='⌘⏎' className='text-xs'>
            switch to it
          </Checkbox>
        }
      />
      <span className='grow warn'>{name && taken ? 'Name taken' : name && !valid ? 'Not a valid name' : ''}</span>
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
  const { name, setName, trimmed, taken, valid } = useBranchName(old);
  const branch = snapshot?.branches.find((entry) => entry.name === old);
  const rename = () => {
    if (!valid || active === null) return;
    closeAsk();
    void write(active, `Renaming ${old} to ${trimmed}…`, () => call('repo:rename', active, old, trimmed));
  };
  return (
    <div className='say-row' data-part='rename'>
      <span className='ic'>
        <Pencil size={15} />
      </span>
      <span className='text'>
        Rename <b>{old}</b>
      </span>
      <TextField
        autoFocus
        boxClassName='w-[300px] flex-none'
        invalid={!!name && !valid && name !== old}
        value={name}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === 'Enter' && rename()}
      />
      <span className='grow muted text'>
        {taken ? <span className='warn'>Name taken</span> : branch?.upstream ? `${branch.upstream} keeps its name` : ''}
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

const DROP_WORDS: Record<DropKind, { button: string; detail: string }> = {
  rebase: { button: 'Rebase', detail: 'Replays its commits on top; stacked branches follow.' },
  merge: { button: 'Merge', detail: 'Always a merge commit.' },
  ff: { button: 'Fast-forward', detail: 'Moves the target up; no new commit.' },
};

function Drop({ ask }: { ask: Extract<Ask, { kind: 'drop' }> }) {
  const { preview } = ask;
  const { snapshot } = useFront();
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
          ? `${words.detail}${option.where ? ` Runs in ${snapshot ? worktreeName(snapshot.root, option.where) : option.where}.` : ''}`
          : option.why;
        return (
          // a disabled button gets no pointer events: its wrapper carries the reason
          <span key={option.kind} className='inline-flex' {...tipAttrs(tip ?? undefined, { side: 'end' })}>
            <Button
              size='xs'
              variant={option.kind === first ? 'primary' : 'default'}
              disabled={!option.possible}
              onClick={() => void runDrop(preview.a, preview.b, option.kind)}
              data-part={option.kind === first ? 'bar-go' : undefined}
            >
              {words.button}
              {option.kind === first && <Kbd size='sm' combo='⌘⏎' />}
            </Button>
          </span>
        );
      })}
    </div>
  );
}

function Diverged({ name }: { name: string }) {
  const { snapshot } = useFront();
  const branch = snapshot?.branches.find((entry) => entry.name === name);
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
            · {branch.ahead} ahead, {branch.behind} behind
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
        <Button size='xs' variant='primary' onClick={() => void pullWith(name, 'rebase')} data-part='bar-go'>
          Rebase on {upstream} <Kbd size='sm' combo='⌘⏎' />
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
        <Button size='xs' onClick={() => askOperation('skip', op.kind)}>
          Skip
        </Button>
      )}
      <Button size='xs' variant='danger' onClick={() => askOperation('abort', op.kind)}>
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
        <Spinner />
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
        <Button size='xs' variant='ghost' onClick={() => void undo(note.undo!.tab, note.undo!.id)} data-part='bar-undo'>
          Undo <Kbd size='sm' combo='⌘Z' />
        </Button>
      )}
      <IconButton label='Dismiss' tip={false} size='sm' onClick={() => dismiss(note.id)}>
        <X size={13} />
      </IconButton>
    </div>
  );
}
