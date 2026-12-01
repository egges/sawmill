// The menu of emoji for a ":name" being typed (emoji.ts): in the page, and
// in any text field of the app's (`useEmojiMenu` + `EmojiMenu`).
import { useEffect, useLayoutEffect, useRef } from "react";
import { type EmojiTyped, emojiState } from "../emoji.ts";
import type { PageEditor } from "../editor.ts";
import { type Line, showRow } from "../placement.ts";
import type { KeyHandler } from "./PageEditorView.tsx";
import { useMenuPlacement } from "./position.ts";
import { type TypedMenu, useTypedMenu } from "./typedMenu.ts";

export interface EmojiChoice {
  /** What goes in the text. */
  emoji: string;
  /** "thumbs up". */
  name: string;
}

/** The emoji whose name fits what's typed after ":" ("thumbs_u"), best first. */
export type FindEmoji = (query: string) => EmojiChoice[];

export interface EmojiMenuState extends TypedMenu {
  items: EmojiChoice[];
  choose: (index: number) => void;
}

/** The menu shows only the emoji, this many to a row; their names show on pointing at them. */
const COLUMNS = 8;

/**
 * The menu for `typed` (null while no ":name" or emoticon is typed), an
 * emoticon's emoji first; `insert` puts the chosen emoji in its place.
 */
export function useEmojiMenu(
  typed: EmojiTyped | null,
  find: FindEmoji | undefined,
  insert: (emoji: string, typed: EmojiTyped) => void,
): EmojiMenuState {
  const found = typed?.query != null && find ? find(typed.query) : [];
  const emoticon = typed?.emoticon;
  const items = emoticon ? [{ emoji: emoticon, name: typed.text }, ...found.filter((e) => e.emoji !== emoticon)] : found;
  const choose = (index: number) => insert(items[index].emoji, typed!);
  return { ...useTypedMenu(typed?.from ?? null, typed?.text, items.length, choose, COLUMNS), items, choose };
}

/** The menu itself, next to the line `anchor` gives, in the nearest positioned element. */
export function EmojiMenu({ menu, anchor }: { menu: EmojiMenuState; anchor: () => Line }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    showRow(list.current, list.current?.querySelector(".active"));
  }, [menu.active]);
  useMenuPlacement(list, menu.open ? anchor : null);
  if (!menu.open) return null;
  return (
    <div
      ref={list}
      className="page-menu page-emoji-menu"
      // No wider than its emoji.
      style={{ "--page-emoji-columns": Math.min(COLUMNS, menu.items.length) } as React.CSSProperties}
      role="listbox"
      aria-label="Insert emoji"
    >
      {menu.items.map((item, index) => (
        <button
          key={item.emoji}
          type="button"
          role="option"
          aria-selected={index === menu.active}
          className={index === menu.active ? "active" : undefined}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => menu.setActive(index)}
          onClick={() => menu.choose(index)}
          title={item.name}
          aria-label={item.name}
        >
          {item.emoji}
        </button>
      ))}
    </div>
  );
}

/** The emoji menu for the page. */
export function PageEmojiMenu({ editor, find, keyHandler }: {
  editor: PageEditor;
  find: FindEmoji;
  keyHandler: React.RefObject<KeyHandler>;
}) {
  const { view, commands } = editor;
  const typed = view.hasFocus() ? emojiState(view.state) : null;
  const menu = useEmojiMenu(typed, find, (emoji) => commands.insertEmoji(emoji));
  useLayoutEffect(() => {
    keyHandler.current = menu.onKey;
  });
  return <EmojiMenu menu={menu} anchor={() => view.coordsAtPos(typed!.from)} />;
}
