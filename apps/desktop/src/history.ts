// Back and forward, as in a browser: the places shown in the middle of the
// window (a page, an agent's page or one of its skills, the Inbox), in the
// order they were visited. Kept only while the window is open.

import type { AgentDoc } from "./AgentDocView.tsx";
import type { ItemRef } from "./inbox.ts";

export type Place =
  | { kind: "page"; space: string; page: string }
  | { kind: "agent"; space: string; agent: string; doc?: AgentDoc }
  | { kind: "inbox"; item: ItemRef | null };

export interface History {
  places: Place[];
  /** Where in `places` the window is; -1 while empty. */
  at: number;
}

export const NO_HISTORY: History = { places: [], at: -1 };

/** As many places as are kept; the oldest go first. */
const KEPT = 100;

export function samePlace(a: Place | null, b: Place | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `place` is shown now. Something new after going back drops what was ahead, as a browser does. */
export function visit(history: History, place: Place): History {
  if (samePlace(history.places[history.at] ?? null, place)) return history;
  const places = [...history.places.slice(0, history.at + 1), place].slice(-KEPT);
  return { places, at: places.length - 1 };
}

/**
 * Where back (-1) or forward (1) leads from `shown` (null with nothing
 * open), skipping places that are gone; null when there's nowhere.
 * With something other than the history's place shown (nothing, or a skill
 * being made), back starts at that place itself.
 */
export function step(history: History, by: -1 | 1, shown: Place | null, exists: (place: Place) => boolean): number | null {
  const off = !samePlace(history.places[history.at] ?? null, shown);
  for (let i = history.at + (off && by < 0 ? 0 : by); i >= 0 && i < history.places.length; i += by) {
    if (exists(history.places[i])) return i;
  }
  return null;
}
