import { useCallback, type ReactNode } from 'react';

interface Option<T> {
  value: T;
  label: ReactNode;
}

interface SegmentedProps<T extends string | number> {
  id?: string;
  /** What is being picked: the group's accessible name */
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
}

/**
 * One of a few values, side by side (the Clear dialog's which plans). A value no option has picks
 * none.
 */
export function Segmented<T extends string | number>({ id, label, options, value, onChange }: SegmentedProps<T>) {
  // A new callback for each value, and for each set of options (one that comes or goes moves the
  // rest): React calls it again once that is drawn, and the highlight slides there. It also
  // follows the options' size (a font, being shown).
  const optionKey = options.map((option) => option.value).join('\n');
  const followPick = useCallback(
    (group: HTMLDivElement | null) => {
      if (!group) return;
      placeHighlight(group);
      if (typeof ResizeObserver !== 'function') return;
      const observer = new ResizeObserver(() => placeHighlight(group));
      observer.observe(group);
      return () => observer.disconnect();
    },
    [value, optionKey],
  );
  return (
    <div
      ref={followPick}
      data-part='seg'
      className='group/seg relative inline-flex h-control-sm flex-none rounded-full bg-surface-2 p-1'
      id={id}
      role='radiogroup'
      aria-label={label}
    >
      {/* the picked option's highlight, which slides from one option to the next (placeHighlight); positioned, the options paint over it */}
      <span
        data-part='seg-highlight'
        className='invisible absolute top-1 bottom-1 rounded-full bg-accent group-data-placed/seg:visible group-data-placed/seg:[transition:left_var(--motion-move),width_var(--motion-move)]'
        aria-hidden
      />
      {options.map((option) => (
        <button
          key={option.value}
          role='radio'
          aria-checked={option.value === value}
          data-value={option.value}
          className='relative inline-flex min-w-[26px] items-center justify-center rounded-full px-2 text-sm whitespace-nowrap text-muted [transition:background_var(--motion),color_var(--motion)] hover:text-text aria-checked:bg-accent aria-checked:font-semibold aria-checked:text-accent-fg group-data-placed/seg:aria-checked:bg-transparent'
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Puts the highlight under the picked option. Until it can (an option not laid out yet, as while
 * hidden), the option draws its own, without moving.
 */
function placeHighlight(group: HTMLElement) {
  const highlight = group.querySelector<HTMLElement>('[data-part="seg-highlight"]');
  const picked = group.querySelector<HTMLElement>('[aria-checked="true"]');
  if (!highlight || !picked || picked.offsetWidth === 0) {
    delete group.dataset.placed;
    return;
  }
  highlight.style.left = picked.offsetLeft + 'px';
  highlight.style.width = picked.offsetWidth + 'px';
  group.dataset.placed = '';
}
