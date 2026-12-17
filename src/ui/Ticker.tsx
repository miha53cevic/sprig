import { useLayoutEffect, useRef } from 'react';
import { rollChar } from './motion.ts';

/**
 * Text that ticks (the agent's "14s"): only the characters that changed roll, each in its own clip, so the
 * rest stands still. Cells are keyed from the right, so "9s" → "10s" keeps the "s" and the 9's cell. The
 * old characters are pseudo-elements, never text: what it reads is only what it says now.
 */
export function Ticker({ text }: { text: string }) {
  const chars = [...text];
  const was = useRef(text);
  const cells = useRef<(HTMLSpanElement | null)[]>([]);
  useLayoutEffect(() => {
    const before = [...was.current];
    was.current = text;
    const shift = chars.length - before.length;
    chars.forEach((char, at) => {
      const old = before[at - shift] ?? '';
      if (old !== char) rollChar(cells.current[at] ?? null, old);
    });
  }, [text]);
  return (
    <span data-part='ticker' className='inline-flex tabular-nums'>
      {chars.map((char, at) => (
        <span
          key={chars.length - at}
          ref={(cell) => {
            cells.current[at] = cell;
          }}
          className='relative inline-block overflow-hidden whitespace-pre'
        >
          <span className='inline-block'>{char}</span>
        </span>
      ))}
    </span>
  );
}
