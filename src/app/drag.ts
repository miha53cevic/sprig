// A pane's edge dragged with the pointer: the two resizable edges (App's panes, the Graph column) share it.

import type { PointerEvent as ReactPointerEvent } from 'react';

/** Follows the pointer until it's let go: `onMove` gets how far it has moved (px) since it went down. */
export function dragEdge(event: ReactPointerEvent<HTMLElement>, onMove: (moved: number) => void): void {
  const start = event.clientX;
  const el = event.currentTarget;
  el.setPointerCapture(event.pointerId);
  el.classList.add('on');
  const move = (moved: PointerEvent) => onMove(moved.clientX - start);
  const up = () => {
    el.classList.remove('on');
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
}
