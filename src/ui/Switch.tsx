// lens's switch track (lens's src/ui/Switch.tsx). Its standalone `Switch` button stays out until
// something outside a menu needs one.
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
