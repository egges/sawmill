// Emoji by name, as in Slack and Notion: ":" and the start of a name, or an
// emoticon (":)"), offers the emoji to put in its place. The emoji itself
// goes in the text, so the Markdown stays plain. Which emoji there are is
// the app's to say (`PageEditorViewProps.findEmoji`).
import { closeHistory } from "@milkdown/kit/prose/history";
import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

/** ":thu" or ":)" being typed, which the menu offers emoji for. */
export interface EmojiTyped {
  /** What's typed: ":thu", ":)". */
  text: string;
  /** The name typed after ":" ("thu"; "" for a ":" alone), or null for an emoticon that can't be one (":)"). */
  query: string | null;
  /** The emoticon's emoji (🙂 for ":)", 😄 for ":D"), offered first. */
  emoticon: string | null;
  /** Range of `text`, replaced by the chosen emoji. */
  from: number;
  to: number;
}

/** Emoticons and their emoji; letters in them match in either case. */
const EMOTICONS: Record<string, string> = {
  ":)": "🙂",
  ":-)": "🙂",
  ":(": "🙁",
  ":-(": "🙁",
  ";)": "😉",
  ";-)": "😉",
  ":'(": "😢",
  ":/": "😕",
  ":-/": "😕",
  ":|": "😐",
  ":*": "😘",
  ":D": "😄",
  ":-D": "😄",
  ":P": "😛",
  ":-P": "😛",
  ":O": "😮",
  ":-O": "😮",
  "B-)": "😎",
  "<3": "❤️",
  "</3": "💔",
};

// Both at the start or after a space or bracket (not "10:30", "http://" or "f(x):)").
const NAME = /(?:^|[\s([{])(:([a-z0-9][\w+-]{0,29}))$/i;
const escaped = Object.keys(EMOTICONS).map((e) => e.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const EMOTICON = new RegExp(`(?:^|[\\s([{])(${escaped.join("|")})$`, "i");

/**
 * The ":name" or emoticon that `before` (the text up to the caret) ends
 * with. A name starts with a letter or digit (not ":-)"). A ":" alone in
 * the text (on an empty line, or what the slash menu's "Emoji" puts there)
 * counts too, with no name yet.
 */
export function emojiTyped(before: string): EmojiTyped | null {
  if (before === ":") return { text: ":", query: "", emoticon: null, from: 0, to: 1 };
  const name = before.match(NAME);
  const face = before.match(EMOTICON);
  const text = (name ?? face)?.[1];
  if (!text) return null;
  return {
    text,
    query: name ? name[2] : null,
    emoticon: face ? (EMOTICONS[face[1]] ?? EMOTICONS[face[1].toUpperCase()]) : null,
    from: before.length - text.length,
    to: before.length,
  };
}

/**
 * The text of the caret's line up to the caret, and the position it starts
 * at, for what's being typed there (an emoji's name, a page link); null in
 * code or with a selection.
 */
export function textBeforeCaret(state: EditorState): { text: string; start: number } | null {
  const { $from, empty } = state.selection;
  // Inline code doesn't reach past its end (`inclusive: false`): look at the text before the caret.
  const inCode = $from.parent.type.spec.code || $from.nodeBefore?.marks.some((m) => m.type.spec.code);
  if (!empty || !$from.parent.isTextblock || inCode) return null;
  // Leaf nodes (images, line breaks) count as one character, so offsets stay positions.
  return { text: $from.parent.textBetween(0, $from.parentOffset, undefined, "￼"), start: $from.start() };
}

/** The ":name" or emoticon being typed at the caret in the page, outside code. */
export function emojiState(state: EditorState): EmojiTyped | null {
  const caret = textBeforeCaret(state);
  const typed = caret && emojiTyped(caret.text);
  return typed && { ...typed, from: caret.start + typed.from, to: caret.start + typed.to };
}

/**
 * Puts `emoji` in place of `from`-`to` (":thu", ":)") as an undo step of its
 * own, so ⌘Z gives back what was typed rather than also the typing before it.
 */
export function insertEmoji(view: EditorView, emoji: string, from: number, to: number) {
  view.dispatch(closeHistory(view.state.tr.insertText(emoji, from, to)).scrollIntoView());
  // What's typed next is another step.
  view.dispatch(closeHistory(view.state.tr));
}
