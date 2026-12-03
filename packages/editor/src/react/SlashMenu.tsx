import { useEffect, useLayoutEffect, useRef } from "react";
import { slashState } from "../commands.ts";
import type { PageEditor } from "../editor.ts";
import { BLOCKS, EMOJI_OPTION, LINK_TO_PAGE_OPTION, PAGE_OPTION, type SlashOption, matchBlocks } from "./blocks.ts";
import type { PageLinks } from "./PageLinkMenu.tsx";
import { showRow } from "../placement.ts";
import { useMenuPlacement } from "./position.ts";
import type { KeyHandler } from "./PageEditorView.tsx";
import { useTypedMenu } from "./typedMenu.ts";

/**
 * Block menu shown when "/" is typed at the start of an empty line. "Image"
 * is only there when the editor can add images (`images`), "Emoji" when the
 * app offers emoji (`emoji`), "Link to page" when it offers pages to link to
 * (`pageLinks`), and "Page" when it can make them too: that one puts a link
 * to a new page on the line and opens it (`onOpenLink`).
 */
export function SlashMenu({ editor, container, keyHandler, images, emoji, pageLinks, onOpenLink }: {
  editor: PageEditor;
  container: React.RefObject<HTMLDivElement | null>;
  keyHandler: React.RefObject<KeyHandler>;
  images: boolean;
  emoji: boolean;
  pageLinks?: PageLinks;
  onOpenLink: (href: string) => void;
}) {
  const { view, commands } = editor;
  const slash = view.hasFocus() ? slashState(view.state) : null;
  const [text, ...blocks] = BLOCKS.filter((item) => images || item.format !== "image");
  const options: SlashOption[] = [
    text,
    ...(pageLinks?.create ? [PAGE_OPTION] : []),
    ...(pageLinks ? [LINK_TO_PAGE_OPTION] : []),
    ...blocks,
    ...(emoji ? [EMOJI_OPTION] : []),
  ];
  const items = slash ? matchBlocks(slash.query, options) : [];
  const choose = (index: number) => {
    const { format } = items[index];
    if (format === "emoji") return commands.replaceSlash(":");
    if (format === "linkToPage") return commands.replaceSlash("[[");
    if (format === "page") {
      commands.replaceSlash("");
      void pageLinks?.create?.("").then((href) => {
        if (href && commands.insertLink("Untitled", href)) onOpenLink(href);
      });
      return;
    }
    return commands.runSlash(format);
  };
  const { open, active, setActive, onKey } = useTypedMenu(slash?.from ?? null, slash?.query, items.length, choose);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    showRow(list.current, list.current?.querySelector(".active"));
  }, [active]);

  // Take over the keys the menu needs while it's open.
  useLayoutEffect(() => {
    keyHandler.current = onKey;
  });

  // Inside the window: above the line when there's no room below, and so on.
  useMenuPlacement(list, open ? () => view.coordsAtPos(slash!.to) : null);

  if (!open || !container.current) return null;

  return (
    <div
      ref={list}
      className="page-menu page-slash-menu"
      role="listbox"
      aria-label="Insert block"
    >
      {items.map((item, index) => (
        <button
          key={item.format}
          type="button"
          role="option"
          aria-selected={index === active}
          className={index === active ? "active" : undefined}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setActive(index)}
          onClick={() => choose(index)}
        >
          <span className="page-menu-icon">{item.icon}</span>
          <span className="page-menu-label">{item.label}</span>
          {item.shortcut && <kbd>{item.shortcut}</kbd>}
        </button>
      ))}
    </div>
  );
}
