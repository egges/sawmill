// The Trash of every open space as one list (TrashView.tsx). What's in it
// is read from each space's history (src-tauri/src/trash.rs).
import type { TrashItem } from "./api.ts";
import { chatWhen } from "./chat.ts";

/** An item and the space it's in, by folder. */
export type SpaceTrashItem = TrashItem & { space: string };

/** Every open space's items in one list, the last deleted first; spaces left out of `open` aren't there. */
export function allDeleted(bySpace: Record<string, TrashItem[]>, open: string[]): SpaceTrashItem[] {
  return open
    .flatMap((space) => (bySpace[space] ?? []).map((item) => ({ ...item, space })))
    .sort((a, b) => b.time - a.time);
}

/** Whether `query` is in an item's title or where it was, ignoring case. */
export function matches(item: TrashItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.title || "Untitled", item.parentTitle ?? ""].some((text) => text.toLowerCase().includes(q));
}

/** Where it was: "In Plans", "In Contacts" (a row), "Skill of Helper", "Database", "Agent"; null for a page at the top level. */
export function whereItWas(item: TrashItem): string | null {
  const parent = item.parentTitle === null ? null : item.parentTitle || "Untitled";
  if (item.kind === "skill") return parent === null ? "Skill" : `Skill of ${parent}`;
  if (item.kind === "table") return "Database";
  if (item.kind === "agent") return "Agent";
  return parent === null ? null : `In ${parent}`;
}

/** "In Plans · Yesterday by Ada": where it was, when it was deleted and by whom. */
export function trashLine(item: TrashItem, now = Date.now(), locale?: string): string {
  const deleted = `${chatWhen(item.time * 1000, now, locale)} by ${item.by || "someone"}`;
  const where = whereItWas(item);
  return where ? `${where} · ${deleted}` : deleted;
}

/** The keys of `items` by their space, to delete forever one call per space. */
export function keysBySpace(items: SpaceTrashItem[]): Map<string, string[]> {
  const keys = new Map<string, string[]>();
  for (const item of items) keys.set(item.space, [...(keys.get(item.space) ?? []), item.key]);
  return keys;
}
