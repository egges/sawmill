// The release notes: CHANGELOG.md at the top of the repo, built into the app.
// Shown under "What's New…" in the app menu, and pointed out once after an
// update.
import changelog from "../../../CHANGELOG.md?raw";
import { devicePref } from "./devicePref.ts";

export interface Release {
  version: string;
  /** What follows the version in its heading: the date. */
  date: string;
  /** One line each, in the changelog's Markdown. */
  items: string[];
}

/** Each `## <version> — <date>` section and its `- ` lines, newest first. */
export function parseChangelog(text: string): Release[] {
  const releases: Release[] = [];
  for (const line of text.split("\n")) {
    const heading = /^## (\S+)(?:\s+—\s+(.*))?$/.exec(line);
    if (heading) releases.push({ version: heading[1], date: heading[2] ?? "", items: [] });
    else if (line.startsWith("- ")) releases.at(-1)?.items.push(line.slice(2).trim());
  }
  return releases;
}

export const releases = parseChangelog(changelog);

/** An item's text in pieces: plain, **bold** or `code`. */
export type Piece = { text: string; style?: "bold" | "code" };

export function pieces(item: string): Piece[] {
  return item
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**")
        ? { text: part.slice(2, -2), style: "bold" }
        : part.startsWith("`")
          ? { text: part.slice(1, -1), style: "code" }
          : { text: part },
    );
}

/** The version whose notes this device saw last. */
export const notesSeen = devicePref("releaseNotesSeen", (saved) => saved ?? "", () => {});

/**
 * The release to point out: the running version's, when it has notes this
 * device hasn't seen. Development builds (`0.3.0-4-g1a2b3c`) have none.
 */
export function unseenRelease(running: string, seen: string, all = releases): Release | null {
  return seen === running ? null : (all.find((r) => r.version === running) ?? null);
}
