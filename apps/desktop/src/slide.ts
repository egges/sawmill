// Panels slide in and out, all in the same time (`--slide` in
// styles/base.css). One beside the page keeps its column in the window's
// grid and the column's width slides (the sidebar, the AI chat). One over
// the window or the page is only in the page while it shows, so it needs
// this to still be there while it slides out (the developer panel, the side
// peek).
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

export interface Slide<E extends HTMLElement> {
  /** Whether to render the panel: while it shows, and while it slides out. */
  mounted: boolean;
  /** Sliding out: goes on the panel as the class `closing`. */
  closing: boolean;
  /** For the element with the class `slides-up` (styles/window.css). */
  ref: RefObject<E | null>;
}

export function useSlide<E extends HTMLElement>(open: boolean): Slide<E> {
  const ref = useRef<E>(null);
  const [was, setWas] = useState(open);
  const [closing, setClosing] = useState(false);
  if (was !== open) {
    setWas(open);
    setClosing(!open);
  }
  useLayoutEffect(() => {
    if (!closing) return;
    // Out of the page when its animation is over: at once when there is
    // none, as for someone who asked for less motion.
    let current = true;
    const running = ref.current?.getAnimations?.() ?? [];
    void Promise.allSettled(running.map((a) => a.finished)).then(() => current && setClosing(false));
    return () => {
      current = false;
    };
  }, [closing]);
  return { mounted: open || closing, closing, ref };
}
