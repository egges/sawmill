// The page that was open last in each workspace, kept on this device in the
// window's local storage, so the app starts where this person left it. Not
// part of the workspace: it never syncs.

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
