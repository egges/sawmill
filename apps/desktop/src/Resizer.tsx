import { useRef } from "react";
import type { WidthLimits } from "./sidebarLayout.ts";

interface ResizerProps {
  /** The panel edge it sits on: the sidebar's right one, or the chat's left one. */
  edge: "left" | "right";
  /** What it resizes, for screen readers ("Resize the sidebar"). */
  label: string;
  width: number;
  limits: WidthLimits;
  onResize: (width: number) => void;
}

/**
 * A panel's inner edge: drag to resize, double-click for the default width,
 * or arrow keys. It goes from the width the panel shows, which the window can
 * make narrower than the one asked for.
 */
export function Resizer({ edge, label, width, limits, onResize }: ResizerProps) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  // Moving the pointer right widens a panel whose right edge this is.
  const grow = edge === "right" ? 1 : -1;
  const shown = (handle: HTMLElement) => handle.parentElement?.getBoundingClientRect().width ?? width;
  const stop = (handle: HTMLElement) => {
    drag.current = null;
    handle.classList.remove("dragging");
    document.body.classList.remove("resizing");
  };
  return (
    <div
      className={`resizer resizer-${edge}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width: shown(e.currentTarget) };
        e.currentTarget.classList.add("dragging");
        document.body.classList.add("resizing");
      }}
      onPointerMove={(e) => {
        if (drag.current) onResize(drag.current.width + grow * (e.clientX - drag.current.x));
      }}
      onPointerUp={(e) => {
        stop(e.currentTarget);
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onLostPointerCapture={(e) => stop(e.currentTarget)}
      onDoubleClick={() => onResize(limits.default)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        if (e.key === "ArrowLeft") onResize(shown(e.currentTarget) - grow * step);
        else if (e.key === "ArrowRight") onResize(shown(e.currentTarget) + grow * step);
        else return;
        e.preventDefault();
      }}
    />
  );
}
