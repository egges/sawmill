import { type ReactNode, useCallback, useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, FolderSearch, FolderSync, GitBranch, LogIn, Plus, Server, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  type CloudFolder,
  type CloudFolders,
  type FolderPlace,
  type FoundWorkspace,
  type GitHubAccess,
  type GitHubUser,
  type RemoteWorkspace,
  type WorkspaceEntry,
  type WorkspaceInfo,
  api,
  spaceApi,
  errorText,
} from "./api.ts";
import { ask, message } from "./Dialogs.tsx";
import { GitHubSignIn, useGitHubAccount } from "./GitHubSignIn.tsx";
import { SawSpinner, Wordmark } from "./Graphics.tsx";
import { pickFolder } from "./menu.ts";
import { folderOfRemote, isFolderRemote, isGitHubRemote } from "./remotes.ts";
import { locateFolder, openFolder } from "./trust.ts";
import { useLongWait } from "./Waiting.tsx";

/** The workspaces to offer on the welcome screen: the known ones that aren't open (missing, or they didn't open). */
export function otherWorkspaces(entries: WorkspaceEntry[]): WorkspaceEntry[] {
  return entries.filter((e) => !e.info);
}

/** "iCloud Drive", "iCloud Drive or Dropbox", "iCloud Drive, Dropbox or OneDrive". */
export function cloudNames(names: string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

/** Workspaces in cloud folders that this device doesn't have yet. */
export function joinableInCloud(found: FoundWorkspace[], known: WorkspaceEntry[]): FoundWorkspace[] {
  const names = new Set(known.filter((k) => !k.missing).map((k) => k.name.toLowerCase()));
  return found.filter((f) => !names.has(f.name.toLowerCase()));
}

/** A repository name GitHub accepts, from a workspace name: as `repo_name` in github/api.rs. */
export function repoName(name: string): string {
  const safe = name
    .trim()
    .replace(/[^A-Za-z0-9._]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return safe || "notes";
}

/** Workspaces on GitHub that this device doesn't have yet. */
export function joinable(remote: RemoteWorkspace[], known: WorkspaceEntry[]): RemoteWorkspace[] {
  const names = new Set(known.filter((k) => !k.missing).map((k) => k.name.toLowerCase()));
  return remote.filter((r) => !names.has(r.name.toLowerCase()));
}

/**
 * The workspaces in the organization `owner`, or with null those outside
 * `organizations`: the user's own, and others' shared with them.
 */
export function workspacesOn(
  remote: RemoteWorkspace[],
  owner: string | null,
  organizations: string[],
): RemoteWorkspace[] {
  const orgs = new Set(organizations.map((o) => o.toLowerCase()));
  return remote.filter((r) => {
    const account = r.fullName.split("/")[0]!.toLowerCase();
    return owner === null ? !orgs.has(account) : account === owner.toLowerCase();
  });
}

/**
 * Starting a new workspace, joining one from another device, or changing
 * where the open one is kept.
 */
type Intent = "new" | "join" | "change";

type Step = { k: "start" } | { k: "new" } | { k: "join" } | { k: "change" };

/** The kinds of place a workspace is kept in. */
type Kind = "folder" | "github" | "git";

/** Does `task`, saying what it's doing ("Joining it…") while it takes a while. */
type Run = (task: () => Promise<WorkspaceInfo | null>, doing: string) => Promise<void>;

/**
 * "Add a workspace": shown when no workspace is open, over the open one for
 * "Add workspace…" (with `onCancel`), and with `change` to choose where the
 * open workspace is kept.
 *
 * A workspace is kept in one of these kinds of place:
 * - **A folder.** "On this device" by default. A folder the user picks
 *   gets a `<name>.docsync` folder that this device syncs through; in
 *   Dropbox, OneDrive or iCloud Drive that puts it on every device. By
 *   default there's no such folder at all, just this device's copy, which
 *   users don't need to know.
 * - **A repository on GitHub.**
 * - **A repository on another Git server,** by its URL.
 *
 * The pages themselves always live in the app's data folder, with their
 * whole history.
 */
export function Welcome({
  onOpened,
  onCancel,
  change,
}: {
  onOpened: (w: WorkspaceInfo) => void;
  onCancel?: () => void;
  /** The open workspace, to change where it's kept. */
  change?: WorkspaceInfo;
}) {
  const [path, setPath] = useState<Step[]>(() => [change ? { k: "change" } : { k: "start" }]);
  const step = path[path.length - 1]!;
  const go = (next: Step) => {
    setError(null);
    setPath((p) => [...p, next]);
  };
  const back = () => {
    setError(null);
    setPath((p) => (p.length > 1 ? p.slice(0, -1) : p));
  };

  const [name, setName] = useState(change?.name ?? "My Notes");
  // What it's doing, said only once that takes a while: a new space is made in a moment.
  const [doing, setDoing] = useState<string | null>(null);
  const busy = doing !== null;
  const longWait = useLongWait(busy);
  const [error, setError] = useState<string | null>(null);
  const [known, setKnown] = useState<WorkspaceEntry[]>([]);
  const [cloud, setCloud] = useState<CloudFolders | null>(null);

  const loadKnown = useCallback(
    () =>
      api
        .listWorkspaces()
        .then(setKnown)
        .catch(() => setKnown([])),
    [],
  );
  useEffect(() => void loadKnown(), [loadKnown]);
  useEffect(() => {
    void api.cloudFolders().then(setCloud, () => setCloud({ folders: [], workspaces: [] }));
  }, []);

  useEffect(() => {
    if (!onCancel) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const run: Run = async (task, doing) => {
    setDoing(doing);
    setError(null);
    try {
      const workspace = await task();
      if (workspace) onOpened(workspace);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setDoing(null);
    }
  };

  const display = name.trim() || "My Notes";
  const folders = cloud?.folders ?? [];
  const ctx: StepProps = { name: display, known, cloud, folders, busy, run, setError, change: change ?? null };

  let body: ReactNode;
  switch (step.k) {
    case "start":
      body = (
        <StartStep
          title={onCancel ? "Add a workspace" : "Welcome to Sawmill"}
          // Adding is only about adding: the sidebar lists the others.
          showKnown={!onCancel}
          known={known}
          busy={busy}
          run={run}
          loadKnown={loadKnown}
          onNew={() => go({ k: "new" })}
          onJoin={() => go({ k: "join" })}
        />
      );
      break;
    case "new":
      body = <NewStep {...ctx} rawName={name} setName={setName} />;
      break;
    case "join":
      body = <JoinStep {...ctx} />;
      break;
    case "change":
      body = change && <ChangeStep {...ctx} workspace={change} />;
      break;
  }

  return (
    <div className={"welcome-screen" + (onCancel ? " over-workspace" : "")}>
      <div className="welcome">
        {/* No title bar here: the top of the window still moves it. */}
        <div className="window-drag" data-window-drag />
        <div className="wizard-nav">
          {path.length > 1 ? (
            <button type="button" className="link wizard-back" onClick={back} disabled={busy}>
              <ArrowLeft size={14} /> Back
            </button>
          ) : (
            <span />
          )}
          {onCancel ? (
            <button className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onCancel}>
              <X size={16} />
            </button>
          ) : (
            <span />
          )}
        </div>
        {body}
        {longWait && (
          <p className="muted">
            <SawSpinner /> {doing}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

interface StepProps {
  name: string;
  known: WorkspaceEntry[];
  cloud: CloudFolders | null;
  folders: CloudFolder[];
  busy: boolean;
  run: Run;
  setError: (e: string | null) => void;
  /** The workspace whose place is changed, when that's what this is for. */
  change: WorkspaceInfo | null;
}

function Choices({ children }: { children: ReactNode }) {
  return <div className="choices">{children}</div>;
}

function Choice({
  icon,
  tint = "accent",
  title,
  text,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  /** The colour of the icon's badge. */
  tint?: "accent" | "warm";
  title: string;
  text: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="choice" disabled={disabled} onClick={onClick}>
      <span className={`choice-icon tint-${tint}`} aria-hidden>
        {icon}
      </span>
      <span className="choice-text">
        <span className="choice-title">{title}</span>
        <span className="muted small">{text}</span>
      </span>
      <ChevronRight size={16} className="muted" aria-hidden />
    </button>
  );
}

/** The first screen: new or join, and on the welcome screen the workspaces this device knows. */
function StartStep({
  title,
  showKnown,
  known,
  busy,
  run,
  loadKnown,
  onNew,
  onJoin,
}: {
  title: string;
  /** List the workspaces this device knows, to open one. */
  showKnown: boolean;
  known: WorkspaceEntry[];
  busy: boolean;
  run: Run;
  loadKnown: () => void;
  onNew: () => void;
  onJoin: () => void;
}) {
  const recent = showKnown ? otherWorkspaces(known) : [];
  return (
    <>
      {showKnown && <Wordmark />}
      <h1>{title}</h1>
      <p className="muted">Your pages are Markdown files in a workspace, with their whole history.</p>
      <Choices>
        <Choice
          icon={<Plus size={18} />}
          title="Start a new workspace"
          text="Name it, and choose where it's kept."
          onClick={onNew}
        />
        <Choice
          icon={<LogIn size={18} />}
          tint="warm"
          title="Join a workspace"
          text="One you already use on another device."
          onClick={onJoin}
        />
      </Choices>

      {recent.length > 0 && (
        <section className="card">
          <h2>Recent workspaces</h2>
          <ul className="recent">
            {recent.map((entry) => (
              <li key={entry.path} className={"recent-row" + (entry.missing ? " missing" : "")}>
                <button
                  className="recent-open"
                  disabled={busy}
                  title={entry.missing ? `Not found at ${entry.path}` : entry.path}
                  onClick={() =>
                    void run(async () => {
                      if (!entry.missing) return api.openWorkspace(entry.path);
                      const path = await pickFolder(`Where is “${entry.name}” now?`);
                      return path ? locateFolder(entry.path, path) : null;
                    }, `Opening “${entry.name}”…`)
                  }
                >
                  <span className="recent-name">{entry.name}</span>
                  <span className="recent-path muted small">
                    {entry.missing ? "Not found: click to locate it" : entry.path}
                  </span>
                </button>
                {entry.missing && (
                  <>
                    <FolderSearch size={14} className="muted" aria-hidden />
                    <button
                      className="icon-button"
                      title="Remove from this list (doesn't delete anything)"
                      aria-label={`Remove “${entry.name}” from the list`}
                      onClick={() => void api.forgetWorkspace(entry.path).then(loadKnown)}
                    >
                      <X size={14} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="muted small wizard-foot">
        Have a workspace folder already?{" "}
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const path = await pickFolder("Open a workspace");
              return path ? openFolder(path) : null;
            }, "Opening it…")
          }
        >
          Open it…
        </button>
      </p>
    </>
  );
}

/**
 * "Folder  On this device  Change…": where a workspace is kept, as a
 * folder. `folder` null is this device only.
 */
function KeptIn({
  name,
  folder,
  setFolder,
  folders,
  busy,
  setError,
}: {
  name: string;
  folder: string | null;
  setFolder: (folder: string | null) => void;
  folders: CloudFolder[];
  busy: boolean;
  setError: (e: string | null) => void;
}) {
  const [place, setPlace] = useState<FolderPlace | null>(null);
  useEffect(() => {
    setPlace(null);
    if (!folder) return;
    void api.folderPlace(folder).then(setPlace, (e) => setError(errorText(e)));
  }, [folder, setError]);

  const choose = async (start?: string) => {
    const picked = await pickFolder(`Where should “${name}” be kept?`, start);
    if (picked) {
      setError(null);
      setFolder(picked);
    }
  };

  return (
    <div className="fields">
      <span className="muted">Folder</span>
      <div className="kept-in-row">
        <span className="kept-in-place" title={folder ?? undefined}>
          {folder ? (place?.label ?? "…") : "On this device"}
        </span>
        <button type="button" className="button" disabled={busy} onClick={() => void choose()}>
          Change…
        </button>
      </div>
      {folder ? (
        <p className="field-note muted small">
          Sawmill adds a “{name}.docsync” folder there.{" "}
          {place && !place.cloud && "That only reaches devices that can open this folder too, like a network drive. "}
          <button type="button" className="link" disabled={busy} onClick={() => setFolder(null)}>
            Keep it on this device instead
          </button>
        </p>
      ) : (
        <p className="field-note tip small">
          Tip: to have it on all your devices, choose a folder in{" "}
          {folders.length > 0
            ? folders.map((f, i) => (
                <span key={f.path}>
                  {i > 0 && (i === folders.length - 1 ? " or " : ", ")}
                  <button type="button" className="link" disabled={busy} onClick={() => void choose(f.path)}>
                    {f.name}
                  </button>
                </span>
              ))
            : "Dropbox, OneDrive or iCloud Drive"}
          .
        </p>
      )}
    </div>
  );
}

/**
 * Where a workspace is kept, as one form: the rows in `children` (a new
 * workspace's name), a switch between the kinds of place, then what to
 * fill in for the chosen one.
 */
function Places({
  kind,
  setKind,
  intent,
  folderText,
  folder,
  github,
  git,
  children,
}: {
  kind: Kind;
  setKind: (kind: Kind) => void;
  intent: Intent;
  folderText: string;
  folder: ReactNode;
  github: ReactNode;
  git: ReactNode;
  children?: ReactNode;
}) {
  const join = intent === "join";
  const places: { k: Kind; icon: ReactNode; label: string; text: string; body: ReactNode }[] = [
    { k: "folder", icon: <FolderSync size={14} />, label: "Folder", text: folderText, body: folder },
    {
      k: "github",
      icon: <GitBranch size={14} />,
      label: "GitHub",
      text: join ? "A workspace in a repository on GitHub." : "A private repository on your account or in an organization.",
      body: github,
    },
    {
      k: "git",
      icon: <Server size={14} />,
      label: "Other Git server",
      text: join
        ? "By its repository's URL, on GitLab or any other Git server."
        : "An empty repository on GitLab or any other Git server.",
      body: git,
    },
  ];
  const chosen = places.find((p) => p.k === kind)!;
  return (
    <div className="place-form">
      <div className="fields">
        {children}
        <span className="muted">Where</span>
        <div className="segmented words places" role="radiogroup" aria-label="Where it's kept">
          {places.map((p) => (
            <button
              key={p.k}
              type="button"
              role="radio"
              aria-checked={kind === p.k}
              className={"segment" + (kind === p.k ? " selected" : "")}
              onClick={() => setKind(p.k)}
            >
              {p.icon}
              {p.label}
            </button>
          ))}
        </div>
        <p className="muted small field-note">{chosen.text}</p>
      </div>
      {chosen.body}
    </div>
  );
}

/** A new workspace: its name and where it's kept, on one screen. */
function NewStep(props: StepProps & { rawName: string; setName: (name: string) => void }) {
  const { name, rawName, setName, folders, busy, run, setError } = props;
  const [kind, setKind] = useState<Kind>("folder");
  const [folder, setFolder] = useState<string | null>(null);
  return (
    <>
      <h1>Start a new workspace</h1>
      <Places
        kind={kind}
        setKind={setKind}
        intent="new"
        folderText="On this device, or in a folder you choose."
        folder={
          <form
            className="kept-in-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => (folder ? api.createFolderWorkspace(name, folder) : api.createWorkspace(name)), `Making “${name}”…`);
            }}
          >
            <KeptIn name={name} folder={folder} setFolder={setFolder} folders={folders} busy={busy} setError={setError} />
            <div className="row end">
              <button className="button primary" disabled={busy || !rawName.trim()}>
                Create
              </button>
            </div>
          </form>
        }
        github={<GitHubPanel {...props} intent="new" />}
        git={<UrlForm {...props} intent="new" />}
      >
        <label className="muted" htmlFor="workspace-name">
          Name
        </label>
        <input
          id="workspace-name"
          className="input"
          value={rawName}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
      </Places>
    </>
  );
}

/** Joining a workspace from another device: from its folder or its repository. */
function JoinStep(props: StepProps) {
  const [kind, setKind] = useState<Kind>("folder");
  return (
    <>
      <h1>Join a workspace</h1>
      <p className="muted">
        One you already use on another device. Its pages are copied to this device, and it keeps syncing with the
        place it's kept.
      </p>
      <Places
        kind={kind}
        setKind={setKind}
        intent="join"
        folderText={`Its “.docsync” folder, for example in ${cloudNames(props.folders.map((f) => f.name)) || "Dropbox, OneDrive or iCloud Drive"}.`}
        folder={<JoinFolder {...props} />}
        github={<GitHubPanel {...props} intent="join" />}
        git={<UrlForm {...props} intent="join" />}
      />
    </>
  );
}

/** Changing where the open workspace is kept. */
function ChangeStep(props: StepProps & { workspace: WorkspaceInfo }) {
  const { name, folders, busy, run, setError, workspace } = props;
  const current = isFolderRemote(workspace.remote) ? folderOfRemote(workspace.remote!) : null;
  const [kind, setKind] = useState<Kind>(
    !workspace.remote || current ? "folder" : isGitHubRemote(workspace.remote) ? "github" : "git",
  );
  const [folder, setFolder] = useState<string | null>(current);
  const unchanged = folder === current && (folder !== null || !workspace.remote);
  const save = () =>
    run(async () => {
      const space = spaceApi(workspace.path);
      if (folder) return space.syncThroughFolder(folder);
      const sure = await ask(
        `Changes on this device won't reach your other devices anymore. What's in ${workspace.keptIn ?? "the old place"} stays there.`,
        { title: `Keep “${name}” only on this device?`, okLabel: "Keep it here only" },
      );
      return sure ? space.setRemote(null) : null;
    }, `Moving “${name}”…`);
  return (
    <>
      <h1>Where should “{name}” be kept?</h1>
      <p className="muted">
        {workspace.keptIn
          ? `It's kept in ${workspace.keptIn} now. The whole history goes along to the new place. Your other devices keep using ${workspace.keptIn} until you change it there too.`
          : "It's only on this device now. The whole history goes along to the new place."}
      </p>
      <Places
        kind={kind}
        setKind={setKind}
        intent="change"
        folderText="On this device, or in a folder you choose."
        folder={
          <>
            <KeptIn name={name} folder={folder} setFolder={setFolder} folders={folders} busy={busy} setError={setError} />
            <div className="row end">
              <button className="button primary" disabled={busy || unchanged} onClick={() => void save()}>
                Save
              </button>
            </div>
          </>
        }
        github={<GitHubPanel {...props} intent="change" />}
        git={<UrlForm {...props} intent="change" />}
      />
    </>
  );
}

/** Joining a workspace kept in a folder: its `.docsync` folder. */
function JoinFolder({ known, cloud, folders, busy, run, setError }: StepProps) {
  const [picked, setPicked] = useState<FoundWorkspace[] | null>(null);
  const choose = async (start?: string) => {
    const path = await pickFolder("Choose the workspace's “.docsync” folder", start);
    if (!path) return;
    setError(null);
    try {
      const found = await api.workspacesInFolder(path);
      if (found.length === 1) await run(() => api.joinWorkspace(found[0]!.path), `Joining “${found[0]!.name}”…`);
      // A workspace's own folder (copied here, or closed before) rather than
      // where it syncs: open it as it is, once they trust it.
      else if (found.length === 0 && (await api.workspaceAsksTrust(path))) await run(() => openFolder(path), "Opening it…");
      else if (found.length === 0) setError("There's no workspace there: look for a folder ending in “.docsync”.");
      else setPicked(found);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const found = picked ?? joinableInCloud(cloud?.workspaces ?? [], known);
  return (
    <>
      {cloud === null ? (
        <p className="muted small">Looking in your cloud folders…</p>
      ) : (
        found.length > 0 && (
          <>
            <h3>{picked ? "Workspaces in that folder" : "Found in your cloud folders"}</h3>
            <ul className="recent">
              {found.map((w) => (
                <li key={w.path} className="recent-row">
                  <button
                    className="recent-open"
                    disabled={busy}
                    title={`Join ${w.path} on this device`}
                    onClick={() => void run(() => api.joinWorkspace(w.path), `Joining “${w.name}”…`)}
                  >
                    <span className="recent-name">{w.name}</span>
                    <span className="recent-path muted small">In {w.cloud}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )
      )}
      <div className="fields">
        <span className="muted">Folder</span>
        <div className="row">
          <button className="button" disabled={busy} onClick={() => void choose()}>
            Choose folder…
          </button>
        </div>
        {folders.length > 0 && (
          <p className="muted small field-note">
            Or look in{" "}
            {folders.map((f, i) => (
              <span key={f.path}>
                {i > 0 && (i === folders.length - 1 ? " or " : ", ")}
                <button type="button" className="link" disabled={busy} onClick={() => void choose(f.path)}>
                  {f.name}
                </button>
              </span>
            ))}
          </p>
        )}
      </div>
    </>
  );
}

/**
 * GitHub: sign in, install the app if needed, then create a private repo
 * on the user's account or in an organization (new, change), or pick a
 * workspace that's there (join).
 */
function GitHubPanel({ name, known, busy, run, intent, change }: StepProps & { intent: Intent }) {
  const [user, setUser] = useGitHubAccount();
  const [signingIn, setSigningIn] = useState(false);
  const [remote, setRemote] = useState<RemoteWorkspace[] | null>(null);
  const [access, setAccess] = useState<GitHubAccess | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /**
   * The account chosen: an organization's login, or null for the user's
   * own. Undefined until they choose; then a default is picked.
   */
  const [owner, setOwner] = useState<string | null | undefined>(undefined);
  /** The repository's name as typed; null follows the workspace's name. */
  const [repo, setRepo] = useState<string | null>(null);
  const repoTyped = repo ?? repoName(name);

  useEffect(() => {
    setRemote(null);
    setAccess(null);
    setProblem(null);
    if (!user) return;
    const load = () => {
      void api.githubAccess().then(setAccess, () => setAccess(null));
      if (intent === "join")
        void api.githubWorkspaces().then(setRemote, (e) => {
          setRemote([]);
          setProblem(errorText(e));
        });
    };
    load();
    // Back from installing the app or changing its repositories on GitHub.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [user, intent]);

  if (user === undefined) return <p className="muted">Checking your GitHub account…</p>;

  if (!user) {
    return (
      <>
        <p className="muted">
          {intent === "join"
            ? "Sign in to see your workspaces on GitHub."
            : "Sign in first. Sawmill only gets the repositories you choose."}
        </p>
        <div className="row end">
          <button className="button primary" disabled={busy} onClick={() => setSigningIn(true)}>
            Continue with GitHub
          </button>
        </div>
        {signingIn && (
          <GitHubSignIn
            onDone={(u: GitHubUser) => {
              setSigningIn(false);
              setUser(u);
            }}
            onClose={() => {
              setSigningIn(false);
              // Cancelling while installing still leaves them signed in.
              void api.githubAccount().then(setUser, () => undefined);
            }}
          />
        )}
      </>
    );
  }

  // A row of `.fields`.
  const account = (
    <>
      <span className="muted">Account</span>
      <div className="github-account">
        <img className="avatar" src={user.avatarUrl} alt="" width={20} height={20} />
        <span className="github-name">
          {user.name?.trim() || user.login} <span className="muted">@{user.login}</span>
        </span>
        <button type="button" className="link" onClick={() => void api.githubSignOut().then(() => setUser(null))}>
          Sign out
        </button>
      </div>
    </>
  );

  if (access && !access.installed && access.organizations.length === 0) {
    return (
      <>
        <div className="fields">{account}</div>
        <p className="muted">
          Next, install Sawmill on your GitHub account or on an organization you own, and choose which repositories it
          may use. Come back here when you're done.
        </p>
        <div className="row end">
          <button className="button primary" onClick={() => void openUrl(access.manageUrl)}>
            Install on GitHub…
          </button>
        </div>
      </>
    );
  }

  // Only places the app is installed on; the user's own account first.
  const orgLogins = (access?.organizations ?? []).map((o) => o.login);
  const owners = [...(access?.installed ? [null] : []), ...orgLogins];
  const toJoin = intent === "join" && remote ? joinable(remote, known) : null;
  // Joining starts on the first place with something to join.
  const firstChoice = toJoin
    ? (owners.find((o) => workspacesOn(toJoin, o, orgLogins).length > 0) ?? owners[0])
    : owners[0];
  const chosen = owner !== undefined && owners.includes(owner) ? owner : (firstChoice ?? null);
  const ownerField = access && (
    <>
      <span className="muted field-top">Owner</span>
      <OwnerChoice user={user} access={access} owner={chosen} setOwner={setOwner} />
    </>
  );

  if (intent === "join") {
    // Before Sawmill knows where it's installed, everything it found.
    const shown = toJoin && (access ? workspacesOn(toJoin, chosen, orgLogins) : toJoin);
    const org = access?.organizations.find((o) => o.login === chosen);
    const place = org ?? (access && { allRepositories: access.allRepositories, manageUrl: access.manageUrl });
    return (
      <>
        <div className="fields">
          {account}
          {ownerField}
        </div>
        {shown === null ? (
          <p className="muted">Looking for your workspaces on GitHub…</p>
        ) : shown.length === 0 ? (
          <p className="muted">
            No workspaces {org ? `in ${org.login}` : access ? "on your account" : "on GitHub"} that aren't on this
            device already.
          </p>
        ) : (
          <ul className="recent">
            {shown.map((w) => (
              <li key={w.fullName} className="recent-row">
                <button
                  className="recent-open"
                  disabled={busy}
                  title={`Join ${w.fullName} on this device`}
                  onClick={() => void run(() => api.joinWorkspace(w.cloneUrl), `Downloading “${w.name}” from GitHub…`)}
                >
                  <span className="recent-name">{w.name}</span>
                  <span className="recent-path muted small">{w.fullName}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {place && !place.allRepositories && (
          <p className="muted small">
            Don't see a workspace? Sawmill only sees the repositories{" "}
            {org ? `chosen in ${org.login}` : "you chose"}.{" "}
            <button type="button" className="link" onClick={() => void openUrl(place.manageUrl)}>
              Choose repositories…
            </button>
          </p>
        )}
        {problem && <p className="error small">{problem}</p>}
      </>
    );
  }

  const create = () =>
    run(async () => {
      if (intent === "new") {
        const created = await api.createGitHubWorkspace(name, repoTyped, chosen);
        if (created.problem) {
          await message(`“${created.workspace.name}” is only on this device for now: ${created.problem}`, {
            title: "Couldn't create the GitHub repository",
          });
        } else if (!created.reachable && created.manageUrl) {
          await oneMoreStep(created.fullName ?? name, created.manageUrl);
        }
        return created.workspace;
      }
      const created = await spaceApi(change!.path).githubCreateRepo(repoTyped, chosen);
      if (!created.reachable) await oneMoreStep(created.fullName, created.manageUrl);
      return created.workspace;
    }, intent === "new" ? `Making “${name}” on GitHub…` : `Moving “${name}” to GitHub…`);

  const safe = repoName(repoTyped);
  return (
    <>
      <div className="fields">
        {account}
        {ownerField}
        <label className="muted" htmlFor="repo-name">
          Repository
        </label>
        <input
          id="repo-name"
          className="input"
          value={repoTyped}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => setRepo(e.target.value)}
        />
        {repoTyped.trim() && safe !== repoTyped && (
          <p className="muted small field-note">
            GitHub only takes letters, digits, “.”, “_” and “-”: it will be “{safe}”.
          </p>
        )}
      </div>
      <div className="row end">
        <button className="button primary" disabled={busy || !repoTyped.trim()} onClick={() => void create()}>
          {intent === "new" ? "Create on GitHub" : "Move to GitHub"}
        </button>
      </div>
    </>
  );
}

/**
 * Where a new repository goes: the user's own account or an organization
 * the app is installed on, and installing it on another organization.
 */
function OwnerChoice({
  user,
  access,
  owner,
  setOwner,
}: {
  user: GitHubUser;
  access: GitHubAccess;
  owner: string | null;
  setOwner: (owner: string | null) => void;
}) {
  const row = (login: string | null, label: string, kind: string, avatarUrl: string) => (
    <button
      key={login ?? ""}
      type="button"
      role="radio"
      aria-checked={owner === login}
      className={"owner-choice" + (owner === login ? " selected" : "")}
      onClick={() => setOwner(login)}
    >
      <span className="radio" aria-hidden />
      <img className="avatar" src={avatarUrl} alt="" width={20} height={20} />
      <span className="github-name">
        {label} <span className="muted">{kind}</span>
      </span>
    </button>
  );
  return (
    <div>
      <div className="owner-choices" role="radiogroup" aria-label="Owner">
        {access.installed && row(null, user.login, "your account", user.avatarUrl)}
        {access.organizations.map((o) => row(o.login, o.login, "organization", o.avatarUrl))}
      </div>
      <InstallInOrganization access={access} lead="Another organization?" />
    </div>
  );
}

/** Installing the app on another organization, through GitHub's install page. */
function InstallInOrganization({ access, lead }: { access: GitHubAccess; lead: string }) {
  return (
    <p className="muted small">
      {lead}{" "}
      <button type="button" className="link" onClick={() => void openUrl(access.installUrl)}>
        Install Sawmill there…
      </button>
    </p>
  );
}

async function oneMoreStep(fullName: string, manageUrl: string) {
  await message(
    `Created ${fullName}. Sawmill can only reach the repositories you chose: add this one on GitHub and it starts syncing.`,
    { title: "One more step on GitHub" },
  );
  await openUrl(manageUrl);
}

/** Any Git URL: an empty repository for a new workspace, or one to join. */
function UrlForm({ name, busy, run, intent, change }: StepProps & { intent: Intent }) {
  const [url, setUrl] = useState("");
  const submit = () =>
    run(async () => {
      const target = url.trim();
      if (intent === "join") return api.joinWorkspace(target);
      if (intent === "change") return spaceApi(change!.path).setRemote(target);
      const workspace = await api.createWorkspace(name);
      try {
        return await spaceApi(workspace.path).setRemote(target);
      } catch (e) {
        await message(`“${workspace.name}” is only on this device for now: ${errorText(e)}`, {
          title: "Couldn't use that repository",
        });
        return workspace;
      }
    }, intent === "join" ? "Downloading it…" : intent === "change" ? `Moving “${name}”…` : `Making “${name}”…`);
  return (
    <form
      className="kept-in-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="fields">
        <label className="muted" htmlFor="git-url">
          URL
        </label>
        <input
          id="git-url"
          className="input"
          placeholder="https://gitlab.com/you/notes.git"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <p className="muted small field-note">HTTPS or SSH.</p>
      </div>
      <div className="row end">
        <button className="button primary" disabled={busy || !url.trim()}>
          {intent === "join" ? "Join" : intent === "new" ? "Create" : "Move here"}
        </button>
      </div>
    </form>
  );
}
