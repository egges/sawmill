// Where this person left the window, kept on this device in the window's
// local storage: the page that was open last in each workspace, which
// workspace that was in, and which page trees were hidden. Not part of any
// workspace: it never syncs.

const KEY = (workspace: string) => `sawmill.lastPage.${workspace}`;

/** The page to open in the workspace at this path, if one was open before. */
export function readLastPage(workspace: string): string | null {
  try {
    return localStorage.getItem(KEY(workspace));
  } catch {
    return null;
  }
}

export function keepLastPage(workspace: string, page: string) {
  try {
    localStorage.setItem(KEY(workspace), page);
  } catch {
    // Not kept: the app starts without a page next time, nothing worse.
  }
}

const SPACE_KEY = "sawmill.lastSpace";

/** The workspace whose page was open last, to start in. */
export function readLastSpace(): string | null {
  try {
    return localStorage.getItem(SPACE_KEY);
  } catch {
    return null;
  }
}

export function keepLastSpace(workspace: string) {
  try {
    localStorage.setItem(SPACE_KEY, workspace);
  } catch {
    // Not kept: the app starts in the first workspace next time.
  }
}

const COLLAPSED_KEY = "sawmill.collapsedSpaces";

/** The workspaces whose page tree is hidden in the sidebar. */
export function readCollapsed(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((s) => typeof s === "string") : []);
  } catch {
    return new Set();
  }
}

export function keepCollapsed(spaces: Set<string>) {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...spaces]));
  } catch {
    // Not kept: every tree shows next time.
  }
}
