---
name: website
description: Working on Sawmill's website (sawmill.so, the `website/` folder) — Astro pages, layout, styles, the latest-release function, redirects, Cloudflare Pages. Use for any change in `website/`, together with sawmill-guidelines, and for the website questions before finishing such a change.
---

# The website

`website/` is sawmill.so: an Astro site built into static files that
Cloudflare Pages serves, plus one Pages Function. `website/README.md` has
the layout, the commands and the Cloudflare setup. The repo-wide rules
(worktrees, issues, PRs, housekeeping) are in sawmill-guidelines and still
apply.

## Keep it plain

- **Plain Astro, HTML and CSS.** No React, Tailwind or UI library: the site
  is a few pages, and every dependency is one more thing to update.
  `astro` is the only package. Something that needs JavaScript in the
  browser is a small inline `<script>` in the page that uses it, and the
  page still works without it.
- **Nothing from the app.** The site has its own `package.json` and imports
  nothing from `apps/desktop` or `packages/`, so the two can change and be
  updated apart.
- **Shared parts** (head, header, footer) are in `src/layouts/Base.astro`.
  Content that repeats in a page (the feature cards) is a list at the top of
  that page, mapped over, not copied markup.
- **No third-party requests:** no Google Fonts, analytics or embeds without
  asking first. The font is self-hosted in `public/fonts/`.
  The privacy policy (`src/pages/privacy.astro`) promises this: anything
  that changes what the site or the app sends anywhere changes that page
  and its date too.

## Look

- **Colours come from the brand** (brand/README.md, brand/tokens.css), each
  named in a comment where `src/styles/global.css` sets it, as in the app.
  Same rules: amber is an accent, not text (Amber 700 for amber text on
  light), primary buttons are Ink on light and Amber with Ink text on dark.
- **Light and dark:** the switch in the header sets `data-theme` on
  `<html>` and keeps the choice in `localStorage`; without one (or without
  JavaScript) the system's setting decides. Colours are `light-dark(light,
  dark)` in `:root`, so each is defined once; a picture with a version per
  theme gets both, with the classes `when-light` / `when-dark`. Check every
  change in both, at phone width (390px), at a tablet width (820px) and on
  a desktop width.
- **The logos and favicon** in `public/` are written by `brand/build.py`:
  change that and run it, never the files by hand.
- **Spelling and tone** as in the app and README: plain words, "Sawmill"
  with a capital S in running text, the wordmark only as the logo.

## The latest release

- The download button links straight to GitHub's
  `releases/latest/download/Sawmill_aarch64.dmg`, the latest release's .dmg.
  Never link a versioned file. The short links in `public/_redirects`
  (`/download`, `/install`) are for sharing and the install command: don't
  link them from a page, as `npm run dev` doesn't know them (a 404 there).
- The version and date are filled in when the page is served:
  `functions/_middleware.js` replaces elements with `data-release="version"`
  / `"date"`. Their text in the HTML is what shows when GitHub can't be
  reached: bump it now and then (the release skill could do it).
- The function only runs for the paths in `public/_routes.json`. A new page
  that shows the version must be added there, or it shows the fallback.

## Gotchas

- **Keep `compressHTML: false`** (astro.config.mjs). With it on, Astro
  drops the space between a line break and the inline element after it, so
  `hosted by⏎<a>Cloudflare</a>` renders as "hosted byCloudflare".
- **Pages are built as `privacy.html`** (`build.format: "file"`), which
  Cloudflare serves at `/privacy`; links never end in `/` (except the home
  page). During the build `Astro.url.pathname` ends in `.html`: Base.astro
  strips it for the canonical URL.
- **Files in `public/` are served as they are**, and only `public/` (via
  `dist/`) is: the README and `functions/` source are not on the site.
- **`npm run dev` doesn't run the function or `_redirects`**: the version
  shows its fallback and `/download` is a 404 there. Use `npm run preview`
  (build + `wrangler pages dev`) to try those.
- **The Content-Security-Policy is in `public/_headers`**, not Astro's
  `security.csp`: Astro only hashes the scripts it bundles, so it blocks
  the pages' own inline scripts (the theme switch stays hidden). The policy
  allows only `'self'` plus inline scripts; a new kind of resource (an
  image host, a font) needs a line there, and asks first (see above).
- **Without `404.astro`** Cloudflare Pages would answer unknown paths with
  the home page and status 200. Keep it.
- `functions/` sits in the Pages root directory (`website/`), next to
  `dist/`, not in `public/`. Files and folders in it whose name starts with
  `_` (`_lib/`) aren't routes.

## Before finishing a website change

Next to the housekeeping short pass:

1. `npm run build` in `website/` passes.
2. **Looks right** in light and dark, at phone, tablet and desktop width,
   with no sideways scrolling. Screenshot it with the `playwright-core` in
   `packages/editor` against `npm run preview` (as under "Testing the
   editor" in sawmill-guidelines), and look at the pictures.
3. **Works for everyone:** one `<h1>`, images with `width`/`height` and the
   right `alt` (empty when decorative), links that make sense on their own,
   focus visible, nothing that needs JavaScript to show.
4. **Cheap speed:** no font, script or image loaded on a page that doesn't
   use it; images about the size they're shown.
5. For a change to the layout, head, fonts or images, or before announcing
   the site, run the `site-audit` skill.

The "Website" workflow uploads every PR that changes `website/` to a
preview (its address is in the run's summary): look at it for visible
changes before merging.

A merge to `main` deploys www-dev.sawmill.so (never indexed); sawmill.so
changes only with a release, or when the "Website" workflow is run on a
release tag (website/README.md, "Deploying"). Never deploy by hand with
`wrangler`.
