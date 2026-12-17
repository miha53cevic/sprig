// lens's switch track (lens's src/ui/Switch.tsx), and the switch built on it.
import clsx from 'clsx';

/** The on / off track, drawn alone: a `MenuSwitch` puts it at the end of its row, which is the button. */
export function SwitchTrack({ checked }: { checked: boolean }) {
  return (
    <span
      data-part='switch-track'
      className={clsx(
        "relative h-[15px] w-[26px] flex-none rounded-full motion-bg after:absolute after:top-[2px] after:size-[11px] after:rounded-full after:bg-surface after:[transition:left_var(--motion)] after:content-['']",
        checked ? 'bg-accent after:left-[13px]' : 'bg-line-strong after:left-[2px]',
      )}
      aria-hidden
    />
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Its accessible name, and the words before the track unless `quiet` (a row whose name says it) */
  label: string;
  quiet?: boolean;
  disabled?: boolean;
}

/** A setting turned on or off, on its own (in a menu it's a `MenuSwitch`). */
export function Switch({ checked, onChange, label, quiet = false, disabled }: SwitchProps) {
  return (
    <button
      type='button'
      role='switch'
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      data-part='switch'
      className='inline-flex flex-none items-center gap-2 text-sm text-muted'
      onClick={() => onChange(!checked)}
    >
      {!quiet && label}
      <SwitchTrack checked={checked} />
    </button>
  );
}
