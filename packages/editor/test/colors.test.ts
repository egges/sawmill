import { describe, expect, test } from "vitest";
import { type ColorKind, type PageEditor, blockAt, createPageEditor, formatPage } from "../src/index.ts";
import { colorAt, hasColorableText } from "../src/colors.ts";
import { editOneWord } from "./helpers.ts";

const open = (markdown: string) => createPageEditor({ root: document.createElement("div"), markdown });

const colorOf = (editor: PageEditor, text: string, kind: ColorKind = "text") => {
  editor.commands.find(text);
  return colorAt(editor.view.state, kind);
};

describe("colours in Markdown", () => {
  test("a span with a colour's name is read as that colour", async () => {
    const editor = await open('The shoot is <span color="red">on Friday</span>, <span color="yellow_bg">not Thursday</span>.\n');
    expect(editor.view.state.doc.textContent).toBe("The shoot is on Friday, not Thursday.");
    expect(colorOf(editor, "on Friday")).toBe("red");
    expect(colorOf(editor, "not Thursday", "background")).toBe("yellow_bg");
    expect(colorOf(editor, "not Thursday")).toBeNull();
    expect(colorOf(editor, "The shoot")).toBeNull();
  });

  test("and written back unchanged", async () => {
    const pages = [
      'A <span color="red">red</span> word.\n',
      'A <span color="blue_bg">**bold** and *blue*</span> background.\n',
      '**A <span color="green">green</span> bold**.\n',
      '<span color="gray">A whole line.</span>\n',
      'A <span color="red"><span color="yellow_bg">red on yellow</span></span> word.\n',
      'A <span color="red">red <span color="yellow_bg">on yellow</span></span> word.\n',
      '- <span color="purple">An item</span>\n',
      '# <span color="pink">A heading</span>\n',
      '| a | b |\n| - | - |\n| <span color="orange">1</span> | 2 |\n',
      '<details>\n<summary><span color="brown">A toggle</span></summary>\n\nInside.\n\n</details>\n',
    ];
    for (const page of pages) {
      const editor = await open(`Some words here.\n\n${page}`);
      editOneWord(editor.view);
      expect(editor.save()).toBe(`Some EDITED here.\n\n${page}`);
    }
  });

  test("an unknown colour, or a span whose end is elsewhere, stays HTML", async () => {
    for (const page of ['A <span color="teal">teal</span> word.\n', 'A <span class="x">classy</span> word.\n', '**A <span color="red">red** word</span>.\n']) {
      expect(await formatPage(page)).toBe(page);
      const editor = await open(page);
      const html: string[] = [];
      editor.view.state.doc.descendants((node) => void (node.type.name === "html" && html.push(node.attrs.value)));
      expect(html.join("")).toContain("<span");
    }
  });
});

describe("colouring text", () => {
  test("colours the selection, replacing its colour, and takes it away", async () => {
    const editor = await open("One two three.\n");
    editor.commands.find("two");
    editor.commands.setColor("text", "red");
    expect(editor.save()).toBe('One <span color="red">two</span> three.\n');
    editor.commands.find("two three");
    editor.commands.setColor("text", "green");
    expect(editor.save()).toBe('One <span color="green">two three</span>.\n');
    editor.commands.find("One two");
    editor.commands.setColor("text", null);
    expect(editor.save()).toBe('One two <span color="green">three</span>.\n');
  });

  test("a background goes with a text colour, and each goes on its own", async () => {
    const editor = await open("One two three.\n");
    editor.commands.find("two three");
    editor.commands.setColor("text", "red");
    editor.commands.find("two");
    editor.commands.setColor("background", "blue_bg");
    expect(editor.save()).toBe('One <span color="red"><span color="blue_bg">two</span> three</span>.\n');
    expect(colorOf(editor, "two")).toBe("red");
    expect(colorOf(editor, "two", "background")).toBe("blue_bg");
    expect(colorOf(editor, "two three", "background")).toBeNull();
    editor.commands.find("two three");
    editor.commands.setColor("text", null);
    expect(editor.save()).toBe('One <span color="blue_bg">two</span> three.\n');
    editor.commands.find("two");
    editor.commands.setColor("background", null);
    expect(editor.save()).toBeNull();
  });

  test("colours a whole block, but not code", async () => {
    const editor = await open("- One **two**\n  - Nested\n\n```\ncode\n```\n");
    editor.commands.colorBlock(blockAt(editor.view.state.doc, 1)!, "text", "green");
    expect(editor.save()).toBe('- <span color="green">One **two**</span>\n  - <span color="green">Nested</span>\n\n```\ncode\n```\n');
    const code = blockAt(editor.view.state.doc, editor.view.state.doc.content.size - 2)!;
    editor.commands.colorBlock(code, "text", "red");
    expect(editor.view.state.doc.lastChild!.textContent).toBe("code");
    expect(editor.save()).toContain("```\ncode\n```");
  });

  test("code and dividers have no text to colour", async () => {
    const editor = await open("Text.\n\n---\n\n```\ncode\n```\n");
    const blocks: boolean[] = [];
    editor.view.state.doc.forEach((node) => blocks.push(hasColorableText(node)));
    expect(blocks).toEqual([true, false, false]);
  });
});

test("a space before formatted text at the start of a line is kept", async () => {
  // Found by keyboard.test.ts: Enter before " b1" left a line starting with a space.
  for (const page of ["Text <span color=\"red\">b1</span>.\n", "Text **b1**.\n"]) {
    const editor = await open(page);
    editor.view.dispatch(editor.view.state.tr.split(5));
    expect(editor.save()).toBe(`Text\n\n&#x20;${page.slice(5)}`);
  }
});
