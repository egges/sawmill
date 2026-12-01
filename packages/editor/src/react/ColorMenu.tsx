import { COLORS, type ColorKind, type TextColor } from "../colors.ts";

/** A menu's rows: no colour, then the colours of its kind. */
export const colorChoices = (kind: ColorKind): { color: TextColor | null; label: string }[] => [
  { color: null, label: "Default" },
  ...COLORS.map(({ name, label }) => ({ color: kind === "text" ? name : (`${name}_bg` as const), label })),
];

// Rows must not take focus from the editor, or the selection disappears.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

/** The text colours or the backgrounds to pick from, for the selected text or a whole block (colors.ts). */
export function ColorMenu({ menuRef, className, kind, current, active, onPick, onHover }: {
  menuRef?: React.Ref<HTMLDivElement>;
  className: string;
  kind: ColorKind;
  /** The colour of this kind the text has now. */
  current: TextColor | null;
  /** The row chosen with the keyboard, if any. */
  active?: number;
  onPick: (color: TextColor | null) => void;
  onHover?: (index: number) => void;
}) {
  return (
    <div
      ref={menuRef}
      className={`page-menu page-color-menu ${className}`}
      role="menu"
      aria-label={kind === "text" ? "Text colour" : "Background"}
    >
      {colorChoices(kind).map(({ color, label }, i) => (
        <button
          key={color ?? "default"}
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
      ))}
    </div>
  );
}
