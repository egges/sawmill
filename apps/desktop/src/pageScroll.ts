// Where each page was scrolled to, for as long as the app runs: back on a
// page, it's where you left it, and a page you haven't been on opens at its
// top (not wherever the page before it was scrolled to).
const places = new Map<string, number>();

/**
 * Puts `scroller` where page `key` was left (or at the top), unless
 * `restore` is false, and keeps note of where it goes from then on. Returns
 * the function that stops: call it before the page leaves the screen, as
 * the scroller jumps when the next page replaces it.
 */
export function keepPlace(scroller: HTMLElement, key: string, restore = true): () => void {
  if (restore) scroller.scrollTop = places.get(key) ?? 0;
  const onScroll = () => places.set(key, scroller.scrollTop);
  scroller.addEventListener("scroll", onScroll, { passive: true });
  return () => scroller.removeEventListener("scroll", onScroll);
}
