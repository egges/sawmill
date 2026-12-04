// .github/workflows/website.yml builds the development site
// (www-dev.sawmill.so) and pull request previews with NOINDEX=true. Only
// production (sawmill.so) may be crawled and indexed. A local build counts as
// production, so audits see the real site.
export const INDEXABLE = process.env.NOINDEX !== "true";
