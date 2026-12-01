import { useEffect, useLayoutEffect, useRef } from "react";
import { slashState } from "../commands.ts";
import type { PageEditor } from "../editor.ts";
import { BLOCKS, EMOJI_OPTION, type SlashOption, matchBlocks } from "./blocks.ts";
import { showRow } from "../placement.ts";
import { useMenuPlacement } from "./position.ts";
import type { KeyHandler } from "./PageEditorView.tsx";
import { useTypedMenu } from "./typedMenu.ts";

/**
 * Block menu shown when "/" is typed at the start of an empty line. "Image"
 * is only there when the editor can add images (`images`), "Emoji" when the
 * app offers emoji (`emoji`).
 */
export function SlashMenu({ editor, container, keyHandler, images, emoji }: {
  editor: PageEditor;
  container: React.RefObject<HTMLDivElement | null>;
  keyHandler: React.RefObject<KeyHandler>;
  images: boolean;
  emoji: boolean;
}) {
  const { view, commands } = editor;
  const slash = view.hasFocus() ? slashState(view.state) : null;
  const options: SlashOption[] = [...BLOCKS.filter((item) => images || item.format !== "image"), ...(emoji ? [EMOJI_OPTION] : [])];
  const items = slash ? matchBlocks(slash.query, options) : [];
  const choose = (index: number) => {
    const { format } = items[index];
    return format === "emoji" ? commands.runSlashEmoji() : commands.runSlash(format);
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
