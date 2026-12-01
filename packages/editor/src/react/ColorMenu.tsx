import { Fragment } from "react";
import { COLORS, type TextColor } from "../colors.ts";

/** The menu's rows: no colour, then the text colours, then the backgrounds. */
export const COLOR_CHOICES: { color: TextColor | null; label: string }[] = [
  { color: null, label: "Default" },
  ...COLORS.map(({ name, label }) => ({ color: name, label })),
  ...COLORS.map(({ name, label }) => ({ color: `${name}_bg` as const, label: `${label} background` })),
];

// Rows must not take focus from the editor, or the selection disappears.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

/** The colours to pick from, for the selected text or a whole block (colors.ts). */
export function ColorMenu({ menuRef, className, current, active, onPick, onHover }: {
  menuRef?: React.Ref<HTMLDivElement>;
  className: string;
  /** The colour the text has now. */
  current: TextColor | null;
  /** The row chosen with the keyboard, if any. */
  active?: number;
  onPick: (color: TextColor | null) => void;
  onHover?: (index: number) => void;
}) {
  return (
    <div ref={menuRef} className={`page-menu page-color-menu ${className}`} role="menu" aria-label="Colour">
      {COLOR_CHOICES.map(({ color, label }, i) => (
        <Fragment key={color ?? "default"}>
          {i === 1 && <div className="page-menu-heading">Text</div>}
          {i === 1 + COLORS.length && <div className="page-menu-heading">Background</div>}
          <button
            type="button"
            role="menuitemradio"
            aria-checked={color === current}
            className={i === active ? "active" : undefined}
            onMouseDown={keepFocus}
            onMouseEnter={() => onHover?.(i)}
            onClick={() => onPick(color)}
          >
            <span className="page-menu-icon page-color-swatch" color={color ?? undefined}>
              A
            </span>
            <span className="page-menu-label">{label}</span>
            {color === current && <span className="page-block-menu-current">✓</span>}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
