// A side peek: a database's row, open as a page beside the database page
// rather than in place of it, as in Notion. Esc or the close button puts it
// away; "Open as page" (or ⌘⇧↩) opens it in place of the database page.
// Where the page area is too narrow for both, it opens as the page instead.
import type { Reader } from "@sawmill/editor";
import { useEffect, useRef, useState } from "react";
import { ChevronsRight, Maximize2 } from "lucide-react";
import type { PageDisplay } from "./api.ts";
import type { Linkable } from "./pageLinks.tsx";
import { PageView } from "./PageView.tsx";
import { tip } from "./shortcuts.ts";
import type { Slide } from "./slide.ts";

/** The least width of the page area that holds both the database and the peek. */
const PEEK_ROOM = 800;

/** Whether the focus is somewhere typing goes: there Esc belongs to the field or the editor. */
const typing = () => !!document.activeElement?.closest("input, textarea, select, [contenteditable='true']");

export function PagePeek({
  id,
  slide,
  diskVersion,
  reader,
  linkable,
  onOpenLink,
  onRenamed,
  onError,
  onOpenPage,
  onClose,
}: {
  id: string;
  /** It slides in from the right edge, and back out. */
  slide: Slide<HTMLElement>;
  diskVersion: number;
  reader: Reader;
  /** What "[[" links to. */
  linkable: Linkable;
  onOpenLink: (href: string) => void;
  onRenamed: () => void;
  onError: (message: string) => void;
  /** Open a page in place of the database page: this one, or one it links to. */
  onOpenPage: (id: string) => void;
  /** Put the peek away. The page saves its text as it goes (and as it closes), and its title when that loses focus. */
  onClose: () => void;
}) {
  // Its own width and text size don't apply here: the peek has its own width.
  const [display, setDisplay] = useState<PageDisplay | null>(null);
  const panel = slide.ref;
  // The latest, without observing again on every render of the window.
  const openPage = useRef(onOpenPage);
  openPage.current = onOpenPage;

  // Too narrow, on opening or after (a narrower window, the chat beside it): the row becomes the page.
  useEffect(() => {
    const area = panel.current?.parentElement;
    if (!area) return;
    let moved = false;
    const observer = new ResizeObserver(() => {
      if (moved || area.clientWidth >= PEEK_ROOM) return;
      moved = true;
      openPage.current(id);
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !typing()) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      ref={panel}
      className={"page-peek" + (slide.closing ? " closing" : "")}
      aria-label="Page beside the database"
      inert={slide.closing}
    >
      <div className="page-peek-bar">
        <button className="icon-button" title="Close (Esc)" aria-label="Close" onClick={onClose}>
          <ChevronsRight size={16} />
        </button>
        <button
          className="icon-button"
          title={tip("Open as page", "togglePeek")}
          aria-label="Open as page"
          onClick={() => onOpenPage(id)}
        >
          <Maximize2 size={14} />
        </button>
      </div>
      <div className="page-peek-scroll">
        <PageView
          key={id}
          id={id}
          diskVersion={diskVersion}
          onOpenLink={onOpenLink}
          onRenamed={onRenamed}
          display={display}
          onDisplay={setDisplay}
          onDeleted={onClose}
          onError={onError}
          onOpenPage={onOpenPage}
          reader={reader}
          linkable={linkable}
        />
      </div>
    </aside>
  );
}
