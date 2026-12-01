import { expect, test } from "vitest";
import { undo } from "@milkdown/kit/prose/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import { type PageEditor, createPageEditor, emojiTyped } from "../src/index.ts";
import { emojiState } from "../src/emoji.ts";

const open = (markdown: string) => createPageEditor({ root: document.createElement("div"), markdown });

/** Puts the caret after the first `text`. */
function caretAfter(editor: PageEditor, text: string) {
  const { view } = editor;
  let at = -1;
  view.state.doc.descendants((node, pos) => {
    const i = node.isText ? node.text!.indexOf(text) : -1;
    if (at < 0 && i >= 0) at = pos + i + text.length;
    return at < 0;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
}

const name = (text: string, query: string, from = 0) => ({ text, query, emoticon: null, from, to: from + text.length });
const face = (text: string, emoticon: string, from = 0, query: string | null = null) => ({ text, query, emoticon, from, to: from + text.length });

test.each([
  [":sm", name(":sm", "sm")],
  ["Great :thumbs_u", name(":thumbs_u", "thumbs_u", 6)],
  ["(:tada", name(":tada", "tada", 1)],
  [":s", name(":s", "s")],
  [":", name(":", "")], // alone: every emoji
  ["a :", null],
  ["a\n:+1x", null], // a name starts with a letter or digit
  [":+1", null],
  ["10:30", null],
  ["see http://example", null],
  [":smile: ", null],
  ["::sm", null],
  // Emoticons: their emoji first, and a name too when they could start one.
  [":)", face(":)", "🙂")],
  ["Thanks ;-)", face(";-)", "😉", 7)],
  ["I <3", face("<3", "❤️", 2)],
  ["Ha :D", face(":D", "😄", 3, "D")],
  ["ha :p", face(":p", "😛", 3, "p")],
  [":) ", null],
  ["f(x):)", null], // not after a letter
])("emojiTyped(%j)", (before, expected) => {
  expect(emojiTyped(before)).toEqual(expected);
});

/** Types `text` a key at a time. */
function typeKeys(editor: PageEditor, text: string) {
  const { view } = editor;
  for (const key of text) view.dispatch(view.state.tr.insertText(key));
}

test("⌘Z after choosing from the menu gives the :name back", async () => {
  const editor = await open("x\n");
  caretAfter(editor, "x");
  typeKeys(editor, " :thu");
  editor.commands.insertEmoji("👍");
  typeKeys(editor, " ok");
  const { view } = editor;
  const steps = [];
  while (undo(view.state, view.dispatch)) steps.push(editor.save() ?? "x\n");
  expect(steps).toEqual(["x 👍\n", "x :thu\n", "x\n"]);
  await editor.destroy();
});

test("the emoji goes in place of the :name, and the Markdown stays plain", async () => {
  const editor = await open("Well done :part today\n");
  caretAfter(editor, ":part");
  expect(emojiState(editor.view.state)).toMatchObject({ query: "part" });
  expect(editor.commands.insertEmoji("🎉")).toBe(true);
  expect(editor.save()).toBe("Well done 🎉 today\n");
  expect(emojiState(editor.view.state)).toBeNull();
  await editor.destroy();
});

test("keeps the formatting it's typed in, in a list or a heading too", async () => {
  const editor = await open("- **Go :tad**\n");
  caretAfter(editor, ":tad");
  editor.commands.insertEmoji("🎉");
  expect(editor.save()).toBe("- **Go 🎉**\n");
  await editor.destroy();
});

test("nothing is offered in code", async () => {
  const editor = await open("Run `npm :run` and `a :)` now.\n\n```\nx :foo\n```\n");
  caretAfter(editor, ":run");
  expect(emojiState(editor.view.state)).toBeNull();
  caretAfter(editor, ":)");
  expect(emojiState(editor.view.state)).toBeNull();
  caretAfter(editor, ":foo");
  expect(emojiState(editor.view.state)).toBeNull();
  expect(editor.commands.insertEmoji("🎉")).toBe(false);
  await editor.destroy();
});

test("nothing is offered with text selected", async () => {
  const editor = await open("Hi :wave\n");
  const { view } = editor;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 9)));
  expect(emojiState(view.state)).toBeNull();
  await editor.destroy();
});
