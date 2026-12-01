import { describe, expect, test } from "vitest";
import { TextSelection } from "@milkdown/kit/prose/state";
import { type PageEditor, createPageEditor, formatPage, formatState, setCalloutType } from "../src/index.ts";
import { iconPicker } from "../src/callouts.ts";
import { editOneWord, render } from "./helpers.ts";

const open = (markdown: string) => createPageEditor({ root: document.createElement("div"), markdown });

function cursor(editor: PageEditor, text: string) {
  const { view } = editor;
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos >= 0 || !node.isText || !node.text!.includes(text)) return pos < 0;
    pos = p + node.text!.indexOf(text);
    return false;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}

describe("callouts in Markdown", () => {
  test("a quote starting with [!TYPE] is read as a callout", async () => {
    const editor = await open("> [!WARNING]\n> Footage lives on the **external** drive.\n");
    const node = editor.view.state.doc.firstChild!;
    expect(node.type.name).toBe("callout");
    expect(node.attrs.type).toBe("WARNING");
    expect(node.childCount).toBe(1);
    expect(node.textContent).toBe("Footage lives on the external drive.");
  });

  test("and written back unchanged", async () => {
    const pages = [
      "> [!NOTE]\n> Footage for this episode lives on the external drive.\n",
      "> [!TIP]\n> One.\n>\n> Two.\n",
      "> [!IMPORTANT]\n> **Bold** first.\n",
      "> [!💡]\n> An emoji callout.\n",
      "> [!fluent:lightbulb]\n> An icon of the app's.\n",
      "> [!note]\n> Obsidian writes them in lowercase.\n",
      "> [!CAUTION]\n>\n> - a list\n> - of things\n",
      "> [!NOTE]\n>\n> ## A heading\n>\n> Text.\n",
      "> [!NOTE]\n>\n> ```js\n> code()\n> ```\n",
      "> [!NOTE]\n>\n> | a | b |\n> | - | - |\n> | 1 | 2 |\n",
      "> [!NOTE]\n>\n> > [!TIP]\n> > Nested.\n",
      "- item\n\n  > [!NOTE]\n  > In a list.\n",
      "> [!NOTE]\n",
    ];
    for (const page of pages) {
      const editor = await open(`Some words here.\n\n${page}`);
      editOneWord(editor.view);
      expect(editor.save()).toBe(`Some EDITED here.\n\n${page}`);
    }
  });

  test("an escaped marker stays a quote, and keeps its escape (#69)", async () => {
    for (const page of ["> \\[!NOTE]\n> quote\n", "> \\[!faq]- A title\n", "- item\n\n  > \\[!TIP]\n  > In a list.\n"]) {
      const editor = await open(`Some words here.\n\n${page}`);
      expect(editor.view.state.doc.child(1).type.name).not.toBe("callout");
      editOneWord(editor.view);
      expect(editor.save()).toBe(`Some EDITED here.\n\n${page}`);
    }
  });

  test("a blank line after the marker is read too, and dropped on save", async () => {
    expect(await formatPage("> [!TIP]\n>\n> Text.\n")).toBe("> [!TIP]\n> Text.\n");
  });

  test("text that could continue the marker's line gets a blank line", async () => {
    for (const text of ["===", "---", "- item", "1. one", "# heading", "| a |"]) {
      const editor = await open("> [!NOTE]\n> x\n");
      const { view } = editor;
      view.dispatch(view.state.tr.insertText(text, 2, 3));
      const saved = editor.save()!;
      const reopened = await open(saved);
      expect(reopened.view.state.doc.toString(), JSON.stringify(saved)).toBe(view.state.doc.toString());
    }
  });

  test("Obsidian's titles and fold signs are kept, the title as the first line of text", async () => {
    const editor = await open("> [!faq]- Why **two** hours?\n> The batteries are old.\n");
    const node = editor.view.state.doc.firstChild!;
    expect(node.type.name).toBe("callout");
    expect(node.attrs).toEqual({ type: "faq", fold: "-", titled: true });
    expect(node.firstChild!.textContent).toBe("Why two hours?\nThe batteries are old.");
    const pages = [
      "> [!faq] Why two hours?\n> The batteries are old.\n",
      "> [!faq]- Folded, with a **bold** title\n> Text.\n",
      "> [!tip]+\n> Open, without a title.\n",
      "> [!NOTE] Only a title\n",
      "> [!example] A title\n>\n> - a list under it\n",
    ];
    for (const page of pages) {
      const editor = await open(`Some words here.\n\n${page}`);
      editOneWord(editor.view);
      expect(editor.save()).toBe(`Some EDITED here.\n\n${page}`);
    }
  });

  test("a titled callout whose text is gone is saved with the marker alone", async () => {
    const editor = await open("> [!faq] Title\n>\n> - item\n");
    const { view } = editor;
    const title = view.state.doc.firstChild!.firstChild!;
    view.dispatch(view.state.tr.delete(2, 2 + title.content.size));
    expect(editor.save()).toBe("> [!faq]\n>\n> - item\n");
  });

  test("changing the type of a titled callout keeps its title", async () => {
    const editor = await open("> [!faq] Title\n> Text.\n");
    editor.view.dispatch(setCalloutType(editor.view.state, 0, "TIP"));
    expect(editor.save()).toBe("> [!TIP] Title\n> Text.\n");
  });

  test("other quotes stay quotes", async () => {
    for (const page of ["> Plain quote.\n", "> [!tip]x Not a marker\n", "> Text [!NOTE]\n", "> [ !NOTE]\n"]) {
      const editor = await open(page);
      expect(editor.view.state.doc.firstChild!.type.name).toBe("blockquote");
    }
  });

  test("GitHub renders the saved callout as a quote starting with the marker", async () => {
    expect(render("> [!NOTE]\n> Text.\n")).toBe("<blockquote><p>[!NOTE] Text.</p></blockquote>");
  });
});

describe("callout commands", () => {
  test("turning text into a callout and back", async () => {
    const editor = await open("Title words\n");
    cursor(editor, "Title");
    editor.commands.setBlock("callout");
    expect(formatState(editor.view.state).block).toBe("callout");
    expect(editor.save()).toBe("> [!NOTE]\n> Title words\n");
    editor.commands.setBlock("text");
    expect(editor.save()).toBeNull();
  });

  test("a quote turned into a callout becomes one, not a callout around a quote", async () => {
    const editor = await open("> Quoted.\n");
    cursor(editor, "Quoted");
    editor.commands.setBlock("callout");
    expect(editor.save()).toBe("> [!NOTE]\n> Quoted.\n");
  });

  test("changing the type", async () => {
    const editor = await open("> [!NOTE]\n> Text.\n");
    editor.view.dispatch(setCalloutType(editor.view.state, 0, "CAUTION"));
    expect(editor.save()).toBe("> [!CAUTION]\n> Text.\n");
  });

  test("the icon shows the type, and its menu changes it", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const editor = await createPageEditor({ root, markdown: "> [!TIP]\n> Text.\n\n> [!🎬]\n> Film.\n" });
    const [tip, emoji] = root.querySelectorAll<HTMLElement>(".page-callout");
    expect(tip.dataset.callout).toBe("TIP");
    expect(tip.querySelector(".page-callout-icon svg")).not.toBeNull();
    expect(emoji.dataset.callout).toBe("OTHER");
    expect(emoji.querySelector(".page-callout-icon")!.textContent).toBe("🎬");
    tip.querySelector(".page-callout-icon")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    const warning = tip.querySelector<HTMLElement>('.page-callout-choice[data-callout="WARNING"]')!;
    warning.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.save()).toBe("> [!WARNING]\n> Text.\n\n> [!🎬]\n> Film.\n");
    expect(root.querySelector(".page-callout-menu")).toBeNull();
    await editor.destroy();
    root.remove();
  });

  test("the menu opens the app's icon picker, and what's picked is the callout's icon", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const pictures: string[] = [];
    const editor = await createPageEditor({
      root,
      markdown: "> [!TIP]\n> Text.\n",
      pickIcon: true,
      iconPicture: async (icon) => (pictures.push(icon), icon === "🎬" ? "data:image/svg+xml,film" : null),
    });
    const callout = root.querySelector<HTMLElement>(".page-callout")!;
    callout.querySelector(".page-callout-icon")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    callout.querySelector(".page-callout-pick")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(root.querySelector(".page-callout-menu")).toBeNull();
    expect(iconPicker(editor.view.state)).toEqual({ pos: 0, icon: null });

    editor.view.dispatch(setCalloutType(editor.view.state, 0, "🎬"));
    expect(iconPicker(editor.view.state)).toEqual({ pos: 0, icon: "🎬" });
    expect(editor.save()).toBe("> [!🎬]\n> Text.\n");
    expect(callout.dataset.callout).toBe("OTHER");
    await Promise.resolve();
    expect(callout.querySelector<HTMLImageElement>(".page-callout-icon img")!.src).toBe("data:image/svg+xml,film");

    // Without a picture, the type is shown as text; typing in the callout doesn't draw the icon again.
    editor.view.dispatch(setCalloutType(editor.view.state, 0, "fluent:unknown"));
    await Promise.resolve();
    expect(callout.querySelector(".page-callout-icon")!.textContent).toBe("fluent:unknown");
    editor.view.dispatch(editor.view.state.tr.insertText("More ", 2));
    expect(pictures).toEqual(["🎬", "fluent:unknown"]);
    await editor.destroy();
    root.remove();
  });

  test("without a picker, the menu offers only the five types", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const editor = await createPageEditor({ root, markdown: "> [!TIP]\n> Text.\n" });
    root.querySelector(".page-callout-icon")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(root.querySelectorAll(".page-callout-choice")).toHaveLength(5);
    expect(root.querySelector(".page-callout-pick")).toBeNull();
    await editor.destroy();
    root.remove();
  });
});
