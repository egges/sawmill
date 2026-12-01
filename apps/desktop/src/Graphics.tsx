// Sawmill's mark, and the small drawings and badges that make the app feel
// friendly. Colours come from styles/graphics.css (the `.art-*` classes), so they follow
// light and dark mode.
import { useId } from "react";
import { WorkspaceIcon } from "./IconPicker.tsx";
import { BLADE, LOGO, RING, SPARKLES, WORDMARK } from "./logoShapes.ts";

/** The ring and the sparkles, in `color`. */
function Details({
  color,
  ringWidth = RING.width,
  sparkleClass,
}: {
  color: string;
  ringWidth?: number;
  sparkleClass?: string;
}) {
  return (
    <>
      <circle
        cx={RING.c}
        cy={RING.c}
        r={RING.r}
        fill="none"
        stroke={color}
        strokeWidth={ringWidth}
      />
      {SPARKLES.map((d) => (
        <path key={d} d={d} fill={color} className={sparkleClass} />
      ))}
    </>
  );
}

/** The blade with the ring and sparkles cut out, so what is behind shows through. */
function CutBlade({
  fill,
  ringWidth,
  sparkleClass,
}: {
  fill: string;
  ringWidth?: number;
  sparkleClass?: string;
}) {
  const cut = useId();
  return (
    <>
      <mask
        id={cut}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="400"
        height="400"
      >
        <rect width="400" height="400" fill="#fff" />
        <Details
          color="#000"
          ringWidth={ringWidth}
          sparkleClass={sparkleClass}
        />
      </mask>
      <path d={BLADE} fill={fill} mask={`url(#${cut})`} />
    </>
  );
}

/**
 * The mark's shapes, in the 400 × 400 box of brand/logo. Both versions are
 * drawn and styles/welcome.css shows the one for the theme: on light, the ring and
 * sparkles are Ink; on dark, they are cut out of the blade.
 */
function Mark({ sparkleClass }: { sparkleClass?: string }) {
  return (
    <>
      <g className="logo-on-light">
        <path d={BLADE} fill="#fca311" />
        <Details color="#14213d" sparkleClass={sparkleClass} />
      </g>
      <g className="logo-on-dark">
        <CutBlade fill="#fca311" sparkleClass={sparkleClass} />
      </g>
    </>
  );
}

/** The full logo, mark and "sawmill", for the welcome screen. */
export function Wordmark({ height = 32 }: { height?: number }) {
  return (
    <svg
      className="wordmark"
      height={height}
      viewBox={`0 0 ${LOGO.width} ${LOGO.height}`}
      role="img"
      aria-label="Sawmill"
    >
      <svg width={LOGO.height} height={LOGO.height} viewBox="0 0 400 400">
        <Mark />
      </svg>
      <path
        className="wordmark-text"
        transform={`translate(${LOGO.wordX},${LOGO.wordBaseline})`}
        d={WORDMARK}
      />
    </svg>
  );
}

/**
 * The spinning saw: Sawmill's sign that something is in progress
 * (brand/README.md). The mark with a thicker ring, in amber, or the text's
 * colour with `inherit`. The ring and sparkles are Ink on light and cut out
 * on dark (styles/graphics.css), which also turns it, slower for people who asked for
 * less motion.
 */
export function SawSpinner({
  size = 16,
  inherit = false,
}: {
  size?: number;
  inherit?: boolean;
}) {
  return (
    <svg
      className={"saw-spinner" + (inherit ? " saw-spinner-inherit" : "")}
      width={size}
      height={size}
      viewBox="0 0 400 400"
      aria-hidden
    >
      <CutBlade fill="currentColor" ringWidth={RING.spinnerWidth} />
      <g className="saw-spinner-details">
        <Details color="#14213d" ringWidth={RING.spinnerWidth} />
      </g>
    </svg>
  );
}

/**
 * For empty states: what a sawmill does. A rough page goes into the blade
 * and a finished one, checked off, comes out. The sparkles twinkle.
 */
export function PagesArt({ size = 168 }: { size?: number }) {
  return (
    <svg
      className="art"
      width={size}
      height={(size * 120) / 168}
      viewBox="0 0 168 120"
      aria-hidden
    >
      <ellipse className="art-blob" cx="84" cy="64" rx="74" ry="48" />
      <path className="art-link" d="M40 96 H128" />
      <g transform="rotate(-9 32 70)">
        <rect
          className="art-page art-page-rough"
          x="12"
          y="46"
          width="38"
          height="48"
          rx="6"
        />
        <path className="art-line" d="M20 59 H42 M20 67 H38 M20 75 H42" />
      </g>
      <svg x="50" y="24" width="68" height="68" viewBox="0 0 400 400">
        <Mark sparkleClass="art-spark" />
      </svg>
      <g transform="rotate(6 136 70)">
        <rect
          className="art-page art-page-done"
          x="116"
          y="46"
          width="38"
          height="48"
          rx="6"
        />
        <path className="art-line" d="M124 59 H146 M124 67 H142" />
        <circle className="art-check" cx="144" cy="84" r="6.5" />
        <path className="art-check-mark" d="M141 84 l2 2 l3.8 -4.2" />
      </g>
    </svg>
  );
}

/** How many soft colours workspace avatars choose from (styles/window.css, `.workspace-avatar.tone-*`). */
const AVATAR_TONES = 5;

/** One of the avatar colours for `name`, the same on every device. */
function toneOf(name: string): number {
  let hash = 0;
  for (const ch of name.trim().toLowerCase())
    hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return hash % AVATAR_TONES;
}

/**
 * The workspace's icon, when it has one (`icon`, with `workspace` its
 * folder); otherwise the first letter of its name on a soft colour of its own.
 */
export function WorkspaceAvatar({
  name,
  icon,
  workspace,
  size = 20,
}: {
  name: string;
  icon?: string | null;
  workspace?: string;
  size?: number;
}) {
  if (icon && workspace) {
    return (
      <span className="workspace-avatar" aria-hidden style={{ width: size, height: size }}>
        <WorkspaceIcon icon={icon} workspace={workspace} size={size} />
      </span>
    );
  }
  const letter = [...name.trim()][0]?.toUpperCase() ?? "?";
  return (
    <span
      className={`workspace-avatar tone-${toneOf(name)}`}
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.55 }}
    >
      {letter}
    </span>
  );
}
