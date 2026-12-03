import { expect, test } from "vitest";
import { undo } from "@milkdown/kit/prose/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import { type PageEditor, createPageEditor } from "../src/index.ts";
import { pageLinkState, pageLinkTyped } from "../src/pageLinks.ts";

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

/** Types `text` a key at a time. */
function typeKeys(editor: PageEditor, text: string) {
  const { view } = editor;
  for (const key of text) view.dispatch(view.state.tr.insertText(key));
}

test.each([
  ["[[", { query: "", from: 0, to: 2 }],
  ["See [[Road", { query: "Road", from: 4, to: 10 }],
  ["[[Road map", { query: "Road map", from: 0, to: 10 }], // titles have spaces
  ["a [[x]]", null], // closed
  ["[[ Road", null], // a space first: meant as text
  ["[[a[b", null],
  ["[", null],
  [`[[${"x".repeat(61)}`, null], // too long for a title
])("pageLinkTyped(%j)", (before, expected) => {
  expect(pageLinkTyped(before)).toEqual(expected);
});

test("the link goes in place of [[title, as plain Markdown, and what's typed next isn't part of it", async () => {
  const editor = await open("See [[road for more\n");
  caretAfter(editor, "[[road");
  expect(pageLinkState(editor.view.state)).toMatchObject({ query: "road" });
  expect(editor.commands.insertPageLink("Road map", "../abc123/page.md")).toBe(true);
  expect(pageLinkState(editor.view.state)).toBeNull();
  typeKeys(editor, "!");
  expect(editor.save()).toBe("See [Road map](../abc123/page.md)! for more\n");
  await editor.destroy();
});

test("keeps the formatting it's typed in", async () => {
  const editor = await open("- **Go [[pla**\n");
  caretAfter(editor, "[[pla");
  editor.commands.insertPageLink("Plan", "../p1/page.md");
  expect(editor.save()).toBe("- **Go [Plan](../p1/page.md)**\n");
  await editor.destroy();
});

test("⌘Z after choosing a page gives the [[title back", async () => {
  const editor = await open("x\n");
  caretAfter(editor, "x");
  typeKeys(editor, " [[ro");
  editor.commands.insertPageLink("Road map", "../r/page.md");
  typeKeys(editor, " ok");
  const { view } = editor;
  const steps = [];
  while (undo(view.state, view.dispatch)) steps.push(editor.save() ?? "x\n");
  expect(steps).toEqual(["x [Road map](../r/page.md)\n", "x \\[\\[ro\n", "x\n"]); // brackets as text are escaped
  await editor.destroy();
});

test("nothing is offered in code", async () => {
  const editor = await open("Run `a [[b` now.\n\n```\n[[c\n```\n");
  caretAfter(editor, "[[b");
  expect(pageLinkState(editor.view.state)).toBeNull();
  caretAfter(editor, "[[c");
  expect(pageLinkState(editor.view.state)).toBeNull();
  expect(editor.commands.insertPageLink("B", "../b/page.md")).toBe(false);
  await editor.destroy();
});
