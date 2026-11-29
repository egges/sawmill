import { describe, expect, it } from "vitest";
import { parseChangelog, pieces, releases, unseenRelease } from "./releaseNotes.ts";

const text = `# What's new

<!-- a note -->

## 0.3.0 — 29 November 2026

- **Chat.** Ask things.
- Faster.

## 0.2.0

- First.
`;

describe("release notes", () => {
  it("reads each version's items, newest first", () => {
    expect(parseChangelog(text)).toEqual([
      { version: "0.3.0", date: "29 November 2026", items: ["**Chat.** Ask things.", "Faster."] },
      { version: "0.2.0", date: "", items: ["First."] },
    ]);
  });

  it("reads the real changelog", () => {
    expect(releases.length).toBeGreaterThan(0);
    for (const r of releases) {
      expect(r.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(r.items.length).toBeGreaterThan(0);
    }
  });

  it("splits bold and code from plain text", () => {
    expect(pieces("**Chat.** Run `claude` now")).toEqual([
      { text: "Chat.", style: "bold" },
      { text: " Run " },
      { text: "claude", style: "code" },
      { text: " now" },
    ]);
  });

  it("points out the running version's notes until they're seen", () => {
    const all = parseChangelog(text);
    expect(unseenRelease("0.3.0", "0.2.0", all)?.version).toBe("0.3.0");
    expect(unseenRelease("0.3.0", "", all)?.version).toBe("0.3.0");
    expect(unseenRelease("0.3.0", "0.3.0", all)).toBeNull();
    expect(unseenRelease("0.3.0-4-g1a2b3c", "", all)).toBeNull();
  });
});
