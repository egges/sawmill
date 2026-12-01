// ":" and a name, or an emoticon (":)"), in a text field of the window (the
// chat's question) offers emoji, as in the page: the editor's emoji menu,
// over the field. ⌘Z right after one went in gives back what was typed.
import { type ChangeEvent, type KeyboardEvent, type RefObject, type SyntheticEvent, useLayoutEffect, useRef, useState } from "react";
import { emojiTyped } from "@sawmill/editor";
import { EmojiMenu, useEmojiMenu } from "@sawmill/editor/react";
import { useFindEmoji } from "./icons.ts";

/**
 * The emoji menu for `field`, which shows `value` and changes it with
 * `setValue`. Give the field `fieldProps` (they include its `onChange`),
 * call `onKeyDown` first in its own (true: the menu took the key), and put
 * `menu` in a positioned element around it.
 */
export function useEmojiInput(field: RefObject<HTMLTextAreaElement | null>, value: string, setValue: (value: string) => void) {
  const findEmoji = useFindEmoji();
  // Where the caret is while the field has focus and nothing is selected.
  const [caret, setCaret] = useState<number | null>(null);
  const typed = caret === null ? null : emojiTyped(value.slice(0, caret));
  // Where to put the caret after an emoji went in.
  const after = useRef<number | null>(null);
  // The text as typed (":thu", ":)") while the emoji put in its place is the last change: what ⌘Z goes back to.
  const emojiUndo = useRef<{ typed: string; caret: number; result: string } | null>(null);
  const menu = useEmojiMenu(typed, findEmoji, (emoji, at) => {
    const result = value.slice(0, at.from) + emoji + value.slice(at.to);
    emojiUndo.current = { typed: value, caret: at.to, result };
    setValue(result);
    after.current = at.from + emoji.length;
  });

  useLayoutEffect(() => {
    if (after.current === null) return;
    field.current?.setSelectionRange(after.current, after.current);
    setCaret(after.current);
    after.current = null;
  });

  const follow = ({ currentTarget: el }: SyntheticEvent<HTMLTextAreaElement>) =>
    setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);

  const onChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    emojiUndo.current = null;
    setValue(event.currentTarget.value);
    follow(event);
  };

  return {
    fieldProps: { onChange, onSelect: follow, onBlur: () => setCaret(null) },
    onKeyDown(event: KeyboardEvent): boolean {
      if (event.nativeEvent.isComposing) return false;
      const undo = emojiUndo.current;
      const isUndo = (event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z";
      if (isUndo && undo?.result === value) {
        emojiUndo.current = null;
        setValue(undo.typed);
        after.current = undo.caret;
      } else if (!menu.onKey(event)) return false;
      event.preventDefault();
      return true;
    },
    menu: <EmojiMenu menu={menu} anchor={() => field.current!.getBoundingClientRect()} />,
  };
}
