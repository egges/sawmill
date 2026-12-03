import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { AllSelection, NodeSelection, TextSelection } from "@milkdown/kit/prose/state";
import { CellSelection } from "@milkdown/kit/prose/tables";
import { undo } from "@milkdown/kit/prose/history";
import type { PageEditor, Writer } from "../src/index.ts";
import { type IconPickerProps, PageEditorView } from "../src/react/index.ts";

// Tell React this is a test environment, so act() works.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
afterEach(() => container?.remove());

async function mount(
  markdown: string,
  onOpenLink?: (href: string) => void,
  addImage?: (file: File) => Promise<string>,
  writer?: Writer,
): Promise<PageEditor> {
  container = document.createElement("div");
  document.body.append(container);
  let ready!: (editor: PageEditor) => void;
  const editor = new Promise<PageEditor>((resolve) => (ready = resolve));
  await act(async () => {
    createRoot(container).render(
      <StrictMode>
        <PageEditorView markdown={markdown} onReady={ready} onOpenLink={onOpenLink} addImage={addImage} writer={writer} />
      </StrictMode>,
    );
  });
  const ed = await editor;
  await act(async () => {}); // let the double-mounted editor finish tearing down
  return ed;
}

const press = (editor: PageEditor, key: string) =>
  act(() => {
    editor.view.someProp("handleKeyDown", (f) => f(editor.view, new KeyboardEvent("keydown", { key })));
  });

test("mounts exactly one editor under StrictMode", async () => {
  await mount("# Title\n\nBody text.\n");
  expect(container.querySelectorAll(".ProseMirror")).toHaveLength(1);
  expect(container.querySelector("h1")?.textContent).toBe("Title");
});

test("the toolbar appears on a selection and formats it", async () => {
  const editor = await mount("Some words here.\n");
  const { view } = editor;
  await act(() => {
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 6, 11)));
  });
  const bold = container.querySelector<HTMLButtonElement>('.page-toolbar button[aria-label="Bold"]');
  expect(bold).not.toBeNull();
  await act(() => bold!.click());
  expect(editor.save()).toBe("Some **words** here.\n");
  expect(bold!.getAttribute("aria-pressed")).toBe("true");
});

test("the toolbar colours the selection's text and background, each from its own button", async () => {
  const editor = await mount("Some words here.\n");
  const { view } = editor;
  await act(() => {
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 6, 11)));
  });
  const button = (label: string) => container.querySelector<HTMLButtonElement>(`.page-toolbar button[aria-label="${label}"]`)!;
  const pick = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>(".page-color-menu button")].find((b) => b.textContent?.includes(label))!;
  await act(() => button("Text colour").click());
  expect(container.querySelector(".page-color-menu")?.getAttribute("aria-label")).toBe("Text colour");
  await act(() => pick("Red").click());
  expect(editor.save()).toBe('Some <span color="red">words</span> here.\n');
  expect(container.querySelector(".page-color-menu")).toBeNull();

  await act(() => button("Background").click());
  expect(container.querySelector(".page-color-menu")?.getAttribute("aria-label")).toBe("Background");
  expect(container.querySelector('.page-color-menu [aria-checked="true"]')?.textContent).toContain("Default");
  await act(() => pick("Yellow").click());
  expect(editor.save()).toBe('Some <span color="red"><span color="yellow_bg">words</span></span> here.\n');

  await act(() => button("Text colour").click());
  expect(container.querySelector('.page-color-menu [aria-checked="true"]')?.textContent).toContain("Red");
  await act(() => pick("Default").click());
  expect(editor.save()).toBe('Some <span color="yellow_bg">words</span> here.\n');
});

describe("writing commands", () => {
  /** An AI that answers when the test says so. */
  function ai() {
    const asked: string[] = [];
    let answer!: (text: string) => void;
    let fail!: (problem: Error) => void;
    const writer: Writer = {
      rewrite(instruction, markdown) {
        asked.push(`${instruction} | ${markdown}`);
        return new Promise((resolve, reject) => {
          answer = resolve;
          fail = reject;
        });
      },
      stop: () => {},
    };
    return { writer, asked, answers: (text: string) => act(async () => answer(text)), fails: (problem: string) => act(async () => fail(new Error(problem))) };
  }

  const select = (editor: PageEditor, from: number, to: number) =>
    act(() => {
      editor.view.focus();
      editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.create(editor.view.state.doc, from, to)));
    });
  const button = (name: string, within = ".page-toolbar") =>
    [...container.querySelectorAll<HTMLButtonElement>(`${within} button`)].find((b) => b.textContent?.trim() === name);
  const click = (name: string) => act(() => button(name)!.click());

  test("without an AI the toolbar has none", async () => {
    const editor = await mount("Some words here.\n");
    await select(editor, 6, 11);
    expect(container.querySelector(".page-toolbar")).not.toBeNull();
    expect(container.querySelector(".page-toolbar-ai")).toBeNull();
  });

  test("in code there's no toolbar, and on a selected table cell it has only the AI", async () => {
    const { writer } = ai();
    const editor = await mount("```js\nconst a = 1;\nconst b = 2;\n```\n\n| Name |\n| - |\n| Milk |\n", undefined, undefined, writer);
    await select(editor, 7, 8);
    expect(container.querySelector(".page-toolbar")).toBeNull();

    const { doc } = editor.view.state;
    let cell = 0;
    doc.descendants((node, pos) => void (node.type.name === "table_cell" && (cell = pos)));
    await act(() => {
      editor.view.focus();
      editor.view.dispatch(editor.view.state.tr.setSelection(CellSelection.create(editor.view.state.doc, cell)));
    });
    expect(container.querySelector(".page-toolbar-ai")).not.toBeNull();
    expect(container.querySelector('.page-toolbar button[aria-label="Bold"]')).toBeNull();
  });

  test("⌘A on the page shows no toolbar: the whole page is for the chat", async () => {
    const { writer } = ai();
    const editor = await mount("First.\n\nSecond.\n", undefined, undefined, writer);
    await act(() => {
      editor.view.focus();
      editor.view.dispatch(editor.view.state.tr.setSelection(new AllSelection(editor.view.state.doc)));
    });
    expect(container.querySelector(".page-toolbar")).toBeNull();
  });

  test("in code without an AI there's no toolbar, as before", async () => {
    const editor = await mount("```js\nconst a = 1;\n```\n");
    await select(editor, 7, 8);
    expect(container.querySelector(".page-toolbar")).toBeNull();
  });

  test("a command's suggestion shows under its own bar, and Accept puts it in the page", async () => {
    const { writer, asked, answers } = ai();
    const editor = await mount("Some wrods here.\n", undefined, undefined, writer);
    await select(editor, 6, 11);
    await act(() => container.querySelector<HTMLButtonElement>(".page-toolbar-ai")!.click());
    expect([...container.querySelectorAll('[aria-label="Writing commands"] button')].map((b) => b.textContent)).toEqual([
      "Improve writing",
      "Fix spelling and grammar",
      "Shorten",
      "Make longer",
      "Change tone",
      "Ask AI…",
    ]);
    await click("Fix spelling and grammar");
    expect(asked).toEqual(["Fix the spelling, grammar and punctuation mistakes. Change nothing else: keep the wording as it is. | wrods"]);

    // The formatting toolbar gave way to the suggestion's bar.
    expect(container.querySelector('[aria-label="Formatting"]')).toBeNull();
    const bar = container.querySelector(".page-suggestion-bar")!;
    expect(bar.textContent).toContain("Fix spelling and grammar…");
    expect(button("Stop")).toBeDefined();
    expect(button("Accept")).toBeUndefined();

    await answers("words");
    expect(container.querySelector(".page-suggestion-new")?.textContent).toBe("words");
    await click("Accept");
    expect(editor.save()).toBe("Some words here.\n");
    expect(container.querySelector(".page-suggestion-bar")).toBeNull();
  });

  test("Discard brings the selection and its toolbar back", async () => {
    const { writer, answers } = ai();
    const editor = await mount("Some wrods here.\n", undefined, undefined, writer);
    await select(editor, 6, 11);
    await act(() => container.querySelector<HTMLButtonElement>(".page-toolbar-ai")!.click());
    await click("Shorten");
    await answers("w");
    await click("Discard");
    expect(editor.save()).toBeNull();
    expect(container.querySelector(".page-suggestion-bar")).toBeNull();
    expect(container.querySelector('[aria-label="Formatting"]')).not.toBeNull();
    expect(editor.view.state.selection).toMatchObject({ from: 6, to: 11 });
  });

  test("Change tone offers the tones, and Ask AI takes an instruction of your own", async () => {
    const { writer, asked, answers } = ai();
    const editor = await mount("Some words here.\n", undefined, undefined, writer);
    await select(editor, 1, 17);
    await act(() => container.querySelector<HTMLButtonElement>(".page-toolbar-ai")!.click());
    // Pointing at "Change tone" shows the tones beside it; pointing at another row hides them.
    const hover = (name: string) => act(() => void button(name)!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(container.querySelector('[aria-label="Tones"]')).toBeNull();
    await hover("Change tone");
    expect([...container.querySelectorAll('[aria-label="Tones"] button')].map((b) => b.textContent)).toEqual([
      "Professional",
      "Casual",
      "Friendly",
      "Confident",
      "Straightforward",
    ]);
    // The writing commands stay where they are.
    expect(button("Shorten")).toBeDefined();
    await hover("Shorten");
    expect(container.querySelector('[aria-label="Tones"]')).toBeNull();
    await hover("Change tone");
    expect(container.querySelectorAll('[aria-label="Writing commands"] svg').length).toBeGreaterThanOrEqual(11);
    await click("Friendly");
    expect(asked[0]).toBe("Rewrite it in a friendly tone. Keep its meaning and about its length. | Some words here.");
    expect(container.querySelector(".page-suggestion-bar")!.textContent).toContain("Change tone…");
    await answers("A few words here!");
    await click("Discard");

    await act(() => container.querySelector<HTMLButtonElement>(".page-toolbar-ai")!.click());
    await click("Ask AI…");
    const input = container.querySelector<HTMLInputElement>(".page-toolbar input")!;
    expect(document.activeElement).toBe(input);
    // Nothing to ask yet.
    expect(button("Ask")!.disabled).toBe(true);
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Translate to Dutch");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => input.form!.requestSubmit());
    expect(asked[1]).toBe("Translate to Dutch | Some words here.");
    await answers("Een paar woorden hier.");
    await click("Accept");
    expect(editor.save()).toBe("Een paar woorden hier.\n");
  });

  test("a failure says why, and Close takes it away", async () => {
    const { writer, fails } = ai();
    const editor = await mount("Some words here.\n", undefined, undefined, writer);
    await select(editor, 6, 11);
    await act(() => container.querySelector<HTMLButtonElement>(".page-toolbar-ai")!.click());
    await click("Shorten");
    await fails("No AI is connected yet. Connect one in Settings › AI.");
    expect(container.querySelector(".page-suggestion-problem")?.textContent).toBe("No AI is connected yet. Connect one in Settings › AI.");
    expect(button("Accept")).toBeUndefined();
    await click("Close");
    expect(container.querySelector(".page-suggestion-bar")).toBeNull();
    expect(editor.save()).toBeNull();
  });
});

test("the slash menu filters, navigates and inserts", async () => {
  const editor = await mount("Intro.\n\nx\n");
  const { view } = editor;
  const end = view.state.doc.content.size - 1;
  await act(() => {
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    view.dispatch(view.state.tr.insertText("/head", end - 1, end));
  });
  const options = () => [...container.querySelectorAll(".page-slash-menu [role=option]")].map((o) => o.textContent);
  expect(options()).toEqual([
    "H1Heading 1#", "H2Heading 2##", "H3Heading 3###",
    "▸H1Toggle heading 1", "▸H2Toggle heading 2", "▸H3Toggle heading 3",
  ]);

  await press(editor, "ArrowDown");
  expect(container.querySelector(".page-slash-menu .active")?.textContent).toContain("Heading 2");
  await press(editor, "Enter");
  expect(container.querySelector(".page-slash-menu")).toBeNull();
  await act(() => view.dispatch(view.state.tr.insertText("New section")));
  expect(editor.save()).toBe("Intro.\n\n## New section\n");
});

test("/toggle offers the toggle list first, and /h2 the plain heading", async () => {
  const editor = await mount("Intro.\n\nx\n");
  const { view } = editor;
  const end = view.state.doc.content.size - 1;
  const options = () => [...container.querySelectorAll(".page-slash-menu [role=option] .page-menu-label")].map((o) => o.textContent);
  await act(() => {
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    view.dispatch(view.state.tr.insertText("/h2", end - 1, end));
  });
  expect(options()).toEqual(["Heading 2", "Toggle heading 2"]);
  await act(() => view.dispatch(view.state.tr.insertText("/toggle", view.state.selection.$from.start(), view.state.selection.from)));
  expect(options()).toEqual(["Toggle list", "Toggle heading 1", "Toggle heading 2", "Toggle heading 3"]);
  await press(editor, "Enter");
  await act(() => view.dispatch(view.state.tr.insertText("Steps")));
  expect(editor.save()).toBe("Intro.\n\n<details>\n<summary>Steps</summary>\n\n</details>\n");
});

test("Escape closes the slash menu", async () => {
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
  expect(container.querySelector(".page-slash-menu")).toBeNull();
});

test("/image asks for image files and puts them in place of the line", async () => {
  const chooser = { input: null as HTMLInputElement | null };
  const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
    chooser.input = this;
  });
  const names: string[] = [];
  const editor = await mount("Intro.\n\nx\n", undefined, async (f) => (names.push(f.name), `assets/${f.name}`));
  const { view } = editor;
  const end = view.state.doc.content.size - 1;
  await act(() => {
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    view.dispatch(view.state.tr.insertText("/ima", end - 1, end));
  });
  const options = () => [...container.querySelectorAll(".page-slash-menu [role=option] .page-menu-label")].map((o) => o.textContent);
  expect(options()).toEqual(["Image"]);
  await press(editor, "Enter");
  const input = chooser.input!;
  expect(input.type).toBe("file");
  expect(input.accept).toBe("image/*");
  const files = [new File(["x"], "photo.png", { type: "image/png" }), new File(["x"], "notes.txt", { type: "text/plain" })];
  Object.defineProperty(input, "files", { value: files });
  await act(async () => {
    input.dispatchEvent(new Event("change"));
  });
  expect(names).toEqual(["photo.png"]);
  expect(editor.save()).toBe("Intro.\n\n![](assets/photo.png)\n");
  click.mockRestore();
});

test("the slash menu has no Image where images can't be added", async () => {
  const editor = await mount("Intro.\n\nx\n");
  const { view } = editor;
  const end = view.state.doc.content.size - 1;
  await act(() => {
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    view.dispatch(view.state.tr.insertText("/ima", end - 1, end));
  });
  expect(container.querySelector(".page-slash-menu")).toBeNull();
  expect(editor.commands.setBlock("image")).toBe(false);
});

describe("the emoji menu", () => {
  const EMOJI = [
    { emoji: "🎉", name: "party popper" },
    { emoji: "🥳", name: "partying face" },
    { emoji: "👍", name: "thumbs up" },
    { emoji: "🐶", name: "dog face" },
  ];
  const findEmoji = (query: string) => EMOJI.filter((e) => e.name.split(" ").some((w) => w.startsWith(query)));
  const options = () => [...container.querySelectorAll(".page-emoji-menu [role=option]")].map((o) => o.textContent);
  const active = () => container.querySelector(".page-emoji-menu .active")?.getAttribute("aria-label");

  async function mountWithEmoji(markdown: string): Promise<PageEditor> {
    container = document.createElement("div");
    document.body.append(container);
    let editor!: PageEditor;
    await act(async () => {
      createRoot(container).render(<PageEditorView markdown={markdown} findEmoji={findEmoji} onReady={(ed) => (editor = ed)} />);
    });
    await act(async () => {});
    const { view } = editor;
    await act(() => {
      view.focus();
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
    });
    return editor;
  }
  const type = (editor: PageEditor, text: string) => act(() => editor.view.dispatch(editor.view.state.tr.insertText(text)));

  test("offers only the emoji from one letter on, a grid to move through, and puts the chosen one in", async () => {
    const editor = await mountWithEmoji("Done\n");
    await type(editor, " :p");
    expect(options()).toEqual(["😛", "🎉", "🥳"]); // ":P" first
    await type(editor, "art");
    expect(options()).toEqual(["🎉", "🥳"]);
    expect(container.querySelector(".page-emoji-menu [role=option]")?.getAttribute("title")).toBe("party popper");
    await press(editor, "ArrowRight");
    expect(active()).toBe("partying face");
    await press(editor, "ArrowDown"); // no row below: stays
    expect(active()).toBe("partying face");
    await press(editor, "Enter");
    expect(container.querySelector(".page-emoji-menu")).toBeNull();
    expect(editor.save()).toBe("Done 🥳\n");
  });

  test("an emoticon offers its emoji; a space leaves it as text, ⌘Z after choosing gives it back", async () => {
    const editor = await mountWithEmoji("Done\n");
    await type(editor, " :)");
    expect(options()).toEqual(["🙂"]);
    await type(editor, " ok ;)");
    expect(options()).toEqual(["😉"]);
    await press(editor, "Enter");
    expect(editor.save()).toBe("Done :) ok 😉\n");
    await act(() => undo(editor.view.state, editor.view.dispatch));
    expect(editor.save()).toBe("Done :) ok ;)\n");
  });

  test("Escape closes it until the ':' is gone; no match, no menu", async () => {
    const editor = await mountWithEmoji("Done\n");
    await type(editor, " :thu");
    expect(options()).toEqual(["👍"]);
    await press(editor, "Escape");
    expect(container.querySelector(".page-emoji-menu")).toBeNull();
    await type(editor, " :zzz");
    expect(container.querySelector(".page-emoji-menu")).toBeNull();
  });

  test("the slash menu's Emoji opens it with every emoji", async () => {
    const editor = await mountWithEmoji("Intro.\n\nx\n");
    const { view } = editor;
    await act(() => view.dispatch(view.state.tr.insertText("/emo", view.state.selection.from - 1, view.state.selection.from)));
    expect([...container.querySelectorAll(".page-slash-menu .page-menu-label")].map((o) => o.textContent)).toEqual(["Emoji"]);
    await press(editor, "Enter");
    expect(options()).toEqual(["🎉", "🥳", "👍", "🐶"]);
    await type(editor, "d");
    expect(options()).toEqual(["😄", "🐶"]); // ":D" first
    await press(editor, "ArrowRight");
    await press(editor, "Enter");
    expect(editor.save()).toBe("Intro.\n\n🐶\n");
  });
});

test("clicking a link opens it; with a selection it doesn't", async () => {
  const opened: string[] = [];
  const editor = await mount("See [the docs](https://example.com/docs) here.\n", (href) => opened.push(href));
  const link = container.querySelector<HTMLAnchorElement>(".ProseMirror a")!;
  window.getSelection()!.collapse(link.firstChild, 2);
  await act(() => link.click());
  expect(opened).toEqual(["https://example.com/docs"]);

  // Dragging across the link selects it, to edit it.
  window.getSelection()!.setBaseAndExtent(link.firstChild!, 0, link.firstChild!, 3);
  await act(() => link.click());
  expect(opened).toHaveLength(1);
  expect(editor.save()).toBeNull();
});

test("resting on a link shows a box to copy or edit it; editing can change the text or remove the link", async () => {
  const opened: string[] = [];
  const editor = await mount("See [docs](https://x.org) here.\n", (href) => opened.push(href));
  const hover = async () => {
    const link = container.querySelector<HTMLAnchorElement>(".ProseMirror a")!;
    await act(async () => {
      link.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
    });
    return container.querySelector<HTMLElement>(".page-link-popover")!;
  };
  const button = (box: HTMLElement, label: string) =>
    [...box.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label)!;
  const type = (input: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  let box = await hover();
  expect(box.querySelector(".page-link-address")?.textContent).toBe("https://x.org");
  expect([...box.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Copy link", "Edit link"]);
  await act(() => box.querySelector<HTMLAnchorElement>(".page-link-address")!.click());
  expect(opened).toEqual(["https://x.org"]);

  box = await hover();
  await act(() => button(box, "Edit link").click());
  const text = box.querySelector<HTMLInputElement>('input[aria-label="Link text"]')!;
  const href = box.querySelector<HTMLInputElement>('input[aria-label="Link address"]')!;
  expect([text.value, href.value]).toEqual(["docs", "https://x.org"]);
  await type(text, "the docs");
  await type(href, "https://y.org");
  await act(() => href.form!.requestSubmit());
  expect(editor.save()).toBe("See [the docs](https://y.org) here.\n");

  box = await hover();
  await act(() => button(box, "Edit link").click());
  await act(() => button(box, "Remove link").click());
  expect(editor.save()).toBe("See the docs here.\n");
  expect(container.querySelector(".page-link-popover")).toBeNull();
});

test("a link the app previews shows its preview instead of the address, and opens on a click", async () => {
  container = document.createElement("div");
  document.body.append(container);
  const opened: string[] = [];
  const preview = (href: string) => (href.endsWith("page.md") ? <span className="card">The plan</span> : null);
  await act(async () => {
    createRoot(container).render(
      <PageEditorView markdown={"See [Plan](../p1/page.md) and [docs](https://x.org).\n"} renderLinkPreview={preview} onOpenLink={(h) => opened.push(h)} />,
    );
  });
  await act(async () => {});
  const hover = async (index: number) => {
    await act(async () => {
      container.querySelectorAll(".ProseMirror a")[index].dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
    });
    return container.querySelector<HTMLElement>(".page-link-popover")!;
  };

  let box = await hover(0);
  expect(box.querySelector(".card")?.textContent).toBe("The plan");
  expect(box.querySelector(".page-link-address")).toBeNull();
  expect(box.querySelector('[aria-label="Edit link"]')).toBeNull();
  await act(() => box.querySelector("button")!.click());
  expect(opened).toEqual(["../p1/page.md"]);

  box = await hover(1);
  expect(box.querySelector(".page-link-address")?.textContent).toBe("https://x.org");
});

test("the link box saves addresses that aren't full URLs", async () => {
  const editor = await mount("See [docs](www.example.com) here.\n");
  const link = container.querySelector<HTMLAnchorElement>(".ProseMirror a")!;
  await act(async () => {
    link.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
  });
  await act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Edit link"]')!.click());
  const text = container.querySelector<HTMLInputElement>('input[aria-label="Link text"]')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(text, "the docs");
    text.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => container.querySelector<HTMLButtonElement>(".page-link-save")!.click());
  expect(editor.save()).toBe("See [the docs](www.example.com) here.\n");
});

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
      "Turn into", "Text colour", "Background", "Duplicate", "Copy", "Move up", "Move down", "Delete",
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

  test("Text colour and Background colour the block, and open on its colour", async () => {
    const editor = await mount("First **words**.\n\nSecond.\n");
    let menu = await openMenu(editor, "First");
    await act(() => item(menu, "Background").dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    let submenu = menu.querySelector<HTMLElement>(".page-block-submenu")!;
    expect(submenu.getAttribute("aria-label")).toBe("Background");
    expect(submenu.querySelector("[aria-checked=true]")?.textContent).toContain("Default");
    await act(() => item(submenu, "Green").click());
    expect(editor.save()).toBe('<span color="green_bg">First **words**.</span>\n\nSecond.\n');

    menu = await openMenu(editor, "First");
    await act(() => item(menu, "Text colour").dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    submenu = menu.querySelector<HTMLElement>(".page-block-submenu")!;
    expect(submenu.getAttribute("aria-label")).toBe("Text colour");
    await act(() => item(submenu, "Blue").click());
    expect(editor.save()).toBe('<span color="blue"><span color="green_bg">First **words**.</span></span>\n\nSecond.\n');

    menu = await openMenu(editor, "First");
    const key = (k: string) => act(() => menu.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
    await key("ArrowDown"); // Text colour
    await key("ArrowDown"); // Background
    await key("ArrowRight");
    submenu = menu.querySelector<HTMLElement>(".page-block-submenu")!;
    expect(submenu.querySelector(".active")?.textContent).toContain("Green");
    for (let i = 0; i < 5; i++) await key("ArrowUp"); // to Default
    await key("Enter");
    expect(editor.save()).toBe('<span color="blue">First **words**.</span>\n\nSecond.\n');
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
    await key("ArrowDown"); // Text colour
    await key("ArrowDown"); // Background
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

describe("dropping image files", () => {
  const drag = async (type: string, files: File[], x = 0, y = 10) => {
    const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperties(event, {
      dataTransfer: { value: { types: ["Files"], files, dropEffect: "none" } },
      clientX: { value: x },
      clientY: { value: y },
    });
    await act(() => void document.body.dispatchEvent(event));
    return event;
  };

  test("shows where they go, and puts them there", async () => {
    const added: string[] = [];
    const editor = await mount("A.\n\nB.\n", undefined, async (f) => (added.push(f.name), `assets/${f.name}`));
    const file = new File(["x"], "photo.png", { type: "image/png" });
    // jsdom has no layout: every block is at the top, so this is below them all.
    const over = await drag("dragover", [file]);
    expect(over.defaultPrevented).toBe(true);
    expect(container.querySelector(".page-block-drop")).not.toBeNull();
    const dropped = await drag("drop", [file]);
    expect(dropped.defaultPrevented).toBe(true);
    expect(container.querySelector(".page-block-drop")).toBeNull();
    await act(async () => {});
    expect(added).toEqual(["photo.png"]);
    expect(editor.save()).toBe("A.\n\nB.\n\n![](assets/photo.png)\n");
  });

  test("aren't taken beside the text's column", async () => {
    await mount("A.\n", undefined, async () => "assets/x.png");
    const over = await drag("dragover", [], 500);
    expect(over.defaultPrevented).toBe(false);
    expect(container.querySelector(".page-block-drop")).toBeNull();
  });
});

describe("table handles", () => {
  const TABLE = "| Name | Role |\n| - | - |\n| Ada | Lead |\n| Alan | Staff |\n";
  const hover = (text: string) =>
    act(() => {
      const cell = [...container.querySelectorAll("td, th")].find((c) => c.textContent === text)!;
      cell.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
  const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector);
  const item = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>(".page-table-menu button")].find((b) => b.textContent === label)!;

  test("appear on the cell under the pointer and edit its row and column", async () => {
    const editor = await mount(TABLE);
    expect(button(".page-table-grip")).toBeNull();
    await hover("Lead");
    expect(button(".page-table-grip.row")).not.toBeNull();
    // The block handle steps aside meanwhile.
    expect(container.querySelector(".page-editor")!.classList.contains("page-table-hover")).toBe(true);
    expect(button(".page-table-grip.column")).not.toBeNull();

    await act(() => button(".page-table-grip.row")!.click());
    expect(item("Insert above").disabled).toBe(false);
    await act(() => item("Delete row").click());
    expect(editor.save()).toBe("| Name | Role |\n| - | - |\n| Alan | Staff |\n");
    expect(container.querySelector(".page-table-menu")).toBeNull();

    await hover("Staff");
    await act(() => button(".page-table-grip.column")!.click());
    await act(() => item("Insert left").click());
    expect(editor.save()).toBe("| Name | | Role |\n| - | - | - |\n| Alan | | Staff |\n");
  });

  test("the header row can't move or go, nor can the last row under it", async () => {
    await mount("| Name |\n| - |\n| Ada |\n");
    await hover("Name");
    await act(() => button(".page-table-grip.row")!.click());
    expect(item("Insert above").disabled).toBe(true);
    expect(item("Delete row").disabled).toBe(true);
    expect(item("Delete row").title).toContain("header");
    expect(item("Insert below").disabled).toBe(false);
    await act(() => button(".page-table-grip.row")!.click()); // the grip closes its menu
    expect(container.querySelector(".page-table-menu")).toBeNull();
    await hover("Ada");
    await act(() => button(".page-table-grip.row")!.click());
    expect(item("Delete row").title).toContain("at least one row");
  });

  test("the + bars add a row and a column at the end", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    await act(() => button(".page-table-add.row")!.click());
    expect(editor.save()).toBe("| Name | Role |\n| - | - |\n| Ada | Lead |\n| Alan | Staff |\n| | |\n");
    await hover("Ada");
    await act(() => button(".page-table-add.column")!.click());
    expect(editor.save()).toContain("| Name | Role | |");
  });

  /** Gives the table's rows and header cells a layout: rows 20px tall, columns 100px wide. */
  const layOut = () => {
    const rows = [...container.querySelectorAll("tr")];
    rows.forEach((row, i) => {
      Object.defineProperty(row, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, i * 20, 200, 20) });
      [...row.cells].forEach((cell, j) =>
        Object.defineProperty(cell, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(j * 100, i * 20, 100, 20) }),
      );
    });
  };
  const gripEvent = (type: string, target: Element, x = 0, y = 0) =>
    act(() => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
    });

  test("stay while the pointer goes right of a full-width table, outside the editor, to its + bar", async () => {
    await mount(`<!-- table-widths: full -->\n\n${TABLE}`);
    await hover("Lead");
    layOut();
    const table = container.querySelector("table")!;
    Object.defineProperty(table, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 0, 200, 60) });
    const outside = document.createElement("div");
    document.body.append(outside);
    const moveTo = (x: number, y: number) =>
      act(() => {
        outside.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }));
      });
    try {
      // Where the column's "+" bar is: just right of the table, past the editor.
      await moveTo(214, 30);
      expect(button(".page-table-add.column")).not.toBeNull();
      // Further away, the handles go.
      await moveTo(400, 30);
      expect(button(".page-table-add.column")).toBeNull();
    } finally {
      outside.remove();
    }
  });

  test("pressing a grip opens its menu", async () => {
    await mount(TABLE);
    await hover("Ada");
    await gripEvent("pointerdown", button(".page-table-grip.row")!);
    await gripEvent("pointerup", button(".page-table-grip.row")!);
    expect(container.querySelector(".page-table-menu")?.getAttribute("aria-label")).toBe("Row");
  });

  test("dragging a row's grip moves the row, with a line where it goes", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    layOut();
    const grip = button(".page-table-grip.row")!;
    await gripEvent("pointerdown", grip, 0, 30);
    await gripEvent("pointermove", grip, 0, 55); // below Alan's middle
    expect(container.querySelector(".page-table-drop")).not.toBeNull();
    expect(container.querySelector(".page-table-dragged")).not.toBeNull();
    // A copy of the row follows the pointer, moving only up and down.
    const ghost = container.querySelector<HTMLElement>(".page-table-ghost")!;
    expect(ghost.textContent).toBe("AdaLead");
    expect(ghost.style.transform).toBe("translate(0px, 45px)");
    await gripEvent("pointerup", grip, 0, 55);
    expect(container.querySelector(".page-table-ghost")).toBeNull();
    expect(container.querySelector(".page-table-menu")).toBeNull();
    expect(editor.save()).toBe("| Name | Role |\n| - | - |\n| Alan | Staff |\n| Ada | Lead |\n");
  });

  test("dragging a column's grip moves the column", async () => {
    const editor = await mount(TABLE);
    await hover("Role");
    layOut();
    const grip = button(".page-table-grip.column")!;
    await gripEvent("pointerdown", grip, 150, 0);
    await gripEvent("pointermove", grip, 20, 0);
    expect(container.querySelector(".page-table-ghost")!.textContent).toBe("RoleLeadStaff");
    // Released anywhere, not just over the grip.
    await gripEvent("pointerup", document.body, 20, 0);
    expect(editor.save()).toBe("| Role | Name |\n| - | - |\n| Lead | Ada |\n| Staff | Alan |\n");
  });

  test("dragging a column's right edge widens it, and the table with it", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    layOut();
    const edges = [...container.querySelectorAll<HTMLElement>(".page-table-resize")];
    expect(edges).toHaveLength(2); // between the columns, and the right edge
    await gripEvent("pointerdown", edges[1], 200, 10);
    await gripEvent("pointermove", document.body, 260, 10);
    // Drawn as it moves, saved when released.
    const table = container.querySelector("table")!;
    expect(table.style.width).toBe("260px");
    expect(editor.save()).toBeNull();
    await gripEvent("pointerup", document.body, 260, 10);
    expect(editor.save()).toBe(`<!-- table-widths: 100px 160px -->\n\n${TABLE}`);
    // Now it can go back to fitting its content, or go full width.
    await hover("Ada");
    expect(container.querySelectorAll(".page-table-size button")).toHaveLength(2);
    await act(() => button('.page-table-size [aria-label="Fit table to content"]')!.click());
    expect(editor.save()).toBeNull();
  });

  test("Escape puts a column's width back", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    layOut();
    const edge = container.querySelector<HTMLElement>(".page-table-resize")!;
    await gripEvent("pointerdown", edge, 100, 10);
    await gripEvent("pointermove", document.body, 60, 10);
    expect(container.querySelector("table")!.style.width).toBe("160px");
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector("table")!.style.width).toBe("");
    await gripEvent("pointerup", document.body, 60, 10);
    expect(editor.save()).toBeNull();
  });

  test("full width keeps its edges at the page's, and an inner edge moves width between columns", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    layOut();
    // Two buttons on the table's top right, each highlighted while it's on.
    const fit = () => button('.page-table-size [aria-label="Fit table to content"]')!;
    const full = () => button('.page-table-size [aria-label="Full-width table"]')!;
    const on = (b: HTMLButtonElement) => b.getAttribute("aria-pressed") === "true";
    expect([on(fit()), on(full())]).toEqual([true, false]);

    // Full width, still sharing the width by content.
    await act(() => full().click());
    expect(editor.save()).toBe(`<!-- table-widths: full -->\n\n${TABLE}`);
    expect(container.querySelector("table")!.style.width).toBe("100%");
    expect([on(fit()), on(full())]).toEqual([true, true]);

    // Dragging the edge between the columns sets their widths.
    await hover("Ada");
    layOut();
    const edges = [...container.querySelectorAll<HTMLElement>(".page-table-resize")];
    expect(edges).toHaveLength(1); // only the one between the columns
    await gripEvent("pointerdown", edges[0], 100, 10);
    await gripEvent("pointermove", document.body, 130, 10);
    await gripEvent("pointerup", document.body, 130, 10);
    expect(editor.save()).toBe(`<!-- table-widths: 65% 35% -->\n\n${TABLE}`);
    expect([on(fit()), on(full())]).toEqual([false, true]);

    // Fit to content keeps it full width.
    await act(() => fit().click());
    expect(editor.save()).toBe(`<!-- table-widths: full -->\n\n${TABLE}`);

    // Full width again turns it off.
    await act(() => full().click());
    expect(editor.save()).toBeNull();
    expect([on(fit()), on(full())]).toEqual([true, false]);
  });

  test("a table with dragged widths keeps its proportions when it goes full width", async () => {
    const editor = await mount(`<!-- table-widths: 100px 300px -->\n\n${TABLE}`);
    await hover("Ada");
    layOut(); // as drawn here: 100px each
    expect(button('.page-table-size [aria-label="Fit table to content"]')!.getAttribute("aria-pressed")).toBe("false");
    await act(() => button('.page-table-size [aria-label="Full-width table"]')!.click());
    expect(editor.save()).toBe(`<!-- table-widths: 50% 50% -->\n\n${TABLE}`);
  });

  test("the header row doesn't drag, nothing drops above it, and Escape cancels", async () => {
    const editor = await mount(TABLE);
    await hover("Name");
    layOut();
    let grip = button(".page-table-grip.row")!;
    expect(grip.classList.contains("fixed")).toBe(true);
    await gripEvent("pointerdown", grip, 0, 10);
    await gripEvent("pointermove", grip, 0, 55);
    expect(container.querySelector(".page-table-drop")).toBeNull();
    await gripEvent("pointerup", grip, 0, 55);
    expect(editor.save()).toBeNull();

    await act(() => button(".page-table-grip.row")!.click()); // close the menu that opened
    await hover("Alan");
    layOut();
    grip = button(".page-table-grip.row")!;
    await gripEvent("pointerdown", grip, 0, 50);
    await gripEvent("pointermove", grip, 0, 2); // above the header: lands under it
    expect(container.querySelector(".page-table-drop")).not.toBeNull();
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(container.querySelector(".page-table-drop")).toBeNull();
    await gripEvent("pointerup", grip, 0, 2);
    expect(editor.save()).toBeNull();
  });

  /** Gives the table's rows and header cells a layout: rows 20px tall, columns 100px wide. */
  test("the menu works from the keyboard", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    await act(() => button(".page-table-grip.row")!.click());
    const menu = container.querySelector<HTMLElement>(".page-table-menu")!;
    const key = (k: string) => act(() => menu.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
    await key("ArrowDown"); // Insert below
    await key("Enter");
    expect(editor.save()).toBe("| Name | Role |\n| - | - |\n| Ada | Lead |\n| | |\n| Alan | Staff |\n");
  });
});

describe("conflict blocks", () => {
  const PAGE =
    'intro\n\n<!-- sync-conflict:start -->\n\n<!-- sync-conflict:version person="Anna" device="Laptop" -->\n\nmine\n\n' +
    '<!-- sync-conflict:version person="Ben" device="Desktop" -->\n\ntheirs\n\n<!-- sync-conflict:end -->\n\noutro\n';

  async function mountAs(person: string): Promise<{ editor: PageEditor; as: (person: string) => Promise<void> }> {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let ready!: (editor: PageEditor) => void;
    const editor = new Promise<PageEditor>((resolve) => (ready = resolve));
    const render = (who: string) =>
      act(async () => root.render(<PageEditorView markdown={PAGE} onReady={ready} reader={{ person: who, device: "Laptop" }} />));
    await render(person);
    return { editor: await editor, as: render };
  }

  const labels = () => [...container.querySelectorAll(".page-conflict-version")].map((bar) => bar.getAttribute("data-label"));

  test("each block gets a frame, and the reader's version says You", async () => {
    const { editor, as } = await mountAs("Anna");
    await act(async () => {});
    expect(container.querySelectorAll(".page-conflict-frame")).toHaveLength(1);
    expect(labels()).toEqual(["You · Laptop", "Ben · Desktop"]);

    // Someone else signs in on this device.
    await as("Ben");
    expect(labels()).toEqual(["Anna · Laptop", "You · Desktop"]);
    expect(editor.dirty).toBe(false);

    await act(() => container.querySelectorAll<HTMLButtonElement>(".page-conflict-keep")[1].click());
    expect(container.querySelectorAll(".page-conflict-frame")).toHaveLength(0);
    expect(editor.save()).toBe("intro\n\nmine\n\noutro\n");
  });
});

test("an image's Expand button shows it across the window until Escape", async () => {
  const editor = await mount("![The view](assets/a.png)\n", undefined, async () => "assets/b.png");
  const frame = container.querySelector(".page-image")!;
  expect(frame.querySelector('button[title="Crop"]')).not.toBeNull();
  act(() => frame.querySelector<HTMLButtonElement>('button[title="Expand"]')!.click());
  const viewer = container.querySelector<HTMLElement>(".page-image-viewer")!;
  // jsdom loads no images, so the image itself isn't there to look at.
  expect(viewer.querySelector(".page-image-viewer-caption")?.textContent).toBe("The view");
  expect(viewer.querySelector('[aria-label="Next image"]')).toBeNull(); // only one image
  expect(document.activeElement).toBe(viewer); // keys don't reach the page
  act(() => viewer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(container.querySelector(".page-image-viewer")).toBeNull();
  expect(editor.save()).toBeNull();
});

test("the crop dialog opens from an image and cancels without changes", async () => {
  const editor = await mount("![](assets/a.png)\n", undefined, async () => "assets/b.png");
  act(() => container.querySelector<HTMLButtonElement>('.page-image button[title="Crop"]')!.click());
  const cropper = container.querySelector(".page-image-cropper")!;
  expect(cropper.querySelectorAll(".page-image-crop-handle")).toHaveLength(8);
  expect(cropper.querySelector("[role=heading]")?.textContent).toBe("Crop image");
  act(() => [...cropper.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click());
  expect(container.querySelector(".page-image-cropper")).toBeNull();
  expect(editor.save()).toBeNull();
});

test("cropping again starts from the crop shown, on the whole image", async () => {
  const editor = await mount("![|300](assets/a.png#xywh=percent:10,20,50,50)\n");
  act(() => container.querySelector<HTMLButtonElement>('.page-image button[title="Crop"]')!.click());
  const cropper = container.querySelector(".page-image-cropper")!;
  expect(cropper.querySelector("img")?.getAttribute("src")).toBe("assets/a.png");
  const box = cropper.querySelector<HTMLElement>(".page-image-crop-box")!.style;
  expect([box.left, box.top, box.width, box.height]).toEqual(["10%", "20%", "50%", "50%"]);
  // Reset (in the shape menu), then Save: the link goes back to the plain file, and the width stays.
  act(() => cropper.querySelector<HTMLButtonElement>(".page-image-crop-shape-button")!.click());
  const menu = cropper.querySelector(".page-image-crop-menu")!;
  expect([...menu.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
    "Freeform", "Square", "Circle", "4:3", "16:9", "Reset",
  ]);
  act(() => [...menu.querySelectorAll("button")].find((b) => b.textContent === "Reset")!.click());
  expect(cropper.querySelector(".page-image-crop-menu")).toBeNull();
  act(() => cropper.querySelector<HTMLButtonElement>(".page-image-crop-save")!.click());
  expect(container.querySelector(".page-image-cropper")).toBeNull();
  expect(editor.save()).toBe("![|300](assets/a.png)\n");
});

test("the image viewer goes to the page's other images and zooms", async () => {
  const downloaded: string[] = [];
  container = document.createElement("div");
  document.body.append(container);
  let ready!: (editor: PageEditor) => void;
  const made = new Promise<PageEditor>((resolve) => (ready = resolve));
  await act(async () => {
    createRoot(container).render(
      <PageEditorView
        markdown={"![First](assets/a.png)\n\nText.\n\n![Second](assets/b.png#xywh=percent:0,0,50,50)\n"}
        onReady={ready}
        downloadImage={(src) => downloaded.push(src)}
      />,
    );
  });
  await made;
  const press = (label: string) =>
    act(() => container.querySelector<HTMLButtonElement>(`.page-image-viewer [aria-label="${label}"]`)!.click());
  act(() => container.querySelector<HTMLButtonElement>('.page-image button[title="Expand"]')!.click());
  const caption = () => container.querySelector(".page-image-viewer-caption")?.textContent;
  expect(caption()).toBe("First");
  expect(container.querySelector<HTMLButtonElement>('[aria-label="Previous image"]')!.disabled).toBe(true);
  press("Next image");
  expect(caption()).toBe("Second");
  expect(container.querySelector<HTMLButtonElement>('[aria-label="Next image"]')!.disabled).toBe(true);
  const zoom = () => container.querySelector(".page-image-viewer-zoom")!.textContent;
  press("Zoom in");
  press("Zoom in");
  expect(zoom()).toBe("200%");
  act(() =>
    container.querySelector(".page-image-viewer")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })),
  );
  expect(caption()).toBe("First");
  expect(zoom()).toBe("100%"); // each image starts fitted to the window
  press("Zoom out");
  expect(zoom()).toBe("75%");
  press("Download");
  expect(downloaded).toEqual(["assets/a.png"]);
  press("Close");
  expect(container.querySelector(".page-image-viewer")).toBeNull();
});

describe("callout icon picker", () => {
  test("the callout's menu opens the app's picker under its icon, and what's picked is its icon", async () => {
    container = document.createElement("div");
    document.body.append(container);
    let editor!: PageEditor;
    let picker!: IconPickerProps;
    await act(async () => {
      createRoot(container).render(
        <PageEditorView
          markdown={"> [!TIP]\n> Text.\n"}
          onReady={(ed) => (editor = ed)}
          renderIconPicker={(props) => {
            picker = props;
            return <div className="app-picker" />;
          }}
        />,
      );
    });
    const icon = container.querySelector(".page-callout-icon")!;
    await act(() => {
      icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await act(() => {
      container.querySelector(".page-callout-pick")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(container.querySelector(".app-picker")).not.toBeNull();
    expect(picker.anchor).toBe(icon);
    expect(picker.icon).toBeNull();
    await act(() => picker.onPick("🎬"));
    expect(container.querySelector(".app-picker")).toBeNull();
    expect(editor.save()).toBe("> [!🎬]\n> Text.\n");
    await act(() => {
      icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await act(() => {
      container.querySelector(".page-callout-pick")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(picker.icon).toBe("🎬");
    await act(() => picker.onPick(null)); // Remove
    expect(editor.save()).toBe("> [!NOTE]\n> Text.\n");
  });
});

describe("the page link menu", () => {
  const PAGES = [
    { title: "Road map", href: "../road/page.md" },
    { title: "Reading list", href: "../reading/page.md" },
    { title: "Hiring plan", href: "../hiring/page.md" },
  ];
  const options = () => [...container.querySelectorAll(".page-link-menu [role=option]")].map((o) => o.textContent);
  let created: string[];
  let opened: string[];

  async function mountWithPages(markdown: string): Promise<PageEditor> {
    created = [];
    opened = [];
    const pageLinks = {
      find: (query: string) => PAGES.filter((p) => p.title.toLowerCase().includes(query.toLowerCase())),
      create: async (title: string) => {
        created.push(title);
        return "../new/page.md";
      },
    };
    container = document.createElement("div");
    document.body.append(container);
    let editor!: PageEditor;
    await act(async () => {
      createRoot(container).render(<PageEditorView markdown={markdown} pageLinks={pageLinks} onOpenLink={(href) => opened.push(href)} onReady={(ed) => (editor = ed)} />);
    });
    await act(async () => {});
    const { view } = editor;
    await act(() => {
      view.focus();
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
    });
    return editor;
  }
  const type = (editor: PageEditor, text: string) => act(() => editor.view.dispatch(editor.view.state.tr.insertText(text)));

  test("offers every page after [[, fewer as a title is typed, and links the chosen one", async () => {
    const editor = await mountWithPages("See\n");
    await type(editor, " [[");
    expect(options()).toEqual(["Road map", "Reading list", "Hiring plan"]);
    await type(editor, "r");
    expect(options()).toEqual(["Road map", "Reading list", "Hiring plan", "New page “r”"]);
    await type(editor, "ead");
    expect(options()).toEqual(["Reading list", "New page “read”"]);
    await press(editor, "Enter");
    expect(container.querySelector(".page-link-menu")).toBeNull();
    expect(editor.save()).toBe("See [Reading list](../reading/page.md)\n");
  });

  test("New page makes one with the typed title and links to it; none when a page has that title", async () => {
    const editor = await mountWithPages("See\n");
    await type(editor, " [[Road map");
    expect(options()).toEqual(["Road map"]);
    await type(editor, "s");
    expect(options()).toEqual(["New page “Road maps”"]);
    await act(async () => void (await press(editor, "Enter")));
    expect(created).toEqual(["Road maps"]);
    expect(editor.save()).toBe("See [Road maps](../new/page.md)\n");
  });

  const slashLabels = () => [...container.querySelectorAll(".page-slash-menu .page-menu-label")].map((o) => o.textContent);
  const slash = (editor: PageEditor, query: string) => {
    const { view } = editor;
    return act(() => view.dispatch(view.state.tr.insertText(query, view.state.selection.from - 1, view.state.selection.from)));
  };

  test("the slash menu's Link to page opens the menu of pages", async () => {
    const editor = await mountWithPages("Intro.\n\nx\n");
    await slash(editor, "/link");
    expect(slashLabels()).toEqual(["Link to page"]);
    await press(editor, "Enter");
    expect(options()).toEqual(["Road map", "Reading list", "Hiring plan"]);
    await type(editor, "hir");
    await press(editor, "Enter");
    expect(editor.save()).toBe("Intro.\n\n[Hiring plan](../hiring/page.md)\n");
  });

  test("the slash menu's Page makes a page, links to it on the line and opens it", async () => {
    const editor = await mountWithPages("Intro.\n\nx\n");
    await slash(editor, "/page");
    expect(slashLabels()).toEqual(["Page", "Link to page"]);
    await act(async () => void (await press(editor, "Enter")));
    expect(created).toEqual([""]);
    expect(editor.save()).toBe("Intro.\n\n[Untitled](../new/page.md)\n");
    expect(opened).toEqual(["../new/page.md"]);
  });

  test("Escape closes it until the [[ is gone", async () => {
    const editor = await mountWithPages("See\n");
    await type(editor, " [[ro");
    await press(editor, "Escape");
    expect(container.querySelector(".page-link-menu")).toBeNull();
    await type(editor, "a");
    expect(container.querySelector(".page-link-menu")).toBeNull();
  });
});
