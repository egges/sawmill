import { act } from "react";
import { describe, expect, test } from "vitest";
import { NodeSelection, TextSelection } from "@milkdown/kit/prose/state";
import type { PageEditor } from "../src/index.ts";
import { container, mount, press } from "./reactMount.tsx";

describe("block handle", () => {
  /** Rests the pointer on the block containing `text` (jsdom has no layout, so hit-testing is stubbed). */
  async function hover(editor: PageEditor, text: string) {
    const { view } = editor;
    let pos = -1;
    view.state.doc.descendants((node, p) => {
      if (pos < 0 && node.isText && node.text!.includes(text)) pos = p;
      return pos < 0;
    });
    view.posAtCoords = () => ({ pos, inside: -1, affinity: 0 });
    await act(async () => {
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 1, clientY: 1 }));
      await new Promise((r) => requestAnimationFrame(r));
    });
    return container.querySelector<HTMLElement>(".page-block-handle")!;
  }

  const pointer = (type: string, target: Element, x = 0, y = 0) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }));

  async function openMenu(editor: PageEditor, text: string) {
    const handle = await hover(editor, text);
    const grip = handle.querySelector(".page-block-grip")!;
    await act(() => {
      pointer("pointerdown", grip);
      pointer("pointerup", grip);
    });
    return container.querySelector<HTMLElement>(".page-block-menu")!;
  }

  const item = (menu: HTMLElement, label: string) =>
    [...menu.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.querySelector(".page-menu-label")?.textContent === label)!;

  test("shows next to the hovered block", async () => {
    const editor = await mount("First.\n\nSecond.\n");
    expect(container.querySelector(".page-block-handle")).toBeNull();
    expect(await hover(editor, "Second")).not.toBeNull();
  });

  test("clicking the grip selects the block and opens its menu", async () => {
    const editor = await mount("First.\n\nSecond.\n");
    const menu = await openMenu(editor, "Second");
    expect(editor.view.state.selection).toBeInstanceOf(NodeSelection);
    expect([...menu.querySelectorAll(":scope > div > button .page-menu-label")].map((l) => l.textContent)).toEqual([
      "Turn into", "Duplicate", "Copy", "Move up", "Move down", "Delete",
    ]);
    expect(item(menu, "Move down").disabled).toBe(true);
    await act(() => item(menu, "Move up").click());
    expect(editor.save()).toBe("Second.\n\nFirst.\n");
    expect(container.querySelector(".page-block-menu")).toBeNull();
  });

  test("the menu duplicates, deletes and turns a block into another", async () => {
    const editor = await mount("First.\n\nSecond.\n");
    let menu = await openMenu(editor, "First");
    await act(() => item(menu, "Duplicate").click());
    expect(editor.save()).toBe("First.\n\nFirst.\n\nSecond.\n");

    menu = await openMenu(editor, "Second");
    await act(() => item(menu, "Delete").click());
    expect(editor.save()).toBe("First.\n\nFirst.\n");

    menu = await openMenu(editor, "First");
    await act(() => item(menu, "Turn into").dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    const submenu = menu.querySelector<HTMLElement>(".page-block-submenu")!;
    expect(submenu.querySelector("[aria-checked=true]")?.textContent).toContain("Text");
    await act(() => item(submenu, "Heading 2").click());
    expect(editor.save()).toBe("## First.\n\nFirst.\n");
  });

  test("Turn into opens on the block's own kind, a toggle list too", async () => {
    const editor = await mount("<details>\n<summary>My toggle</summary>\n\nInside.\n\n</details>\n");
    const menu = await openMenu(editor, "My toggle");
    const key = (k: string) => act(() => menu.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
    await key("ArrowRight");
    const submenu = menu.querySelector<HTMLElement>(".page-block-submenu")!;
    expect(submenu.querySelector("[aria-checked=true]")?.textContent).toContain("Toggle list");
    expect(submenu.querySelector(".active")?.textContent).toContain("Toggle list");
  });

  test("the menu works from the keyboard", async () => {
    const editor = await mount("First.\n\nSecond.\n");
    const menu = await openMenu(editor, "First");
    const key = (k: string) => act(() => menu.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
    expect(document.activeElement).toBe(menu);
    await key("ArrowDown"); // Duplicate
    await key("ArrowDown"); // Copy
    await key("ArrowDown"); // Move up: disabled, skipped
    expect(menu.querySelector(".active .page-menu-label")?.textContent).toBe("Move down");
    await key("Enter");
    expect(editor.save()).toBe("Second.\n\nFirst.\n");

    const again = await openMenu(editor, "Second");
    await act(() => again.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(container.querySelector(".page-block-menu")).toBeNull();
    expect(editor.view.state.selection).toBeInstanceOf(NodeSelection); // the block stays selected
  });

  test("+ adds a block below and opens the slash menu", async () => {
    const editor = await mount("First.\n\nSecond.\n");
    const handle = await hover(editor, "First");
    await act(() => handle.querySelector<HTMLButtonElement>(".page-block-add")!.click());
    expect(container.querySelector(".page-slash-menu")).not.toBeNull();
    await press(editor, "Enter"); // Text
    await act(() => editor.view.dispatch(editor.view.state.tr.insertText("Middle.")));
    expect(editor.save()).toBe("First.\n\nMiddle.\n\nSecond.\n");
  });

  test("Escape closes the slash menu without selecting the block", async () => {
    const editor = await mount("Intro.\n\nx\n");
    const { view } = editor;
    const end = view.state.doc.content.size - 1;
    await act(() => {
      view.focus();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
      view.dispatch(view.state.tr.insertText("/", end - 1, end));
    });
    expect(container.querySelector(".page-slash-menu")).not.toBeNull();
    await press(editor, "Escape");
    expect(view.state.selection).toBeInstanceOf(TextSelection);
  });

  test("dragging the grip moves the block", async () => {
    const editor = await mount("A.\n\nB.\n\nC.\n");
    const handle = await hover(editor, "A.");
    const grip = handle.querySelector(".page-block-grip")!;
    await act(() => pointer("pointerdown", grip, 0, 0));
    // Over the last block, in its lower half (jsdom boxes are empty, so any point is "after").
    let posC = -1;
    editor.view.state.doc.descendants((n, p) => {
      if (n.isText && n.text === "C.") posC = p;
    });
    editor.view.posAtCoords = () => ({ pos: posC, inside: -1, affinity: 0 });
    await act(() => pointer("pointermove", grip, 0, 40));
    expect(editor.view.dom.querySelector(".page-block-dragging")?.textContent).toBe("A.");
    expect(container.querySelector(".page-block-drop")).not.toBeNull();
    // A copy of the block follows the pointer, outside the editable text.
    const ghost = container.querySelector<HTMLElement>(".page-block-ghost");
    expect(ghost?.textContent).toBe("A.");
    expect(ghost?.querySelector(".page-block-dragging")).toBeNull();
    expect(editor.view.dom.contains(ghost)).toBe(false);
    await act(() => pointer("pointerup", grip, 0, 40));
    expect(editor.save()).toBe("B.\n\nC.\n\nA.\n");
    expect(editor.view.dom.querySelector(".page-block-dragging")).toBeNull();
    expect(container.querySelector(".page-block-ghost")).toBeNull();
  });

  /** Points the editor's hit-testing at the text `text`. */
  const pointAt = (editor: PageEditor, text: string) => {
    let pos = -1;
    editor.view.state.doc.descendants((n, p) => {
      if (n.isText && n.text === text) pos = p;
    });
    editor.view.posAtCoords = () => ({ pos, inside: -1, affinity: 0 });
  };

  test("dragging an image on its own line moves it like a block", async () => {
    const editor = await mount("![](a.png)\n\nB.\n\nC.\n");
    const img = editor.view.dom.querySelector("img[src]")!;
    await act(() => pointer("pointerdown", img, 0, 0));
    pointAt(editor, "C.");
    await act(() => pointer("pointermove", document.body, 0, 40));
    expect(editor.view.dom.querySelector(".page-block-dragging img[src]")).not.toBeNull();
    expect(container.querySelector(".page-block-drop")).not.toBeNull();
    await act(() => pointer("pointerup", document.body, 0, 40));
    expect(editor.save()).toBe("B.\n\nC.\n\n![](a.png)\n");
    expect(container.querySelector(".page-block-drop")).toBeNull();
  });

  test("a drag held near the top of the page still drops", async () => {
    const editor = await mount("![](a.png)\n\nA.\n");
    const img = editor.view.dom.querySelector("img[src]")!;
    await act(() => pointer("pointerdown", img, 0, 0));
    pointAt(editor, "A.");
    await act(() => pointer("pointermove", document.body, 0, 10));
    // A frame of the drag's auto-scroll, with the pointer by the edge.
    await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await act(() => pointer("pointerup", document.body, 0, 10));
    expect(editor.save()).toBe("A.\n\n![](a.png)\n");
  });

  test("clicking an image selects it", async () => {
    const editor = await mount("Intro.\n\n![](a.png)\n");
    const img = editor.view.dom.querySelector("img[src]")!;
    await act(() => {
      pointer("pointerdown", img);
      pointer("pointerup", img);
    });
    const { selection } = editor.view.state;
    expect(selection).toBeInstanceOf(NodeSelection);
    expect((selection as NodeSelection).node.type.name).toBe("image");
  });

  /** Starts dragging the block holding `from` by its grip, over the block holding `over`. */
  async function dragGrip(editor: PageEditor, from: string, over: string) {
    const grip = (await hover(editor, from)).querySelector(".page-block-grip")!;
    await act(() => pointer("pointerdown", grip, 0, 0));
    pointAt(editor, over);
    await act(() => pointer("pointermove", grip, 0, 40));
    return grip;
  }

  test("after a drop the handle hides until the pointer moves, instead of staying on the block now in the old spot", async () => {
    const editor = await mount("A.\n\nB.\n\nC.\n");
    const grip = await dragGrip(editor, "A.", "C.");
    expect(container.querySelector(".page-block-handle.active")).not.toBeNull();
    await act(() => pointer("pointerup", grip, 0, 40));
    expect(editor.save()).toBe("B.\n\nC.\n\nA.\n");
    expect(container.querySelector(".page-block-handle")).toBeNull();
    // The pointer moves on: the handle is back, for the block under it, and not pressed.
    expect((await hover(editor, "A.")).classList.contains("active")).toBe(false);
  });

  test("after a drop the cursor is in the moved block, not the block selected", async () => {
    const editor = await mount("A.\n\nB.\n\nC.\n");
    const grip = await dragGrip(editor, "A.", "C.");
    await act(() => pointer("pointerup", grip, 0, 40));
    const { selection } = editor.view.state;
    expect(selection).toBeInstanceOf(TextSelection);
    expect(selection.empty && selection.$from.parent.textContent).toBe("A.");
    expect(editor.view.dom.classList.contains("ProseMirror-hideselection")).toBe(false);
    expect(editor.view.dom.querySelector(".ProseMirror-selectednode")).toBeNull();
  });

  for (const [how, cancel] of [
    ["Escape", () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))],
    ["a cancelled pointer", () => window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 }))],
  ] as const) {
    test(`${how} cancels a drag: nothing moves and nothing is left behind`, async () => {
      const editor = await mount("A.\n\nB.\n\nC.\n");
      const before = editor.view.state.selection;
      const grip = await dragGrip(editor, "A.", "C.");
      await act(cancel);
      expect(container.querySelector(".page-block-ghost")).toBeNull();
      expect(container.querySelector(".page-block-drop")).toBeNull();
      expect(editor.view.dom.querySelector(".page-block-dragging")).toBeNull();
      // Letting go afterwards drops nothing either.
      await act(() => pointer("pointerup", grip, 0, 40));
      expect(editor.save()).toBeNull();
      expect(editor.view.state.selection.eq(before)).toBe(true);
    });
  }

  test("over the block's own place there's no line, and letting go changes nothing", async () => {
    const editor = await mount("A.\n\nB.\n\nC.\n");
    const grip = await dragGrip(editor, "B.", "B.");
    expect(container.querySelector(".page-block-drop")).toBeNull();
    await act(() => pointer("pointerup", grip, 0, 40));
    expect(editor.save()).toBeNull();
  });

  test("a block that changed during the drag (an agent's edit) isn't moved", async () => {
    const editor = await mount("A.\n\nB.\n\nC.\n");
    const grip = await dragGrip(editor, "A.", "C.");
    await act(() => editor.view.dispatch(editor.view.state.tr.insertText("x", 1)));
    await act(() => pointer("pointerup", grip, 0, 40));
    expect(editor.save()).toBe("xA.\n\nB.\n\nC.\n");
    expect(container.querySelector(".page-block-ghost")).toBeNull();
  });

  test("an image grabbed in its middle keeps its level unless moved sideways", async () => {
    // jsdom has no layout: text inside an item starts 24px in, everything else at 0.
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return new DOMRect(this.closest("li") ? 24 : 0, 0, 0, 0);
    };
    try {
      const dropOver = async (dx: number) => {
        const editor = await mount("- one\n\nMiddle.\n\n![](a.png)\n");
        const img = editor.view.dom.querySelector("img[src]")!;
        await act(() => pointer("pointerdown", img, 300, 0));
        pointAt(editor, "one");
        await act(() => pointer("pointermove", document.body, 300 + dx, 40));
        await act(() => pointer("pointerup", document.body, 300 + dx, 40));
        const saved = editor.save();
        container.remove();
        return saved;
      };
      // Straight up, from 300px into the image: the top level, where it was.
      expect(await dropOver(0)).toBe("- one\n\n![](a.png)\n\nMiddle.\n");
      // Far enough right to go into the item's text and nest.
      expect(await dropOver(24 + 40 + 1)).toBe("- one\n\n  ![](a.png)\n\nMiddle.\n");
    } finally {
      Element.prototype.getBoundingClientRect = rect;
    }
  });

  test("an image amid text isn't dragged as a block", async () => {
    const editor = await mount("Text ![](a.png) more.\n");
    const img = editor.view.dom.querySelector("img[src]")!;
    const down = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerId: 1 });
    await act(() => img.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(false);
    await act(() => pointer("pointerup", img));
  });
});
