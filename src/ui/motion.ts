// Motion that only script can start: an element that just mounted (not one shown again after
// display: none), a panel the reader just opened, a mark they just made, a theme switch. CSS does
// the rest (transitions, @starting-style). Nothing here runs before the page has settled, with less
// motion asked for, or where the browser can't animate.

import { cssPx } from './zoom.ts';

/** The tokens' numbers (tokens.css: --motion-enter, --motion-exit, --motion-move, --ease-out, --ease-in). */
const MOTION = {
  enter: 180,
  exit: 110,
  move: 220,
  easeOut: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  easeIn: 'cubic-bezier(0.4, 0, 1, 1)',
  /** past the end and back: a box finding its new size */
  spring: 'cubic-bezier(0.34, 1.36, 0.64, 1)',
  /** fast, then a long settle with no overshoot: a box becoming another */
  settle: 'cubic-bezier(0.32, 0.72, 0, 1)',
} as const;

/** The class on <html> once the page has settled: CSS's entrances wait for it too. */
const READY_CLASS = 'motion';

/**
 * The page has drawn what it opened with: from the next frames on, what appears may animate.
 * What the page arrives with never does.
 */
export function motionReady(): void {
  const root = document.documentElement;
  if (root.classList.contains(READY_CLASS)) return;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add(READY_CLASS)));
}

function motionAllowed(): boolean {
  if (!document.documentElement.classList.contains(READY_CLASS)) return false;
  return typeof matchMedia !== 'function' || !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function animate(
  element: Element | null,
  keyframes: Keyframe[],
  duration: number,
  easing: string = MOTION.easeOut,
  delay = 0,
) {
  if (!(element instanceof HTMLElement || element instanceof SVGElement)) return null;
  if (typeof element.animate !== 'function' || !motionAllowed()) return null;
  // a delayed entrance holds its first frame while it waits, or it would show, then vanish, then rise
  return element.animate(keyframes, { duration, easing, delay, fill: delay ? 'backwards' : 'none' });
}

/** A ref callback: what just mounted rises into place (a message, a status). */
export function riseIn(element: Element | null): void {
  animate(
    element,
    [
      { opacity: 0, translate: '0 6px' },
      { opacity: 1, translate: '0 0' },
    ],
    MOTION.enter,
  );
}

/** A ref callback: what just mounted pops into place (a chip, a count that changed). */
export function popIn(element: Element | null): void {
  animate(
    element,
    [
      { opacity: 0, scale: '0.85' },
      { opacity: 1, scale: '1' },
    ],
    MOTION.enter,
  );
}

/** A box whose content just changed glides from the height it had (`from`) to the one it has now. */
export function morphHeight(element: Element | null, from: number): void {
  if (!(element instanceof HTMLElement)) return;
  const to = element.offsetHeight;
  if (Math.abs(to - from) < 2) return;
  animate(element, [{ height: from + 'px' }, { height: to + 'px' }], MOTION.move);
}

/** A box whose content just changed glides from the width it had (`from`) to the one it has now, overshooting a little. */
export function morphWidth(element: Element | null, from: number): void {
  if (!(element instanceof HTMLElement)) return;
  // one still gliding stops where it is (`from` was taken there), so the new width is the one it rests at
  widths.get(element)?.cancel();
  const to = element.offsetWidth;
  if (Math.abs(to - from) < 2) return;
  const glide = animate(element, [{ width: from + 'px' }, { width: to + 'px' }], 420, MOTION.spring);
  if (glide) widths.set(element, glide);
}
const widths = new WeakMap<Element, Animation>();

/**
 * A label that now says something else rolls: what it said (`was`) lifts out blurred over it, and the new
 * words rise in; `down` the other way (a number that shrank). The old words are its parent's `::after`
 * (base.css `[data-was]`), never text in the page, so what the label reads stays only what it says now.
 */
export function rollLabel(label: Element | null, was: string, direction: 'up' | 'down' = 'up'): void {
  const stage = label?.parentElement;
  if (!(label instanceof HTMLElement) || !stage || !was || !motionAllowed() || typeof stage.animate !== 'function')
    return;
  const away = direction === 'up' ? '-70%' : '70%';
  const from = direction === 'up' ? '70%' : '-70%';
  stage.dataset.was = was;
  stage.animate(
    [
      { opacity: 1, translate: '0 0', filter: 'blur(0)' },
      { opacity: 0, translate: `0 ${away}`, filter: 'blur(4px)' },
    ],
    { duration: 220, easing: MOTION.easeIn, pseudoElement: '::after' },
  );
  animate(
    label,
    [
      { opacity: 0, translate: `0 ${from}`, filter: 'blur(4px)' },
      { opacity: 1, translate: '0 0', filter: 'blur(0)' },
    ],
    320,
    MOTION.easeOut,
    60,
  );
}

/**
 * One character of a ticking number that now reads something else (Ticker): it slides up inside its own
 * clip, what it read (`was`) going out the top as its `::after` (base.css `[data-was]`), the new one coming
 * in from below. No fade and no blur, so a counter that ticks every second never blinks.
 */
export function rollChar(cell: Element | null, was: string): void {
  if (!(cell instanceof HTMLElement) || !motionAllowed() || typeof cell.animate !== 'function') return;
  const options = { duration: MOTION.move + 40, easing: MOTION.easeOut };
  if (was) {
    cell.dataset.was = was;
    cell.animate(
      [
        { opacity: 1, translate: '0 0' },
        { opacity: 1, translate: '0 -100%' },
      ],
      { ...options, pseudoElement: '::after' },
    );
  }
  cell.firstElementChild?.animate([{ translate: '0 100%' }, { translate: '0 0' }], options);
}

/**
 * A send leaving the box: its text lifts out (and stays hidden), the arrow flies up and comes back.
 * Returns what puts the text back once the send is through, emptied or not.
 */
export function launch(text: Element | null, arrow: Element | null): () => void {
  if (!(text instanceof HTMLElement) || typeof text.animate !== 'function' || !motionAllowed()) return () => {};
  const lift = text.animate(
    [
      { opacity: 1, translate: '0 0' },
      { opacity: 0, translate: '0 -8px' },
    ],
    { duration: 160, easing: MOTION.easeIn, fill: 'forwards' },
  );
  // cancelled when the send is through: its `finished` rejects, which is expected
  lift.finished.catch(() => {});
  animate(
    arrow,
    [
      { translate: '0 0', opacity: 1 },
      { translate: '0 -16px', opacity: 0, offset: 0.4 },
      { translate: '0 12px', opacity: 0, offset: 0.41 },
      { translate: '0 0', opacity: 1 },
    ],
    420,
  );
  return () => {
    lift.cancel();
    animate(text, [{ opacity: 0 }, { opacity: 1 }], MOTION.enter);
  };
}

/**
 * What a send carries (the message, the chips) flies into `target` (the agent's tab), shrinking: copies of
 * them, over the page, while the real ones stay where they are. The target squashes as they land. It may be
 * a box on screen instead (where the tab will stand, while the reply card folds back into it).
 */
export function flyInto(elements: Iterable<Element | null>, target: Element | DOMRect | null): void {
  if (!target || !motionAllowed()) return;
  if (target instanceof Element && !(target instanceof HTMLElement)) return;
  const to = target instanceof HTMLElement ? target.getBoundingClientRect() : target;
  let at = 0;
  for (const element of elements) {
    if (!(element instanceof HTMLElement)) continue;
    const rect = element.getBoundingClientRect();
    if (!rect.width) continue;
    const ghost = document.createElement('div');
    if (element instanceof HTMLTextAreaElement) {
      if (!element.value.trim()) continue;
      ghost.textContent = element.value;
      const style = getComputedStyle(element);
      Object.assign(ghost.style, { font: style.font, color: style.color, whiteSpace: 'pre-wrap', overflow: 'hidden' });
    } else ghost.appendChild(element.cloneNode(true));
    for (const copy of [ghost, ...ghost.querySelectorAll('[id], [data-part]')]) {
      copy.removeAttribute('id');
      copy.removeAttribute('data-part');
    }
    ghost.inert = true;
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, {
      position: 'fixed',
      zIndex: '1000',
      display: 'flex',
      left: cssPx(rect.left) + 'px',
      top: cssPx(rect.top) + 'px',
      width: cssPx(rect.width) + 'px',
      height: cssPx(rect.height) + 'px',
      margin: '0',
      pointerEvents: 'none',
      transformOrigin: '0 50%',
    });
    document.body.appendChild(ghost);
    const dx = cssPx(to.left + 24 - rect.left);
    const dy = cssPx(to.top + to.height / 2 - (rect.top + rect.height / 2));
    const flight = animate(
      ghost,
      [
        { translate: '0 0', scale: '1', opacity: 1, filter: 'blur(0)' },
        { translate: `${dx}px ${dy}px`, scale: '0.15', opacity: 0, filter: 'blur(2px)' },
      ],
      420,
      'cubic-bezier(0.5, 0, 0.2, 1)',
      at * 50,
    );
    const gone = () => ghost.remove();
    if (!flight) gone();
    else void flight.finished.then(gone, gone);
    at++;
  }
  if (at && target instanceof HTMLElement)
    animate(target, [{ scale: '1' }, { scale: '1.08 0.92' }, { scale: '1' }], 260, MOTION.easeOut, 380);
}

/** The clip that shows only `box`'s part of `element` (both measured on screen) */
const clipTo = (element: DOMRect, box: DOMRect): string =>
  `inset(${cssPx(box.top - element.top)}px ${cssPx(element.right - box.right)}px ${cssPx(element.bottom - box.bottom)}px ${cssPx(box.left - element.left)}px round 8px 8px 0 0)`;
/** Unclipped, with the tab's corners (--radius-md: a var() isn't read inside a keyframe's clip-path everywhere) */
const UNCLIPPED = 'inset(0 0 0 0 round 8px 8px 0 0)';

/**
 * A ref-time grow: `element` opens out of `from` (the box of what it takes the place of, on screen, as
 * wide and as high as it was, standing on the same bottom edge), and what's inside it (`inner`) fades
 * in once there's room.
 */
export function growFrom(
  element: Element | null,
  inner: Element | null,
  from: { left: number; width: number; height: number },
): void {
  if (!(element instanceof HTMLElement)) return;
  const box = element.getBoundingClientRect();
  const start = new DOMRect(from.left, box.bottom - from.height, from.width, from.height);
  animate(element, [{ clipPath: clipTo(box, start) }, { clipPath: UNCLIPPED }], 520, MOTION.spring);
  animate(
    inner,
    [
      { opacity: 0, translate: '0 8px', filter: 'blur(3px)' },
      { opacity: 1, translate: '0 0', filter: 'blur(0)' },
    ],
    320,
    MOTION.easeOut,
    160,
  );
}

/**
 * `growFrom` played back, as a morph: `element` (the reply card) becomes `target()` (the agent's tab). A copy of the
 * card stays over the page while `swap` puts the real target in its place; the copy's own box narrows onto the
 * target's (not a clip: a clip would cut its border and corners off on the way), its words fading out first at the
 * card's width, and it fades over to the target as the target's own words fade in. The target's `mark` flies there
 * from where the card's stood, and the target bumps as it lands; then `landed` runs. With no motion, both run at once.
 */
export function foldInto(
  element: Element | null,
  swap: () => void,
  target: () => HTMLElement | null,
  landed: () => void = () => {},
  mark = '.agent-mark',
): void {
  if (!(element instanceof HTMLElement) || typeof element.animate !== 'function' || !motionAllowed()) {
    swap();
    return landed();
  }
  const box = element.getBoundingClientRect();
  const from = element.querySelector(mark)?.getBoundingClientRect();
  const ghost = element.cloneNode(true) as HTMLElement;
  for (const copy of [ghost, ...ghost.querySelectorAll('[id], [data-part]')]) {
    copy.removeAttribute('id');
    copy.removeAttribute('data-part');
  }
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    position: 'fixed',
    zIndex: '1000',
    left: cssPx(box.left) + 'px',
    top: cssPx(box.top) + 'px',
    width: cssPx(box.width) + 'px',
    height: cssPx(box.height) + 'px',
    margin: '0',
    pointerEvents: 'none',
    // the card's border as it stood (the composer's focus colors it, and the copy is outside the dock)
    borderColor: getComputedStyle(element).borderTopColor,
  });
  // the words keep the card's width while the box narrows, so they fade out without rewrapping
  const words = element.firstElementChild?.getBoundingClientRect();
  if (words && ghost.firstElementChild instanceof HTMLElement)
    Object.assign(ghost.firstElementChild.style, { flex: 'none', width: cssPx(words.width) + 'px' });
  ghost.style.overflow = 'hidden';
  ghost.querySelector<HTMLElement>(mark)?.style.setProperty('visibility', 'hidden');
  document.body.appendChild(ghost);
  swap();
  // after React has drawn the target in the card's place
  requestAnimationFrame(() => {
    const to = target();
    if (!to) {
      ghost.remove();
      return landed();
    }
    const end = to.getBoundingClientRect();
    const duration = 460;
    const place = (rect: DOMRect) => ({
      left: cssPx(rect.left) + 'px',
      top: cssPx(rect.top) + 'px',
      width: cssPx(rect.width) + 'px',
      height: cssPx(rect.height) + 'px',
    });
    animate(ghost, [place(box), place(end)], duration, MOTION.settle);
    // the words leave in the first third, so none are seen being cut, and stay gone once the fade has played
    if (ghost.firstElementChild instanceof HTMLElement) ghost.firstElementChild.style.opacity = '0';
    animate(
      ghost.firstElementChild,
      [
        { opacity: 1, scale: '1', filter: 'blur(0)' },
        { opacity: 0, scale: '0.97', filter: 'blur(4px)' },
      ],
      duration * 0.35,
      MOTION.easeIn,
    );
    // same surface, same border: in the last stretch the copy hands over, and only the words change
    const fade = animate(ghost, [{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], duration, 'linear');
    // held at its end, as is its box, until it's taken away: no frame shows the card back at full size
    ghost.style.opacity = '0';
    Object.assign(ghost.style, place(end));
    const gone = () => ghost.remove();
    if (fade) void fade.finished.then(gone, gone);
    else gone();
    const dot = to.querySelector<HTMLElement>(mark);
    for (const child of to.children)
      if (child !== dot)
        animate(
          child,
          [
            { opacity: 0, filter: 'blur(3px)' },
            { opacity: 0, filter: 'blur(3px)', offset: 0.6 },
            { opacity: 1, filter: 'blur(0)' },
          ],
          duration,
        );
    const land = () => {
      animate(to, [{ scale: '1' }, { scale: '1.04 0.96' }, { scale: '1' }], 220);
      landed();
    };
    if (!dot || !from) return void setTimeout(land, duration);
    // one dot, from the card's corner into the tab: a copy flies while the real one waits unseen
    const at = dot.getBoundingClientRect();
    const flier = dot.cloneNode(true) as HTMLElement;
    Object.assign(flier.style, {
      position: 'fixed',
      zIndex: '1001',
      left: cssPx(at.left) + 'px',
      top: cssPx(at.top) + 'px',
      margin: '0',
      pointerEvents: 'none',
    });
    document.body.appendChild(flier);
    animate(dot, [{ opacity: 0 }, { opacity: 0 }], duration);
    const flight = animate(
      flier,
      [{ translate: `${cssPx(from.left - at.left)}px ${cssPx(from.top - at.top)}px` }, { translate: '0 0' }],
      duration,
      MOTION.settle,
    );
    const done = () => {
      flier.remove();
      land();
    };
    if (flight) void flight.finished.then(done, done);
    else done();
  });
}

/** A card's border flashes once in the accent (the composer, as a reply lands on it), over its own shadow. */
export function flash(element: Element | null): void {
  if (!(element instanceof HTMLElement)) return;
  const shadow = getComputedStyle(element).boxShadow;
  const own = shadow && shadow !== 'none' ? shadow + ', ' : '';
  animate(
    element,
    [
      { boxShadow: own + '0 0 0 0 color-mix(in oklab, var(--accent) 55%, transparent)' },
      { boxShadow: own + '0 0 0 8px color-mix(in oklab, var(--accent) 0%, transparent)' },
    ],
    700,
  );
}

/** Fades in where it stands (a plan that takes another's place); null when nothing plays. */
export function fadeIn(element: Element | null): Animation | null {
  return animate(element, [{ opacity: 0 }, { opacity: 1 }], MOTION.move);
}

/** Where keyed elements stand now, and how each looked: what `flip` moves them from. */
export interface Places {
  rects: Map<string, DOMRect>;
  html: Map<string, string>;
}

/** Where each element stands now, by its key: taken before a change moves them. */
export function places(elements: Iterable<HTMLElement>, key: (element: HTMLElement) => string | undefined): Places {
  const found: Places = { rects: new Map(), html: new Map() };
  for (const element of elements) {
    const id = key(element);
    if (id === undefined) continue;
    found.rects.set(id, element.getBoundingClientRect());
    found.html.set(id, element.outerHTML);
  }
  return found;
}

/**
 * After a change: each element slides from where it stood (`before`) to where it stands now, so a
 * list closes its gaps instead of jumping. One that left drops away from its old place, drawn in
 * `ghosts`: an element of its own the page leaves empty, positioned, over the list.
 */
export function flip(
  elements: Iterable<HTMLElement>,
  key: (element: HTMLElement) => string | undefined,
  before: Places,
  ghosts: HTMLElement | null,
): void {
  if (!motionAllowed()) return;
  const now = new Set<string>();
  for (const element of elements) {
    const id = key(element);
    const was = id === undefined ? undefined : before.rects.get(id);
    if (id === undefined || !was) continue;
    now.add(id);
    const shift = cssPx(was.top - element.getBoundingClientRect().top);
    if (Math.abs(shift) > 1) animate(element, [{ translate: `0 ${shift}px` }, { translate: '0 0' }], MOTION.move);
  }
  if (!ghosts) return;
  const origin = ghosts.getBoundingClientRect();
  for (const [id, rect] of before.rects) {
    if (now.has(id)) continue;
    const holder = document.createElement('div');
    holder.innerHTML = before.html.get(id) ?? '';
    const ghost = holder.firstElementChild;
    if (!(ghost instanceof HTMLElement)) continue;
    // a copy to look at only: nothing finds it, focuses it or reads it out as the real one
    for (const copy of [ghost, ...ghost.querySelectorAll('[id], [data-part]')]) {
      copy.removeAttribute('id');
      copy.removeAttribute('data-part');
    }
    ghost.inert = true;
    Object.assign(ghost.style, {
      position: 'absolute',
      left: cssPx(rect.left - origin.left) + 'px',
      top: cssPx(rect.top - origin.top) + 'px',
      width: cssPx(rect.width) + 'px',
      margin: '0',
      pointerEvents: 'none',
    });
    ghosts.appendChild(ghost);
    const drop = animate(
      ghost,
      [
        { opacity: 1, translate: '0 0', scale: '1' },
        { opacity: 0, translate: '0 24px', scale: '0.96' },
      ],
      MOTION.move,
      MOTION.easeIn,
    );
    const gone = () => ghost.remove();
    if (!drop) gone();
    else void drop.finished.then(gone, gone);
  }
}

/** Changes the page in `change` (synchronously), cross-fading from how it looked before. */
export function crossFade(change: () => void): void {
  if (typeof document.startViewTransition !== 'function' || !motionAllowed()) {
    change();
    return;
  }
  document.startViewTransition(change);
}

/** A panel that was just shown slides in from its edge of the page, and what is beside it makes room. */
export function slideIn(element: Element | null, edge: 'left' | 'right'): void {
  if (!(element instanceof HTMLElement)) return;
  const margin = edge === 'left' ? 'marginLeft' : 'marginRight';
  animate(element, [{ [margin]: -element.offsetWidth + 'px' }, { [margin]: '0px' }], MOTION.move);
}

// What leaves plays out first, and the change that takes it away runs after: React removes or hides
// an element in the same frame its state changes, which leaves nothing to animate. With no motion the
// change runs at once, so the page tests see the end state.

/** The exits still playing, and the change each runs at its end. */
interface Exit {
  animation: Animation;
  then: () => void;
}
const leaving = new WeakMap<Element, Exit>();

/**
 * Plays `keyframes` out on `element`, then runs `then`. Called again while it plays, `then` runs at
 * once (a second press doesn't wait).
 */
function leave(element: Element | null, keyframes: Keyframe[], then: () => void, duration: number = MOTION.exit): void {
  const running = element && leaving.get(element);
  if (running) return finish(element, running);
  const animation = animate(element, keyframes, duration, MOTION.easeIn);
  if (!element || !animation) return then();
  const exit = { animation, then };
  leaving.set(element, exit);
  if (element instanceof HTMLElement) element.style.pointerEvents = 'none';
  void animation.finished.then(
    () => finish(element, exit),
    () => {},
  );
}

function finish(element: Element, exit: Exit): void {
  if (leaving.get(element) !== exit) return;
  leaving.delete(element);
  exit.then();
  if (element instanceof HTMLElement) element.style.pointerEvents = '';
  exit.animation.cancel();
}

/** An exit still playing on `element` is called off, and it stays where it was. True when there was one. */
export function stay(element: Element | null): boolean {
  const running = element && leaving.get(element);
  if (!element || !running) return false;
  leaving.delete(element);
  running.animation.cancel();
  if (element instanceof HTMLElement) element.style.pointerEvents = '';
  return true;
}

/** What springs up from `distance` px below where it stands, overshooting a little: the dock unfolding, its handle arriving. */
export function springUp(element: Element | null, distance: number): void {
  animate(element, [{ translate: `0 ${distance}px` }, { translate: '0 0' }], 460, MOTION.spring);
}

/** The dock folding away: `element` hops up a little, then falls `distance` px (past the pane's bottom edge); then `then`. */
export function dropAway(element: Element | null, distance: number, then: () => void): void {
  leave(
    element,
    [{ translate: '0 0' }, { translate: '0 -10px', offset: 0.22 }, { translate: `0 ${distance}px` }],
    then,
    380,
  );
}

/** The dock's handle going: it sinks past the pane's bottom edge, then `then`. */
export function sinkAway(element: Element | null, then: () => void): void {
  leave(
    element,
    [
      { translate: '0 0', opacity: 1 },
      { translate: '0 100%', opacity: 0.4 },
    ],
    then,
    140,
  );
}

/** `slideIn` played back: a panel slides out past its edge, and what is beside it takes the room, then `then` hides it. */
export function slideOut(element: Element | null, edge: 'left' | 'right', then: () => void): void {
  if (!(element instanceof HTMLElement) || !element.offsetWidth) return then();
  const margin = edge === 'left' ? 'marginLeft' : 'marginRight';
  leave(element, [{ [margin]: '0px' }, { [margin]: -element.offsetWidth + 'px' }], then);
}
