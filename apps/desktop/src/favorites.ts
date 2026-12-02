// A person's favorite pages. They're theirs alone, yet kept in each
// workspace (a file per person, `docsync::Workspace::favorites`), so their
// other devices show the same ones. Each open space's info lists its own.
import type { PageSummary, WorkspaceInfo } from "./api.ts";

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
export function favoritePages(open: WorkspaceInfo[], pages: Record<string, PageSummary[]>): Favorite[] {
  return open.flatMap((space) => {
    const list = pages[space.path];
    if (!list) return [];
    return space.favorites.flatMap((id) => {
      const page = list.find((p) => p.id === id);
      return page ? [{ space, page, hasPages: list.some((p) => p.parent === id && p.kind !== "row") }] : [];
    });
  });
}
