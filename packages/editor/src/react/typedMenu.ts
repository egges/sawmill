import { useEffect, useState } from "react";

/** What a menu opened by typing (the slash menu, emoji) does with the keys while it's open. */
export interface TypedMenu {
  open: boolean;
  active: number;
  setActive: (index: number) => void;
  /** Handles a key press while the menu is open; true means it was handled. */
  onKey: (event: { key: string }) => boolean;
}

/**
 * A menu of `count` items for what's being typed from position `at` (null
 * when nothing is) on, with `query` typed so far: arrows move through the
 * items, Enter or Tab chooses one, Escape closes the menu until what opened
 * it is gone. With `columns`, the items are a grid: left and right move
 * along a row, up and down from row to row.
 */
export function useTypedMenu(
  at: number | null,
  query: string | undefined,
  count: number,
  choose: (index: number) => void,
  columns?: number,
): TypedMenu {
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const open = at !== null && count > 0 && dismissedAt !== at;

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (at === null) setDismissedAt(null);
  }, [at === null]);

  const current = Math.min(active, count - 1);
  const onKey = ({ key }: { key: string }) => {
    if (!open) return false;
    if (columns) {
      const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns } as Record<string, number>)[key];
      if (step) {
        setActive(Math.max(0, Math.min(count - 1, current + step)));
        return true;
      }
    }
    switch (key) {
      case "ArrowDown":
        setActive((current + 1) % count);
        return true;
      case "ArrowUp":
        setActive((current - 1 + count) % count);
        return true;
      case "Enter":
      case "Tab":
        choose(current);
        return true;
      case "Escape":
        setDismissedAt(at);
        return true;
      default:
        return false;
    }
  };
  return { open, active: current, setActive, onKey };
}
