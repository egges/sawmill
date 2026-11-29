import { describe, expect, test } from "vitest";
import fc from "fast-check";
import { AllSelection, NodeSelection, TextSelection } from "@milkdown/kit/prose/state";
import { CellSelection } from "@milkdown/kit/prose/tables";
import { type PageEditor, type Writer, createPageEditor, writingSuggestion, writingTarget } from "../src/index.ts";
import { randomPage } from "./randomPages.ts";

const open = (markdown: string) => createPageEditor({ root: document.createElement("div"), markdown });

/** The document position of `text`'s start (or its end, with `end`). */
function at(editor: PageEditor, text: string, end = false): number {
  let found: number | null = null;
  editor.view.state.doc.descendants((node, pos) => {
    if (found !== null || !node.isText) return found === null;
    const i = node.text!.indexOf(text);
    if (i >= 0) found = pos + i + (end ? text.length : 0);
    return false;
  });
  if (found === null) throw new Error(`"${text}" not in document`);
  return found;
}

/** Selects from the start of `first` to the end of `last` (or of `first`). */
function select(editor: PageEditor, first: string, last = first) {
  const { view } = editor;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at(editor, first), at(editor, last, true))));
}

/** A writer the test answers by hand. */
function writer() {
  const asked: { instruction: string; markdown: string }[] = [];
  let onText: (soFar: string) => void = () => {};
  let settle: { resolve: (text: string) => void; reject: (problem: unknown) => void } | null = null;
  let stops = 0;
  const it: Writer = {
    rewrite(instruction, markdown, progress) {
      asked.push({ instruction, markdown });
      onText = progress;
      return new Promise((resolve, reject) => (settle = { resolve, reject }));
    },
    stop: () => void stops++,
  };
  return {
    it,
    asked,
    get stops() {
      return stops;
    },
    writes: (soFar: string) => onText(soFar),
    /** The whole answer; resolves once the editor has it. */
    async answers(text: string) {
      settle!.resolve(text);
      await Promise.resolve();
    },
    async fails(problem: string) {
      settle!.reject(new Error(problem));
      await new Promise((resolve) => setTimeout(resolve));
    },
  };
}

/** What the suggestion's new text reads as, where it's drawn. */
const shown = (editor: PageEditor) => editor.view.dom.querySelector(".page-suggestion-new")?.textContent ?? null;

describe("what a command rewrites", () => {
  test("the selected text, as Markdown, without the spaces around it", async () => {
    const editor = await open("Some **bold** words and [a link](https://example.com) here.\n");
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at(editor, " words", true) - 6 - 4, at(editor, "a link", true) + 1)));
    const ai = writer();
    expect(editor.commands.rewrite(ai.it, "Shorten", "Make it shorter.")).toBe(true);
    expect(ai.asked).toEqual([{ instruction: "Make it shorter.", markdown: "**bold** words and [a link](https://example.com)" }]);
    await editor.destroy();
  });

  test("nothing without a selection, or with only spaces selected", async () => {
    const editor = await open("Some words here.\n");
    const ai = writer();
    expect(editor.commands.rewrite(ai.it, "Shorten", "Make it shorter.")).toBe(false);
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 5, 6)));
    expect(writingTarget(view.state)).toBeNull();
    expect(editor.commands.rewrite(ai.it, "Shorten", "Make it shorter.")).toBe(false);
    expect(ai.asked).toEqual([]);
    expect(writingSuggestion(view.state)).toBeNull();
    await editor.destroy();
  });

  test("whole blocks when the selection runs over several", async () => {
    const editor = await open("# Plan\n\n- First step\n- Second step\n  - Detail\n- Third step\n\nThe end.\n");
    select(editor, "step", "Second");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Shorten", "Make it shorter.");
    expect(ai.asked[0].markdown).toBe("- First step\n- Second step\n  - Detail");
    await editor.destroy();
  });

  test("a selection that ends at the start of the next block leaves that block out", async () => {
    const editor = await open("First paragraph.\n\nSecond paragraph.\n");
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at(editor, "First"), at(editor, "Second"))));
    const ai = writer();
    editor.commands.rewrite(ai.it, "Shorten", "Make it shorter.");
    expect(ai.asked[0].markdown).toBe("First paragraph.");
    await editor.destroy();
  });

  test("the item, when the selection starts in its line and ends in what's nested in it", async () => {
    const editor = await open("- Parent\n  - Child one\n  - Child two\n- Other\n");
    select(editor, "Parent", "one");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Shorten", "Make it shorter.");
    expect(ai.asked[0].markdown).toBe("- Parent\n  - Child one\n  - Child two");
    await editor.destroy();
  });

  test("the whole table, when the selection runs over cells", async () => {
    const editor = await open("Before.\n\n| a | b |\n| --- | --- |\n| c | d |\n\nAfter.\n");
    select(editor, "a", "c");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Shorten", "Make it shorter.");
    expect(ai.asked[0].markdown).toBe("| a | b |\n| - | - |\n| c | d |");
    await editor.destroy();
  });
});

describe("a suggestion", () => {
  test("shows as it's written, without changing the page", async () => {
    const editor = await open("Some wrods here.\n");
    select(editor, "wrods");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Fix spelling and grammar", "Fix it.");
    expect(writingSuggestion(editor.view.state)).toMatchObject({ status: "writing", label: "Fix spelling and grammar", content: null });
    expect(editor.view.dom.querySelector(".page-suggestion-waiting")?.textContent).toBe("wrods");
    expect(shown(editor)).toBeNull();

    ai.writes("wor");
    expect(shown(editor)).toBe("wor");
    expect(editor.view.dom.querySelector(".page-suggestion-old")?.textContent).toBe("wrods");
    await ai.answers("words\n");
    expect(writingSuggestion(editor.view.state)?.status).toBe("ready");
    expect(shown(editor)).toBe("words");

    // Nothing to save, and the selection gave way to a cursor.
    expect(editor.dirty).toBe(false);
    expect(editor.save()).toBeNull();
    expect(editor.view.state.selection.empty).toBe(true);
    await editor.destroy();
  });

  test("accepted, takes the text's place in one step that undo takes back", async () => {
    const editor = await open("Some wrods here.\n");
    select(editor, "wrods");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    // Not before it's whole.
    ai.writes("wor");
    expect(editor.commands.acceptSuggestion()).toBe(false);
    await ai.answers("**words**");
    expect(editor.commands.acceptSuggestion()).toBe(true);
    expect(editor.save()).toBe("Some **words** here.\n");
    expect(writingSuggestion(editor.view.state)).toBeNull();
    expect(shown(editor)).toBeNull();
    expect(editor.view.state.selection.from).toBe(at(editor, "words", true));

    const { undo } = await import("@milkdown/kit/prose/history");
    undo(editor.view.state, editor.view.dispatch);
    expect(editor.save()).toBeNull();
    await editor.destroy();
  });

  test("discarded, leaves the page as it was with the text selected again", async () => {
    const editor = await open("Some wrods here.\n");
    select(editor, "wrods");
    const { from, to } = editor.view.state.selection;
    const ai = writer();
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    await ai.answers("words");
    expect(editor.commands.discardSuggestion()).toBe(true);
    expect(writingSuggestion(editor.view.state)).toBeNull();
    expect(editor.save()).toBeNull();
    expect(editor.view.state.selection).toMatchObject({ from, to });
    // It was whole: nothing to stop.
    expect(ai.stops).toBe(0);
    await editor.destroy();
  });

  test("discarded while it's written, stops the AI and ignores what still comes", async () => {
    const editor = await open("Some wrods here.\n");
    select(editor, "wrods");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    ai.writes("wor");
    editor.commands.discardSuggestion();
    expect(ai.stops).toBe(1);
    ai.writes("words");
    await ai.answers("words");
    expect(writingSuggestion(editor.view.state)).toBeNull();
    expect(editor.save()).toBeNull();
    await editor.destroy();
  });

  test("the keys: ⌘↩ accepts and Escape discards", async () => {
    const editor = await open("Some wrods here.\n");
    const press = (key: string, metaKey = false) =>
      editor.view.someProp("handleKeyDown", (f) => f(editor.view, new KeyboardEvent("keydown", { key, metaKey })));
    const ai = writer();
    select(editor, "wrods");
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    await ai.answers("words");
    press("Escape");
    expect(writingSuggestion(editor.view.state)).toBeNull();

    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    await ai.answers("words");
    press("Enter", true);
    expect(editor.save()).toBe("Some words here.\n");
    await editor.destroy();
  });

  test("says why when the AI fails, or writes nothing", async () => {
    const editor = await open("Some wrods here.\n");
    select(editor, "wrods");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    ai.writes("wor");
    await ai.fails("No AI is connected yet.");
    expect(writingSuggestion(editor.view.state)).toMatchObject({ status: "failed", problem: "No AI is connected yet.", content: null });
    expect(shown(editor)).toBeNull();
    expect(editor.commands.acceptSuggestion()).toBe(false);
    editor.commands.discardSuggestion();

    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    await ai.answers("  \n");
    expect(writingSuggestion(editor.view.state)).toMatchObject({ status: "failed" });
    await editor.destroy();
  });

  test("moves along with an edit elsewhere, and ends with an edit in its text", async () => {
    const editor = await open("Some wrods here.\n\nMore text.\n");
    const { view } = editor;
    select(editor, "wrods");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    await ai.answers("words");
    view.dispatch(view.state.tr.insertText("Well: ", 1));
    expect(writingSuggestion(view.state)).toMatchObject({ status: "ready", from: at(editor, "wrods") });
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("Well: Some words here.\n\nMore text.\n");

    select(editor, "More");
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    ai.writes("Mo");
    view.dispatch(view.state.tr.insertText("x", at(editor, "More") + 2));
    expect(writingSuggestion(view.state)).toBeNull();
    // The AI is told to stop with the next thing it writes.
    expect(ai.stops).toBe(0);
    ai.writes("Most");
    expect(ai.stops).toBe(1);
    await editor.destroy();
  });

  test("loading a newer version of the page ends it", async () => {
    const editor = await open("Some wrods here.\n");
    select(editor, "wrods");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    editor.load("Some other text.\n");
    expect(writingSuggestion(editor.view.state)).toBeNull();
    await ai.answers("words");
    expect(editor.save()).toBeNull();
    await editor.destroy();
  });
});

describe("what a suggestion puts in the page", () => {
  test("blocks for blocks", async () => {
    const editor = await open("# Plan\n\n- First step\n- Second step\n\nThe end.\n");
    select(editor, "First", "Second");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Ask AI", "Make it a numbered list with a heading.");
    await ai.answers("## Steps\n\n1. First step\n2. Second step\n");
    expect(editor.view.dom.querySelectorAll(".page-suggestion-old")).toHaveLength(2);
    expect(editor.view.dom.querySelector(".page-suggestion-new h2")?.textContent).toBe("Steps");
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("# Plan\n\n## Steps\n\n1. First step\n2. Second step\n\nThe end.\n");
    await editor.destroy();
  });

  test("a heading stays a heading when its text is rewritten", async () => {
    const editor = await open("## Our plan for the next quarter\n\nText.\n");
    select(editor, "Our plan for the next quarter");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Shorten", "Make it shorter.");
    await ai.answers("Next quarter's plan");
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("## Next quarter's plan\n\nText.\n");
    await editor.destroy();
  });

  test("blocks for a whole paragraph take its place", async () => {
    const editor = await open("Before.\n\nBuy milk, eggs and bread.\n\nAfter.\n");
    select(editor, "Buy milk, eggs and bread.");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Ask AI", "Make it a list.");
    await ai.answers("- Milk\n- Eggs\n- Bread\n");
    expect(editor.view.dom.querySelectorAll("div.page-suggestion-new li")).toHaveLength(3);
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("Before.\n\n- Milk\n- Eggs\n- Bread\n\nAfter.\n");
    await editor.destroy();
  });

  test("blocks for a piece of a paragraph split it", async () => {
    const editor = await open("We need milk, eggs and bread today.\n");
    select(editor, "milk, eggs and bread");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Ask AI", "Make it a list.");
    await ai.answers("- milk\n- eggs\n");
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("We need\n\n- milk\n- eggs\n\ntoday.\n");
    await editor.destroy();
  });

  test("blocks for text in a table cell become one line, so the table stays whole", async () => {
    const editor = await open("| Item | Note |\n| --- | --- |\n| Milk | Buy two today |\n");
    select(editor, "Buy two today");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Make longer", "Make it longer.");
    await ai.answers("Buy **two** cartons.\n\nToday, before noon.\n");
    expect(shown(editor)).toBe("Buy two cartons. Today, before noon.");
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("| Item | Note |\n| - | - |\n| Milk | Buy **two** cartons. Today, before noon. |\n");
    await editor.destroy();
  });

  test("an image in the suggestion is loaded from where the page's images are", async () => {
    const editor = await createPageEditor({
      root: document.createElement("div"),
      markdown: "A photo:\n\n![cat](assets/cat.png)\n\nThe end.\n",
      imageSrc: (src) => `asset://page/${src}`,
    });
    select(editor, "A photo:", "The end.");
    const ai = writer();
    editor.commands.rewrite(ai.it, "Fix", "Fix it.");
    await ai.answers("A photo:\n\n![cat](assets/cat.png)\n\nThe end.\n");
    expect(editor.view.dom.querySelector(".page-suggestion-new img")?.getAttribute("src")).toBe("asset://page/assets/cat.png");
    await editor.destroy();
  });
});

// An AI that answers with exactly what it got must leave the page as it
// was, whatever was selected: nothing is lost on the way out or back in.
test("a rewrite that changes nothing changes nothing, for any selection on any page", async () => {
  await fc.assert(
    fc.asyncProperty(randomPage(), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), async (page, a, b) => {
      const editor = await open(page);
      const { view } = editor;
      const size = view.state.doc.content.size;
      const anchor = TextSelection.near(view.state.doc.resolve(Math.round(a * size)));
      const head = TextSelection.near(view.state.doc.resolve(Math.round(b * size)));
      if (!(anchor instanceof TextSelection) || !(head instanceof TextSelection)) return void (await editor.destroy());
      view.dispatch(view.state.tr.setSelection(TextSelection.between(anchor.$from, head.$from)));
      const before = view.state.doc;
      const ai = writer();
      if (editor.commands.rewrite(ai.it, "Same", "Change nothing.")) {
        await ai.answers(ai.asked[0].markdown);
        expect(writingSuggestion(view.state)?.status).toBe("ready");
        expect(editor.commands.acceptSuggestion()).toBe(true);
        expect(view.state.doc.toJSON()).toEqual(before.toJSON());
      }
      await editor.destroy();
    }),
    { numRuns: Number(process.env.RUNS ?? 100) },
  );
});

test("code inside a code block isn't offered, as in Notion", async () => {
  const editor = await open("Intro.\n\n```python\ndef add(a, b):\n    return a + b\n```\n\nOutro.\n");
  const ai = writer();
  select(editor, "return a + b");
  expect(writingTarget(editor.view.state)).toBeNull();
  // Not all of its code either.
  select(editor, "def add", "return a + b");
  expect(writingTarget(editor.view.state)).toBeNull();
  expect(editor.commands.rewrite(ai.it, "Ask AI", "Explain it.")).toBe(false);
  // Along with the blocks around it, it's rewritten whole, as they are.
  select(editor, "Intro.", "return a + b");
  expect(editor.commands.rewrite(ai.it, "Ask AI", "Change nothing.")).toBe(true);
  expect(ai.asked[0].markdown).toBe("Intro.\n\n```python\ndef add(a, b):\n    return a + b\n```");
  await editor.destroy();
});

// Text selected in each kind of block is rewritten in place, and the block
// stays what it was.
describe("text in every kind of block", () => {
  const cases: [kind: string, page: string, text: string][] = [
    ["a paragraph", "Some plain words here.\n", "plain words"],
    ["a heading", "## The plain heading\n\nText.\n", "plain heading"],
    ["a bulleted item", "- First item\n- Second plain item\n", "Second plain item"],
    ["a nested item", "- First item\n  - Nested plain item\n- Last\n", "Nested plain item"],
    ["a numbered item", "1. First item\n2. Second plain item\n", "Second plain item"],
    ["a to-do", "- [ ] Open plain task\n- [x] Done task\n", "Open plain task"],
    ["a toggle's line", "<details>\n<summary>Plain toggle</summary>\n\nInside it.\n\n</details>\n", "Plain toggle"],
    ["what's in a toggle", "<details>\n<summary>Toggle</summary>\n\nInside plain text.\n\n</details>\n", "plain text"],
    ["a toggle heading", "<details>\n<summary><h2>Plain toggle heading</h2></summary>\n\nInside it.\n\n</details>\n", "Plain toggle heading"],
    ["a quote", "> A plain quote.\n", "plain quote"],
    ["a callout", "> [!NOTE]\n> A plain note.\n", "plain note"],
    ["a table's header", "| Plain name | Note |\n| - | - |\n| Milk | Two |\n", "Plain name"],
    ["a table's cell", "| Name | Note |\n| - | - |\n| Milk | Plain two |\n", "Plain two"],
    ["text beside an image", "A plain photo: ![cat](cat.png)\n", "plain photo"],
  ];

  test.each(cases)("%s", async (_kind, page, text) => {
    const editor = await open(page);
    // Opened and saved once, so the only change left is the rewrite.
    const before = editor.view.state.doc;
    select(editor, text);
    const ai = writer();
    expect(editor.commands.rewrite(ai.it, "Ask AI", "Shout it.")).toBe(true);
    ai.writes(ai.asked[0].markdown.slice(0, 8));
    expect(editor.view.dom.querySelector(".page-suggestion-old")?.textContent).toBe(text);
    await ai.answers(ai.asked[0].markdown.replace(text, text.toUpperCase()));
    expect(shown(editor)).toBe(text.toUpperCase());
    expect(editor.view.state.doc.eq(before)).toBe(true);
    expect(editor.commands.acceptSuggestion()).toBe(true);
    expect(editor.save()).toBe(page.replace(text, text.toUpperCase()));
    await editor.destroy();
  });
});

// A selection over several blocks rewrites them whole, whatever they are.
describe("every kind of block, whole", () => {
  const PAGE = [
    "Start.",
    "## A heading",
    "- A bullet\n  - nested\n- [ ] A task\n\n1. A number",
    "<details>\n<summary>A toggle</summary>\n\nInside it.\n\n</details>",
    "> A quote.",
    "> [!TIP]\n> A callout.",
    "```js\nconst code = 1;\n```",
    "| A | table |\n| - | - |\n| with | cells |",
    "![an image](cat.png)",
    "---",
    "<div>Some HTML</div>",
    "End.",
  ].join("\n\n") + "\n";

  /** From the heading to the start of "End.", which leaves that paragraph out (the HTML before it has no text to end in). */
  const selectBlocks = (editor: PageEditor) => {
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at(editor, "A heading"), at(editor, "End."))));
  };

  test("all of them are sent as their Markdown, and come back as they were", async () => {
    const editor = await open(PAGE);
    const before = editor.view.state.doc;
    selectBlocks(editor);
    const ai = writer();
    editor.commands.rewrite(ai.it, "Ask AI", "Change nothing.");
    expect(`Start.\n\n${ai.asked[0].markdown}\n\nEnd.\n`).toBe(PAGE);
    await ai.answers(ai.asked[0].markdown);
    // Each block is marked as old, and the new ones show under them.
    const old = [...editor.view.dom.querySelectorAll(".page-suggestion-old")];
    expect(old.length).toBe(before.childCount - 2);
    const suggested = editor.view.dom.querySelector("div.page-suggestion-new")!;
    for (const tag of ["h2", "li", "blockquote", "pre", "table", "img", "hr"]) expect(suggested.querySelector(tag), tag).not.toBeNull();
    editor.commands.acceptSuggestion();
    expect(editor.view.state.doc.eq(before)).toBe(true);
    expect(editor.save()).toBeNull();
    await editor.destroy();
  });

  test("they can all become something else", async () => {
    const editor = await open(PAGE);
    selectBlocks(editor);
    const ai = writer();
    editor.commands.rewrite(ai.it, "Ask AI", "Sum it up.");
    await ai.answers("All of it, in one line.");
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("Start.\n\nAll of it, in one line.\n\nEnd.\n");
    await editor.destroy();
  });
});

describe("a selection that isn't of text", () => {
  const TABLE = "Before.\n\n| Name | Note |\n| - | - |\n| Milk | Buy two |\n\nAfter.\n";
  /** The position just before the cell that holds `text`. */
  const cellAt = (editor: PageEditor, text: string) => editor.view.state.doc.resolve(at(editor, text)).before(-1);

  test("one cell of a table, as a triple click selects it, is that cell's text", async () => {
    const editor = await open(TABLE);
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(CellSelection.create(view.state.doc, cellAt(editor, "Buy two"))));
    const ai = writer();
    expect(editor.commands.rewrite(ai.it, "Ask AI", "Shout it.")).toBe(true);
    expect(ai.asked[0].markdown).toBe("Buy two");
    await ai.answers("BUY TWO");
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("Before.\n\n| Name | Note |\n| - | - |\n| Milk | BUY TWO |\n\nAfter.\n");
    await editor.destroy();
  });

  test("several cells are the whole table", async () => {
    const editor = await open(TABLE);
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(CellSelection.create(view.state.doc, cellAt(editor, "Milk"), cellAt(editor, "Buy two"))));
    const ai = writer();
    editor.commands.rewrite(ai.it, "Ask AI", "Add a row.");
    expect(ai.asked[0].markdown).toBe("| Name | Note |\n| - | - |\n| Milk | Buy two |");
    await ai.answers("| Name | Note |\n| - | - |\n| Milk | Buy two |\n| Eggs | Six |");
    editor.commands.acceptSuggestion();
    expect(editor.save()).toBe("Before.\n\n| Name | Note |\n| - | - |\n| Milk | Buy two |\n| Eggs | Six |\n\nAfter.\n");
    await editor.destroy();
  });

  test("the whole page, selected with ⌘A, isn't offered: that's for the chat", async () => {
    const editor = await open(TABLE);
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
    expect(writingTarget(view.state)).toBeNull();
    const ai = writer();
    expect(editor.commands.rewrite(ai.it, "Ask AI", "Change nothing.")).toBe(false);
    expect(ai.asked).toEqual([]);
    await editor.destroy();
  });

  test("a selected block isn't offered: its menu is the block's own", async () => {
    const editor = await open(TABLE);
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
    expect(writingTarget(view.state)).toBeNull();
    await editor.destroy();
  });
});
