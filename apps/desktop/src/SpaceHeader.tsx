import { type ReactNode, useCallback, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  CloudAlert,
  Ellipsis,
  FileText,
  FolderOpen,
  FolderSearch,
  Pencil,
  Plus,
  RotateCw,
  Settings,
  Sheet,
  SmilePlus,
  Trash2,
  X,
} from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { type WorkspaceEntry, type WorkspaceInfo, api, failed, spaceApi } from "./api.ts";
import { onMenuKeyDown, pickFolder, useDismiss } from "./menu.ts";
import { DeleteWorkspace } from "./DeleteWorkspace.tsx";
import { WorkspaceAvatar } from "./Graphics.tsx";
import { IconPicker } from "./IconPicker.tsx";
import { tip } from "./shortcuts.ts";
import { locateFolder } from "./trust.ts";
import { WorkspaceNameInput } from "./WorkspaceName.tsx";

/** Markdown files, or a whole folder (an Obsidian vault, a Notion export, a docs folder), to import. */
async function pickMarkdown(folder: boolean): Promise<string[]> {
  const picked = folder
    ? await openDialog({ directory: true, title: "Import a folder of Markdown files" })
    : await openDialog({
        multiple: true,
        title: "Import Markdown files",
        filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
      });
  return picked === null ? [] : Array.isArray(picked) ? picked : [picked];
}

/**
 * A space's row in the sidebar, above its page tree: clicking the name
 * shows or hides the tree, "+" starts a page, and "…" has the rest
 * (renaming, its icon, a database, importing, its settings, deleting).
 * A space that isn't open shows why, with "Locate…" for one whose folder
 * has gone, "Try again" for one that didn't open, and "Remove".
 */
export function SpaceHeader({
  entry,
  expanded,
  trouble,
  onToggle,
  onCreate,
  onCreateDatabase,
  onImport,
  onRenamed,
  onOpenSettings,
  onSpacesChange,
  onError,
}: {
  entry: WorkspaceEntry;
  /** Its page tree shows. */
  expanded: boolean;
  /** How its sync stands, when its changes aren't reaching other devices. */
  trouble: string | null;
  onToggle: () => void;
  onCreate: () => void;
  onCreateDatabase: () => void;
  onImport: (sources: string[]) => void;
  onRenamed: (w: WorkspaceInfo) => void;
  onOpenSettings: () => void;
  /** Saves the open page, makes the change, then lists the workspaces again. */
  onSpacesChange: (change: () => Promise<unknown>) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [pickingIcon, setPickingIcon] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const info = entry.info;

  const close = useCallback(() => {
    setMenu(false);
    trigger.current?.focus();
  }, []);
  useDismiss(root, menu, close);
  useDismiss(root, pickingIcon, () => setPickingIcon(false));

  const rename = async (name: string | null) => {
    setRenaming(false);
    if (!name || !info) return;
    try {
      onRenamed(await spaceApi(info.path).renameWorkspace(name));
    } catch (e) {
      onError(failed("rename the workspace", e));
    }
  };

  const setIcon = async (icon: string | null) => {
    setPickingIcon(false);
    if (!info) return;
    try {
      onRenamed(await spaceApi(info.path).setWorkspaceIcon(icon));
    } catch (e) {
      onError(failed("change the workspace's icon", e));
    }
  };

  const locate = async () => {
    const path = await pickFolder(`Where is “${entry.name}” now?`);
    if (path) await onSpacesChange(() => locateFolder(entry.path, path));
  };

  const item = (icon: ReactNode, label: string, act: () => void) => (
    <button
      role="menuitem"
      className="menu-item"
      onClick={() => {
        setMenu(false);
        act();
      }}
    >
      <span className="menu-check" aria-hidden>
        {icon}
      </span>
      <span className="menu-label">{label}</span>
    </button>
  );

  if (!info) {
    return (
      <div className="space-header closed" title={entry.missing ? `Not found at ${entry.path}` : entry.path}>
        <span className="space-chevron" aria-hidden />
        <WorkspaceAvatar name={entry.name} size={18} />
        <span className="space-name">{entry.name}</span>
        <span className="space-note">{entry.missing ? "Not found" : "Didn't open"}</span>
        {entry.missing ? (
          <button
            className="icon-button"
            title={`Locate “${entry.name}”…`}
            aria-label={`Locate “${entry.name}”`}
            onClick={() => void locate()}
          >
            <FolderSearch size={14} />
          </button>
        ) : (
          <button
            className="icon-button"
            title="Try again"
            aria-label={`Open “${entry.name}” again`}
            onClick={() => void onSpacesChange(() => api.openWorkspace(entry.path))}
          >
            <RotateCw size={14} />
          </button>
        )}
        <button
          className="icon-button"
          title="Remove from the sidebar (doesn't delete anything)"
          aria-label={`Remove “${entry.name}” from the sidebar`}
          onClick={() => void onSpacesChange(() => api.forgetWorkspace(entry.path))}
        >
          <X size={14} />
        </button>
      </div>
    );
  }

  if (renaming) {
    return (
      <div className="space-header">
        <WorkspaceNameInput name={info.name} onDone={(name) => void rename(name)} />
      </div>
    );
  }

  return (
    <div className="space-header" ref={root}>
      <button
        className="space-toggle"
        aria-expanded={expanded}
        title={info.name}
        onClick={onToggle}
      >
        <span className="space-chevron" aria-hidden>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
        <WorkspaceAvatar name={info.name} icon={info.icon} workspace={info.path} size={18} />
        <span className="space-name">{info.name}</span>
        {trouble && <CloudAlert size={13} className="space-mark" aria-label={trouble} />}
      </button>
      <button
        ref={trigger}
        className="icon-button space-action"
        title="More"
        aria-label={`More for “${info.name}”`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      >
        <Ellipsis size={15} />
      </button>
      <button
        className="icon-button space-action"
        title={tip("New page", "newPage")}
        aria-label={`New page in “${info.name}”`}
        onClick={onCreate}
      >
        <Plus size={15} />
      </button>
      {menu && (
        <div className="menu space-menu" role="menu" aria-label={info.name} onKeyDown={onMenuKeyDown}>
          {item(<Pencil size={14} />, "Rename", () => setRenaming(true))}
          {item(<SmilePlus size={14} />, info.icon ? "Change icon…" : "Add icon…", () => setPickingIcon(true))}
          {item(<Sheet size={14} />, "New database", onCreateDatabase)}
          {item(<FileText size={14} />, "Import Markdown files…", () => void pickMarkdown(false).then((s) => s.length && onImport(s)))}
          {item(<FolderOpen size={14} />, "Import a folder…", () =>
            void pickMarkdown(true).then((s) => s.length && onImport(s)),
          )}
          {item(<Settings size={14} />, "Settings…", onOpenSettings)}
          <div className="menu-separator" role="separator" />
          {item(<Trash2 size={14} />, "Delete workspace…", () => setDeleting(true))}
        </div>
      )}
      {pickingIcon && (
        <IconPicker
          anchor={root}
          hasIcon={!!info.icon}
          onPick={(icon) => void setIcon(icon)}
          onSaveImage={spaceApi(info.path).addWorkspaceAsset}
        />
      )}
      {deleting && <DeleteWorkspace workspace={info.path} onDelete={onSpacesChange} onClose={() => setDeleting(false)} />}
    </div>
  );
}
