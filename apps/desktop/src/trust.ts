// Opening a folder the person chose. A workspace's folder comes with its
// own Git settings (.git/config), and those can start programs when Git
// runs there. The app writes them fresh for a workspace it makes or joins;
// for one that's already in a folder, the person says first that they
// trust it. The backend refuses without that (`check_trust`).

import { ask } from "@tauri-apps/plugin-dialog";
import { type WorkspaceInfo, api } from "./api.ts";

/** Whether `path` may open: at once when it's on this device's list or holds no workspace yet, else the person's answer. */
async function trusts(path: string): Promise<boolean> {
  if (!(await api.workspaceAsksTrust(path))) return true;
  return ask(
    `Opening a workspace runs Git in its folder, with the Git settings the folder came with. Those settings can start programs on your computer.\n\nOpen it only if you trust where it came from:\n${path}`,
    { title: "Trust this folder?", kind: "warning", okLabel: "Trust and Open" },
  );
}

/** Open the folder the person chose as a space; null when they don't trust it. */
export async function openFolder(path: string): Promise<WorkspaceInfo | null> {
  return (await trusts(path)) ? api.openWorkspace(path, true) : null;
}

/** The space listed at `from` is in the folder `to` now, which the person chose; null when they don't trust it. */
export async function locateFolder(from: string, to: string): Promise<WorkspaceInfo | null> {
  return (await trusts(to)) ? api.locateWorkspace(from, to, true) : null;
}
