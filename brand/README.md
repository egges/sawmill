# Sawmill brand guidelines

Sawmill's brand. This folder holds its logo, colours, fonts and the spinning saw that shows
work in progress.

**Status: applied.** The app, its icons, colours and logo follow this guide;
[In the app](#in-the-app) says where. The name was checked against US trademarks
and existing products; the EU, Benelux and UK registers still need a check by
hand at [TMview](https://www.tmdn.org/tmview/).

![The logo, mark, wordmark and app icon](images/logo-overview.png)

## What is in this folder

| Path | What it is |
|---|---|
| `logo/sawmill-logo-light.svg`, `-dark.svg` | The full logo: mark and wordmark |
| `logo/sawmill-mark-light.svg`, `-dark.svg` | The mark alone: blade and sparkles |
| `logo/sawmill-wordmark-light.svg`, `-dark.svg` | The word alone |
| `logo/sawmill-app-icon.svg` | The mark on an Ink rounded square |
| `logo/png/` | PNG copies with a transparent background, at twice the SVG size |
| `spinner/` | The spinning saw: the SVG, the CSS and a demo page |
| `motion/` | The logo animation: its HyperFrames source and the rendered videos |
| `build.py` | Draws the mark and writes the SVGs above, the app's icon sources, the favicon, the website's logos and `logoShapes.ts` |
| `tokens.css` | Every colour and both fonts as CSS variables |
| `images/` | The pictures in this document; `images/source/` holds the pages they are rendered from |

The SVG files are the originals. "Light" and "dark" name the background a
file is meant for, so `sawmill-logo-dark.svg` is the one to put on a dark
background.

## The idea

A sawmill takes raw material in and sends finished work out, with machinery
doing the heavy part. The logo is a circular saw blade, for the work getting
done, with two sparkles at its hub, for the agents doing it.

## Logo

### The parts

- **The mark** is an amber saw blade with ten teeth that all lean
  clockwise and a ring. Inside the ring, a large four-pointed sparkle sits at
  the hub and a small one at its top right, so the mark is round and
  centred, which suits an app icon.
- **The wordmark** is "sawmill" in lower case, set in Fraunces SemiBold with
  its upright letters and converted to outlines, so the logo files do not need the font installed.
- **The logo** is the two together. The middle of the lower-case letters
  lines up with the centre of the blade.

### Which one to use

| Situation | Use |
|---|---|
| Anywhere there is room | The full logo |
| Small or square spaces: a sidebar header, an avatar, a favicon | The mark |
| Next to a mark that is already shown | The wordmark |
| Where the platform wants an icon shape: the Dock, the taskbar, an installer | The app icon |

The app icon is the only place the mark sits in a box.

### On light and dark backgrounds

- **Light:** the blade is Amber; the ring, sparkles and wordmark are Ink.
- **Dark:** the blade is Amber; the ring and sparkles are cut out, so the
  background shows through; the wordmark is Paper.

The ring is what makes the blade read as a saw and not as a sun. Do not
remove it from the logo.

### Clear space and smallest sizes

![Clear space and smallest sizes](images/logo-spacing.png)

- Keep a quarter of the logo's height free on every side.
- The full logo is at least 24px high and the mark at least 20px.
- Below 20px, use the spinner's drawing, `spinner/saw-spinner.svg`, standing
  still. Its ring is thicker, so it does not fade away at that size.

### Do not

- Recolour the blade, or place it on amber or on a busy photograph.
- Put the mark in a box, circle or badge, except for the app icon.
- Set the word in another font, in capitals or with a capital S. In running
  text the name is written "Sawmill".
- Stretch, tilt, outline or add a shadow to any part.
- Move the sparkles out of the ring, or use them without the blade.
- Rotate the logo. Only the progress indicator turns.

## Colour

![The palette, with a sample of the app in light and dark](images/palette.png)

### Core colours

| Name | Hex | Use |
|---|---|---|
| Ink | `#14213D` | Text, primary buttons, the app icon's background |
| Amber | `#FCA311` | The blade, highlights, agent activity |
| Paper | `#F7F7F2` | App background and sidebar |
| White | `#FFFFFF` | Cards, pages, inputs |

### Neutrals

| Name | Hex | Use |
|---|---|---|
| Ink 900 | `#0C1426` | Dark mode background |
| Ink 700 | `#25324F` | Body text, dark surfaces |
| Ink 600 | `#3B4865` | Secondary text |
| Slate 500 | `#5F6B85` | Muted text, captions |
| Slate 400 | `#8F98AD` | Icons, placeholders. Too faint for text. |
| Slate 300 | `#C3C8D4` | Strong borders |
| Mist 200 | `#E4E4DD` | Borders, dividers |
| Mist 100 | `#EEEEE7` | Hover |

The dark neutrals are tinted towards Ink and the light ones towards Paper, so
text is cool and surfaces are warm.

### Amber scale

| Name | Hex | Use |
|---|---|---|
| Amber 700 | `#9A5600` | Amber as text or a link on a light background |
| Amber 600 | `#D98200` | Pressed accent |
| Amber 500 | `#FCA311` | The brand amber |
| Amber 200 | `#FFDD9E` | Selection, focus ring |
| Amber 100 | `#FFF2D9` | Soft highlight background |

### Status colours

| Name | On light | Soft background | On dark | Soft background |
|---|---|---|---|---|
| Success | `#1B6B43` | `#E0F2E7` | `#5FD39A` | `#16352B` |
| Danger | `#B42F25` | `#FBE6E3` | `#FF8A7A` | `#3A1E1F` |
| Info | `#255F9C` | `#E3EDF8` | `#7FB4F0` | `#17294A` |

A warning uses Amber 700 on Amber 100.

### Page colours

The colours people give text in a page (as in Notion), and nothing else.
They're the only hues beyond the palette above: the app's own controls
never use brown, orange, purple or pink. Green, blue and red text reuse the
status colours; gray is a plain neutral and yellow a true yellow (Slate and
Amber read as blue and orange next to the others). Every text colour reads
at 4.5 to 1 or better on the page and on every background (text can have
both), and the page's text on every background. The backgrounds share one
lightness and saturation so only the hue tells them apart (brown is paler
and greyer than orange, gray has no hue), which keeps every pair visibly
different.

| Name | Text on light | Background on light | Text on dark | Background on dark |
|---|---|---|---|---|
| Gray | `#60656E` | `#E6E8EA` | `#A9AEB8` | `#323335` |
| Brown | `#8D5C41` | `#FAEBE2` | `#D8A385` | `#3C2518` |
| Orange | `#A74D02` | `#FFE2CA` | `#FF933B` | `#4C2904` |
| Yellow | `#7C6301` | `#F2E9BF` | `#D2AA01` | `#3C3200` |
| Green | `#1B6B43` | `#CCF3D8` | `#5FD39A` | `#0C3D22` |
| Blue | `#255F9C` | `#D5EBFE` | `#7FB4F0` | `#0C3654` |
| Purple | `#6B4FA0` | `#EAE3FE` | `#B9A0EE` | `#372A52` |
| Pink | `#A33D7A` | `#FEDDF0` | `#F29AC8` | `#4A233D` |
| Red | `#B42F25` | `#FFE0DC` | `#FF8A7A` | `#51231F` |

### Dark mode

| Role | Hex |
|---|---|
| Background | `#0C1426` |
| Sidebar | `#14213D` |
| Raised surface, hover | `#1D2B4A` |
| Selected | `#2A3350` |
| Border | `#2E3B5A` |
| Text | `#F1F1EA` |
| Muted text | `#9AA3B8` |

### Rules

- **Amber is an accent, not a text colour.** On Paper its contrast is 1.9 to
  1, far too faint to read. For amber-coloured text or links on a light
  background, use Amber 700.
- **Primary buttons** are Ink with white text on a light background and
  Amber with Ink text on a dark one.
- **Use amber sparingly:** the selected item, an agent at work, the focus
  ring. Spread everywhere, it starts to look like a warning.
- **Text on Amber is always Ink,** never white.

### Contrast

Body text needs a contrast of at least 4.5 to 1. These pairs were measured:

| Text | Background | Contrast |
|---|---|---|
| Ink | Paper | 14.9 |
| Ink | White | 16.0 |
| Ink | Amber | 7.9 |
| Ink 600 | Paper | 8.5 |
| Slate 500 | Paper | 5.0 |
| Slate 500 | White | 5.4 |
| Amber 700 | Paper | 5.3 |
| Amber 700 | Amber 100 | 5.1 |
| Success | Success soft | 5.6 |
| Danger | Danger soft | 5.2 |
| Info | Info soft | 5.6 |
| Dark text `#F1F1EA` | Dark background | 16.2 |
| Dark text `#F1F1EA` | Raised surface | 12.4 |
| Dark muted `#9AA3B8` | Dark background | 7.3 |
| Dark muted `#9AA3B8` | Raised surface | 5.6 |
| Amber | Dark background | 9.1 |

## Typography

![Fraunces for the wordmark, Inter for the app](images/typography.png)

| Font | Where |
|---|---|
| **Fraunces** SemiBold | The wordmark, and large headlines on a website or in a presentation |
| **Inter** | Everything in the app |

- **Fraunces** in the wordmark is weight 600 at optical size 72, with
  tracking of −2.5% and the upright letters (`WONK` 0: at large sizes
  Fraunces otherwise leans its h, m and n, which looks crooked). Use the
  same settings for headlines. It is never used for
  body text or inside the app.
- **Inter** already ships with the app. Titles are weight 700, headings 600,
  buttons and labels 500 and body text 400. No weights in between.
- The fonts a person can choose for their own pages (serif, rounded,
  monospace) are a setting in the app, not part of the brand, and stay as
  they are.

Both fonts are free to use and to ship with the app under the SIL Open Font
License.

## Logo animation

The blade rolls in from the left, turning once as it travels its own
circumference, and the word is cut into view behind it as it comes to rest.
Use it to open or close a video, a presentation or a launch post. Four seconds
in all; the logo holds still from 2 seconds.

| File | What it is |
|---|---|
| `motion/sawmill-logo-reveal-light.mp4` | On Paper |
| `motion/sawmill-logo-reveal-dark.mp4` | On Ink 900 |
| `motion/index.html` | The source: a [HyperFrames](https://hyperframes.heygen.com) composition |
| `motion/themes.json` | The background and logo files for each version |

`build.py` copies the logo files into `motion/assets/`. To render again, from
`brand/motion`, once for each entry in `themes.json`:

```sh
npx hyperframes render --variables '<one entry of themes.json>' -o sawmill-logo-reveal-light.mp4
```

## The spinning saw

The blade turns to show that something is in progress. It replaces a generic
spinner and makes waiting look like work getting done.

![The spinning saw at each size](images/spinner.png)

Open `spinner/demo.html` in a browser to see it move.

- **One drawing.** `saw-spinner.svg` is the mark with a thicker ring, at
  every size. As in the logo, the ring and sparkles are Ink on a light
  background and cut out of the blade on a dark one (`spinner.css`).
- **The whole mark turns.** Clockwise, the way the teeth lean, at a steady
  3 seconds per turn: calm, like work going on in the background.
- **Colour.** Amber by default. Inside a button or muted text the blade
  takes the colour of the text, with the ring and sparkles cut out.
- **Less motion.** For people who have asked their system for reduced
  motion, it turns once in 8 seconds.

The small sparkle is what makes the turning visible: it circles the big one,
which spins in place at the hub. A plain toothed circle looks almost still
when it rotates, so keep the small sparkle off the centre.

## In the app

| What | Where |
|---|---|
| App icon | `assets/icon.svg`: `logo/sawmill-app-icon.svg` scaled into macOS's icon grid (an 824/1024 body with a clear margin, as the Dock expects), rendered to `apps/desktop/src-tauri/icons` |
| Development build's icon | `assets/icon-dev.svg`: the same icon on Paper instead of Ink, rendered to `src-tauri/icons-dev`, so the two apps are easy to tell apart in the Dock |
| Favicon | `apps/desktop/public/favicon.svg`: the light mark |
| Empty-state drawing | `PagesArt` in `Graphics.tsx` |
| Mark and logo | `Logo` and `Wordmark` in `apps/desktop/src/Graphics.tsx`, drawn from the shapes in `src/logoShapes.ts`. Both draw the light and the dark version and `app.css` shows the one for the theme |
| Spinning saw | `SawSpinner` in `Graphics.tsx`: the spinner's drawing, turned by `app.css` |
| Colours | The variables at the top of `apps/desktop/src/styles/base.css` |
| Fonts | Inter, which the app already ships. The wordmark is outlined, so Fraunces is not shipped |

To change the mark, change the measures at the top of `build.py` and run
`python3 brand/build.py` from the repository root. It writes every SVG that
shows the mark and `logoShapes.ts`. Then render the PNGs again: the files in
`logo/png` at twice their size with a transparent background, and the
pictures in `images/` at twice their size from the pages in `images/source/`
(`spinner.png` is `spinner/demo.html` with its animation stopped). Chromium
from `playwright-core` does both. Render the logo animation again too
([Logo animation](#logo-animation)). The wordmark is outlined from Fraunces
with fontTools and HarfBuzz; change it only together with `WORD_WIDTH` in
`build.py`. To render the icons, from `apps/desktop`:

```sh
npx tauri icon ../../assets/icon.svg -o /tmp/icons      # or icon-dev.svg
cp /tmp/icons/{32x32,128x128,128x128@2x,icon}.png /tmp/icons/icon.{icns,ico} src-tauri/icons/   # or icons-dev/
```

### Colours in the app

| App variable | Light | Dark |
|---|---|---|
| `--bg` | White `#FFFFFF` | `#0C1426` |
| `--sidebar-bg` | Paper `#F7F7F2` | `#14213D` |
| `--text` | Ink `#14213D` | `#F1F1EA` |
| `--muted` | Slate 500 `#5F6B85` | `#9AA3B8` |
| `--border` | Mist 200 `#E4E4DD` | `#2E3B5A` |
| `--hover` | Mist 100 `#EEEEE7` | `#1D2B4A` |
| `--surface` | White `#FFFFFF` | `#1D2B4A` |
| `--surface-hover` | Mist 100 `#EEEEE7` | Ink 700 `#25324F` |
| `--selected` | Amber 100 `#FFF2D9` | `#2A3350` |
| `--accent` | Ink `#14213D` | Amber `#FCA311` |
| `--accent-text` | White `#FFFFFF` | Ink `#14213D` |
| `--accent-soft` | Amber 100 `#FFF2D9` | `#2A3350` |
| `--link` | Info `#255F9C` | Amber `#FCA311` |
| `--brand` | Amber `#FCA311` | Amber `#FCA311` |
| `--ok`, `--green` | Success `#1B6B43` | `#5FD39A` |
| `--danger`, `--error` | Danger `#B42F25` | `#FF8A7A` |
| `--blue` | Info `#255F9C` | `#7FB4F0` |
| `--warm`, `--warn` | Amber 700 `#9A5600` | Amber `#FCA311` |

- **Links** have their own variable, `--link`, because Ink links would look
  like the text around them. Pages' links follow it too.
- **No accent setting.** The app used to let a person pick an accent colour
  (violet by default). It is gone: the app is always Ink and Amber.
- **Shadows** are Ink on a light background and black on a dark one. There
  is one for each height a thing floats at (`--shadow-control`, `-soft`,
  `-menu`, `-lifted`, `-dialog`), and `--scrim` dims the window behind a
  dialog.
- **What floats over the page** (menus, dialogs, the floating chat, the
  editor's menus and toolbar, a dragged copy) is on the raised surface,
  `--surface`: White on light, a step lighter than the page on dark, where
  a shadow barely shows. One rule in styles/base.css gives these their
  `--bg` and `--hover`, so a button or row inside one follows; a new kind of
  floating thing goes in its list.
- **Everything else follows the palette too:** conflicts use the warning
  colours (Amber 700 on Amber 100), database option colours, workspace
  avatars, the developer log and code highlighting in pages all draw from
  the status colours and neutrals above, so no purple or off-brand hue is
  left in the app's own look. Only text people colour in a page uses the
  page colours (`--page-color-*` in the editor's style.css). The empty-state drawing (`PagesArt`) shows the idea of the brand: a
  rough page goes into the blade and a finished page comes out.

### Sizes in the app

| What | Value |
|---|---|
| Title of a screen (`h1`) | 28px, weight 700 |
| Large heading: a settings section, an empty window, a database's name | 18px, weight 600 |
| Heading in a dialog, card or panel (`h2`) | 15px, weight 600 |
| Small heading (`h3`) | 13px, weight 600 |
| Label over a group ("THIS DEVICE") | 12px, weight 600, capitals, muted |
| Text | 14px; 13px and 12px for smaller parts, 11px for the smallest |
| Corners | 4px inside text (code, a pill), 6px for rows and small controls, 8px for buttons, inputs and menus, 10px for panels, 12px for dialogs and cards |
| Motion | 120ms for a control changing state and a menu appearing (`--pop`), 160ms for a window over the page rising into place: a dialog, the floating chat (`--rise`), 220ms for a panel sliding in or out: the sidebar, the chat beside the page, the side peek (`--slide`). All on the same curve, quick off the mark and then settling |
| Icons | 14px beside a label (rows, menus), 13px beside smaller text, 15px in an icon button, 16px in the title bar, settings and the editor's own buttons, 12px in the smallest controls, 18px or 20px in an icon badge |

- `h1` to `h4` get their weight and `h2` and `h3` their size from
  styles/base.css, so a new heading is right without a rule of its own. A
  page's own headings are the editor's and follow the page's text size.
- Every panel that shows and hides slides, the same way: quick off the
  mark, then settling (`--slide`). The larger the thing that moves, the
  longer it takes, and nothing takes longer than a panel. For people who
  asked their system for less motion, panels appear at once.
- An X is drawn smaller than other icons, so a close button's is one step
  larger than the icons beside it.
- **Shortcut hints:** a key in running text or beside a label is a boxed
  `kbd`. At the end of a row in the editor's menus it is plain muted text in
  the code font, as it is also what you would type ("##").
