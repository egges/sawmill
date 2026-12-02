---
name: site-audit
description: Audit Sawmill's built website (sawmill.so) the way visitors and search engines see it — page speed (Lighthouse), accessibility (axe, keyboard, zoom), SEO and social sharing tags, broken links, and security headers. Run before announcing the site or a release on it, after changes to its layout, head, images or fonts, in a full housekeeping pass, or when asked for an audit.
---

# Site audit

Housekeeping reviews the code; this audit measures the built site in
`website/`. It's slower (build, serve, run tools on every page), so it isn't
part of every change. Run it:

- before announcing the site, or a release on it,
- after changes to `src/layouts/Base.astro`, `src/styles/global.css`,
  images, fonts or scripts,
- in a full housekeeping pass over the whole repo,
- when asked for an audit.

Fix what's small and clearly better. Anything bigger becomes an issue (see
"Tracking work in GitHub issues" in sawmill-guidelines), one per problem.

## Setup

Build and serve the site the way Cloudflare does, and keep tool output in
the scratchpad, not the repo:

```sh
cd website
npm run preview            # builds, then serves dist/ on http://localhost:8788
```

Run it in the background; stop it afterwards (`pkill -f "wrangler pages dev"`)
and delete `website/.wrangler/`. The pages are the `.html` files in `dist/`
(`index.html` is `/`). Skip `404.html` in the SEO check; check it in the
others.

## The checks

### 1. Speed and overall scores: Lighthouse

On every page, for mobile (the default; it's what Google ranks on) and
desktop:

```sh
npx -y lighthouse@12 http://localhost:8788/ --quiet \
  --chrome-flags="--headless=new" --output=json --output-path=home.json
# add --preset=desktop for the desktop run
```

Aim for 90+ in performance and best practices, and 100 in accessibility
and SEO. Read the failing audits, not just the scores: images (format,
size, `width`/`height`, `loading="lazy"` below the fold; Astro's `<Image />`
from `astro:assets` handles these for images in `src/`), render-blocking
CSS or fonts, a late LCP element.

Local scores run without Cloudflare's compression and CDN. For real-world
numbers, run Lighthouse on a PR's Pages preview or on https://sawmill.so.

### 2. Accessibility: axe and by hand

Lighthouse runs only some of axe's rules. Run all of them, plus
HTML_CodeSniffer, with pa11y on every page:

```sh
PUPPETEER_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  npx -y pa11y@9 --runner axe --runner htmlcs --wait 1000 \
  --reporter json http://localhost:8788/ > home.json
node -e 'for (const i of require("./home.json"))
  if (!i.runnerExtras?.needsFurtherReview)
    console.log(i.runner, i.code, i.selector)'
```

pa11y reports axe's "needs review" results as errors (see Gotchas); the
filter leaves only real failures.

Tools catch about a third of the problems, so also check by hand:

- **Keyboard only:** Tab through each page: every link and button reachable
  in a sensible order, focus visible.
- **Zoom to 200% and 320px width:** nothing cut off or overlapping, no
  sideways scrolling (the `<pre>` with the install command may scroll on
  its own).
- **Both colour schemes, reduced motion, no JavaScript:** contrast holds in
  dark mode; everything shows without JavaScript.
- **Meaning:** one `<h1>` per page, headings in order, link text that makes
  sense on its own, `alt` that says what an image shows (empty when
  decorative).

### 3. SEO and sharing

```sh
cd website && node ../.agents/skills/site-audit/seo-check.mjs
```

It checks every built page (after `npm run build`) for a title, a
description of 50–160 characters, unique titles and descriptions, a
canonical URL, Open Graph tags, exactly one `<h1>`, `lang` on `<html>`, and,
once there is a sitemap (`@astrojs/sitemap`), that it lists every indexed
page. Then by hand:

- `robots.txt` exists (and points to the sitemap, once there is one).
- Titles and descriptions read well: they're what people see in search
  results.
- The share preview looks right: an `og:image` of 1200×630, readable when
  small. Paste a URL into https://www.opengraph.xyz to see it.
- Structured data, if any (JSON-LD `SoftwareApplication`), passes
  https://validator.schema.org.

### 4. Broken links

```sh
npx -y linkinator@6 http://localhost:8788/ --recurse \
  --skip "^(?!http://localhost)"
```

Then once without `--skip` to check outbound links (GitHub) too.
`/download` and `/install` redirect to GitHub: check they end in a 200.

### 5. Security headers and HTTPS

Headers come from Cloudflare and `public/_headers` (if there is one), so
check the live site or a PR preview, not the local one:

```sh
curl -sI https://sawmill.so/
```

Look for `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options` and a
`Content-Security-Policy` (at least `frame-ancestors 'none'`). http://,
`www.sawmill.so` and `sawmill.team` should all redirect to
https://sawmill.so. https://securityheaders.com gives a quick grade.

## Gotchas

- **pa11y and "needs review":** pa11y lists axe's _incomplete_ results
  (`needsFurtherReview: true`) as errors, mostly colour contrast axe can't
  measure. Filter them out as above; check a doubtful one by hand.
- **axe's own CLI** (`@axe-core/cli`) fails when its ChromeDriver doesn't
  match the installed Chrome. pa11y with `PUPPETEER_EXECUTABLE_PATH`
  avoids that.
- **The version on the page** comes from the function: an audit of
  `npm run dev` or of `dist/` opened as files shows the fallback text,
  which is fine.

## Report

A short table of Lighthouse scores per page (mobile and desktop), then the
findings grouped by check, each with the page, what's wrong and why it
matters. Say what you fixed, which issues you opened, and what needs a
decision.
