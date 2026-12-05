// Typed wrappers for the Rust commands in src-tauri/src/commands.rs.
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Place } from "./links.ts";

export interface WorkspaceInfo {
  path: string;
  name: string;
  /** An emoji, `fluent:<name>`, or `assets/<file>` for an image in the workspace's own folder. */
  icon: string | null;
  /** This device's name, as it appears with the person's in conflict blocks. Set in Settings. */
  device: string;
  /** What tells this device apart from others with the same name: the app install's id. */
  deviceId: string;
  /** Who new edits here are by, if anyone yet: set in Settings, filled in from GitHub or Git. */
  person: string | null;
  /** Their id, as conflict blocks record it: whose versions are "You". */
  personId: string | null;
  /** The pages this person marked as favorites here, by id, in the order they were added (favorites.ts). */
  favorites: string[];
  remote: string | null;
  /** Where it's kept besides this device: "Dropbox › Work", "GitHub", ... */
  keptIn: string | null;
  /** The cloud folder the workspace's own folder is in, which damages it. */
  insideCloud: string | null;
  /** Another device moved the workspace somewhere this device can't follow yet. */
  movedTo: MovedTo | null;
}

/** Where another device moved the workspace. */
interface MovedTo {
  /** "Dropbox › Work", "GitHub", ... */
  label: string;
  /** A folder (offer "Locate…") rather than a Git repository. */
  folder: boolean;
}

/** An installed cloud folder: iCloud Drive, Dropbox, OneDrive, ... */
export interface CloudFolder {
  name: string;
  path: string;
}

/** A workspace found in a cloud folder (a `*.docsync` folder), to join. */
export interface FoundWorkspace {
  name: string;
  path: string;
  /** The cloud folder's name. */
  cloud: string;
}

/** Where a folder is: "Dropbox › Work › Notes.docsync". */
export interface FolderPlace {
  /** The cloud folder it's in, if any. */
  cloud: string | null;
  label: string;
}

export interface CloudFolders {
  folders: CloudFolder[];
  workspaces: FoundWorkspace[];
}

/** A workspace this device knows: a space in the sidebar. */
export interface WorkspaceEntry {
  /** As the app opened it, when it's open: what names the space in every call. */
  path: string;
  /** Read fresh when the folder is there, else the name last seen. */
  name: string;
  /** The folder is gone or no longer holds a workspace: offer "Locate…". */
  missing: boolean;
  /** The space as it's open; null while it's closed (missing, or it didn't open). */
  info: WorkspaceInfo | null;
  /** Milliseconds since the Unix epoch. */
  lastOpened: number;
}

export interface PageSummary {
  id: string;
  title: string;
  /** Never points at a missing page: orphans come back as top-level pages. */
  parent: string | null;
  /**
   * "database": the page shows a database as a table or board instead of
   * text. "row": a database's row, which is a page too; the sidebar leaves
   * them out, and their parent is the page that shows their database.
   */
  kind: "page" | "database" | "row";
  /** The database a database page shows, once chosen. */
  database: string | null;
  /** Where it was put by hand among the pages next to it; pages without one come after, by name. */
  position: number | null;
  /** An emoji, `fluent:<name>` for an icon, or `assets/<file>` for an image in the page's folder. */
  icon: string | null;
}

/** Something deleted, in a space's Trash (src-tauri/src/trash.rs). */
export interface TrashItem {
  /** What names it, to restore it or delete it forever. */
  key: string;
  /** "database": a page that showed one; "table": a database deleted on its own, with its rows; "agent": with its skills and own databases. */
  kind: "page" | "database" | "row" | "table" | "skill" | "agent";
  id: string;
  title: string;
  /** An emoji or `fluent:<name>`. */
  icon: string | null;
  /** What it was in, when that's still there: a page's parent, a row's database, a skill's agent. */
  parent: string | null;
  parentTitle: string | null;
  /** When it was deleted, in seconds since the epoch. */
  time: number;
  /** Who deleted it: a person, an agent, or a device. */
  by: string;
}

/** A place in a page's text where a search query appears. */
export interface TextMatch {
  page: string;
  before: string;
  matched: string;
  after: string;
  /** How many times the query appears in the page. */
  count: number;
}

/** A text that links to another, with the sentence around its link: the text before it, the link's own, and after. */
export interface Backlink {
  from: Place;
  before: string;
  linked: string;
  after: string;
}

export interface ConflictVersion {
  /** Who wrote it, as plain text: "Anna Smith (Laptop)". */
  label: string;
  /** The same in parts, when the block says: the person, if they were signed in, and their device. */
  person: string | null;
  /** Tells people with the same name apart (see `WorkspaceInfo.personId`). */
  personId: string | null;
  device: string | null;
  /** Tells devices with the same name apart: the app install's id (`WorkspaceInfo.deviceId`). */
  deviceId: string | null;
  text: string;
}

export interface Conflict {
  versions: ConflictVersion[];
}

export interface Page {
  id: string;
  title: string;
  body: string;
  conflicts: Conflict[];
  /** An emoji, `fluent:<name>` for an icon, or `assets/<file>` for an image in the page's folder. */
  icon: string | null;
  display: PageDisplay;
  /** Set for a page that shows a database instead of text. */
  database: DatabasePageInfo | null;
  /** Set when the page is a row of a database. Only a row has properties: its cells but the title. */
  row: { database: string; name: string; properties: PageProperties } | null;
  /** Opening it moved front matter into the page's metadata, which may have changed its title. */
  metaChanged: boolean;
}

/** A row's properties: its database's columns, and their values by column id. */
export interface PageProperties {
  columns: Column[];
  values: Record<string, unknown>;
}

/** What a database page shows; see docsync::database_page. */
export interface DatabasePageInfo {
  /** The database; null while the user is choosing one. */
  id: string | null;
  /** False when that database was deleted (here or on another device). */
  exists: boolean;
  /** In tab order; never empty. */
  views: View[];
}

export type ViewType = "table" | "board";

/** One way of looking at a database page's rows. Syncs with the page, so everyone sees the same. */
export interface View {
  id: string;
  name: string;
  type: ViewType;
  position: number | null;
  sort: { column: string; direction: "asc" | "desc" } | null;
  /** The column a board groups its cards by. */
  groupBy: string | null;
}

/** What importing Markdown files and folders created. */
export interface ImportResult {
  /** The pages made for what was chosen; their subpages are inside them. */
  pages: string[];
  pageCount: number;
  /** Images and other files copied into the pages. */
  assetCount: number;
  /** Names of files that couldn't be imported. */
  skipped: string[];
}

/** How a page is shown; null is the default. Syncs with the page. */
export interface PageDisplay {
  /** "full": as wide as the window. */
  width: "full" | null;
  textSize: "small" | "large" | null;
}

export type PageDisplayKey = keyof PageDisplay;

export type WriteResult =
  | { status: "written"; conflicts: Conflict[] }
  | { status: "merged"; page: Page }
  | { status: "gone" };

/** What saving a text did: a page's body, an agent's skill or notes. Merged, only the text comes back. */
export type TextWrite =
  | { status: "written"; conflicts: Conflict[] }
  | { status: "merged"; page: Pick<Page, "body" | "conflicts"> }
  | { status: "gone" };

type SyncState = "localOnly" | "syncing" | "synced" | "offline" | "noAccess" | "error";

export interface SyncStatus {
  state: SyncState;
  message: string | null;
  /** Milliseconds since the Unix epoch. */
  lastSynced: number | null;
  /** Conflicts the last sync kept both versions of. */
  conflicts: number;
}

/** The GitHub account this device is signed in to. */
export interface GitHubUser {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
}

/** A sign-in code to enter at `verificationUri`. */
export interface DeviceCode {
  userCode: string;
  verificationUri: string;
  /** Seconds until the code expires. */
  expiresIn: number;
}

/** Where the GitHub App is installed. */
export interface GitHubAccess {
  /** On the user's own account. */
  installed: boolean;
  allRepositories: boolean;
  /** Install it, or choose its repositories. */
  manageUrl: string;
  /** Organizations it's installed on, where new spaces can go too. */
  organizations: GitHubOrganization[];
  /** Install it on another account, such as an organization the user owns. */
  installUrl: string;
}

/** An organization the GitHub App is installed on. */
export interface GitHubOrganization {
  login: string;
  avatarUrl: string;
  allRepositories: boolean;
  manageUrl: string;
}

/** A workspace on GitHub this device could join. */
export interface RemoteWorkspace {
  /** "ada/My-Notes". */
  fullName: string;
  name: string;
  cloneUrl: string;
}

interface NewGitHubWorkspace {
  workspace: WorkspaceInfo;
  fullName: string | null;
  /** Why the repo wasn't created; the workspace is then only on this device. */
  problem: string | null;
  reachable: boolean;
  manageUrl: string | null;
}

/** What deleting the open workspace would mean. */
export interface DeletionInfo {
  name: string;
  path: string;
  remote: string | null;
  /** "owner/repo" when the remote is a GitHub repo on the user's own account that the app could delete. */
  githubRepo: string | null;
  /** Work that isn't on the remote (or no remote): deleting would lose it. */
  unsynced: boolean;
}

interface CreatedRepo {
  workspace: WorkspaceInfo;
  /** "ada/My-Notes". */
  fullName: string;
  /** False when the app can only reach chosen repositories and this isn't one yet. */
  reachable: boolean;
  manageUrl: string;
}

/** What concerns the app as a whole: the list of spaces, making and joining them, GitHub. */
export const api = {
  /** Open every space on this device's list that isn't open yet; the list, in the sidebar's order. */
  openWorkspaces: () => invoke<WorkspaceEntry[]>("open_workspaces"),
  /**
   * Whether to ask before opening this folder: it holds a workspace that
   * isn't on this device's list (see `openFolder` in trust.ts).
   */
  workspaceAsksTrust: (path: string) => invoke<boolean>("workspace_asks_trust", { path }),
  /**
   * Open a space and add it to the list (or open it again where it was).
   * `trusted`: the person agreed to open a workspace from elsewhere; a
   * folder the person chose goes through `openFolder` (trust.ts) instead.
   */
  openWorkspace: (path: string, trusted = false) => invoke<WorkspaceInfo>("open_workspace", { path, trusted }),
  cloneWorkspace: (url: string, path: string) => invoke<WorkspaceInfo>("clone_workspace", { url, path }),
  /** A new workspace in the app's own data folder. */
  createWorkspace: (name: string) => invoke<WorkspaceInfo>("create_workspace", { name }),
  /** Join from `url`, keeping this device's copy in the app's own data folder. */
  joinWorkspace: (url: string) => invoke<WorkspaceInfo>("join_workspace", { url }),
  /** Rename this device, in every workspace on it. An empty name goes back to the computer's own. */
  setDeviceName: (name: string) => invoke<void>("set_device_name", { name }),
  /**
   * The name new edits are by, on every workspace on this device. An empty
   * one goes back to the name from GitHub or Git.
   */
  setPersonName: (name: string) => invoke<void>("set_person_name", { name }),
  /** Known workspaces, in the sidebar's order, with what's open. */
  listWorkspaces: () => invoke<WorkspaceEntry[]>("list_workspaces"),
  /** Put the sidebar's spaces in this order, by folder. */
  reorderWorkspaces: (order: string[]) => invoke<void>("reorder_workspaces", { order }),
  /** Add a page to this person's favorites in a space, on all their devices, or take it off them. */
  setFavorite: (workspace: string, page: string, favorite: boolean) =>
    invoke<WorkspaceInfo>("set_favorite", { workspace, page, favorite }),
  /** Take a workspace off the list; its files stay where they are. */
  forgetWorkspace: (path: string) => invoke<void>("forget_workspace", { path }),
  /** The workspace listed at `from` is now in `to`: open it there. Called through `locateFolder` (trust.ts). */
  locateWorkspace: (from: string, to: string, trusted = false) =>
    invoke<WorkspaceInfo>("locate_workspace", { from, to, trusted }),
  /** Installed cloud folders and the workspaces in them. */
  cloudFolders: () => invoke<CloudFolders>("cloud_folders"),
  /** Where a new `<name>.docsync` folder in `folder` would go. */
  folderRemotePlace: (folder: string, name: string) => invoke<FolderPlace>("folder_remote_place", { folder, name }),
  /** Where a folder is: "Dropbox › Work". */
  folderPlace: (folder: string) => invoke<FolderPlace>("folder_place", { folder }),
  /** The `.docsync` folders to join at a chosen folder: itself, or those below it. */
  workspacesInFolder: (folder: string) => invoke<FoundWorkspace[]>("workspaces_in_folder", { folder }),
  /** A new workspace that syncs through `<folder>/<name>.docsync`. */
  createFolderWorkspace: (name: string, folder: string) =>
    invoke<WorkspaceInfo>("create_folder_workspace", { name, folder }),
  githubAccount: () => invoke<GitHubUser | null>("github_account"),
  /** `attempt` is any number new to this run; pass it to finish and cancel too. */
  /** "browser" when this build signs in through the browser, "code" for the device flow. */
  githubSignInMode: () => invoke<"browser" | "code">("github_sign_in_mode"),
  /** Sign in through the browser, then install the app if needed; null when cancelled. */
  githubSignInBrowser: (attempt: number) => invoke<GitHubUser | null>("github_sign_in_browser", { attempt }),
  githubWorkspaces: () => invoke<RemoteWorkspace[]>("github_workspaces"),
  /** A new workspace that syncs with a new private repo. */
  /** `owner`: an organization's login, or null for the user's own account. */
  createGitHubWorkspace: (name: string, repo: string, owner: string | null) =>
    invoke<NewGitHubWorkspace>("create_github_workspace", { name, repo, owner }),
  githubSignInStart: (attempt: number) => invoke<DeviceCode>("github_sign_in_start", { attempt }),
  /** Waits until the code is approved on GitHub; null when cancelled. */
  githubSignInFinish: (attempt: number) => invoke<GitHubUser | null>("github_sign_in_finish", { attempt }),
  githubSignInCancel: (attempt: number) => invoke<void>("github_sign_in_cancel", { attempt }),
  githubSignOut: () => invoke<void>("github_sign_out"),
  githubAccess: () => invoke<GitHubAccess>("github_access"),
  /** The first page is on screen: the first syncs may start. */
  workspaceShown: () => invoke<void>("workspace_shown"),
};

const spaces = new Map<string, ReturnType<typeof makeSpaceApi>>();

/**
 * What concerns one space, named by its folder (`WorkspaceInfo.path`): its
 * pages, databases, chats and sync. The same object each time for a space,
 * so it can be a dependency of an effect.
 */
export function spaceApi(workspace: string) {
  let found = spaces.get(workspace);
  if (!found) spaces.set(workspace, (found = makeSpaceApi(workspace)));
  return found;
}

export type SpaceApi = ReturnType<typeof spaceApi>;

function makeSpaceApi(workspace: string) {
  const call = <T>(command: string, args: Record<string, unknown> = {}) => invoke<T>(command, { workspace, ...args });
  // A file's bytes go as the body, so what else the command needs goes in headers.
  const addAsset = async (file: File, to: { page?: string; agent?: string }) =>
    invoke<string>("add_page_asset", new Uint8Array(await file.arrayBuffer()), {
      headers: { workspace: encodeURIComponent(workspace), ...to, name: encodeURIComponent(file.name || "image") },
    });
  const api = {
    workspace,
    /** The space, read fresh: a sync may have renamed it. */
    workspaceInfo: () => call<WorkspaceInfo>("workspace_info"),
    showWorkspaceFolder: () => call<void>("show_workspace_folder"),
    /** Rename the workspace on every device; folders and remotes keep their names. */
    renameWorkspace: (name: string) => call<WorkspaceInfo>("rename_workspace", { name }),
    /** An emoji, `fluent:<name>`, or `assets/<file>` (from `addWorkspaceAsset`); null removes it. */
    setWorkspaceIcon: (icon: string | null) => call<WorkspaceInfo>("set_workspace_icon", { icon }),
    /** Close it and take it off the list; its files stay. */
    closeWorkspace: () => call<void>("close_workspace"),
    /** Move it into a new folder inside `parent`. On failure it reopens where it was. */
    moveWorkspace: (parent: string) => call<WorkspaceInfo>("move_workspace", { parent }),
    workspaceDeletionInfo: () => call<DeletionInfo>("workspace_deletion_info"),
    /** Move its folder to the Trash (and with `deleteRepo`, delete its GitHub repo first). */
    deleteWorkspace: (deleteRepo: boolean) => call<void>("delete_workspace", { deleteRepo }),
    setRemote: (url: string | null) => call<WorkspaceInfo>("set_remote", { url }),
    /** Sync through a new `.docsync` folder in `folder`, instead of where it synced. */
    syncThroughFolder: (folder: string) => call<WorkspaceInfo>("sync_through_folder", { folder }),
    /** The sync folder moved: sync with it at `folder` (the `.docsync` folder or one above it). */
    locateSyncFolder: (folder: string) => call<WorkspaceInfo>("locate_sync_folder", { folder }),
    /** Move it out of the cloud folder it's in, syncing through it instead. */
    moveOutOfCloud: () => call<WorkspaceInfo>("move_out_of_cloud"),
    /** A private repo for it, which it then syncs with instead of where it synced. */
    /** `owner`: an organization's login, or null for the user's own account. */
    githubCreateRepo: (repo: string, owner: string | null) => call<CreatedRepo>("github_create_repo", { repo, owner }),
    syncStatus: () => call<SyncStatus | null>("sync_status"),
    syncNow: () => call<void>("sync_now"),
    /** Files changed on disk in this space: a sync pulled changes in, or another program edited them. */
    onChanged: (handler: () => void): Promise<UnlistenFn> =>
      listen<string>("workspace-changed", (e) => e.payload === workspace && handler()),
    listPages: () => call<PageSummary[]>("list_pages"),
    readPage: (id: string) => call<Page>("read_page", { id }),
    searchText: (query: string) => call<TextMatch[]>("search_text", { query }),
    /** The pages, agents' notes and skills that link to `to`. */
    backlinks: (to: Place) => call<Backlink[]>("backlinks", { to }),
    writePage: (id: string, base: string, body: string) => call<WriteResult>("write_page", { id, base, body }),
    /** Save a pasted or dropped file in the page's `assets/`; returns the link to it for the page's text. */
    addPageAsset: (page: string, file: File) => addAsset(file, { page }),
    /** Save an uploaded file in the workspace's own `assets/`; returns `assets/<file>`. */
    addWorkspaceAsset: (file: File) => addAsset(file, {}),
    /** Delete the files in the page's `assets/` that its text and icon no longer link to. */
    removeUnusedPageAssets: (id: string) => call<void>("remove_unused_page_assets", { id }),
    /** Copy the file at `path` in the workspace (`pages/` + `assetPath`) to `dest`. */
    savePageAsset: (path: string, dest: string) => call<void>("save_page_asset", { path, dest }),
    createPage: (title: string, parent: string | null) => call<string>("create_page", { title, parent }),
    /** Put a page under `parent` (null: the top level) with these positions; null removes one. */
    movePage: (id: string, parent: string | null, positions: Record<string, number | null>) =>
      call<void>("move_page", { id, parent, positions }),
    importMarkdown: (sources: string[], parent: string | null) =>
      call<ImportResult>("import_markdown", { sources, parent }),
    /** A page that shows a database. With no databases yet in the workspace it gets a new one; otherwise it asks. */
    createDatabasePage: (title: string, parent: string | null) =>
      call<string>("create_database_page", { title, parent }),
    setPageDatabase: (id: string, database: string) => call<void>("set_page_database", { id, database }),
    /** Add or change a database page's view, or remove it with null. */
    setPageView: (id: string, viewId: string, view: View | null) => call<void>("set_page_view", { id, viewId, view }),
    /**
     * A row's properties: its database's columns, so adding or deleting
     * one does it for every row. Other pages have none.
     */
    addProperty: (id: string, name: string, type: ColumnType) => call<string>("add_page_property", { id, name, kind: type }),
    updateProperty: (id: string, key: string, change: ColumnChange) =>
      call<void>("update_page_property", {
        id,
        key,
        name: change.name ?? null,
        kind: change.type ?? null,
        position: change.position ?? null,
        options: change.options ?? null,
      }),
    deleteProperty: (id: string, key: string) => call<void>("delete_page_property", { id, key }),
    /** null empties it. A select value that isn't a choice yet becomes one. */
    setProperty: (id: string, key: string, value: CellValue | null) =>
      call<void>("set_page_property_value", { id, key, value }),
    /** Renames a page, or sets a row's title cell. */
    renamePage: (id: string, title: string) => call<void>("rename_page", { id, title }),
    /** An emoji, `fluent:<name>`, or `assets/<file>` (from `addPageAsset`); null removes it. */
    setPageIcon: (id: string, icon: string | null) => call<void>("set_page_icon", { id, icon }),
    setPageDisplay: <K extends PageDisplayKey>(id: string, key: K, value: PageDisplay[K]) =>
      call<void>("set_page_display", { id, key, value }),
    /**
     * Move a page to the Trash, with the pages inside it. A database page takes its database along,
     * unless another page shows it too. A row is taken out of its database.
     */
    deletePage: (id: string) => call<void>("delete_page", { id }),
    /** What's in the Trash, the last deleted first. */
    trash: () => call<TrashItem[]>("trash_list"),
    /** Bring back an item from the Trash: a page with what was deleted with it, under its old parent if that's there. */
    restore: (key: string) => call<TrashItem>("trash_restore", { key }),
    /** Take items out of the Trash for good, on every device. */
    deleteForever: (keys: string[]) => call<void>("trash_forget", { keys }),
    resolveConflict: (id: string, index: number, keep: number) => call<Page>("resolve_conflict", { id, index, keep }),
  };
  const dbApi = {
    list: () => call<DatabaseSummary[]>("list_databases"),
    read: (id: string) => call<Database>("read_database", { id }),
    /** A new database with one text column, "Name". */
    create: (name: string) => call<string>("create_database", { name }),
    rename: (id: string, name: string) => call<void>("rename_database", { id, name }),
    remove: (id: string) => call<void>("delete_database", { id }),
    addColumn: (db: string, name: string, type: ColumnType) => call<string>("add_column", { db, name, kind: type }),
    updateColumn: (db: string, column: string, change: ColumnChange) =>
      call<void>("update_column", {
        db,
        column,
        name: change.name ?? null,
        kind: change.type ?? null,
        position: change.position ?? null,
        options: change.options ?? null,
      }),
    deleteColumn: (db: string, column: string) => call<void>("delete_column", { db, column }),
    addRow: (db: string) => call<string>("add_row", { db }),
    /** null empties the cell. A select value that isn't a choice yet becomes one. */
    setCell: (db: string, row: string, column: string, value: CellValue | null) =>
      call<void>("set_cell", { db, row, column, value }),
    /** Put rows at positions in a view ordered by hand, by row id. */
    setRowPositions: (db: string, view: string, positions: Record<string, number>) =>
      call<void>("set_row_positions", { db, view, positions }),
    deleteRow: (db: string, row: string) => call<void>("delete_row", { db, row }),
  };
  /**
   * Chats with Sawyer or the space's agents, kept on this device
   * (src-tauri/src/chat.rs). Several can be answering at once.
   */
  const chatApi = {
    /** Every chat, the one asked in last first, and the connected AI's name (null: nobody to ask). */
    list: () => call<{ chats: ChatSummary[]; ai: string | null }>("chat_list"),
    read: (chat: string) => call<ChatTurn[]>("chat_read", { chat }),
    /**
     * Ask the next question of `chat`, or the first of a new one with
     * `agent` (null: Sawyer); a new chat is named by when it started
     * (`newChatId`). `page` is the one that's open. The turn comes back at
     * the end, also when the answer failed or was stopped (`stop`): it says
     * so itself.
     */
    ask: (
      chat: string,
      agent: string | null,
      question: string,
      page: string | null,
      onProgress: (progress: ChatProgress) => void,
    ) => {
      const channel = new Channel<ChatProgress>();
      channel.onmessage = onProgress;
      return call<ChatTurn>("chat_ask", { chat, agent, question, page, onProgress: channel });
    },
    /** Stop the answer being written in `chat`. */
    stop: (chat: string) => call<void>("chat_stop", { chat }),
    /** Say whether the answer being written in `chat` may do what it asked (`ChatAsking`). */
    answer: (chat: string, asking: string, yes: boolean) => call<void>("chat_answer", { chat, asking, yes }),
    /** Forget a chat on this device. */
    delete: (chat: string) => call<void>("chat_delete", { chat }),
  };
  /** The space's agents (src-tauri/src/agents.rs). */
  const agentApi = {
    /** Every agent, by name, for the sidebar and the chat's picker. */
    list: () => call<AgentSummary[]>("agent_list"),
    /** One agent, for its page. */
    read: (id: string) => call<AgentDetails>("agent_read", { id }),
    /** Change its name or its icon (null removes it), by hand. The line on what it does is the AI's. */
    set: (id: string, field: "name" | "icon", value: string | null) => call<void>("agent_set", { id, field, value }),
    /** Give one of its skills a new title. */
    setSkillTitle: (id: string, skill: string, title: string) =>
      call<void>("agent_set_skill_title", { id, skill, title }),
    /** Make a skill titled `title`, with no instructions yet; returns its id, which comes from the title. */
    newSkill: (id: string, title: string) => call<string>("agent_new_skill", { id, title }),
    /** Move it to the Trash, with its skills, notes, runs, Inbox items and own databases. */
    remove: (id: string) => call<void>("agent_delete", { id }),
    /** Move one of its skills to the Trash. */
    deleteSkill: (id: string, skill: string) => call<void>("agent_delete_skill", { id, skill }),
    /** Save a skill's instructions edited from `base`; merged with a change on disk, as a page is. */
    writeSkill: (id: string, skill: string, base: string, body: string) =>
      call<TextWrite>("agent_write_skill", { id, skill, base, body }),
    /** Save its notes edited from `base`. */
    writeNotes: (id: string, base: string, body: string) => call<TextWrite>("agent_write_notes", { id, base, body }),
    /** Have the AI write the skill's line and the agent's again, after the skill was changed by hand. */
    summarize: (id: string, skill: string) => call<void>("agent_summarize", { id, skill }),
    /** What it may use on this device besides the pages (src-tauri/src/agents/device.rs). */
    device: (id: string) => call<DeviceAccess>("agent_device", { id }),
    /** Set what it may use on this device; returns it as kept. */
    setDevice: (id: string, access: DeviceAccess) => call<DeviceAccess>("agent_set_device", { id, access }),
    /** Save an uploaded icon in the agent's `assets/`; returns `assets/<file>`. */
    addAsset: (id: string, file: File) => addAsset(file, { agent: id }),
  };
  /** The space's part of the Inbox: what its agents have for a person (src-tauri/src/inbox.rs). */
  const inboxApi = {
    /** The open items, the last updated first. */
    list: () => call<InboxItem[]>("inbox_list"),
    /** Mark an agent's item done: it leaves the Inbox, on every device. */
    done: (agent: string, id: string) => call<void>("inbox_done", { agent, id }),
    /**
     * Answer the decisions of an agent's items, one or several at once:
     * they leave the Inbox, and the agent carries on from the answers in
     * the new chat `chat`, which shows `said` as what was asked. As a
     * chat's question, `onProgress` gets what happens and the turn comes
     * back at the end. Answers that don't reach the agent put the items
     * back.
     */
    answer: (
      chat: string,
      agent: string,
      answers: { id: string; options: string[] }[],
      said: string,
      onProgress: (progress: ChatProgress) => void,
    ) => {
      const channel = new Channel<ChatProgress>();
      channel.onmessage = onProgress;
      return call<ChatTurn>("inbox_answer", { chat, agent, answers, said, onProgress: channel });
    },
  };
  /** The connected AI, asked about this space. */
  const askApi = {
    /**
     * Ask the connected AI about the workspace. `onEvent` gets the answer
     * as it's written; the whole answer (Markdown) comes back at the end.
     */
    ask: (prompt: string, onEvent: (event: AiEvent) => void) => {
      const channel = new Channel<AiEvent>();
      channel.onmessage = onEvent;
      return call<{ text: string }>("ai_ask", { prompt, onEvent: channel }).then((answer) => answer.text);
    },
    /**
     * Have the connected AI rewrite `text`, a piece of a page as Markdown, as
     * `instruction` says: a writing command on selected text
     * (src-tauri/src/ai/writing.rs). `onText` gets what's written so far; all
     * of it comes back at the end. It only answers: it can't reach the workspace.
     */
    write: (instruction: string, text: string, onText: (soFar: string) => void) => {
      const channel = new Channel<string>();
      let soFar = "";
      channel.onmessage = (piece) => onText((soFar += piece));
      return call<string>("ai_write", { instruction, text, onText: channel });
    },
  };
  return { ...api, db: dbApi, chat: chatApi, agents: agentApi, inbox: inboxApi, ai: askApi };
}

/** What a database column holds; see docsync::database. */
/** "title" is a database's title column: one per database, whose cell is the row page's title. */
export type ColumnType = "title" | "text" | "number" | "checkbox" | "select" | "date" | "url";

/** A cell's stored value: a string (text, url, select, "YYYY-MM-DD" date), number or boolean. */
export type CellValue = string | number | boolean;

export interface DatabaseSummary {
  id: string;
  name: string;
  columns: number;
  rows: number;
}

export interface Column {
  id: string;
  name: string;
  type: ColumnType;
  /** Sort key for the column order; null sorts last. */
  position: number | null;
  /** The choices of a select column. */
  options: string[];
}

export interface Row {
  id: string;
  /** Sort key for the row order (the order a database's `rows` are in); null sorts last. */
  position: number | null;
  /** Sort keys in views ordered by hand (a board's cards), by view id; see boards.ts. */
  positions: Record<string, number>;
  /**
   * Keyed by column id; an empty cell has no key. May hold cells of removed
   * columns, or a value of another type than its column's after a type change.
   */
  cells: Record<string, unknown>;
}

export interface Database {
  id: string;
  name: string;
  /** In display order. */
  columns: Column[];
  /** In display order. */
  rows: Row[];
  /** The database's folder on disk. */
  path: string;
}

export interface ColumnChange {
  name?: string;
  type?: ColumnType;
  position?: number;
  options?: string[];
}

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  id: number;
  /** Milliseconds since the Unix epoch. */
  time: number;
  level: LogLevel;
  source: string;
  message: string;
}

export interface DevInfo {
  /** Whether the developer panel is available (debug builds, or DOCSYNC_DEV=1). */
  enabled: boolean;
  version: string;
  debugBuild: boolean;
  os: string;
  git: string | null;
  workspaces: WorkspaceInfo[];
}

export const devApi = {
  info: () => invoke<DevInfo>("dev_info"),
  entries: () => invoke<LogEntry[]>("dev_log_entries"),
  clear: () => invoke<void>("dev_log_clear"),
  add: (level: LogLevel, source: string, message: string) => invoke<void>("dev_log_add", { level, source, message }),
  /** Show the log file, which every build writes, in Finder. */
  showLogFile: () => invoke<void>("show_log_file"),
};

/** Whether an AI provider can work on this device right now. */
export type AiStatus =
  /** It isn't on this device. */
  | { state: "missing" }
  /** It's here, but not signed in. */
  | { state: "signedOut"; version: string }
  /** `account` is whose account it uses; `plan` is "Claude Pro", when there is one. */
  | { state: "ready"; version: string; account: string | null; plan: string | null }
  /** It's here, but something is wrong with it. */
  | { state: "broken"; problem: string };

/** An AI the app can work with (src-tauri/src/ai.rs): Claude, for now. */
export interface AiProvider {
  id: string;
  name: string;
  /** One sentence: what it is and whose account it uses. */
  description: string;
  /** Where to get it when it isn't on this device. */
  getUrl: string;
  status: AiStatus;
  /** The person said the app may use it, on this device. */
  connected: boolean;
}

/** What happens while the AI answers: the next piece of text, or a workspace tool it started using. */
type AiEvent = { type: "text"; text: string } | { type: "tool"; name: string };

export const aiApi = {
  providers: () => invoke<AiProvider[]>("ai_providers"),
  /** Let the app use a provider that's ready. */
  connect: (id: string) => invoke<AiProvider>("ai_connect", { id }),
  /** Stop the app from using it. The provider's own sign-in stays. */
  disconnect: (id: string) => invoke<AiProvider>("ai_disconnect", { id }),
  /** Opens the provider's sign-in in the browser; resolves when that's done or cancelled. */
  signIn: (id: string) => invoke<AiProvider>("ai_sign_in", { id }),
  signInCancel: () => invoke<void>("ai_sign_in_cancel"),
  /** Stop the answer being written here or for a writing command. A chat's has `chat.stop`. */
  stop: () => invoke<void>("ai_stop"),
  /** What Sawyer may use on this device, besides the pages. */
  sawyerDevice: () => invoke<DeviceAccess>("sawyer_device"),
  /** Set what Sawyer may use on this device; returns it as kept. */
  setSawyerDevice: (access: DeviceAccess) => invoke<DeviceAccess>("sawyer_set_device", { access }),
};

/** Something the AI did in the workspace for an answer (src-tauri/src/chat/steps.rs). */
export interface ChatStep {
  /** What it did, read before `what`: "Read", "Created", "Searched for". */
  did: string;
  /** What it did that to, as it was called then: a page's title, the words searched for. */
  what?: string;
  /** The page to open for it. */
  page?: string;
  /** It made or changed something. */
  changed: boolean;
  /** The tool refused: nothing was read or changed. */
  failed: boolean;
}

/** A question in the chat and what came of it. */
export interface ChatTurn {
  question: string;
  /** Milliseconds since the Unix epoch. */
  asked: number;
  /** Markdown; as far as it got, when it was stopped or failed. */
  answer: string;
  steps: ChatStep[];
  /** Why there's no whole answer. */
  problem?: string;
  /** The person stopped it. */
  stopped: boolean;
}

/** Something an agent asks to do on this device, waiting for the person's yes (src-tauri/src/chat/steps.rs). */
export interface ChatAsking {
  /** What the answer goes to. */
  id: string;
  /** What it wants to do, read before `what`: "Run the command". */
  does: string;
  /** What to, whole: the command, the file, the address. */
  what?: string | null;
  /** Why, as it says it. */
  why?: string | null;
}

/**
 * What happens while an answer is written: the next piece of text, a step
 * that's done, or something it asks the person first.
 */
export type ChatProgress =
  | { type: "text"; text: string }
  | { type: "step"; step: ChatStep }
  | { type: "asking"; asking: ChatAsking };

/** Whether the AI may use something on this device, and whether it asks first (src-tauri/src/ai/device.rs). */
export type Allow = "off" | "ask" | "always";

/** A folder outside the spaces the AI may work in: it reads there freely, and changes files asking first unless `always`. */
export interface DeviceFolder {
  path: string;
  always: boolean;
}

/** What Sawyer or an agent may use on this device, besides the pages. Files in a folder of its own it always has. */
export interface DeviceAccess {
  commands: Allow;
  web: Allow;
  folders: DeviceFolder[];
}

/** A chat in the list of earlier ones. */
export interface ChatSummary {
  id: string;
  /** What it's about: its first question, shortened. */
  title: string;
  /** When its last question was asked, in milliseconds since the Unix epoch. */
  asked: number;
  /** The agent it's with, by id; null: Sawyer. */
  agent: string | null;
}

/** An agent of a space, as the sidebar and the agent panel's picker show it. */
export interface AgentSummary {
  id: string;
  name: string;
  /** One line on what it does. */
  description: string;
  /** An emoji, `fluent:<name>`, or `assets/<file>` in the agent's folder. */
  icon: string | null;
  /** Its skills by title, as the sidebar lists them under it. */
  skills: { id: string; title: string }[];
}

/** An item in the Inbox: what an agent has for a person, as it reported it. */
export interface InboxItem {
  id: string;
  /** The agent it belongs to, by id. */
  agent: string;
  title: string;
  /** One line for the list. */
  summary: string;
  /** Why it waits for a person; null when it's only to read. */
  needs: string | null;
  /** The pages it is about, by id. */
  about: string[];
  /** What it shows, as the agent wrote it (`blockOf` in inbox.ts reads one). */
  blocks: unknown[];
  /** The one thing it asks, as the agent wrote it (`decisionOf` in inbox.ts); null when it asks nothing. */
  decision: unknown;
  /** What the last update changed; null when it hasn't been updated. */
  changed: string | null;
  /** Seconds since the Unix epoch. */
  made: number;
  updated: number;
}



/** An agent as its page shows it. */
export interface AgentDetails extends AgentSummary {
  skills: SkillDetails[];
  /** What people told it about its work, as Markdown. */
  notes: string;
}

/** One of an agent's skills, whole. */
export interface SkillDetails {
  id: string;
  title: string;
  description: string;
  /** Its `SKILL.md` without the front matter, as Markdown, as written. */
  instructions: string;
  /** The other files in its folder; `text` is null for one that isn't text, or too long to show. */
  files: { path: string; text: string | null }[];
}

/** Release builds update themselves in the background: see src-tauri/src/updater.rs. */
/** How "Check for Updates…" went (updater.rs `CheckReport`). */
export interface UpdateCheck {
  title: string;
  text: string;
  /** An update is installed: offer to restart into it. */
  restart: boolean;
}

export const updates = {
  /** The version installed and waiting for a restart, if any. */
  ready: () => invoke<string | null>("update_ready"),
  /** Restart into it. Save the open page first. */
  restart: () => invoke<void>("restart_to_update"),
};

export const events = {
  /** A space's sync status changed. */
  onSyncStatus: (handler: (workspace: string, status: SyncStatus) => void): Promise<UnlistenFn> =>
    listen<{ workspace: string; status: SyncStatus }>("sync-status", (e) => handler(e.payload.workspace, e.payload.status)),
  /** Files changed on disk in a space: a sync pulled changes in, or another program edited them. */
  onWorkspaceChanged: (handler: (workspace: string) => void): Promise<UnlistenFn> =>
    listen<string>("workspace-changed", (e) => handler(e.payload)),
  /** Where the workspace is kept changed: this device followed a move, or can't yet. */
  onWorkspaceInfo: (handler: (info: WorkspaceInfo) => void): Promise<UnlistenFn> =>
    listen<WorkspaceInfo>("workspace-info", (e) => handler(e.payload)),
  /** An AI agent asked for a page to be shown (the MCP server's `show_page`). */
  onShowPage: (handler: (workspace: string, id: string) => void): Promise<UnlistenFn> =>
    listen<{ workspace: string; page: string }>("show-page", (e) => handler(e.payload.workspace, e.payload.page)),
  /** Signed out without asking, e.g. the sign-in was revoked on GitHub. */
  onAccountChanged: (handler: () => void): Promise<UnlistenFn> => listen("account-changed", () => handler()),
  /** The browser sign-in moved on to GitHub's install page. */
  onGitHubSignInStep: (handler: (step: "install") => void): Promise<UnlistenFn> =>
    listen<"install">("github-sign-in-step", (e) => handler(e.payload)),
  /** A newer version was installed and runs from the next start. */
  onUpdateReady: (handler: (version: string) => void): Promise<UnlistenFn> =>
    listen<string>("update-ready", (e) => handler(e.payload)),
  /** "Settings…" in the app menu (macOS), which also takes ⌘,. */
  onOpenSettings: (handler: () => void): Promise<UnlistenFn> => listen("open-settings", () => handler()),
  /** "What's New…" in the app menu (macOS). */
  onOpenWhatsNew: (handler: () => void): Promise<UnlistenFn> => listen("open-whats-new", () => handler()),
  /** How "Check for Updates…" in the app menu went, for the window to say. */
  onUpdateChecked: (handler: (report: UpdateCheck) => void): Promise<UnlistenFn> =>
    listen<UpdateCheck>("update-checked", (e) => handler(e.payload)),
  onDevLog: (handler: (entry: LogEntry) => void): Promise<UnlistenFn> =>
    listen<LogEntry>("dev-log", (e) => handler(e.payload)),
};

/** Tauri rejects with the Rust error string. */
export function errorText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}

/**
 * An error as the person reads it: what couldn't be done, then why ("Couldn't
 * move the page: …"). A message that says what failed already is kept as it is.
 */
export function failed(what: string, e: unknown): string {
  const why = errorText(e).trim();
  return /^(couldn't|can't|cannot)\b/i.test(why) ? why : `Couldn't ${what}: ${why}`;
}
