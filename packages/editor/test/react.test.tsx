import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, test } from "vitest";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { PageEditor } from "../src/index.ts";
import { PageEditorView } from "../src/react/index.ts";
import { container, mount, newContainer } from "./reactMount.tsx";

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

describe("conflict blocks", () => {
  const PAGE =
    'intro\n\n<!-- sync-conflict:start -->\n\n<!-- sync-conflict:version person="Anna" device="Laptop" -->\n\nmine\n\n' +
    '<!-- sync-conflict:version person="Ben" device="Desktop" -->\n\ntheirs\n\n<!-- sync-conflict:end -->\n\noutro\n';

  async function mountAs(person: string): Promise<{ editor: PageEditor; as: (person: string) => Promise<void> }> {
    newContainer();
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
  newContainer();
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
