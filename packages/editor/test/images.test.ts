import { describe, expect, test } from "vitest";
import { createPageEditor, insertImages } from "../src/index.ts";
import { cropStyles, imageFileName, readAlt, readCrop, writeAlt, writeCrop } from "../src/imageView.ts";
import { closeImageDialog, imageDialog, openImageDialog } from "../src/images.ts";
import { adjustCrop, fitCrop } from "../src/react/ImageCropper.tsx";
import { fitSize } from "../src/react/ImageViewer.tsx";

const open = (markdown: string, addImage?: (file: File) => Promise<string>) =>
  createPageEditor({
    root: document.createElement("div"),
    markdown,
    imageSrc: (src) => `page-asset://page/${src}`,
    addImage,
  });

const png = (name = "image.png") => new File(["x"], name, { type: "image/png" });

describe("images", () => {
  test("are drawn from the address the app gives", async () => {
    const editor = await open("![A diagram](assets/diagram.png)\n");
    const img = editor.view.dom.querySelector<HTMLImageElement>("img[src]")!;
    expect(img.getAttribute("src")).toBe("page-asset://page/assets/diagram.png");
    expect(img.alt).toBe("A diagram");
    expect(editor.save()).toBeNull(); // opening doesn't rewrite the link
    await editor.destroy();
  });

  test("added in an empty paragraph take its place, each in its own paragraph", async () => {
    const editor = await open("Intro.\n");
    const { view } = editor;
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.paragraph.create()));
    const names: string[] = [];
    const add = async (f: File) => (names.push(f.name), `assets/${f.name}`);
    await insertImages(view, [png("a.png"), png("b.png")], view.state.doc.content.size - 1, add);
    expect(names).toEqual(["a.png", "b.png"]);
    expect(editor.save()).toBe("Intro.\n\n![](assets/a.png)\n\n![](assets/b.png)\n");
    await editor.destroy();
  });

  test("added inside text go after its paragraph", async () => {
    const editor = await open("First words.\n\nLast.\n");
    await insertImages(editor.view, [png()], 3, async () => "assets/image.png");
    expect(editor.save()).toBe("First words.\n\n![](assets/image.png)\n\nLast.\n");
    await editor.destroy();
  });

  test("added at the end of the page go last", async () => {
    const editor = await open("- a list\n");
    await insertImages(editor.view, [png()], editor.view.state.doc.content.size, async () => "assets/image.png");
    expect(editor.save()).toBe("- a list\n\n![](assets/image.png)\n");
    await editor.destroy();
  });

  test("a file that couldn't be saved is left out", async () => {
    const editor = await open("Words.\n");
    await insertImages(editor.view, [png()], 1, () => Promise.reject(new Error("disk full")));
    expect(editor.save()).toBeNull();
    await editor.destroy();
  });

  test("names with spaces are written as the app escaped them", async () => {
    const editor = await open("Words.\n");
    await insertImages(editor.view, [png()], 1, async () => "assets/My%20photo%20%281%29.png");
    expect(editor.save()).toBe("Words.\n\n![](assets/My%20photo%20%281%29.png)\n");
    await editor.destroy();
  });

  test("pasting an image file saves it and puts it in the page", async () => {
    const added: File[] = [];
    const editor = await open("Words.\n", async (f) => (added.push(f), "assets/image.png"));
    const data = { files: [png()], getData: () => "", types: ["Files"] } as unknown as DataTransfer;
    const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", { value: data });
    editor.view.dom.dispatchEvent(event);
    await new Promise((r) => setTimeout(r));
    expect(added).toHaveLength(1);
    expect(editor.save()).toBe("Words.\n\n![](assets/image.png)\n");
    await editor.destroy();
  });

  test("show the caption under them and take the width from the alt text", async () => {
    const editor = await open("![A storyboard|320](assets/storyboard.png)\n");
    const img = editor.view.dom.querySelector<HTMLImageElement>("img[src]")!;
    const frame = img.closest<HTMLElement>(".page-image")!;
    const caption = frame.querySelector("textarea")!;
    expect(img.alt).toBe("A storyboard");
    expect(frame.style.width).toBe("320px");
    expect(caption.hidden).toBe(false);
    expect(caption.value).toBe("A storyboard");
    expect(editor.save()).toBeNull();
    await editor.destroy();
  });

  test("without a caption the caption field shows only after clicking Caption", async () => {
    const editor = await open("![](assets/a.png)\n");
    const frame = editor.view.dom.querySelector<HTMLElement>(".page-image")!;
    const caption = frame.querySelector("textarea")!;
    expect(caption.hidden).toBe(true);
    frame.querySelector<HTMLButtonElement>('button[title="Caption"]')!.click();
    expect(caption.hidden).toBe(false);
    caption.value = "Opening shot";
    caption.dispatchEvent(new Event("input"));
    expect(editor.save()).toBe("![Opening shot](assets/a.png)\n");
    // Enter goes back to the page, on a new line under the image.
    caption.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    expect(editor.view.state.selection.$from.parent.textContent).toBe("");
    editor.view.dispatch(editor.view.state.tr.insertText("Next"));
    expect(editor.save()).toBe("![Opening shot](assets/a.png)\n\nNext\n");
    await editor.destroy();
  });

  test("Enter in a caption goes to the line under the image, or after an image in text", async () => {
    const editor = await open("![](assets/a.png)\n\nBelow.\n\nText ![](assets/b.png) more.\n");
    const [first, second] = editor.view.dom.querySelectorAll<HTMLTextAreaElement>(".page-image textarea");
    const enter = (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    enter(first);
    const { $from } = editor.view.state.selection;
    expect([$from.parent.textContent, $from.parentOffset]).toEqual(["Below.", 0]);
    enter(second);
    editor.view.dispatch(editor.view.state.tr.insertText("!"));
    expect(editor.save()).toBe("![](assets/a.png)\n\nBelow.\n\nText ![](assets/b.png)! more.\n");
    await editor.destroy();
  });

  test("typing a caption keeps the width", async () => {
    const editor = await open("![|200](assets/a.png)\n");
    const caption = editor.view.dom.querySelector<HTMLTextAreaElement>(".page-image textarea")!;
    caption.value = "Two\nlines";
    caption.dispatchEvent(new Event("input"));
    expect(caption.value).toBe("Two lines");
    expect(editor.save()).toBe("![Two lines|200](assets/a.png)\n");
    await editor.destroy();
  });

  test("dragging the bar sets the width, keeping the caption", async () => {
    const editor = await open("![Wide](assets/a.png)\n");
    const frame = editor.view.dom.querySelector<HTMLElement>(".page-image")!;
    const bar = frame.querySelector<HTMLElement>(".page-image-resize")!;
    frame.getBoundingClientRect = () => ({ width: 400 }) as DOMRect;
    const pointer = (type: string, clientX: number) =>
      bar.dispatchEvent(new MouseEvent(type, { clientX, button: 0, bubbles: true, cancelable: true }));
    pointer("pointerdown", 500);
    pointer("pointermove", 380);
    expect(frame.style.width).toBe("280px");
    pointer("pointerup", 380);
    expect(editor.save()).toBe("![Wide|280](assets/a.png)\n");
    await editor.destroy();
  });

  test("the expand and crop dialogs follow their image and close when it goes", async () => {
    const editor = await open("Intro.\n\n![](assets/a.png)\n");
    const { view } = editor;
    const pos = view.state.doc.child(0).nodeSize + 1;
    openImageDialog(view, "expand", pos);
    expect(imageDialog(view.state)).toMatchObject({ kind: "expand", pos });
    view.dispatch(view.state.tr.insertText("More ", 1));
    expect(imageDialog(view.state)?.pos).toBe(pos + 5);
    view.dispatch(view.state.tr.delete(pos + 5, pos + 6));
    expect(imageDialog(view.state)).toBeNull();
    openImageDialog(view, "crop", 1);
    expect(imageDialog(view.state)).toBeNull(); // not an image there
    closeImageDialog(view);
    await editor.destroy();
  });
});

describe("image alt text", () => {
  test("ends in the width, as Obsidian writes it", () => {
    expect(readAlt("A storyboard|320")).toEqual({ caption: "A storyboard", width: 320 });
    expect(readAlt("|320x200")).toEqual({ caption: "", width: 320 });
    expect(readAlt("No | width")).toEqual({ caption: "No | width", width: null });
    expect(writeAlt("A storyboard", 320)).toBe("A storyboard|320");
    expect(writeAlt("A storyboard", null)).toBe("A storyboard");
  });

  test("file names are read from the link", () => {
    expect(imageFileName("assets/My%20photo.png")).toBe("My photo.png");
    expect(imageFileName("https://example.com/a/b.jpg?size=2")).toBe("b.jpg");
  });
});

describe("the image viewer", () => {
  test("fits images to the window, larger or smaller", () => {
    expect(fitSize({ width: 200, height: 100 }, { width: 1000, height: 1000 })).toEqual({ width: 1000, height: 500 });
    expect(fitSize({ width: 2000, height: 4000 }, { width: 1000, height: 1000 })).toEqual({ width: 500, height: 1000 });
  });
});

describe("cropping", () => {
  test("is kept in the link, in percent, and the file stays whole", () => {
    expect(readCrop("assets/a.png#xywh=percent:10,20,50,25.5")).toEqual({
      file: "assets/a.png",
      crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.255 },
    });
    expect(readCrop("assets/a.png")).toEqual({ file: "assets/a.png", crop: null });
    expect(readCrop("assets/a.png#xywh=percent:80,0,50,50").crop).toBeNull(); // runs off the image
    expect(writeCrop("assets/a.png", { x: 0.1, y: 0.2, w: 1 / 3, h: 0.5 })).toBe("assets/a.png#xywh=percent:10,20,33.33,50");
    expect(writeCrop("assets/a.png", { x: 0, y: 0, w: 1, h: 1 })).toBe("assets/a.png");
  });

  test("a round crop is marked after the part", () => {
    const src = "assets/a.png#xywh=percent:25,0,50,100&shape=circle";
    expect(readCrop(src).crop).toEqual({ x: 0.25, y: 0, w: 0.5, h: 1, circle: true });
    expect(writeCrop("assets/a.png", readCrop(src).crop)).toBe(src);
    // Even of a whole square image.
    expect(writeCrop("a.png", { x: 0, y: 0, w: 1, h: 1, circle: true })).toBe("a.png#xywh=percent:0,0,100,100&shape=circle");
    expect(cropStyles({ x: 0, y: 0, w: 1, h: 1, circle: true }, { width: 10, height: 10 }).frame.borderRadius).toBe("50%");
  });

  test("shows only the part, at its proportions", () => {
    const { frame, img } = cropStyles({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 }, { width: 800, height: 400 });
    expect(frame.aspectRatio).toBe("400 / 200");
    expect([img.width, img.height, img.left, img.top]).toEqual(["200%", "200%", "-50%", "-100%"]);
  });

  test("in the page loads the whole file, and opening doesn't rewrite the link", async () => {
    const editor = await open("![Shot](assets/a.png#xywh=percent:10,20,50,50)\n");
    const img = editor.view.dom.querySelector<HTMLImageElement>("img[src]")!;
    expect(img.getAttribute("src")).toBe("page-asset://page/assets/a.png");
    expect(editor.save()).toBeNull();
    await editor.destroy();
  });

  const whole = { x: 0, y: 0, w: 1, h: 1 };
  test("a corner moves two edges, kept inside the image", () => {
    expect(adjustCrop(whole, "nw", 0.25, 0.5)).toEqual({ x: 0.25, y: 0.5, w: 0.75, h: 0.5 });
    expect(adjustCrop(whole, "se", 0.5, 0.5)).toEqual(whole);
  });
  test("an edge stops short of the one across", () => {
    const r = adjustCrop(whole, "e", -2, 0);
    expect(r.w).toBeCloseTo(0.05);
  });
  test("with fixed proportions a corner keeps them, and the corner across stays", () => {
    // A square on an image twice as wide as high: 0.5 by 1 in fractions.
    const square = { x: 0.25, y: 0, w: 0.5, h: 1 };
    const smaller = adjustCrop(square, "se", -0.25, 0, 0.5);
    expect(smaller).toEqual({ x: 0.25, y: 0, w: 0.25, h: 0.5 });
    // Pulled past the image: stops at its edge.
    const back = adjustCrop(smaller, "nw", -1, -1, 0.5);
    expect(back.x + back.w).toBeCloseTo(0.5);
    expect(back.y).toBe(0);
    expect(back.w / back.h).toBeCloseTo(0.5);
    expect(adjustCrop(square, "e", 0.1, 0, 0.5)).toBe(square); // no edges
  });

  test("choosing proportions takes the largest part that fits, where the crop was", () => {
    expect(fitCrop({ x: 0, y: 0, w: 1, h: 1 }, 0.5)).toEqual({ x: 0.25, y: 0, w: 0.5, h: 1 });
    const r = fitCrop({ x: 0.8, y: 0, w: 0.2, h: 1 }, 0.5);
    expect([r.x, r.w]).toEqual([0.5, 0.5]);
  });

  test("moving keeps the size", () => {
    expect(adjustCrop({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, "move", 0.9, -0.9)).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
  });
});
