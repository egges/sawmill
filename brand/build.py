"""Draws Sawmill's mark and writes every file that shows it.

The mark is a ten-tooth saw blade with a ring, a large sparkle at its hub and
a small one beside it. Its measures are the constants below; change them and
run this again (from the repository root):

    python3 brand/build.py

It writes the logo, mark and app-icon SVGs in brand/logo (and copies for the
logo animation in brand/motion/assets), the spinner and
its demo page in brand/spinner, the app's icon sources in assets/, the
favicon, the website's logos and favicon (website/public), and the shapes
the app draws from (apps/desktop/src/logoShapes.ts). The PNGs are rendered
from these afterwards (README, "In the app").
"""

import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

INK, AMBER, PAPER = "#14213D", "#FCA311", "#F7F7F2"

# The mark, in a 400 × 400 box.
SIZE = 400
C = SIZE / 2
TIP = 198  # the radius at the teeth's tips
TEETH = 10
RING = 0.6 * TIP  # the ring's radius
RING_WIDTH = 12
BIG = (0, 0, 66)  # sparkles: x and y from the centre, and radius
SMALL = (50, -50, 21)
SPARKLE_CURVE = 0.11  # how far the sparkles' sides curve in
SPINNER_RING_WIDTH = 16  # thicker, so the ring holds up at 16px

# One tooth, as (radius / tip radius, angle / tooth pitch) for the two cubic
# curves from one tip to the next: the cutting edge, the gullet, the back.
TOOTH = [
    (0.8897, -0.1404), (0.7902, -0.0704), (0.7897, 0.1198),
    (0.8804, 0.2994), (0.9902, 0.6195), (1.0, 1.0),
]
DEPTH = 0.8  # the gullets' depth, as a share of the profile's above
HOOK = 0.8  # how far the tip leans, as a share of the profile's above

# The full logo: the mark at 372px high, then the word. The middle of the
# lower-case letters lines up with the centre of the blade.
LOGO_HEIGHT = 372
WORD_X = 442
WORD_BASELINE = LOGO_HEIGHT / 2 + 73.2
WORD_WIDTH = 1043


def point(r, a):
    return f"{C + r * math.sin(a):.1f},{C - r * math.cos(a):.1f}"


def blade():
    tooth = [(1 - (1 - r) * DEPTH, g) for r, g in TOOTH]
    tooth[0] = (tooth[0][0], tooth[0][1] * HOOK)
    pitch = 2 * math.pi / TEETH
    d = "M" + point(TIP, 0)
    for i in range(TEETH):
        p = [point(TIP * f, (i + g) * pitch) for f, g in tooth]
        d += f" C{p[0]} {p[1]} {p[2]} C{p[3]} {p[4]} {p[5]}"
    return d + "Z"


def sparkle(x, y, r):
    """A four-pointed star whose sides curve in."""
    x, y, k = C + x, C + y, SPARKLE_CURVE * r
    return (
        f"M{x:.1f},{y - r:.1f} Q{x + k:.1f},{y - k:.1f} {x + r:.1f},{y:.1f} "
        f"Q{x + k:.1f},{y + k:.1f} {x:.1f},{y + r:.1f} "
        f"Q{x - k:.1f},{y + k:.1f} {x - r:.1f},{y:.1f} "
        f"Q{x - k:.1f},{y - k:.1f} {x:.1f},{y - r:.1f}Z"
    )


BLADE = blade()
SPARKLES = [sparkle(*BIG), sparkle(*SMALL)]


def details(color, ring_width=RING_WIDTH):
    """The ring and the sparkles, in `color`."""
    return (
        f'<circle cx="{C:g}" cy="{C:g}" r="{RING:.1f}" fill="none" stroke="{color}" stroke-width="{ring_width}"/>\n'
        + "".join(f'  <path d="{d}" fill="{color}"/>\n' for d in SPARKLES)
    )


def on_light():
    return f'<path d="{BLADE}" fill="{AMBER}"/>\n  {details(INK)}'


def on_dark(id, ring_width=RING_WIDTH, fill=AMBER):
    """The blade with the ring and sparkles cut out, so the background shows through."""
    return (
        f'<mask id="{id}" maskUnits="userSpaceOnUse" x="0" y="0" width="{SIZE}" height="{SIZE}">\n'
        f'    <rect width="{SIZE}" height="{SIZE}" fill="#fff"/>\n    {details("#000", ring_width)}'
        f'  </mask>\n  <path d="{BLADE}" fill="{fill}" mask="url(#{id})"/>\n'
    )


def svg(width, height, label, comment, body):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="{label}">\n'
        f"  <title>{label}</title>\n  <!-- {comment} -->\n  {body.rstrip()}\n</svg>\n"
    )


def spinner_body(id):
    """The spinner: the blade in currentColor with the ring and sparkles cut
    out, and drawn again in Ink on top for light backgrounds. On a dark one,
    or in the text's colour, CSS hides them (`.saw-spinner-details`)."""
    return (
        on_dark(id, SPINNER_RING_WIDTH, "currentColor")
        + f'  <g class="saw-spinner-details">\n  {details(INK, SPINNER_RING_WIDTH)}  </g>\n'
    )


def icon(background, macos_grid):
    """The mark on a rounded square, 512 × 512."""
    body = f'<rect width="{SIZE}" height="{SIZE}" rx="{SIZE * 116 / 512:.1f}" fill="{background}"/>\n  '
    body += f'<g transform="translate({C:g} {C:g}) scale(0.88) translate({-C:g} {-C:g})">\n  {on_light()}</g>'
    # The square fills 512 × 512, or Apple's grid: an 824/1024 body with a margin.
    scale, offset = (412 / SIZE, 50) if macos_grid else (512 / SIZE, 0)
    return f'<g transform="translate({offset} {offset}) scale({scale:.4f})">\n  {body}\n  </g>'


def logo(dark):
    word = (ROOT / "brand/logo/sawmill-wordmark-light.svg").read_text()
    word = re.search(r' d="([^"]+)"', word).group(1)
    mark = on_dark("cut") if dark else on_light()
    width = WORD_X + WORD_WIDTH
    return svg(
        width, LOGO_HEIGHT, "Sawmill",
        f"Mark and wordmark for {'dark' if dark else 'light'} backgrounds. The wordmark is outlined Fraunces SemiBold; the middle of its lower-case letters is level with the blade's centre.",
        f'<g transform="scale({LOGO_HEIGHT / SIZE})">\n  {mark}</g>\n'
        f'  <path transform="translate({WORD_X},{WORD_BASELINE:.1f})" d="{word}" fill="{PAPER if dark else INK}"/>',
    ), word


DEMO = """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sawmill: the spinning saw</title>
<!-- Written by brand/build.py. -->
<link rel="stylesheet" href="spinner.css">
<style>
  body { margin: 0; padding: 24px; background: #e9e9e2; color: #14213D; font: 14px/1.4 "Inter Variable", Inter, system-ui, sans-serif; }
  main { max-width: 760px; margin: 0 auto; display: grid; gap: 16px; }
  .panel { --muted: #5f6b85; --border: #e4e4dd; --card: #ffffff; --button: #14213D; --button-text: #ffffff;
           background: #F7F7F2; color: #14213D; border: 1px solid var(--border); border-radius: 14px; padding: 18px; }
  .panel.dark { --muted: #9aa3b8; --border: #2e3b5a; --card: #14213d; --button: #FCA311; --button-text: #14213D;
                background: #0c1426; color: #f1f1ea; }
  h2 { margin: 0 0 14px; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  .sizes { display: flex; align-items: flex-end; gap: 22px; flex-wrap: wrap; margin-bottom: 18px; }
  .size { display: flex; flex-direction: column; align-items: center; gap: 8px; font-size: 11px; color: var(--muted); }
  .examples { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .row { display: flex; align-items: center; gap: 10px; background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 9px 14px; }
  .row small { display: block; color: var(--muted); font-size: 12px; }
  .button { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; background: var(--button); color: var(--button-text); border-radius: 9px; padding: 9px 14px; }
  .inline { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; color: var(--muted); }
</style>

<!-- The spinner, defined once and reused below. -->
<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <symbol id="saw" viewBox="0 0 400 400">
  SAW
  </symbol>
</svg>

<main>
PANELS
</main>
</html>
"""


def demo():
    def spinner(size, extra=""):
        return f'<svg class="saw-spinner{extra}" width="{size}" height="{size}" viewBox="0 0 400 400" aria-label="Working"><use href="#saw"/></svg>'

    def panel(dark):
        sizes = "".join(f'<div class="size">{spinner(n)}<span>{n}px</span></div>' for n in (16, 20, 24, 32, 48, 72))
        return (
            f'<section class="panel{" dark" if dark else ""}"{" data-theme=\"dark\"" if dark else ""}>\n  <h2>{"Dark" if dark else "Light"} background</h2>\n'
            f'  <div class="sizes">{sizes}</div>\n  <div class="examples">\n'
            f'    <div class="row">{spinner(20)}<div><b>Agent is drafting the email</b><small>Step 2 of 4</small></div></div>\n'
            f'    <span class="button">{spinner(16, " saw-spinner--inherit")}Saving…</span>\n'
            f'    <span class="inline">{spinner(16, " saw-spinner--inherit")} Syncing 3 notes</span>\n  </div>\n</section>'
        )

    return DEMO.replace("SAW", spinner_body("saw-cut").rstrip()).replace(
        "PANELS", panel(False) + "\n" + panel(True)
    )


def write(path, text):
    (ROOT / path).write_text(text)
    print("wrote", path)


def main():
    light_mark = svg(SIZE, SIZE, "Sawmill", "The mark for light backgrounds: amber blade, Ink ring and sparkles.", on_light())
    write("brand/logo/sawmill-mark-light.svg", light_mark)
    write("brand/logo/sawmill-mark-dark.svg", svg(SIZE, SIZE, "Sawmill", "The mark for dark backgrounds: the ring and sparkles are cut out of the blade.", on_dark("cut")))
    light_logo, word = logo(False)
    dark_logo = logo(True)[0]
    write("brand/logo/sawmill-logo-light.svg", light_logo)
    write("brand/logo/sawmill-logo-dark.svg", dark_logo)
    write("website/public/images/logo-light.svg", light_logo)
    write("website/public/images/logo-dark.svg", dark_logo)
    write("brand/logo/sawmill-app-icon.svg", svg(512, 512, "Sawmill", "App icon: the mark on an Ink rounded square. Use only where the platform needs an icon shape.", icon(INK, False)))
    write("assets/icon.svg", svg(512, 512, "Sawmill", "The app icon (brand/logo/sawmill-app-icon.svg) in macOS's icon grid, an 824/1024 body, so it is as big as other apps' icons in the Dock.", icon(INK, True)))
    write("assets/icon-dev.svg", svg(512, 512, "Sawmill Dev", "Sawmill Dev: the app icon on Paper instead of Ink, so development builds (apps/desktop/src-tauri/icons-dev) are easy to tell apart.", icon(PAPER, True)))
    favicon = light_mark.replace("The mark for light backgrounds", "The favicon: brand/logo/sawmill-mark-light.svg")
    write("apps/desktop/public/favicon.svg", favicon)
    write("website/public/favicon.svg", favicon)
    write("brand/spinner/saw-spinner.svg", svg(SIZE, SIZE, "Working", "The spinning saw: the mark in currentColor with a thicker ring and Ink ring and sparkles; on dark backgrounds spinner.css hides those, so they are cut out. Turn it clockwise.", spinner_body("cut")))
    write("brand/spinner/demo.html", demo())
    for name in ("mark-light", "mark-dark", "wordmark-light", "wordmark-dark"):
        write(f"brand/motion/assets/sawmill-{name}.svg", (ROOT / f"brand/logo/sawmill-{name}.svg").read_text())
    write("apps/desktop/src/logoShapes.ts", f"""// The Sawmill mark's shapes, in a {SIZE} × {SIZE} box. Written by brand/build.py:
// change that and run it again rather than editing this file.

/** The amber saw blade. */
export const BLADE =
  "{BLADE}";

/** The large sparkle at the hub and the small one beside it. */
export const SPARKLES = [
{"".join(f'  "{d}",\n' for d in SPARKLES)}];

/** The ring around the hub; the spinner draws it thicker so it holds up at 16px. */
export const RING = {{ c: {C:g}, r: {RING:.1f}, width: {RING_WIDTH}, spinnerWidth: {SPINNER_RING_WIDTH} }};

/** "sawmill" in Fraunces SemiBold, outlined, from brand/logo/sawmill-wordmark-light.svg. */
export const WORDMARK =
  "{word}";

/** The full logo's box, where the word starts and its baseline; the mark fills the left {LOGO_HEIGHT} × {LOGO_HEIGHT}. */
export const LOGO = {{
  width: {WORD_X + WORD_WIDTH},
  height: {LOGO_HEIGHT},
  wordX: {WORD_X},
  wordBaseline: {WORD_BASELINE:.1f},
}};
""")


if __name__ == "__main__":
    main()
