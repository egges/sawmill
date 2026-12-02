// A person's favorite pages: theirs alone, so kept on this device with its
// list of workspaces (`set_favorite`), not in any workspace.
import type { PageSummary, WorkspaceEntry, WorkspaceInfo } from "./api.ts";

export interface Favorite {
  space: WorkspaceInfo;
  page: PageSummary;
  /** It has pages inside it: the sidebar's icon for a page without one of its own says so. */
  hasPages: boolean;
}

/**
 * The favorites to show: those of the open spaces whose page is there, in
 * the sidebar's order of spaces and, within one, the order they were added.
 * One whose page is gone stays kept, in case the page comes back.
 */
export function favoritePages(spaces: WorkspaceEntry[], pages: Record<string, PageSummary[]>): Favorite[] {
  return spaces.flatMap((entry) => {
    const space = entry.info;
    const list = pages[entry.path];
    if (!space || !list) return [];
    return entry.favorites.flatMap((id) => {
      const page = list.find((p) => p.id === id);
      return page ? [{ space, page, hasPages: list.some((p) => p.parent === id && p.kind !== "row") }] : [];
    });
  });
}

export const isFavorite = (spaces: WorkspaceEntry[], space: string, page: string) =>
  spaces.some((s) => s.path === space && s.favorites.includes(page));
