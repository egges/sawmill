// The crop dialog (opened from an image's Crop button): a panel like Notion's.
import { useRef, useState } from "react";
import type { EditorView } from "@milkdown/kit/prose/view";
import { type CropRect, readAlt, readCrop, writeAlt, writeCrop } from "../imageView.ts";
import { imageDialog } from "../images.ts";
import { CheckIcon, ChevronDownIcon, CircleIcon, CropIcon, RectangleIcon, ResetIcon, SquareIcon } from "./icons.tsx";
import { useDialogFocus } from "./ImageDialogs.tsx";

export const WHOLE: CropRect = { x: 0, y: 0, w: 1, h: 1 };
/** The smallest crop, as a fraction of the image's width or height. */
const MIN = 0.05;
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
/** With fixed proportions, only the corners resize. */
const CORNERS = ["nw", "ne", "se", "sw"] as const;
type Handle = (typeof HANDLES)[number] | "move";

/** The crop's shapes, with their proportions (width over height, in pixels). */
const SHAPES = [
  { name: "Freeform", ratio: null, Icon: CropIcon },
  { name: "Square", ratio: 1, Icon: SquareIcon },
  { name: "Circle", ratio: 1, Icon: CircleIcon },
  { name: "4:3", ratio: 4 / 3, Icon: RectangleIcon },
  { name: "16:9", ratio: 16 / 9, Icon: RectangleIcon },
] as const;
type Shape = (typeof SHAPES)[number]["name"];

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * `rect` after dragging `handle` by `dx`, `dy` (fractions of the image), kept
 * inside the image. With `ratio` (width over height, in fractions of the
 * image) a corner keeps those proportions, and the corner across stays put.
 */
export function adjustCrop(rect: CropRect, handle: Handle, dx: number, dy: number, ratio?: number): CropRect {
  if (handle === "move") {
    return { ...rect, x: clamp(rect.x + dx, 0, 1 - rect.w), y: clamp(rect.y + dy, 0, 1 - rect.h) };
  }
  if (ratio) {
    if (handle.length === 1) return rect;
    const [east, south] = [handle.includes("e"), handle.includes("s")];
    const ax = east ? rect.x : rect.x + rect.w;
    const ay = south ? rect.y : rect.y + rect.h;
    // The width follows whichever way the pointer went further.
    const [byX, byY] = [east ? dx : -dx, (south ? dy : -dy) * ratio];
    const pulled = rect.w + (Math.abs(byX) >= Math.abs(byY) ? byX : byY);
    const max = Math.min(east ? 1 - ax : ax, (south ? 1 - ay : ay) * ratio);
    const w = clamp(pulled, Math.min(Math.max(MIN, MIN * ratio), max), max);
    const h = w / ratio;
    return { x: east ? ax : ax - w, y: south ? ay : ay - h, w, h };
  }
  let [left, top, right, bottom] = [rect.x, rect.y, rect.x + rect.w, rect.y + rect.h];
  if (handle.includes("w")) left = clamp(left + dx, 0, right - MIN);
  if (handle.includes("e")) right = clamp(right + dx, left + MIN, 1);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - MIN);
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + MIN, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The largest part of the image with proportions `ratio` (as in `adjustCrop`), centred where `rect` is as far as it fits. */
export function fitCrop(rect: CropRect, ratio: number): CropRect {
  const w = Math.min(1, ratio);
  const h = w / ratio;
  const x = clamp(rect.x + rect.w / 2 - w / 2, 0, 1 - w);
  const y = clamp(rect.y + rect.h / 2 - h / 2, 0, 1 - h);
  return { x, y, w, h };
}

/**
 * A frame over the whole image, starting at the part now shown, in a panel
 * like Notion's: the shape menu, the title, Cancel and Save. Saving changes
 * the link.
 */
export function Cropper({ view, url, crop, onClose }: {
  view: EditorView;
  url: string;
  crop: CropRect;
  onClose: () => void;
}) {
  const [rect, setRect] = useState(crop);
  const [shape, setShape] = useState<Shape>(crop.circle ? "Circle" : "Freeform");
  const [menuOpen, setMenuOpen] = useState(false);
  // The image's proportions, to turn a shape's into fractions of the image.
  const [aspect, setAspect] = useState<number | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const current = SHAPES.find((s) => s.name === shape)!;
  const ratio = current.ratio && aspect ? current.ratio / aspect : undefined;

  const choose = (name: Shape) => {
    const r = SHAPES.find((s) => s.name === name)!.ratio;
    setShape(name);
    setMenuOpen(false);
    if (r && aspect) setRect(fitCrop(rect, r / aspect));
  };
  const reset = () => {
    setRect(WHOLE);
    setShape("Freeform");
    setMenuOpen(false);
  };

  const drag = (handle: Handle) => (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setMenuOpen(false);
    const box = area.current!.getBoundingClientRect();
    const [startX, startY, start] = [event.clientX, event.clientY, rect];
    const move = (e: PointerEvent) =>
      setRect(adjustCrop(start, handle, (e.clientX - startX) / box.width, (e.clientY - startY) / box.height, ratio));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const save = () => {
    const result: CropRect = { x: rect.x, y: rect.y, w: rect.w, h: rect.h, ...(shape === "Circle" && { circle: true }) };
    const same =
      (["x", "y", "w", "h"] as const).every((k) => Math.abs(rect[k] - crop[k]) < 0.0001) && !result.circle === !crop.circle;
    const now = imageDialog(view.state);
    if (same || !now) return onClose();
    const { file } = readCrop(now.node.attrs.src);
    const { caption, width } = readAlt(now.node.attrs.alt ?? "");
    // A set width keeps the image's scale: a smaller part is shown smaller.
    const alt = writeAlt(caption, width && Math.max(1, Math.round((width * rect.w) / crop.w)));
    view.dispatch(
      view.state.tr.setNodeAttribute(now.pos, "src", writeCrop(file, result)).setNodeAttribute(now.pos, "alt", alt),
    );
    onClose();
  };

  // Escape closes the shape menu first; Enter saves.
  const focus = useDialogFocus(() => (menuOpen ? setMenuOpen(false) : onClose()));
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      save();
    } else focus.onKeyDown(event);
  };

  const pct = (n: number) => `${n * 100}%`;
  const place = { left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) };
  const round = shape === "Circle" ? " page-image-crop-circle" : "";
  return (
    <div
      className="page-image-dialog page-image-cropper"
      role="dialog"
      aria-label="Crop image"
      {...focus}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="page-image-crop-panel">
        <div className="page-image-crop-header">
          <div className="page-image-crop-shape">
            <button
              type="button"
              className="page-image-crop-shape-button"
              aria-label={`Shape: ${shape}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="Shape"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <current.Icon size={18} />
              <ChevronDownIcon size={14} />
            </button>
            {menuOpen && (
              <div className="page-image-crop-menu" role="menu">
                {SHAPES.map(({ name, ratio: r, Icon }) => (
                  <button
                    key={name}
                    type="button"
                    role="menuitemradio"
                    aria-checked={shape === name}
                    disabled={r !== null && !aspect}
                    onClick={() => choose(name)}
                  >
                    <Icon />
                    <span>{name}</span>
                    {shape === name && <CheckIcon />}
                  </button>
                ))}
                <hr />
                <button type="button" role="menuitem" onClick={reset}>
                  <ResetIcon />
                  <span>Reset</span>
                </button>
              </div>
            )}
          </div>
          <div className="page-image-crop-title" role="heading" aria-level={2}>
            Crop image
          </div>
          <div className="page-image-crop-buttons">
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="page-image-crop-save" onClick={save}>
              Save
            </button>
          </div>
        </div>
        <div className="page-image-crop-body" onPointerDown={() => setMenuOpen(false)}>
          <div ref={area} className="page-image-crop-area">
            <img
              src={url}
              alt=""
              draggable={false}
              // As large as the window allows, small images too.
              style={aspect ? { width: `min(calc(90vw - 96px), 1200px, calc((100vh - 240px) * ${aspect}))` } : undefined}
              onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || null)}
            />
            {/* Darkens what's cropped off; the frame and its handles sit over it, uncut. */}
            <div className="page-image-crop-shade">
              <div className={`page-image-crop-hole${round}`} style={place} />
            </div>
            <div className={`page-image-crop-box${round}`} style={place} onPointerDown={drag("move")}>
              {(ratio ? CORNERS : HANDLES).map((h) => (
                <span key={h} className={`page-image-crop-handle page-image-crop-${h}`} onPointerDown={drag(h)} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
