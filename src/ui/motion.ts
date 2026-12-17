// Motion that only script can start: an element that just mounted (a tab that opened) or one about to
// go (a tab that closes). CSS does the rest (transitions, @starting-style). Nothing here runs before the
// page has settled, or with less motion asked for.

/** The tokens' numbers (tokens.css: --motion-enter, --motion-exit, --motion-move, --ease-out, --ease-in) */
const MOTION = {
  enter: 180,
  exit: 110,
  move: 220,
  easeOut: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  easeIn: 'cubic-bezier(0.4, 0, 1, 1)',
} as const;

/** The class on <html> once the page has settled: CSS's entrances wait for it too */
const READY_CLASS = 'motion';

/** The page has drawn what it opened with: from the next frames on, what appears may animate. */
export function motionReady(): void {
  const root = document.documentElement;
  if (root.classList.contains(READY_CLASS)) return;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add(READY_CLASS)));
}

function motionAllowed(): boolean {
  if (!document.documentElement.classList.contains(READY_CLASS)) return false;
  return typeof matchMedia !== 'function' || !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function animate(element: HTMLElement, keyframes: Keyframe[], duration: number, easing: string) {
  if (typeof element.animate !== 'function' || !motionAllowed()) return null;
  return element.animate(keyframes, { duration, easing });
}

/** A ref callback: a tab that just opened widens into its place, so the ones beside it move over. */
export function widenIn(element: HTMLElement | null): void {
  if (!element?.offsetWidth) return;
  const animation = animate(
    element,
    [
      { maxWidth: '0px', opacity: 0 },
      { maxWidth: element.offsetWidth + 'px', opacity: 1 },
    ],
    MOTION.enter,
    MOTION.easeOut,
  );
  if (!animation) return;
  element.style.overflow = 'hidden';
  const done = () => (element.style.overflow = '');
  void animation.finished.then(done, done);
}

/**
 * `widenIn` played back, then `then`: the tab narrows out of its place. It stays narrowed until the
 * change that removes it lands (the main process says the tabs), so it can't flash back in between.
 */
export function narrowOut(element: HTMLElement | null, then: () => void): void {
  if (!element?.offsetWidth) return then();
  const animation = animate(
    element,
    [
      { maxWidth: element.offsetWidth + 'px', opacity: 1, overflow: 'hidden' },
      {
        maxWidth: '0px',
        opacity: 0,
        overflow: 'hidden',
        paddingInline: '0px',
        marginInline: '0px',
        borderWidth: '0px',
      },
    ],
    MOTION.exit,
    MOTION.easeIn,
  );
  if (!animation) return then();
  animation.effect?.updateTiming({ fill: 'forwards' });
  element.style.pointerEvents = 'none';
  void animation.finished.then(then, () => {});
  // still there a while after: it wasn't closed after all (the main process kept it)
  setTimeout(() => {
    if (!element.isConnected) return;
    animation.cancel();
    element.style.pointerEvents = '';
  }, 1500);
}

/** A ref callback: a panel that was just shown slides in from its edge, and what is beside it makes room. */
export function slideIn(element: HTMLElement | null, edge: 'left' | 'right'): Animation | null {
  if (!element?.offsetWidth) return null;
  const margin = edge === 'left' ? 'marginLeft' : 'marginRight';
  return animate(
    element,
    [{ [margin]: -element.offsetWidth + 'px' }, { [margin]: '0px' }],
    MOTION.move,
    MOTION.easeOut,
  );
}

/** `slideIn` played back: the panel slides out past its edge, then `then` hides it. */
export function slideOut(element: HTMLElement | null, edge: 'left' | 'right', then: () => void): Animation | null {
  if (!element?.offsetWidth) {
    then();
    return null;
  }
  const margin = edge === 'left' ? 'marginLeft' : 'marginRight';
  const animation = animate(
    element,
    [{ [margin]: '0px' }, { [margin]: -element.offsetWidth + 'px' }],
    MOTION.exit,
    MOTION.easeIn,
  );
  if (!animation) {
    then();
    return null;
  }
  // held at its last frame until React takes it out, so it doesn't flash back first
  animation.effect?.updateTiming({ fill: 'forwards' });
  element.style.pointerEvents = 'none';
  void animation.finished.then(then, () => {});
  return animation;
}
