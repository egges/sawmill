import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { type Line, type Place, placeBeside, placeInArea, placeMenu, visibleArea } from "../placement.ts";

export type { Line };

/**
 * Keeps `menu` where it can be seen: inside the window and inside the
 * scrolling area it's in (the app's page scrolls under its title bar),
 * next to the line `anchor()` gives, as
 * `place` puts it (`placeMenu`, `placeBeside` or `placeToolbar`). Call on
 * every render, with a null anchor while the menu is closed. It's placed
 * again when the page scrolls or the window changes size, so a toolbar
 * stays in view while its text scrolls away. It sets the menu's position
 * itself, relative to the element it's positioned in, so don't also give
 * the menu `left` or `top`.
 */
export function useMenuPlacement(menu: RefObject<HTMLElement | null>, anchor: (() => Line) | null, place: Place = placeMenu) {
  const latest = useRef({ anchor, place });
  latest.current = { anchor, place };

  const apply = () => {
    const { anchor, place } = latest.current;
    const el = menu.current;
    const parent = el?.offsetParent;
    if (!el || !parent || !anchor) return;
    // Its natural size: offsetWidth and offsetHeight ignore the opening animation's transform.
    el.style.maxHeight = "";
    const line = anchor();
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    // Not `{ ...line }`: a DOMRect's fields are getters, which spreading leaves out.
    const row = { left: line.left, right: line.right ?? line.left, top: line.top, bottom: line.bottom };
    const at = placeInArea(visibleArea(parent), place, row, size);
    const box = parent.getBoundingClientRect();
    el.style.left = `${at.left - box.left}px`;
    el.style.top = `${at.top - box.top}px`;
    el.style.maxHeight = at.maxHeight === null ? "" : `${at.maxHeight}px`;
    // It settles towards its line: a submenu on the left of its row from the right, a menu above its line from below.
    const from = place === placeBeside ? at.left < row.left && "translateX(4px)" : at.top < row.top && "translateY(4px)";
    el.style.setProperty("--page-menu-from", from || "");
  };

  useLayoutEffect(apply);

  useEffect(() => {
    const onScroll = (event: Event) => {
      // Not when the menu scrolls its own list: placing it resets that.
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      apply();
    };
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", apply);
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", apply);
    };
    // `apply` reads the latest anchor itself.
  }, []);
}
