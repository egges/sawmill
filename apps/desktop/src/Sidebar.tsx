import { CircleArrowUp, Inbox, Plus, Search, Settings, Sparkles, SquareTerminal, Trash2 } from "lucide-react";
import type { AgentDoc } from "./AgentDocView.tsx";
import { AgentList } from "./AgentList.tsx";
import type { AgentSummary, PageSummary, SyncStatus, WorkspaceEntry, WorkspaceInfo } from "./api.ts";
import { Favorites } from "./Favorites.tsx";
import type { Favorite } from "./favorites.ts";
import type { PageMove } from "./pageMoves.ts";
import { PageTree } from "./PageTree.tsx";
import { Resizer } from "./Resizer.tsx";
import { SHORTCUTS, keysLabel, tip } from "./shortcuts.ts";
import { SIDEBAR_WIDTH } from "./sidebarLayout.ts";
import { WorkspaceAvatar } from "./Graphics.tsx";
import { SpaceContext } from "./space.ts";
import { SpaceHeader } from "./SpaceHeader.tsx";
import { useSpaceDrag } from "./spaceOrder.ts";
import { type SpaceSync, SyncStatusBar, syncTrouble } from "./SyncStatusBar.tsx";
import { SidebarTitleBar } from "./TitleBar.tsx";

interface SidebarProps {
  /** Every space on this device, in order; open ones have `info`. */
  spaces: WorkspaceEntry[];
  /** Each open space's pages, by its folder. */
  pages: Record<string, PageSummary[]>;
  /** Each open space's sync status, by its folder. */
  statuses: Record<string, SyncStatus | null>;
  /** The open page's space. */
  current: string;
  /** The open page. */
  selected: { space: string; page: string } | null;
  /** This person's favorite pages, from every open space. */
  favorites: Favorite[];
  /** Take a page off the favorites. */
  onRemoveFavorite: (space: string, page: string) => void;
  /** Each open space's agents, by its folder. */
  agents: Record<string, AgentSummary[]>;
  /** The agent whose page is open, or with `doc` one of its skills. */
  openAgent: { space: string; agent: string; doc?: AgentDoc } | null;
  onSelectAgent: (space: string, id: string, doc?: AgentDoc) => void;
  /** Make a new agent that lives in `space`. */
  onNewAgent: (space: string) => void;
  /** How many items the Inbox holds, over every open space. */
  inboxCount: number;
  /** The Inbox is what's open. */
  inboxOpen: boolean;
  onOpenInbox: () => void;
  /** The spaces whose page tree is hidden. */
  collapsed: Set<string>;
  onToggleSpace: (space: string) => void;
  /** Spaces dragged into a new order, by folder. */
  onReorder: (order: string[]) => void;
  onSelect: (space: string, id: string) => void;
  onCreate: (space: string, parent: string | null) => void;
  /** Move a page dragged in a space's tree. */
  onMove: (space: string, id: string, move: PageMove) => void;
  /** A new page that shows a database. */
  onCreateDatabase: (space: string) => void;
  /** Import Markdown files and folders as pages. */
  onImport: (space: string, sources: string[]) => void;
  onWorkspaceChange: (w: WorkspaceInfo) => void;
  /** Saves the open page, makes the change, then lists the workspaces again. */
  onSpacesChange: (change: () => Promise<unknown>) => Promise<void>;
  onAddWorkspace: () => void;
  onError: (message: string) => void;
  /** Settings, on a space's section when one is given. */
  onOpenSettings: (space?: string) => void;
  onSearch: () => void;
  /** What was deleted, to restore or delete forever. */
  onOpenTrash: () => void;
  width: number;
  hidden: boolean;
  onResize: (width: number) => void;
  /** Set when the developer panel is available. */
  onOpenDevPanel?: () => void;
  /** A newer version installed in the background, waiting for a restart. */
  updateVersion: string | null;
  onRestartToUpdate: () => void;
  /** The running version, when its release notes are still unseen. */
  newNotes: string | null;
  onShowWhatsNew: () => void;
}

/** Search, the Inbox, the favorites, the agents, then every space one below the other with its page tree, the Trash, and the sync line at the bottom. */
export function Sidebar(props: SidebarProps) {
  const { spaces, pages, statuses, selected } = props;
  const order = useSpaceDrag(
    spaces.map((s) => s.path),
    props.onReorder,
  );
  const dragged = spaces.find((s) => s.path === order.drag?.space);
  const open: SpaceSync[] = spaces.flatMap((s) => (s.info ? [{ workspace: s.info, status: statuses[s.info.path] ?? null }] : []));
  return (
    // Hidden, it stays in the page (so it can slide closed and open) but
    // can't be clicked or tabbed into.
    <aside className="sidebar" inert={props.hidden} aria-hidden={props.hidden || undefined}>
      <div className="sidebar-clip">
        <div className="sidebar-content" style={{ width: props.width }}>
          <SidebarTitleBar />
          <button className="sidebar-row" title={tip("Search", "search")} onClick={props.onSearch}>
            <Search size={14} aria-hidden />
            <span>Search</span>
            <kbd>{keysLabel(SHORTCUTS.search.keys)}</kbd>
          </button>
          <button
            className={"sidebar-row" + (props.inboxOpen ? " selected" : "")}
            title="What your agents have for you"
            aria-current={props.inboxOpen ? "page" : undefined}
            onClick={props.onOpenInbox}
          >
            <Inbox size={14} aria-hidden />
            <span>Inbox</span>
            {props.inboxCount > 0 && (
              <span className="sidebar-count" aria-label={`${props.inboxCount} to look at`}>
                {props.inboxCount}
              </span>
            )}
          </button>
          {/* In the list that scrolls, above the spaces; they're no spaces, so they can't be dragged. */}
          <nav className="tree" aria-label="Favorites, agents and workspaces" {...order.handlers}>
            <Favorites
              favorites={props.favorites}
              selected={selected}
              several={open.length > 1}
              onSelect={props.onSelect}
              onRemove={props.onRemoveFavorite}
            />
            <AgentList
              spaces={open.map((s) => s.workspace)}
              agents={props.agents}
              open={props.openAgent}
              onSelect={props.onSelectAgent}
              onNew={props.onNewAgent}
            />
            {spaces.map((entry) => {
              const info = entry.info;
              const path = entry.path;
              const status = statuses[path] ?? null;
              const expanded = !!info && !props.collapsed.has(path);
              return (
                <section
                  key={path}
                  className={"space" + (order.drag?.space === path ? " dragging" : "")}
                  data-space={path}
                  aria-label={entry.name}
                >
                  <SpaceHeader
                    entry={entry}
                    expanded={expanded}
                    trouble={info && syncTrouble(info, status) ? "This workspace's changes aren't reaching your other devices" : null}
                    onToggle={() => !order.wasDrag() && props.onToggleSpace(path)}
                    onCreate={() => props.onCreate(path, null)}
                    onCreateDatabase={() => props.onCreateDatabase(path)}
                    onImport={(sources) => props.onImport(path, sources)}
                    onRenamed={props.onWorkspaceChange}
                    onOpenSettings={() => props.onOpenSettings(path)}
                    onSpacesChange={props.onSpacesChange}
                    onError={props.onError}
                  />
                  {expanded && (
                    <>
                      <SpaceContext.Provider value={path}>
                        <PageTree
                          pages={pages[path] ?? []}
                          selected={selected?.space === path ? selected.page : null}
                          onSelect={(id) => props.onSelect(path, id)}
                          onCreate={(parent) => props.onCreate(path, parent)}
                          onMove={(id, move) => props.onMove(path, id, move)}
                        />
                      </SpaceContext.Provider>
                      {!pages[path]?.some((p) => p.kind !== "row") && (
                        <button className="tree-new" onClick={() => props.onCreate(path, null)}>
                          <Plus size={14} aria-hidden />
                          <span>New page</span>
                        </button>
                      )}
                    </>
                  )}
                </section>
              );
            })}
            {order.drag && <div className="tree-drop" style={{ top: Math.max(1, order.drag.line - 3), left: 6 }} aria-hidden />}
            {order.drag && (
              <div className="tree-ghost space-ghost" style={{ left: order.drag.x + 12, top: order.drag.y + 8 }} aria-hidden>
                <WorkspaceAvatar name={dragged?.name ?? ""} icon={dragged?.info?.icon} workspace={dragged?.path} size={16} />
                <span>{dragged?.name}</span>
              </div>
            )}
            <button className="tree-new space-add" onClick={props.onAddWorkspace}>
              <Plus size={14} aria-hidden />
              <span>Add workspace…</span>
            </button>
          </nav>
          <button className="sidebar-row" title="What was deleted, to restore" onClick={props.onOpenTrash}>
            <Trash2 size={14} aria-hidden />
            <span>Trash</span>
          </button>
          <div className="sidebar-footer">
            {open.length > 0 && (
              <SyncStatusBar
                spaces={open}
                current={props.current}
                onWorkspaceChange={props.onWorkspaceChange}
                onSpacesChange={props.onSpacesChange}
                onOpenSettings={(space) => props.onOpenSettings(space)}
              />
            )}
            {props.updateVersion && (
              <button
                className="icon-button notice"
                title={`Restart to update to version ${props.updateVersion}`}
                aria-label="Restart to update"
                onClick={props.onRestartToUpdate}
              >
                <CircleArrowUp size={15} />
              </button>
            )}
            {props.newNotes && (
              <button
                className="icon-button notice"
                title={`What's new in version ${props.newNotes}`}
                aria-label="What's new"
                onClick={props.onShowWhatsNew}
              >
                <Sparkles size={15} />
              </button>
            )}
            <button
              className="icon-button"
              title={tip("Settings", "openSettings")}
              aria-label="Settings"
              onClick={() => props.onOpenSettings()}
            >
              <Settings size={15} />
            </button>
            {props.onOpenDevPanel && (
              <button
                className="icon-button"
                title={tip("Developer panel", "toggleDevPanel")}
                aria-label="Developer panel"
                onClick={props.onOpenDevPanel}
              >
                <SquareTerminal size={15} />
              </button>
            )}
          </div>
        </div>
      </div>
      <Resizer
        edge="right"
        label="Resize the sidebar"
        width={props.width}
        limits={SIDEBAR_WIDTH}
        onResize={props.onResize}
      />
    </aside>
  );
}
