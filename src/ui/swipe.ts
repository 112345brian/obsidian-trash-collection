const SWIPE_DISTANCE = 80;
/** How far the card follows the finger. */
const MAX_DRAG = 120;
/** Gestures starting on these belong to them, not to the card. */
const NO_SWIPE =
  "a, button, input, textarea, select, label, summary, audio, video, iframe, canvas, pre, table, " +
  '[role="button"], [contenteditable="true"], .tc-card-title--link';

/** A swipe only when the move is long and clearly more sideways than up or down. */
export function swipeDirection(dx: number, dy: number): "left" | "right" | null {
  if (Math.abs(dx) <= SWIPE_DISTANCE || Math.abs(dx) < 2 * Math.abs(dy)) return null;
  return dx < 0 ? "left" : "right";
}

function blocksSwipe(target: EventTarget | null, card: HTMLElement): boolean {
  for (let node = target as HTMLElement | null; node && node !== card; node = node.parentElement) {
    if (node.matches?.(NO_SWIPE)) return true;
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflow = window.getComputedStyle(node).overflowX;
      if (overflow === "auto" || overflow === "scroll") return true;
    }
  }
  return false;
}

/** Moves and tints the card under a sideways drag. Looks only: swipeDirection decides what happens. */
function showDrag(card: HTMLElement, dx: number, dy: number) {
  const sideways = Math.abs(dx) > 10 && Math.abs(dx) >= 2 * Math.abs(dy);
  const shift = sideways ? Math.max(-MAX_DRAG, Math.min(MAX_DRAG, dx)) : 0;
  card.setCssProps?.({ "--tc-drag": `${shift}px` });
  card.toggleClass?.("tc-card--keep", shift > 0);
  card.toggleClass?.("tc-card--trash", shift < 0);
  card.toggleClass?.("tc-card--armed", swipeDirection(dx, dy) !== null);
}

export function attachSwipe(el: HTMLElement, onRight: () => void, onLeft: () => void) {
  let start: { x: number; y: number } | null = null;
  const cancel = () => { start = null; showDrag(el, 0, 0); };
  el.addEventListener("touchstart", (e) => {
    const touch = e.touches[0];
    start = touch && e.touches.length === 1 && !blocksSwipe(e.target, el)
      ? { x: touch.clientX, y: touch.clientY }
      : null;
  }, { passive: true });
  el.addEventListener("touchmove", (e) => {
    const touch = e.touches[0];
    if (e.touches.length > 1) cancel();
    else if (start && touch) showDrag(el, touch.clientX - start.x, touch.clientY - start.y);
  }, { passive: true });
  el.addEventListener("touchcancel", cancel);
  el.addEventListener("touchend", (e) => {
    const touch = e.changedTouches[0];
    const from = start;
    cancel();
    if (!from || !touch || e.touches.length > 0) return;
    const direction = swipeDirection(touch.clientX - from.x, touch.clientY - from.y);
    if (direction === "right") onRight();
    else if (direction === "left") onLeft();
  });
}
