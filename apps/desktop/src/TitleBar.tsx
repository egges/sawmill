// The window's title bar, drawn by the app: one strip across the top of the
// sidebar and one across the page, the same height, so they read as one bar.
// Empty parts move the window and double-clicking them zooms it (see
// windowChrome.ts); on macOS the window's own buttons sit in its top left
// corner. The button that shows and hides the sidebar stays in one place,
// right of those, whether the sidebar is open or not.
import { Fragment, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, PanelLeftClose, PanelLeftOpen, Search, Star, Trash2 } from "lucide-react";
import type { PageDisplay, PageDisplayKey, PageSummary } from "./api.ts";
import { PageIcon } from "./IconPicker.tsx";
import { PageStyleMenu } from "./PageStyleMenu.tsx";
import { tip } from "./shortcuts.ts";
import { WINDOW_DRAG } from "./windowChrome.ts";

function TitleBar({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <div className={"titlebar" + (className ? ` ${className}` : "")} {...WINDOW_DRAG}>
      {children}
    </div>
  );
}

/** Over the sidebar. Empty: the sidebar button floats over its left end. */
export function SidebarTitleBar() {
  return <TitleBar className="titlebar-sidebar" />;
}

/** Shows or hides the sidebar, from the same spot in either state. */
export function SidebarToggle({ hidden, onToggle }: { hidden: boolean; onToggle: () => void }) {
  const label = hidden ? "Show the sidebar" : "Hide the sidebar";
  return (
    <button className="icon-button sidebar-toggle" title={tip(label, "toggleSidebar")} aria-label={label} onClick={onToggle}>
      {hidden ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
    </button>
  );
}

/**
 * Over the AI chat: what it shows, and its buttons on the right. Beside the
 * page it's part of the window's title bar; `floating` over the page it's
 * only as high, and dragging it doesn't move the window.
 */
export function ChatTitleBar({ title, floating, children }: { title: ReactNode; floating: boolean; children?: ReactNode }) {
  const content = (
    <>
      <span className="titlebar-name">{title}</span>
      <div className="spacer" />
      {children}
    </>
  );
  return floating ? <div className="titlebar">{content}</div> : <TitleBar className="titlebar-chat">{content}</TitleBar>;
}

/**
 * Over the page: back and forward, where it is in the page tree, and what
 * can be done with it. With the sidebar hidden it also has a search button.
 */
export function PageTitleBar({
  onBack,
  onForward,
  trail,
  draftTitle,
  sidebarHidden,
  onSearch,
  onSelect,
  onDelete,
  favorite,
  onFavorite,
  display,
  onDisplayChange,
}: {
  /** To the place shown before, or after going back; undefined when there's none. */
  onBack?: () => void;
  onForward?: () => void;
  /** The open page and its ancestors, outermost first; empty with no page open. */
  trail: PageSummary[];
  /** The open page's title as it's being typed, before it's saved. */
  draftTitle: string | null;
  sidebarHidden: boolean;
  onSearch: () => void;
  onSelect: (id: string) => void;
  onDelete?: () => void;
  /** Whether the open page is one of this person's favorites, and the star that changes it. */
  favorite: boolean;
  onFavorite: (favorite: boolean) => void;
  /** The open page's display options (null while it loads). */
  display: PageDisplay | null;
  onDisplayChange: <K extends PageDisplayKey>(key: K, value: PageDisplay[K]) => void;
}) {
  return (
    <TitleBar className="titlebar-page">
      {sidebarHidden && (
        <button className="icon-button" title={tip("Search", "search")} aria-label="Search" onClick={onSearch}>
          <Search size={15} />
        </button>
      )}
      <button className="icon-button" title={tip("Back", "back")} aria-label="Back" disabled={!onBack} onClick={onBack}>
        <ArrowLeft size={15} />
      </button>
      <button className="icon-button" title={tip("Forward", "forward")} aria-label="Forward" disabled={!onForward} onClick={onForward}>
        <ArrowRight size={15} />
      </button>
      <nav className="breadcrumb" aria-label="Page location">
        {trail.map((page, i) => {
          const last = i === trail.length - 1;
          const title = (last && draftTitle !== null ? draftTitle : page.title) || "Untitled";
          return (
            <Fragment key={page.id}>
              {i > 0 && <ChevronRight size={13} className="breadcrumb-sep" aria-hidden />}
              <button
                className={"breadcrumb-item" + (last ? " current" : "")}
                aria-current={last ? "page" : undefined}
                title={title}
                onClick={() => onSelect(page.id)}
              >
                {page.icon && <PageIcon icon={page.icon} page={page.id} size={16} />}
                <span className="breadcrumb-title">{title}</span>
              </button>
            </Fragment>
          );
        })}
      </nav>
      <div className="spacer" />
      {trail.length > 0 && (
        <button
          className="icon-button favorite-toggle"
          title={favorite ? "Remove from favorites" : "Add to favorites"}
          aria-label="Favorite"
          aria-pressed={favorite}
          onClick={() => onFavorite(!favorite)}
        >
          <Star size={15} />
        </button>
      )}
      {trail.length > 0 && <PageStyleMenu display={display} onChange={onDisplayChange} />}
      {onDelete && (
        <button className="icon-button danger" title={tip("Move to Trash", "deletePage")} aria-label="Move to Trash" onClick={onDelete}>
          <Trash2 size={15} />
        </button>
      )}
    </TitleBar>
  );
}
