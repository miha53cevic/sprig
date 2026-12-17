import type { ButtonHTMLAttributes } from 'react';
import { cn } from './cn.ts';
import { Spinner } from './Spinner.tsx';
import { tipAttrs } from './Tip.tsx';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** What it does: its accessible name, and its tooltip unless `tip` is false */
  label: string;
  /** false: the icon says it (✕, a trash can), so the tooltip shows only the key, or nothing without one */
  tip?: boolean;
  /** Its key, which the tooltip teaches */
  shortcut?: string;
  /** Which edge the tooltip lines up with: end (the default), start for a control on the left */
  tipSide?: 'start' | 'end';
  /** md: a control of its own · sm: inside another control (a tab's close, a field's clear) */
  size?: 'md' | 'sm';
  /** Its action is on its way: a spinner in place of the icon, and no second click until it's done */
  busy?: boolean;
}

/** A button that is only an icon: a tooltip says what it does (unless the icon does), and its key when it has one. */
export function IconButton({
  label,
  tip = true,
  shortcut,
  tipSide = 'end',
  size = 'md',
  busy = false,
  className,
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      data-part='icon-btn'
      {...tipAttrs(tip && label, { shortcut, side: tipSide })}
      {...props}
      data-size={size}
      disabled={props.disabled || busy}
      aria-busy={busy || undefined}
      className={cn(
        'relative inline-grid size-control flex-none place-items-center rounded-full text-muted motion-press aria-busy:opacity-100 not-disabled:not-aria-pressed:hover:bg-hover-bg not-disabled:not-aria-pressed:hover:text-text aria-pressed:bg-selected-bg aria-pressed:text-accent aria-pressed:shadow-[inset_0_0_0_1px_var(--selected-ring)]',
        size === 'sm' && 'size-control-xs',
        className,
      )}
      aria-label={label}
    >
      {busy ? <Spinner /> : children}
    </button>
  );
}
