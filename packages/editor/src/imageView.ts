// How an image is drawn in the page: the picture, its caption, a bar at its
// right edge to drag it smaller or bigger, and buttons (on hover) to add a
// caption, crop, download or expand it. Cropping and expanding open dialogs
// (react/ImageDialogs.tsx) through `openImageDialog`.
//
// The caption and width are kept in the image's alt text, as Obsidian
// writes a width: `![A storyboard|320](assets/storyboard.png)`. A crop is
// kept in the link, so the file stays whole and can be cropped again:
// `assets/storyboard.png#xywh=percent:10,0,80,100`, and `&shape=circle`
// after it for a round crop.
import type { Node } from "@milkdown/kit/prose/model";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView, NodeView } from "@milkdown/kit/prose/view";
import { type ImageOptions, openImageDialog } from "./images.ts";

const WIDTH = /\|(\d+)(?:x\d+)?$/;
/** Images aren't made smaller than this by dragging, in pixels. */
const MIN_WIDTH = 48;

/** An image's caption and width (in pixels, null: as large as it is), from its alt text. */
export function readAlt(alt: string): { caption: string; width: number | null } {
  const match = WIDTH.exec(alt);
  return match ? { caption: alt.slice(0, match.index), width: Number(match[1]) } : { caption: alt, width: null };
}

export function writeAlt(caption: string, width: number | null): string {
  return width ? `${caption}|${width}` : caption;
}

/** Part of an image, as fractions of its width and height; shown round with `circle`. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
  circle?: boolean;
}

// A media fragment (w3.org/TR/media-frags), in percent: the file stays whole.
// `shape` is ours; media fragments ignore names they don't know.
const CROP = /#xywh=percent:([\d.]+),([\d.]+),([\d.]+),([\d.]+)(&shape=circle)?$/;

/** An image's file and the part of it shown (null: all of it), from its `src`. */
export function readCrop(src: string): { file: string; crop: CropRect | null } {
  const match = CROP.exec(src);
  if (!match) return { file: src, crop: null };
  const [x, y, w, h] = match.slice(1, 5).map((n) => Number(n) / 100);
  const valid = w > 0 && h > 0 && x + w <= 1.0001 && y + h <= 1.0001;
  const crop = valid ? { x, y, w, h, ...(match[5] && { circle: true }) } : null;
  return { file: src.slice(0, match.index), crop };
}

export function writeCrop(file: string, crop: CropRect | null): string {
  if (!crop || (crop.w >= 0.9999 && crop.h >= 0.9999 && !crop.circle)) return file;
  const pct = (n: number) => String(Math.round(n * 10000) / 100);
  return `${file}#xywh=percent:${[crop.x, crop.y, crop.w, crop.h].map(pct).join(",")}${crop.circle ? "&shape=circle" : ""}`;
}

/**
 * Styles that show only `crop` of an image `natural` pixels large: the frame
 * takes the part's proportions and hides the rest of the image in it.
 */
export function cropStyles(crop: CropRect, natural: { width: number; height: number }) {
  return {
    frame: {
      aspectRatio: `${natural.width * crop.w} / ${natural.height * crop.h}`,
      borderRadius: crop.circle ? "50%" : "",
    },
    img: {
      position: "absolute",
      maxWidth: "none",
      maxHeight: "none",
      width: `${100 / crop.w}%`,
      height: `${100 / crop.h}%`,
      left: `${(-100 * crop.x) / crop.w}%`,
      top: `${(-100 * crop.y) / crop.h}%`,
    },
  };
}

const NO_CROP = {
  frame: { aspectRatio: "", borderRadius: "" },
  img: { position: "", maxWidth: "", maxHeight: "", width: "", height: "", left: "", top: "" },
};

/** The file name an image's `src` ends in (`assets/My%20photo.png` → `My photo.png`). */
export function imageFileName(src: string): string {
  const last = src.split(/[?#]/)[0].split("/").pop() || "image";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** Saves the image's whole file: as the app says (`downloadImage`), or through the browser. */
export function saveImage(src: string, options: ImageOptions) {
  const { file } = readCrop(src);
  if (options.downloadImage) return options.downloadImage(file);
  const link = document.createElement("a");
  link.href = (options.imageSrc ?? ((s: string) => s))(file);
  link.download = imageFileName(file);
  link.click();
}

// Drawn as in Lucide (ISC licence), like react/icons.tsx.
const ICONS = {
  caption: '<rect width="18" height="14" x="3" y="5" rx="2" ry="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
  download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  expand: '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
};

function button(label: string, icon: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.title = label;
  el.setAttribute("aria-label", label);
  el.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`;
  el.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return el;
}

export class ImageView implements NodeView {
  dom: HTMLElement;
  private img: HTMLImageElement;
  /** Holds the image, and hides what's cropped off. */
  private frame: HTMLElement;
  private caption: HTMLTextAreaElement;
  /** The caption field shows while it's empty only after "Caption" was clicked. */
  private captioning = false;

  constructor(
    private node: Node,
    private view: EditorView,
    private getPos: () => number | undefined,
    private options: ImageOptions,
  ) {
    this.dom = document.createElement("span");
    this.dom.className = "page-image";
    this.dom.contentEditable = "false";

    this.img = document.createElement("img");
    this.img.draggable = false;
    // Its size is known now: what a crop shows depends on it.
    this.img.addEventListener("load", () => this.show(this.node));
    this.frame = document.createElement("span");
    this.frame.className = "page-image-frame";
    this.frame.append(this.img);

    const tools = document.createElement("span");
    tools.className = "page-image-tools";
    tools.append(button("Caption", ICONS.caption, () => this.editCaption()));
    tools.append(
      button("Crop", ICONS.crop, () => this.open("crop")),
      button("Download", ICONS.download, () => this.download()),
      button("Expand", ICONS.expand, () => this.open("expand")),
    );

    const bar = document.createElement("span");
    bar.className = "page-image-resize";
    bar.title = "Drag to resize";
    bar.addEventListener("pointerdown", (event) => this.resize(event));

    this.caption = document.createElement("textarea");
    this.caption.className = "page-image-caption";
    this.caption.rows = 1;
    this.caption.placeholder = "Add a caption";
    this.caption.addEventListener("input", () => this.captionChanged());
    this.caption.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault();
      this.leaveCaption();
    });
    this.caption.addEventListener("blur", () => {
      this.captioning = false;
      this.show(this.node);
    });

    this.dom.append(this.frame, tools, bar, this.caption);
    this.show(node);
  }

  update(node: Node) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.show(node);
    return true;
  }

  // The buttons, the bar and the caption are ours, not the editor's.
  stopEvent(event: Event) {
    return event.target !== this.img && this.dom.contains(event.target as globalThis.Node);
  }

  ignoreMutation() {
    return true;
  }

  private show(node: Node) {
    const { src, alt, title } = node.attrs as { src: string; alt: string | null; title: string | null };
    const { caption, width } = readAlt(alt ?? "");
    const { file, crop } = readCrop(src);
    const url = this.resolve(file);
    // Setting it again would reload the image.
    if (this.img.getAttribute("src") !== url) this.img.setAttribute("src", url);
    this.img.alt = caption;
    if (title) this.img.title = title;
    else this.img.removeAttribute("title");
    const { naturalWidth, naturalHeight } = this.img;
    const loaded = naturalWidth > 0 && naturalHeight > 0;
    const styles = crop && loaded ? cropStyles(crop, { width: naturalWidth, height: naturalHeight }) : NO_CROP;
    Object.assign(this.frame.style, styles.frame);
    Object.assign(this.img.style, styles.img);
    // A cropped image is as large as the part shown, unless sized.
    const shown = width ?? (crop && loaded ? Math.round(naturalWidth * crop.w) : null);
    this.dom.style.width = shown ? `${shown}px` : "";
    this.dom.classList.toggle("page-image-sized", shown !== null);
    // Not while it's being typed in: that would move the cursor.
    if (document.activeElement !== this.caption) this.caption.value = caption;
    this.caption.hidden = !caption && !this.captioning;
    this.fitCaption();
  }

  private resolve(src: string) {
    return (this.options.imageSrc ?? ((s: string) => s))(src);
  }

  private setAlt(caption: string, width: number | null) {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.setNodeAttribute(pos, "alt", writeAlt(caption, width)));
  }

  private open(kind: "crop" | "expand") {
    const pos = this.getPos();
    if (pos !== undefined) openImageDialog(this.view, kind, pos);
  }

  private download() {
    saveImage(this.node.attrs.src as string, this.options);
  }

  private editCaption() {
    this.captioning = true;
    this.caption.hidden = false;
    this.caption.focus();
  }

  private captionChanged() {
    // One line: Enter leaves the caption, and a pasted line break becomes a space.
    const caption = this.caption.value.replace(/\s*\n\s*/g, " ");
    if (caption !== this.caption.value) this.caption.value = caption;
    this.fitCaption();
    this.setAlt(caption.trimEnd(), readAlt(this.node.attrs.alt ?? "").width);
  }

  /**
   * Back to the page: on the line under an image that has a line of its own
   * (a new one at the end of the page), else right after the image.
   */
  private leaveCaption() {
    this.caption.blur();
    const pos = this.getPos();
    if (pos === undefined) return;
    const { state } = this.view;
    const tr = state.tr;
    const $pos = state.doc.resolve(pos);
    if ($pos.parent.childCount === 1 && $pos.depth > 0) {
      const after = $pos.after();
      const next = TextSelection.findFrom(state.doc.resolve(after), 1, true);
      if (next) tr.setSelection(next);
      else {
        tr.insert(after, state.schema.nodes.paragraph.create());
        tr.setSelection(TextSelection.create(tr.doc, after + 1));
      }
    } else {
      tr.setSelection(TextSelection.near(state.doc.resolve(pos + this.node.nodeSize)));
    }
    this.view.dispatch(tr.scrollIntoView());
    this.view.focus();
  }

  private fitCaption() {
    if (this.caption.hidden) return;
    this.caption.style.height = "auto";
    if (this.caption.scrollHeight) this.caption.style.height = `${this.caption.scrollHeight}px`;
  }

  /** Dragging the bar at the right edge: the width follows the pointer, the height keeps the proportions. */
  private resize(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const bar = event.currentTarget as HTMLElement;
    bar.setPointerCapture?.(event.pointerId);
    const startX = event.clientX;
    const startWidth = this.dom.getBoundingClientRect().width;
    const maxWidth = this.dom.parentElement?.clientWidth || Infinity;
    let width = startWidth;
    this.dom.classList.add("page-image-resizing");
    const move = (e: PointerEvent) => {
      width = Math.round(Math.min(maxWidth, Math.max(MIN_WIDTH, startWidth + e.clientX - startX)));
      this.dom.style.width = `${width}px`;
      this.dom.classList.add("page-image-sized");
    };
    const end = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", end);
      bar.removeEventListener("pointercancel", end);
      this.dom.classList.remove("page-image-resizing");
      if (width === Math.round(startWidth)) this.show(this.node);
      else this.setAlt(readAlt(this.node.attrs.alt ?? "").caption, width);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
  }
}
