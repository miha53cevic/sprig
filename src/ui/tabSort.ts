// Drags a tab along its row (ui/Tab, in a `role='tablist'`): it follows the pointer, the tabs it passes
// slide aside, and the drop hands the page the tab's new index. Started from the tab's pointerdown, it keeps
// nothing once the drag is over: its listeners and inline styles go with it. Shared by lens and sprig.

import { cssPx } from './zoom.ts';

/** How far the pointer moves (screen px) before a press is a drag and not a click: Chrome's own. */
export const DRAG_THRESHOLD = 4;

/** How near the row's edge (screen px) the pointer scrolls an overflowing row, and how far per frame. */
const EDGE = 24;
const EDGE_STEP = 8;

/** A press on these is theirs, never a drag: the tab's close and action buttons. */
const OWN_BUTTONS = '[data-part=tab-close], [data-part=tab-buttons] button';

export interface TabDrag {
  /**
   * The drop moved the tab with `data-tab={id}` to index `to` among the row's tabs. The page reorders
   * its tabs before returning (flushSync), so the row is drawn in its new order before the drag's
   * styles come off and nothing jumps back for a frame.
   */
  onMove: (id: string, to: number) => void;
}

/** From the tab's own pointerdown (`tab` is the `data-part='tab'` element, a child of the row). */
export function startTabDrag(event: PointerEvent, tab: HTMLElement, options: TabDrag): void {
  const row = tab.parentElement;
  if (!row || event.button !== 0 || (event.target as Element | null)?.closest(OWN_BUTTONS)) return;
  const pointer = event.pointerId;
  const startX = event.clientX;
  const startScroll = row.scrollLeft;
  let pointerX = startX;
  let tabs: HTMLElement[] = [];
  let rects: DOMRect[] = [];
  let from = -1;
  let to = -1;
  // how far the tabs it passes slide: its width and the row's gap, in screen px
  let step = 0;
  let dragging = false;
  let scrollFrame = 0;

  const begin = () => {
    dragging = true;
    tabs = [...row.querySelectorAll<HTMLElement>(':scope > [data-part=tab]')];
    rects = tabs.map((each) => each.getBoundingClientRect());
    from = to = tabs.indexOf(tab);
    const gap = tabs.length > 1 ? rects[1]!.left - rects[0]!.right : 0;
    step = rects[from]!.width + Math.max(gap, 0);
    tab.dataset.dragging = '';
    tab.style.position = 'relative';
    tab.style.zIndex = 'var(--z-sticky)';
    for (const other of tabs) if (other !== tab) other.style.transition = 'transform var(--motion-move)';
    // the pointer may leave the window and come back: its moves still come here
    tab.setPointerCapture?.(pointer);
  };

  const place = () => {
    const own = rects[from]!;
    // in the row's content, where its tabs scroll with it: the rects are where they were before any scroll.
    // Never past the row's first or last tab
    const offset = Math.min(
      Math.max(pointerX - startX + row.scrollLeft - startScroll, rects[0]!.left - own.left),
      rects[rects.length - 1]!.right - own.right,
    );
    tab.style.transform = `translateX(${cssPx(offset)}px)`;
    // its leading edge at or past a tab's middle: held against the row's end (its edge on the last tab's),
    // it reaches the last place whatever the two tabs' widths. Its own middle wouldn't when it's the wider
    const left = own.left + offset;
    const right = own.right + offset;
    to = from;
    rects.forEach((rect, index) => {
      const theirs = rect.left + rect.width / 2;
      if (index < from && left <= theirs) to = Math.min(to, index);
      if (index > from && right >= theirs) to = Math.max(to, index);
    });
    tabs.forEach((other, index) => {
      if (other === tab) return;
      const shift = from < index && index <= to ? -step : to <= index && index < from ? step : 0;
      other.style.transform = shift ? `translateX(${cssPx(shift)}px)` : '';
    });
  };

  // an overflowing row scrolls while the pointer is held near its edge
  const scrollEdge = () => {
    scrollFrame = 0;
    const bounds = row.getBoundingClientRect();
    const by = pointerX < bounds.left + EDGE ? -EDGE_STEP : pointerX > bounds.right - EDGE ? EDGE_STEP : 0;
    if (!by) return;
    const before = row.scrollLeft;
    row.scrollLeft += cssPx(by);
    if (row.scrollLeft === before) return;
    place();
    scrollFrame = requestAnimationFrame(scrollEdge);
  };

  const move = (moved: PointerEvent) => {
    if (moved.pointerId !== pointer) return;
    pointerX = moved.clientX;
    if (!dragging && Math.abs(pointerX - startX) < DRAG_THRESHOLD) return;
    if (!dragging) begin();
    place();
    if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollEdge);
  };

  const end = (drop: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', escape, true);
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    if (!dragging) return;
    // the click this release makes is the drag's end, not a pick of the tab
    row.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => row.removeEventListener('click', swallow, { capture: true }), 0);
    const heldAt = tab.getBoundingClientRect().left;
    for (const each of tabs) {
      each.style.transition = each.style.transform = '';
    }
    if (drop && to !== from && tab.dataset.tab !== undefined) options.onMove(tab.dataset.tab, to);
    // from where it was let go into its place: the one move the drop makes
    const landed = tab.getBoundingClientRect().left;
    tab.style.transform = `translateX(${cssPx(heldAt - landed)}px)`;
    void tab.offsetWidth;
    tab.style.transition = 'transform var(--motion-move)';
    tab.style.transform = '';
    const settle = () => {
      tab.style.transition = tab.style.position = tab.style.zIndex = '';
      delete tab.dataset.dragging;
    };
    tab.addEventListener('transitionend', settle, { once: true });
    // no transition runs when it was let go in its place, so no transitionend comes
    if (heldAt === landed) settle();
  };
  const up = (released: PointerEvent) => released.pointerId === pointer && end(true);
  const cancel = (cancelled: PointerEvent) => cancelled.pointerId === pointer && end(false);
  const escape = (key: KeyboardEvent) => {
    if (key.key !== 'Escape' || !dragging) return;
    key.stopPropagation();
    key.preventDefault();
    end(false);
  };

  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', escape, true);
}

function swallow(click: Event) {
  click.stopPropagation();
  click.preventDefault();
}
