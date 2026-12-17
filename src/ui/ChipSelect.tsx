// A list of names in one box: the chips, then the caret. Typing filters a list of suggestions under
// it (⏎ picks the highlighted one, or adds what's typed when nothing matches); ⌫ on an empty field
// removes the last chip, × removes one. react-select's multi mode, on the design system's tokens.

import { X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { cn } from './cn.ts';

interface ChipSelectProps {
  /** Its accessible name */
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  /** Suggestions as you type; any other name can still be added with ⏎ */
  options?: string[];
  /** A name that's always first and can't be removed, with a word after it ("default") */
  fixed?: { name: string; note: string };
  placeholder?: string;
  className?: string;
}

const CHIP =
  'inline-flex h-[22px] max-w-full items-center gap-1 rounded-sm border border-line bg-surface pr-1 pl-2 font-mono text-sm';

export function ChipSelect({ label, values, onChange, options = [], fixed, placeholder, className }: ChipSelectProps) {
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const typed = draft.trim();
  const taken = new Set([...values, ...(fixed ? [fixed.name] : [])]);
  const matches = options.filter((name) => !taken.has(name) && name.toLowerCase().includes(typed.toLowerCase()));
  // what's typed, offered as it is when it isn't a suggestion or already in
  const addTyped = typed && !taken.has(typed) && !matches.includes(typed);
  const items = [...matches.map((name) => ({ name, add: false })), ...(addTyped ? [{ name: typed, add: true }] : [])];
  const shown = open && items.length > 0;
  const active = Math.min(index, items.length - 1);

  const add = (name: string) => {
    if (name && !taken.has(name)) onChange([...values, name]);
    setDraft('');
    setIndex(0);
  };
  const remove = (name: string) => onChange(values.filter((value) => value !== name));

  return (
    <div className={cn('relative w-full max-w-[320px]', className)} data-part='chip-select'>
      <div
        className='flex min-h-control-sm w-full cursor-text flex-wrap items-center gap-1 rounded-sm border border-line-strong bg-bg px-1 py-[3px] focus-within:border-field-focus'
        onMouseDown={(event) => {
          if (event.target !== input.current) event.preventDefault();
          input.current?.focus();
          setOpen(true);
        }}
      >
        {fixed && (
          <span className={cn(CHIP, 'pr-2')}>
            {fixed.name}
            <span className='font-sans text-xs text-muted'>{fixed.note}</span>
          </span>
        )}
        {values.map((name) => (
          <span key={name} className={CHIP}>
            <span className='min-w-0 truncate'>{name}</span>
            <button
              type='button'
              className='inline-flex text-muted hover:text-text'
              aria-label={`Remove ${name}`}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={() => remove(name)}
            >
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          role='combobox'
          aria-label={label}
          aria-expanded={shown}
          aria-controls={listId}
          className='h-[22px] min-w-[80px] flex-1 border-0 bg-transparent px-1 text-sm outline-none'
          placeholder={values.length || fixed ? '' : placeholder}
          value={draft}
          spellCheck={false}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            setDraft(event.target.value);
            setIndex(0);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add(shown ? items[active]!.name : typed);
            } else if (event.key === 'Backspace' && !draft && values.length) {
              remove(values.at(-1)!);
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              if (items.length) setIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
            } else if (event.key === 'Escape' && shown) {
              // the list closes; the Escape goes no further (it would close Settings)
              event.stopPropagation();
              setOpen(false);
            }
          }}
        />
      </div>
      {shown && (
        <div
          id={listId}
          role='listbox'
          className='absolute top-[calc(100%+4px)] right-0 left-0 z-10 max-h-[220px] overflow-y-auto rounded-lg border border-line-strong bg-raised p-1 shadow-2'
          // a click in the list keeps the focus in the field
          onMouseDown={(event) => event.preventDefault()}
        >
          {items.map((item, itemIndex) => (
            <div
              key={(item.add ? '+' : '') + item.name}
              role='option'
              aria-selected={itemIndex === active}
              className={cn(
                'cursor-default truncate rounded-md px-2 py-1 text-sm',
                itemIndex === active && 'bg-hover-bg',
                item.add && 'text-muted',
              )}
              onMouseEnter={() => setIndex(itemIndex)}
              onClick={() => add(item.name)}
            >
              {item.add ? (
                <>
                  Add “<span className='text-text'>{item.name}</span>”
                </>
              ) : (
                <span className='font-mono'>{item.name}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
