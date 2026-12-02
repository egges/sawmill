import { defineConfig } from "astro/config";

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
});
