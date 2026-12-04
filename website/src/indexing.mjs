// Cloudflare Pages builds the `production` branch for sawmill.so. Every other
// branch is a preview: `main` is the development site (www-dev.sawmill.so),
// and pull requests get their own previews. Only production may be crawled
// and indexed. A local build (no CF_PAGES_BRANCH) counts as production, so
// audits see the real site.
const branch = process.env.CF_PAGES_BRANCH;
export const INDEXABLE = !branch || branch === "production";
