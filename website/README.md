# sawmill.so

The website, built with [Astro](https://astro.build) into static files that
Cloudflare Pages serves.

| Path | What it is |
|---|---|
| `src/layouts/Base.astro` | What every page shares: the head, the header with the logo, the footer |
| `src/pages/` | One file per page: `index.astro` is `/`, `privacy.astro` is `/privacy`, `404.astro` the page for addresses that don't exist |
| `src/styles/global.css` | The styles, in the brand's colours (brand/tokens.css) |
| `public/` | Copied into the site as they are: logos, font, favicon and Cloudflare's settings files |
| `public/_redirects` | Short links: `/download` (the latest .dmg), `/install` (the install script), `/github` |
| `public/_routes.json` | Which paths run the function below; only `/`, so other files stay static |
| `functions/_middleware.js` | Fills in the latest release's version and date on the page |
| `functions/_lib/release.js` | Reads them from the latest release's `latest.json` on GitHub |

The logos and favicon in `public/` are written by `brand/build.py`: change
that and run it, never the files by hand. The font is Inter from
`@fontsource-variable/inter` (OFL, `public/fonts/OFL.txt`).

A new page is a new file in `src/pages/` that wraps its content in
`<Base title="…" description="…">`. For a docs section or a blog in
Markdown, add Astro's content collections then. If the new page should show
the latest version, add its path to `public/_routes.json`.

## Always the latest release

Nothing here needs a redeploy when a new version comes out:

- **The download button** links to GitHub's
  `releases/latest/download/Sawmill_aarch64.dmg`. Every release has a .dmg
  by that name, so GitHub always sends the newest one. `/download` redirects
  there too, as a short link to share.
- **The version and date** next to it are filled in when the page is served:
  `functions/_middleware.js` replaces the text of every element with
  `data-release="version"` or `data-release="date"`. It reads
  `releases/latest/download/latest.json` (the file the app's updater reads),
  not GitHub's API, which allows only 60 requests an hour per IP, and
  Cloudflare's IPs are shared. The answer is kept for 5 minutes. If GitHub
  can't be reached, the page keeps the text in the HTML, so update that now
  and then.

## Working on it

```sh
cd website
npm install
npm run dev       # http://localhost:4321, reloads on every change
npm run preview   # builds, then serves dist/ as Cloudflare would: http://localhost:8788
```

`npm run dev` doesn't run the function or the redirects: the version shows
the text in the HTML, and the short links (`/download`, `/install`) are a
404. So the page itself never links to them. `npm run preview` runs both
(it starts Cloudflare's `wrangler` with npx).

## Setting up Cloudflare Pages (once)

1. **Workers & Pages › Create › Pages › Connect to Git**, and pick `sawmillhq/sawmill`.
2. Build settings:
   - Production branch: `main`
   - Framework preset: Astro
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Root directory (under Advanced): `website`

   Pages installs the packages itself, with the Node version in
   `.node-version`.
3. Save and deploy. The site is then at `<project>.pages.dev`.
4. **Settings › Build › Build watch paths**: include `website/*`, so other
   changes to the repo don't redeploy the site.
5. **Custom domains › Set up a custom domain**: `sawmill.so`. As the domain's
   DNS is on Cloudflare, it adds the record and the certificate itself. Add
   `www.sawmill.so` the same way.
6. Redirects to `https://sawmill.so`, keeping the path. Pages can't redirect
   one host name to another, so use **Rules › Redirect Rules** on each zone:
   - Zone `sawmill.so`: when the hostname is `www.sawmill.so`, redirect
     (301) dynamically to `concat("https://sawmill.so", http.request.uri.path)`
     and keep the query string. The `www` name needs a DNS record with the
     proxy on (step 5 makes one).
   - Zone `sawmill.team`: the same for every request, with proxied DNS
     records for `sawmill.team` and `www` (an `AAAA` to `100::` is enough,
     as nothing behind them answers).

7. **Email › Email Routing** on the `sawmill.so` zone: forward
   `privacy@sawmill.so` (named in the privacy policy) to a real inbox.

Pull requests get a preview at their own `*.pages.dev` address, and the
build shows as a check on the PR.

## The privacy policy

`src/pages/privacy.astro` says what the site and the app do with personal
data. Change it, and its date, whenever that changes: a new service the
site loads (analytics, fonts, embeds), or something the app starts sending
(telemetry, crash reports, a server of ours). It isn't legal advice: have
someone qualified look at it before relying on it.

## Once sawmill.so is live

Replace the long install command
(`curl -fsSL https://raw.githubusercontent.com/sawmillhq/sawmill/main/scripts/install.sh | sh`)
with `curl -fsSL https://sawmill.so/install | sh` in the README and in the
comment at the top of `scripts/install.sh`.
