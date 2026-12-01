// Images in a page: drawn from wherever the app keeps them, and added by
// pasting image files (dropping them: react/FileDrop.tsx) or choosing them
// with "Image" in the slash menu. Each lands in its
// own paragraph, as `![](assets/<file>)`; where the file goes is up to the
// app (`addImage`). An image on its own line is moved like a block, by
// dragging it (react/BlockHandle.tsx). How one is drawn, with its caption,
// resize bar and buttons: imageView.ts.
import { Fragment, type Node } from "@milkdown/kit/prose/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { type Block, blockAt, isContainer } from "./blocks.ts";
import { ImageView } from "./imageView.ts";

export interface ImageOptions {
  /** The address to load an image from, given its `src` as written in the page. Default: as written. */
  imageSrc?: (src: string) => string;
  /**
   * Saves a pasted or dropped image file and returns the `src` to write in
   * the page. Without it, pasting or dropping images does nothing special.
   * A rejected promise skips that file: report the problem in here.
   */
  addImage?: (file: File) => Promise<string>;
  /**
   * Saves an image somewhere the person chooses, given its `src` as written
   * in the page. Default: the browser downloads it.
   */
  downloadImage?: (src: string) => void;
}

/** A dialog open for the image at `pos`: cropping it, or showing it across the window. */
interface ImageDialog {
  kind: "crop" | "expand";
  pos: number;
}

const dialogKey = new PluginKey<ImageDialog | null>("imageDialog");

export function openImageDialog(view: EditorView, kind: ImageDialog["kind"], pos: number) {
  view.dispatch(view.state.tr.setMeta(dialogKey, { kind, pos }));
}

export function closeImageDialog(view: EditorView) {
  view.dispatch(view.state.tr.setMeta(dialogKey, null));
}

/** Where each image in the page is, in reading order. */
export function imagePositions(doc: Node): number[] {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "image") found.push(pos);
  });
  return found;
}

/** The open image dialog, with its image; null when none is open. */
export function imageDialog(state: EditorState): (ImageDialog & { node: Node }) | null {
  const dialog = dialogKey.getState(state);
  const node = dialog && state.doc.nodeAt(dialog.pos);
  return dialog && node?.type.name === "image" ? { ...dialog, node } : null;
}

export function imagesPlugin(options: ImageOptions): Plugin {
  return new Plugin({
    key: dialogKey,
    state: {
      init: () => null,
      apply(tr, dialog: ImageDialog | null): ImageDialog | null {
        const meta = tr.getMeta(dialogKey) as ImageDialog | null | undefined;
        if (meta !== undefined) return meta;
        if (!dialog || !tr.docChanged) return dialog;
        const { pos, deleted } = tr.mapping.mapResult(dialog.pos, 1);
        return deleted ? null : { ...dialog, pos };
      },
    },
    props: {
      nodeViews: {
        image: (node, view, getPos) => new ImageView(node, view, getPos, options),
      },
      handlePaste(view, event) {
        const files = imageFiles(event.clipboardData);
        if (!files.length || !options.addImage) return false;
        void insertImages(view, files, view.state.selection.from, options.addImage);
        return true;
      },
      handleDOMEvents: {
        // Images on their own line are dragged as blocks instead.
        dragstart: (view, event) => {
          if (!imageBlock(view, event.target)) return false;
          event.preventDefault();
          return true;
        },
      },
    },
  });
}

/**
 * For an image (`target`) that's alone in its paragraph: its position, and
 * the block it moves with when dragged. Null for anything else, such as an
 * image amid text.
 */
export function imageBlock(view: EditorView, target: EventTarget | null): { pos: number; block: Block } | null {
  if (!(target instanceof HTMLImageElement) || !target.hasAttribute("src") || !view.dom.contains(target)) return null;
  let pos: number;
  try {
    pos = view.posAtDOM(target, 0);
  } catch {
    return null;
  }
  const node = view.state.doc.nodeAt(pos);
  const $pos = view.state.doc.resolve(pos);
  if (node?.type.name !== "image" || $pos.parent.childCount !== 1) return null;
  const block = blockAt(view.state.doc, pos);
  return block && { pos, block };
}

/** The image files among those dropped, pasted or chosen (`DataTransfer`, a file `input`). */
export function imageFiles(data: { files: FileList | null } | null): File[] {
  return Array.from(data?.files ?? []).filter((f) => f.type.startsWith("image/"));
}

/**
 * Asks for image files with the system's file chooser, then saves them and
 * puts them at `pos`, as `insertImages` does. Cancelling it does nothing.
 */
export function chooseImages(view: EditorView, pos: number, addImage: (file: File) => Promise<string>): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.multiple = true;
  input.addEventListener("change", () => {
    const files = imageFiles(input);
    if (files.length) void insertImages(view, files, pos, addImage);
  });
  input.click();
}

/**
 * Saves `files` and puts them in the page at `pos`, each in its own
 * paragraph: in place of an empty paragraph there, after the block, or
 * right there when `pos` is between blocks.
 */
export async function insertImages(
  view: EditorView,
  files: File[],
  pos: number,
  addImage: (file: File) => Promise<string>,
): Promise<void> {
  const srcs = (await Promise.all(files.map((f) => addImage(f).catch(() => null)))).filter((s) => s !== null);
  if (!srcs.length || view.isDestroyed) return;
  const { state } = view;
  const { image, paragraph } = state.schema.nodes;
  const images = srcs.map((src) => image.create({ src, alt: "" }));
  const blocks = Fragment.from(images.map((img) => paragraph.create(null, img)));
  // Others may have typed while the files were saved.
  const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size));
  const tr = state.tr;
  const parent = $pos.parent;
  // The block whose text the position is in: the text block itself, or the
  // list item or toggle whose line it is. Not a table, whose cells take images inline.
  const found = parent.isTextblock && $pos.depth > 0 ? blockAt(state.doc, $pos.pos) : null;
  const around = found && (found.pos === $pos.before() || (isContainer(found.node) && found.pos === $pos.before(-1))) ? found : null;
  const put = (from: number, to: number) => {
    tr.replaceWith(from, to, blocks);
    tr.setSelection(TextSelection.near(tr.doc.resolve(from + blocks.size)));
  };
  if (around?.node === parent && parent.type === paragraph && parent.content.size === 0 && canReplace(state.doc, around.pos, around.pos + parent.nodeSize, blocks)) {
    put(around.pos, around.pos + parent.nodeSize);
  } else if (!parent.isTextblock && canReplace(state.doc, $pos.pos, $pos.pos, blocks)) {
    // Between blocks (a drop target, the end of the page).
    put($pos.pos, $pos.pos);
  } else if (around && canReplace(state.doc, around.pos + around.node.nodeSize, around.pos + around.node.nodeSize, blocks)) {
    put(around.pos + around.node.nodeSize, around.pos + around.node.nodeSize);
  } else if (parent.inlineContent && !parent.type.spec.code) {
    // A table cell holds one paragraph: the images go in its text.
    tr.insert($pos.pos, images);
  } else {
    return;
  }
  view.dispatch(tr.scrollIntoView());
}

function canReplace(doc: Node, from: number, to: number, content: Fragment): boolean {
  const $from = doc.resolve(from);
  return $from.parent.canReplace($from.index(), doc.resolve(to).index(), content);
}
