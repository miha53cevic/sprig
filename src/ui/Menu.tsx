// A menu that pops over the page. The browser's popover keeps its open state, closes it on
// Esc or a click outside, and puts it above everything, as <dialog> does for the dialogs.

import { useId, useRef, type ReactNode, type Ref } from 'react';
import { cn } from './cn.ts';
import { IconButton } from './IconButton.tsx';
import { Kbd } from './Kbd.tsx';
import { SwitchTrack } from './Switch.tsx';
import { tipAttrs } from './Tip.tsx';
import { cssPx } from './zoom.ts';

// it grows from its button's corner, and goes quicker than it came
const MENU =
  'fixed inset-auto m-0 max-h-[calc(var(--screen-h)-80px)] w-[300px] origin-top-right overflow-y-auto rounded-lg border border-line-strong bg-raised p-2 text-md text-text opacity-0 shadow-2 [scale:0.96] [transition:opacity_var(--motion-exit),scale_var(--motion-exit),translate_var(--motion-exit),display_var(--motion-exit)_allow-discrete,overlay_var(--motion-exit)_allow-discrete] [translate:0_-4px] [&:popover-open]:opacity-100 [&:popover-open]:[scale:1] [&:popover-open]:[transition:opacity_var(--motion-enter),scale_var(--motion-enter),translate_var(--motion-enter),display_var(--motion-enter)_allow-discrete,overlay_var(--motion-enter)_allow-discrete] [&:popover-open]:[translate:0_0] starting:[&:popover-open]:opacity-0 starting:[&:popover-open]:[scale:0.96] starting:[&:popover-open]:[translate:0_-4px]';
const ITEM =
  'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left not-disabled:hover:bg-hover-bg focus-visible:bg-hover-bg focus-visible:-outline-offset-2 [&_kbd]:text-muted';
const DANGER =
  'text-danger not-disabled:hover:bg-[color-mix(in_oklab,var(--danger)_var(--tint),transparent)] focus-visible:bg-[color-mix(in_oklab,var(--danger)_var(--tint),transparent)]';

interface MenuProps {
  /** The trigger's id */
  id?: string;
  /** The trigger's tooltip and accessible name */
  label: string;
  /** What the trigger shows */
  trigger: ReactNode;
  triggerClass?: string;
  className?: string;
  /** Which of its button's edges the menu lines up with: end (the default, for buttons on the right), start for one on the left */
  align?: 'start' | 'end';
  children: ReactNode;
}

export function Menu({ id, label, trigger, triggerClass, className, align = 'end', children }: MenuProps) {
  const popoverId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <IconButton
        id={id}
        label={label}
        className={triggerClass}
        popoverTarget={popoverId}
        onClick={(event) => placeUnder(menuRef.current, event.currentTarget, align)}
      >
        {trigger}
      </IconButton>
      <MenuPanel panelRef={menuRef} id={popoverId} className={className}>
        {children}
      </MenuPanel>
    </>
  );
}

interface MenuPanelProps {
  id?: string;
  className?: string;
  panelRef?: Ref<HTMLDivElement>;
  /** It opened or closed, by whatever means (a pick, Esc, a click outside) */
  onToggle?: (open: boolean) => void;
  children: ReactNode;
}

/**
 * The menu itself, without a button: `Menu` opens it under its own, and a page whose button is
 * somewhere else opens it with `showPopover()` and places it.
 */
export function MenuPanel({ id, className, panelRef, onToggle, children }: MenuPanelProps) {
  return (
    <div
      ref={panelRef}
      id={id}
      popover='auto'
      role='menu'
      data-part='menu'
      className={cn(MENU, className)}
      onToggle={onToggle && ((event) => onToggle(event.newState === 'open'))}
    >
      {children}
    </div>
  );
}

/**
 * The menu opens under its trigger, lined up with its right edge (or its left, `start`), and is kept
 * 8px inside the window either way once it's open and has a size.
 */
export function placeUnder(menu: HTMLElement | null, trigger: HTMLElement, align: 'start' | 'end') {
  if (!menu) return;
  const rect = trigger.getBoundingClientRect();
  menu.style.top = cssPx(rect.bottom) + 6 + 'px';
  if (align === 'start') {
    menu.style.right = 'auto';
    menu.style.left = Math.max(8, cssPx(rect.left)) + 'px';
  } else {
    menu.style.left = 'auto';
    menu.style.right = Math.max(8, cssPx(window.innerWidth - rect.right)) + 'px';
  }
  // the popover opens after this click: measured then
  requestAnimationFrame(() => {
    const box = menu.getBoundingClientRect();
    if (!box.width) return;
    if (box.left < 8 || box.right > window.innerWidth - 8) {
      const most = cssPx(window.innerWidth - box.width) - 8;
      menu.style.right = 'auto';
      menu.style.left = Math.max(8, Math.min(cssPx(box.left), most)) + 'px';
    }
  });
}

function closeMenu(item: HTMLElement) {
  item.closest<HTMLElement>('[popover]')?.hidePopover?.();
}

interface MenuItemProps {
  id?: string;
  icon?: ReactNode;
  shortcut?: string;
  /** Quiet words at its right end, where a key would be: a count, "double-click" */
  hint?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}

/** An action: the menu closes once it runs. */
export function MenuItem({ id, icon, shortcut, hint, danger, disabled, onSelect, children }: MenuItemProps) {
  return (
    <button
      id={id}
      role='menuitem'
      className={cn(ITEM, danger && DANGER)}
      disabled={disabled}
      onClick={(event) => {
        closeMenu(event.currentTarget);
        onSelect();
      }}
    >
      {icon}
      <span className='min-w-0 flex-1'>{children}</span>
      {hint !== undefined && <span className='text-xs whitespace-nowrap text-faint'>{hint}</span>}
      {shortcut && <Kbd combo={shortcut} />}
    </button>
  );
}

/**
 * Whether a pointer button is down now. macOS fires contextmenu on the press, not the release, and the
 * menu is opened from an effect, a frame or so later: by then a quick tap may already be over, so the
 * press is followed from here rather than from the event.
 */
let held = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (held = true), true);
  window.addEventListener('pointerup', () => (held = false), true);
  window.addEventListener('pointercancel', () => (held = false), true);
  window.addEventListener('blur', () => (held = false));
}

/**
 * Opens a menu panel at a point (a right-click's), kept 8px inside the window once it has a size.
 * `onCancel`: the press that opened it was cancelled, so it never opened.
 */
export function openAt(menu: HTMLElement | null, x: number, y: number, onCancel?: () => void) {
  if (!menu) return;
  const show = () => {
    menu.style.right = 'auto';
    menu.style.left = cssPx(x) + 'px';
    menu.style.top = cssPx(y) + 'px';
    if (!menu.matches(':popover-open')) menu.showPopover?.();
    const box = menu.getBoundingClientRect();
    if (box.right > window.innerWidth - 8)
      menu.style.left = Math.max(8, cssPx(window.innerWidth - box.width - 8)) + 'px';
    if (box.bottom > window.innerHeight - 8)
      menu.style.top = Math.max(8, cssPx(window.innerHeight - box.height - 8)) + 'px';
  };
  if (!held) return show();
  // opened while the button is down, the popover's light dismiss would close it on the release
  const settle = (event: Event) => {
    window.removeEventListener('pointerup', settle, true);
    window.removeEventListener('pointercancel', settle, true);
    if (event.type === 'pointerup') setTimeout(show);
    else onCancel?.();
  };
  window.addEventListener('pointerup', settle, true);
  window.addEventListener('pointercancel', settle, true);
}

interface MenuSwitchProps {
  id?: string;
  shortcut?: string;
  tip?: string;
  /** Can't be changed now: another setting decides it */
  disabled?: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}

/** A setting turned on or off: the menu stays open, so several can change in a row. */
export function MenuSwitch({ id, shortcut, tip, disabled, checked, onChange, children }: MenuSwitchProps) {
  return (
    <button
      id={id}
      role='menuitemcheckbox'
      aria-checked={checked}
      className={ITEM}
      {...tipAttrs(tip)}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className='min-w-0 flex-1'>{children}</span>
      {shortcut && <Kbd combo={shortcut} />}
      <SwitchTrack checked={checked} />
    </button>
  );
}

export function MenuSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role='group' aria-label={title}>
      <div className='eyebrow px-2 pt-2 pb-1'>{title}</div>
      {children}
    </div>
  );
}

export function MenuSeparator() {
  return <div className='my-1 h-px bg-line' role='separator' />;
}
