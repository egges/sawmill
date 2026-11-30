// Dragging a space's row in the sidebar to put the spaces in another order.
// The order is this device's own (`reorder_workspaces`), like the list itself.
import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";

/** How far the pointer moves before a press on a space's row becomes a drag. */
const DRAG_DISTANCE = 4;

/** `order` with `moved` put before `before` (null: at the end). */
export function reordered(order: string[], moved: string, before: string | null): string[] {
  const rest = order.filter((p) => p !== moved);
  const at = before === null ? rest.length : rest.indexOf(before);
  if (at < 0) return order;
  return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

interface Drag {
  space: string;
  /** The space it would go before; null for the end. */
  before: string | null;
  /** Where the line showing that goes, in the list's coordinates. */
  line: number;
  /** The pointer, for the ghost that follows it. */
  x: number;
  y: number;
}

/**
 * Pointer handlers for the spaces' list (`.tree`, with a `.space` per
 * space and its row in `.space-header`), the drag in progress, and whether
 * the last press was a drag (so it doesn't also open or close the space).
 */
export function useSpaceDrag(order: string[], onReorder: (order: string[]) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const press = useRef<{ space: string; y: number } | null>(null);
  const dragged = useRef(false);
  const current = useRef<Drag | null>(null);

  const target = (list: HTMLElement, space: string, x: number, y: number): Drag => {
    const box = list.getBoundingClientRect();
    const origin = box.top - list.scrollTop;
    const sections = [...list.querySelectorAll<HTMLElement>(":scope > .space")];
    for (const section of sections) {
      const rect = section.getBoundingClientRect();
      if (y < rect.top + rect.height / 2) return { space, before: section.dataset.space!, line: rect.top - origin, x, y };
    }
    const last = sections[sections.length - 1]?.getBoundingClientRect();
    return { space, before: null, line: (last?.bottom ?? box.top) - origin, x, y };
  };

  const stop = () => {
    press.current = null;
    current.current = null;
    setDrag(null);
  };

  const handlers = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      const el = e.target as HTMLElement;
      const row = el.closest<HTMLElement>(".space-header");
      // The row's buttons (other than the name) and the rename field do their own thing.
      if (e.button !== 0 || !row || el.closest(".icon-button, input")) return;
      const space = row.closest<HTMLElement>(".space")?.dataset.space;
      if (!space) return;
      // No text selection: it would follow the pointer over the sidebar.
      e.preventDefault();
      dragged.current = false;
      press.current = { space, y: e.clientY };
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const p = press.current;
      if (!p) return;
      // Let go outside the list before the drag began: there's no drag.
      if (e.buttons === 0) return stop();
      if (!current.current) {
        if (Math.abs(e.clientY - p.y) < DRAG_DISTANCE) return;
        // Only now, not on press: with the pointer captured, a click would
        // go to the list instead of the space's name.
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      dragged.current = true;
      const next = target(e.currentTarget, p.space, e.clientX, e.clientY);
      current.current = next;
      setDrag(next);
    },
    onPointerUp: () => {
      const d = current.current;
      stop();
      if (!d) return;
      const next = reordered(order, d.space, d.before);
      if (next.some((p, i) => p !== order[i])) onReorder(next);
    },
    onLostPointerCapture: () => {
      if (press.current) stop();
    },
  };

  return {
    drag,
    handlers,
    /** True once after a press that was a drag: the click that follows isn't one. */
    wasDrag: () => {
      const was = dragged.current;
      dragged.current = false;
      return was;
    },
  };
}
