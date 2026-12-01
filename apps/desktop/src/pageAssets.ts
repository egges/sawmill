// Images and other files in a page's `assets/` folder, as the editor sees
// them: shown through the `page-asset:` protocol (src-tauri/src/page_assets.rs).
import { convertFileSrc } from "@tauri-apps/api/core";

/**
 * The file under the workspace's `pages/` that a link in page `pageId`
 * means (`assets/photo%201.png` → `<pageId>/assets/photo 1.png`), or null
 * for an address to load as it is (https:, data:) or one leading outside.
 */
export function assetPath(pageId: string, src: string): string | null {
  if (!src || /^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith("/") || src.startsWith("#")) return null;
  const parts = [pageId];
  for (const segment of src.split(/[?#]/)[0].split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (!parts.pop()) return null;
      continue;
    }
    try {
      parts.push(decodeURIComponent(segment));
    } catch {
      parts.push(segment);
    }
  }
  return parts.length ? parts.join("/") : null;
}

/** The address the editor loads an image in page `pageId` of the space `workspace` from. */
export function imageUrl(workspace: string, pageId: string, src: string): string {
  const path = assetPath(pageId, src);
  return path === null ? src : fileUrl(workspace, `pages/${path}`);
}

/**
 * The address of the file at `path` in the space `workspace`: in `pages/`,
 * or in the workspace's own `assets/` (its icon).
 */
export function fileUrl(workspace: string, path: string): string {
  return `${convertFileSrc(path, "page-asset")}?workspace=${encodeURIComponent(workspace)}`;
}

/** How many views show each page (`openPageView`'s key): the main view and the side peek can show the same one. */
const views = new Map<string, number>();

/**
 * Counts one more view showing the page `key` stands for (its space and id),
 * and returns what to call when that view closes.
 */
export function openPageView(key: string): () => void {
  views.set(key, (views.get(key) ?? 0) + 1);
  return () => {
    const left = (views.get(key) ?? 1) - 1;
    if (left) views.set(key, left);
    else views.delete(key);
  };
}

/** Whether any view shows the page `key` stands for. */
export function isPageOpen(key: string): boolean {
  return views.has(key);
}
