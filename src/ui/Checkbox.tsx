import type { ReactNode } from 'react';
import clsx from 'clsx';
import { BOX, MARK } from './Choice.tsx';
import { tipAttrs } from './Tip.tsx';

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Its key, taught by a tooltip (New branch's ⌘⏎ flips "switch to it") */
  shortcut?: string;
  className?: string;
  children: ReactNode;
}

/**
 * A tick and its words, inline: an option beside a field or a button ("Also delete on origin").
 * A list of them, each a row with a hint, is Choice's.
 */
export function Checkbox({ checked, onChange, disabled, shortcut, className, children }: CheckboxProps) {
  return (
    <label
      data-part='checkbox'
      data-checked={checked || undefined}
      data-disabled={disabled || undefined}
      {...tipAttrs('', { shortcut, side: 'end' })}
      className={clsx(
        'group/choice relative inline-flex flex-none cursor-pointer items-center gap-2 text-sm text-muted hover:text-text has-[>input:focus-visible]:outline-2 has-[>input:focus-visible]:outline-offset-2 has-[>input:focus-visible]:outline-focus data-checked:text-text data-disabled:cursor-default data-disabled:opacity-55',
        className,
      )}
    >
      <input
        className='pointer-events-none absolute opacity-0'
        type='checkbox'
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={clsx(MARK, BOX)} />
      {children}
    </label>
  );
}
