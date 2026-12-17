// When the page may start animating. CSS does the motion itself (transitions, @starting-style);
// its entrances wait for the class this sets, so what the page arrives with never animates.

/** The class on <html> once the page has settled */
const READY_CLASS = 'motion';

/** The page has drawn what it opened with: from the next frames on, what appears may animate. */
export function motionReady(): void {
  const root = document.documentElement;
  if (root.classList.contains(READY_CLASS)) return;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add(READY_CLASS)));
}
