// An image across the window (an image's Expand button), with a toolbar:
// the page's previous and next image, zoom, download and close.
import { useLayoutEffect, useRef, useState } from "react";
import type { EditorView } from "@milkdown/kit/prose/view";
import { type CropRect, cropStyles, saveImage } from "../imageView.ts";
import { type ImageOptions, imagePositions, openImageDialog } from "../images.ts";
import { ArrowLeftIcon, ArrowRightIcon, CollapseIcon, DownloadIcon, MinusIcon, PlusIcon } from "./icons.tsx";
import { useDialogFocus } from "./ImageDialogs.tsx";

/** Zoom steps, as a part of the size that fits the window. */
export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

type Size = { width: number; height: number };

/** The size of `image` scaled to fit inside `space`, whether that makes it larger or smaller. */
export function fitSize(image: Size, space: Size): Size {
  const scale = Math.min(space.width / image.width, space.height / image.height);
  return { width: image.width * scale, height: image.height * scale };
}

export function ImageViewer({ view, pos, url, crop, caption, options, onClose }: {
  view: EditorView;
  /** Where the image is in the page, to find the ones before and after it. */
  pos: number;
  url: string;
  crop: CropRect | null;
  caption: string;
  options: ImageOptions;
  onClose: () => void;
}) {
  const [natural, setNatural] = useState<Size | null>(null);
  const [space, setSpace] = useState<Size | null>(null);
  const [zoom, setZoomNow] = useState(1);
  const stage = useRef<HTMLDivElement>(null);
  // The point in the middle of the view, as a part of the image, kept there when zooming.
  const middle = useRef({ x: 0.5, y: 0.5 });
  const setZoom = (next: number) => {
    const el = stage.current!;
    if (el.scrollWidth && el.scrollHeight) {
      middle.current = {
        x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
        y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
      };
    }
    setZoomNow(next);
  };
  useLayoutEffect(() => {
    const el = stage.current!;
    el.scrollLeft = middle.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = middle.current.y * el.scrollHeight - el.clientHeight / 2;
  }, [zoom]);

  // Dragging a zoomed image moves it.
  const pan = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const el = stage.current!;
    const [x, y, left, top] = [event.clientX, event.clientY, el.scrollLeft, el.scrollTop];
    const move = (e: PointerEvent) => {
      el.scrollLeft = left - (e.clientX - x);
      el.scrollTop = top - (e.clientY - y);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  useLayoutEffect(() => {
    const probe = new Image();
    probe.onload = () => setNatural({ width: probe.naturalWidth, height: probe.naturalHeight });
    probe.src = url;
  }, [url]);

  // The room the image has, kept up to date as the window changes size.
  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () => setSpace({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);

  const images = imagePositions(view.state.doc);
  const index = images.indexOf(pos);
  const go = (step: number) => {
    const next = images[index + step];
    if (next !== undefined) openImageDialog(view, "expand", next);
  };
  const zoomBy = (step: number) => {
    const at = ZOOMS.findIndex((z) => z >= zoom - 0.001);
    setZoom(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, at + step))]);
  };

  const focus = useDialogFocus(onClose);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowLeft: () => go(-1),
      ArrowRight: () => go(1),
      "+": () => zoomBy(1),
      "=": () => zoomBy(1),
      "-": () => zoomBy(-1),
      "0": () => setZoom(1),
    };
    const act = keys[event.key];
    if (act && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      act();
    } else focus.onKeyDown(event);
  };

  // What's shown: the part a crop keeps, at the size that fits, times the zoom.
  const shown = natural && (crop ? { width: natural.width * crop.w, height: natural.height * crop.h } : natural);
  const fit = shown && space && space.width > 0 && space.height > 0 ? fitSize(shown, space) : null;
  const styles = crop && natural ? cropStyles(crop, natural) : null;
  const pannable = !!fit && !!space && (fit.width * zoom > space.width + 1 || fit.height * zoom > space.height + 1);

  return (
    <div className="page-image-dialog page-image-viewer" role="dialog" aria-label="Image" {...focus} onKeyDown={onKeyDown}>
      {/* Clicking around the image closes it. */}
      <div ref={stage} className="page-image-viewer-stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {fit && (
          <div
            className={`page-image-viewer-frame${pannable ? " page-image-viewer-pan" : ""}`}
            style={{ ...styles?.frame, width: fit.width * zoom, height: fit.height * zoom }}
            onPointerDown={pannable ? pan : undefined}
          >
            <img src={url} alt={caption} draggable={false} style={(styles?.img as React.CSSProperties) ?? undefined} />
          </div>
        )}
      </div>
      {caption && <p className="page-image-viewer-caption">{caption}</p>}
      <div className="page-image-viewer-tools">
        {images.length > 1 && (
          <div className="page-image-viewer-group">
            <button type="button" title="Previous image (←)" aria-label="Previous image" disabled={index <= 0} onClick={() => go(-1)}>
              <ArrowLeftIcon size={16} />
            </button>
            <button
              type="button"
              title="Next image (→)"
              aria-label="Next image"
              disabled={index < 0 || index >= images.length - 1}
              onClick={() => go(1)}
            >
              <ArrowRightIcon size={16} />
            </button>
          </div>
        )}
        <div className="page-image-viewer-group">
          <button type="button" title="Zoom out (−)" aria-label="Zoom out" disabled={zoom <= ZOOMS[0]} onClick={() => zoomBy(-1)}>
            <MinusIcon size={16} />
          </button>
          <button type="button" className="page-image-viewer-zoom" title="Fit to window (0)" onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            title="Zoom in (+)"
            aria-label="Zoom in"
            disabled={zoom >= ZOOMS[ZOOMS.length - 1]}
            onClick={() => zoomBy(1)}
          >
            <PlusIcon size={16} />
          </button>
        </div>
        <div className="page-image-viewer-group">
          <button
            type="button"
            title="Download"
            aria-label="Download"
            onClick={() => saveImage(view.state.doc.nodeAt(pos)?.attrs.src ?? url, options)}
          >
            <DownloadIcon size={16} />
          </button>
          <button type="button" title="Close (Esc)" aria-label="Close" onClick={onClose}>
            <CollapseIcon size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
