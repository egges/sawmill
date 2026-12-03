import { expect, test } from "vitest";
import { cloudNames, joinable, joinableInCloud, otherWorkspaces, repoName, workspacesOn } from "./Welcome.tsx";

test("the welcome screen offers the known workspaces that aren't open", () => {
  const open = { path: "a", name: "a", icon: null, device: "Laptop", deviceId: "1", person: null, personId: null, favorites: [], remote: null, keptIn: null, insideCloud: null, movedTo: null };
  const entry = (path: string, info: typeof open | null = null) => ({ path, name: path, missing: false, info, lastOpened: 0 });
  expect(otherWorkspaces([entry("a", open), entry("b"), entry("c")]).map((e) => e.path)).toEqual(["b", "c"]);
});

test("GitHub workspaces this device already has aren't offered to join", () => {
  const known = [
    { path: "/a", name: "My Notes", missing: false, info: null, lastOpened: 0 },
    { path: "/b", name: "Gone", missing: true, info: null, lastOpened: 0 },
  ];
  const remote = (name: string) => ({ fullName: `ada/${name}`, name, cloneUrl: `https://github.com/ada/${name}.git` });
  expect(joinable([remote("my notes"), remote("Gone"), remote("Team")], known).map((r) => r.name)).toEqual([
    "Gone",
    "Team",
  ]);
});

test("cloud folders are named in a sentence", () => {
  expect(cloudNames(["Dropbox"])).toBe("Dropbox");
  expect(cloudNames(["iCloud Drive", "Dropbox"])).toBe("iCloud Drive or Dropbox");
  expect(cloudNames(["iCloud Drive", "Dropbox", "OneDrive"])).toBe("iCloud Drive, Dropbox or OneDrive");
});

test("workspaces in cloud folders this device already has aren't offered to join", () => {
  const known = [{ path: "/a", name: "My Notes", missing: false, info: null, lastOpened: 0 }];
  const found = (name: string) => ({ name, path: `/Dropbox/${name}.docsync`, cloud: "Dropbox" });
  expect(joinableInCloud([found("My Notes"), found("Team")], known).map((f) => f.name)).toEqual(["Team"]);
});

test("a repository name is made from the workspace name as the backend does", () => {
  expect(repoName("My Notes")).toBe("My-Notes");
  expect(repoName("  Team notes / 2026 ")).toBe("Team-notes-2026");
  expect(repoName("Ünïcode café")).toBe("n-code-caf");
  expect(repoName("???")).toBe("notes");
  expect(repoName("v1.2_final")).toBe("v1.2_final");
  expect(repoName("-.notes.-")).toBe("notes");
});

test("joining from GitHub lists the chosen owner's workspaces", () => {
  const remote = (fullName: string) => ({ fullName, name: fullName, cloneUrl: `https://github.com/${fullName}.git` });
  const found = [remote("ada/Notes"), remote("Acme/Handbook"), remote("acme/Sales"), remote("bob/Shared")];
  expect(workspacesOn(found, "acme", ["Acme"]).map((r) => r.fullName)).toEqual(["Acme/Handbook", "acme/Sales"]);
  // The user's own, and those others shared with them.
  expect(workspacesOn(found, null, ["Acme"]).map((r) => r.fullName)).toEqual(["ada/Notes", "bob/Shared"]);
  expect(workspacesOn(found, "other", ["Acme", "other"])).toEqual([]);
});
