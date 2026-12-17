import { useLayoutEffect, useRef } from 'react';
import { rollLabel } from './motion.ts';

/** A number that rolls when it changes: up when it grew, down when it shrank (a count, a revision). */
export function Roll({ value }: { value: number }) {
  const label = useRef<HTMLSpanElement>(null);
  const was = useRef<{ value: number; text: string } | null>(null);
  useLayoutEffect(() => {
    const element = label.current;
    if (!element) return;
    const before = was.current;
    if (before && before.value !== value) rollLabel(element, before.text, value > before.value ? 'up' : 'down');
    was.current = { value, text: element.textContent ?? '' };
  }, [value]);
  return (
    <span className='relative inline-block'>
      <span ref={label} className='inline-block tabular-nums'>
        {value}
      </span>
    </span>
  );
}
