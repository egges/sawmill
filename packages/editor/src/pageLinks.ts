// Links to other pages, as in Notion and Obsidian: "[[" and the start of a
// title offers the pages to link to. What goes in the text is a plain
// Markdown link (`[Title](../<id>/page.md)`), so it works on GitHub, in other
// editors and for agents too. Which pages there are, and the address of
// each, is the app's to say (`PageEditorViewProps.pageLinks`).
import { closeHistory } from "@milkdown/kit/prose/history";
import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { textBeforeCaret } from "./emoji.ts";

/** "[[Road" being typed, which the menu offers pages for. */
export interface PageLinkTyped {
  /** What's typed after "[[" ("Road"; "" right after "[["). */
  query: string;
  /** Range of "[[" and the query, replaced by the link. */
  from: number;
  to: number;
}

/** A title is looked for this far at most: past it, "[[" was meant as text. */
const LONGEST = 60;
const TYPED = new RegExp(`\\[\\[([^\\[\\]\\n]{0,${LONGEST}})$`);

/** The "[[query" that `before` (the text up to the caret) ends with. It doesn't start with a space. */
export function pageLinkTyped(before: string): PageLinkTyped | null {
  const found = before.match(TYPED);
  if (!found || /^\s/.test(found[1])) return null;
  return { query: found[1], from: before.length - found[0].length, to: before.length };
}

/** The "[[query" being typed at the caret in the page, outside code. */
export function pageLinkState(state: EditorState): PageLinkTyped | null {
  const caret = textBeforeCaret(state);
  const typed = caret && pageLinkTyped(caret.text);
  return typed && { ...typed, from: caret.start + typed.from, to: caret.start + typed.to };
}

/**
 * Puts a link to `href` reading `title` in place of `from`-`to` ("[[Road"),
 * with the formatting around it, as an undo step of its own. What's typed
 * after it isn't part of the link.
 */
export function insertPageLink(view: EditorView, title: string, href: string, from: number, to: number) {
  const { state } = view;
  const link = state.schema.marks.link;
  const marks = link.removeFromSet(state.doc.resolve(from).marks());
  const tr = state.tr.replaceWith(from, to, state.schema.text(title, link.create({ href }).addToSet(marks)));
  tr.setStoredMarks(marks);
  view.dispatch(closeHistory(tr).scrollIntoView());
  view.dispatch(closeHistory(view.state.tr));
}
