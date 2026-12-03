// The menu of pages for a "[[title" being typed (pageLinks.ts): choosing one
// puts a link to it in place, and "New page" makes one with that title. The
// app may offer other things to link to as well (an agent, a skill).
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import type { PageEditor } from "../editor.ts";
import { pageLinkState } from "../pageLinks.ts";
import { showRow } from "../placement.ts";
import { PlusIcon } from "./icons.tsx";
import type { KeyHandler } from "./PageEditorView.tsx";
import { useMenuPlacement } from "./position.ts";
import { useTypedMenu } from "./typedMenu.ts";

export interface PageChoice {
  title: string;
  /** The link's address, as the page that's open links to it ("../<id>/page.md"). */
  href: string;
  /** Shown before the title. */
  icon?: ReactNode;
  /** Shown after it, quieter: what it is, or where. */
  detail?: string;
}

/** The pages to link to, which the app knows. */
export interface PageLinks {
  /** The pages whose title fits what's typed after "[[" ("" right after it), best first. */
  find: (query: string) => PageChoice[];
  /** Makes a page with this title, and gives the address to link to it (null when it couldn't). Without it, no "New page". */
  create?: (title: string) => Promise<string | null>;
}

/** The page link menu for the page. */
export function PageLinkMenu({ editor, links, keyHandler }: {
  editor: PageEditor;
  links: PageLinks;
  keyHandler: React.RefObject<KeyHandler>;
}) {
  const { view, commands } = editor;
  const typed = view.hasFocus() ? pageLinkState(view.state) : null;
  const pages = typed ? links.find(typed.query) : [];
  const title = typed?.query.trim() ?? "";
  // A new page when none has that title already.
  const create = links.create && title && !pages.some((p) => p.title.toLowerCase() === title.toLowerCase()) ? links.create : null;
  const count = pages.length + (create ? 1 : 0);
  const choose = (index: number) => {
    if (index < pages.length) {
      commands.insertPageLink(pages[index].title || "Untitled", pages[index].href);
      return;
    }
    void create?.(title).then((href) => {
      if (href) commands.insertPageLink(title, href);
    });
  };
  const { open, active, setActive, onKey } = useTypedMenu(typed?.from ?? null, typed?.query, count, choose);

  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    showRow(list.current, list.current?.querySelector(".active"));
  }, [active]);
  useLayoutEffect(() => {
    keyHandler.current = onKey;
  });
  useMenuPlacement(list, open ? () => view.coordsAtPos(typed!.from) : null);
  if (!open) return null;

  const row = (index: number, icon: ReactNode, label: ReactNode, detail?: string) => (
    <button
      key={index}
      type="button"
      role="option"
      aria-selected={index === active}
      className={index === active ? "active" : undefined}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => setActive(index)}
      onClick={() => choose(index)}
    >
      <span className="page-link-menu-icon">{icon}</span>
      <span className="page-menu-label">{label}</span>
      {detail && <span className="page-link-menu-detail">{detail}</span>}
    </button>
  );
  return (
    <div ref={list} className="page-menu page-link-menu" role="listbox" aria-label="Link to page">
      {pages.map((page, index) => row(index, page.icon, page.title || "Untitled", page.detail))}
      {create && row(pages.length, <PlusIcon size={14} />, <>New page “{title}”</>)}
    </div>
  );
}
