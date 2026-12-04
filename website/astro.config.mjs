import { appendFile } from "node:fs/promises";
import { defineConfig } from "astro/config";
import { INDEXABLE } from "./src/indexing.mjs";

// Outside production, also tell crawlers by header not to index anything:
// it covers files without a robots <meta>, like images.
/** @type {import("astro").AstroIntegration} */
const noindexHeader = {
  name: "noindex-header",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      if (INDEXABLE) return;
      await appendFile(new URL("_headers", dir), "\n/*\n  X-Robots-Tag: noindex, nofollow\n");
    },
  },
};

// A static site: Cloudflare Pages serves dist/, and functions/ fills in the
// latest release when a page is served (README.md).
export default defineConfig({
  site: "https://sawmill.so",
  // Build pages as privacy.html, which Cloudflare Pages serves at /privacy.
  // With privacy/index.html it redirects /privacy to /privacy/.
  trailingSlash: "never",
  build: { format: "file" },
  // Compressing drops the space between a line break and a link or other
  // inline element ("hosted by⏎<a>" became "hosted byCloudflare").
  compressHTML: false,
  integrations: [noindexHeader],
});
