import { expect, test } from "vitest";
import { accessAdvice, folderName, githubOwner, folderOfRemote, isFolderRemote, isGitHubRemote } from "./remotes.ts";

test("folder remotes are .docsync folders on this device, as on the Rust side", () => {
  expect(isFolderRemote("/Users/ada/Dropbox/Notes.docsync")).toBe(true);
  expect(isFolderRemote("/Users/ada/Dropbox/Notes.docsync/")).toBe(true);
  expect(isFolderRemote("file:///Users/ada/Dropbox/Notes.docsync")).toBe(true);
  expect(isFolderRemote("C:\\Users\\ada\\OneDrive\\Notes.docsync")).toBe(true);
  expect(isFolderRemote("https://github.com/ada/notes.git")).toBe(false);
  expect(isFolderRemote("/Volumes/USB/notes.git")).toBe(false);
  expect(isFolderRemote(null)).toBe(false);
});

test("a folder remote's folder and name", () => {
  expect(folderOfRemote("/Users/ada/Dropbox/Work/Notes.docsync/")).toBe("/Users/ada/Dropbox/Work");
  expect(folderOfRemote("C:\\Users\\ada\\OneDrive\\Notes.docsync")).toBe("C:\\Users\\ada\\OneDrive");
  expect(folderName("file:///Users/ada/Dropbox/Notes.docsync")).toBe("Notes.docsync");
});

test("GitHub remotes", () => {
  expect(isGitHubRemote("https://github.com/ada/notes.git")).toBe(true);
  expect(isGitHubRemote("git@github.com:ada/notes.git")).toBe(false);
  expect(isGitHubRemote("https://gitlab.com/ada/notes.git")).toBe(false);
  expect(isGitHubRemote(null)).toBe(false);
});

test("advice when the remote refuses this device", () => {
  const github = "https://github.com/ada/notes.git";
  expect(accessAdvice(github, null)).toMatchObject({ label: "Sign in to sync", action: "signIn" });
  const signedIn = accessAdvice(github, "ada");
  expect(signedIn.label).toBe("Can't sync");
  expect(signedIn.text).toContain("@ada");
  expect(accessAdvice("https://gitlab.com/ada/notes.git", null).action).toBe(null);
});

test("advice for a GitHub repository Sawmill isn't allowed into", () => {
  const org = (login: string, allRepositories: boolean) => ({
    login,
    avatarUrl: "",
    allRepositories,
    manageUrl: `https://github.com/organizations/${login}/settings/installations/1`,
  });
  const access = {
    installed: true,
    allRepositories: false,
    manageUrl: "https://github.com/settings/installations/2",
    organizations: [org("Acme", false), org("open", true)],
    installUrl: "https://github.com/apps/sawmill/installations/new",
  };
  const advice = (owner: string, a = access) => accessAdvice(`https://github.com/${owner}/notes.git`, "ada", a);
  expect(advice("acme").action).toEqual({ label: "Choose repositories…", url: access.organizations[0]!.manageUrl });
  expect(advice("acme").text).toContain("chosen in Acme");
  expect(advice("Ada").action).toEqual({ label: "Choose repositories…", url: access.manageUrl });
  expect(advice("ada", { ...access, installed: false }).action).toMatchObject({ label: "Install on GitHub…" });
  expect(advice("elsewhere").action).toEqual({ label: "Install Sawmill there…", url: access.installUrl });
  // Sawmill sees all of it: the account itself may have no access.
  expect(advice("open").action).toBe("signIn");
  expect(githubOwner("https://github.com/acme/notes.git")).toBe("acme");
  expect(githubOwner("https://gitlab.com/acme/notes.git")).toBe(null);
});
