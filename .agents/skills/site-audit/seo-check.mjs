// Checks the built pages in website/dist/ for the SEO and sharing tags every
// page needs. Run after `npm run build`, from website/:
//   node ../.agents/skills/site-audit/seo-check.mjs
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const pages = readdirSync("dist", { recursive: true })
  .filter((file) => file.endsWith(".html") && file !== "404.html")
  .map((file) => join("dist", file))
  .sort();
const sitemapFile = "dist/sitemap-0.xml";
const sitemap = existsSync(sitemapFile) ? readFileSync(sitemapFile, "utf8") : null;

// Decode the entities Astro writes, so lengths match what search results show.
const decode = (text) =>
  text
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
const attr = (html, pattern) => decode(html.match(pattern)?.[1] ?? "");
const seen = { title: new Map(), description: new Map() };
let problems = 0;

if (!sitemap) {
  console.log("✗ no sitemap (@astrojs/sitemap): sitemap checks skipped\n");
  problems++;
}

for (const file of pages) {
  const html = readFileSync(file, "utf8");
  if (html.includes('http-equiv="refresh"')) continue; // redirect stub
  const title = attr(html, /<title>([^<]*)<\/title>/);
  const description = attr(html, /<meta name="description" content="([^"]*)"/);
  const canonical = attr(html, /<link rel="canonical" href="([^"]*)"/);
  const noindex = /<meta name="robots" content="[^"]*noindex/.test(html);
  const issues = [];

  if (!title) issues.push("no <title>");
  if (description.length < 50 || description.length > 160)
    issues.push(`description is ${description.length} characters (50–160)`);
  if (!canonical) issues.push("no canonical URL");
  if (!html.includes('property="og:image"')) issues.push("no og:image");
  if (!html.includes('property="og:title"')) issues.push("no og:title");
  const h1s = (html.match(/<h1[\s>]/g) ?? []).length;
  if (h1s !== 1) issues.push(`${h1s} <h1> elements`);
  if (!/<html[^>]* lang="/.test(html)) issues.push("no lang on <html>");
  if (sitemap) {
    const inSitemap = sitemap.includes(`<loc>${canonical}</loc>`);
    if (noindex === inSitemap)
      issues.push(noindex ? "noindex but in sitemap" : "missing from sitemap");
  }

  for (const [key, value] of [
    ["title", title],
    ["description", description],
  ]) {
    if (seen[key].has(value)) issues.push(`same ${key} as ${seen[key].get(value)}`);
    else seen[key].set(value, file);
  }

  problems += issues.length;
  console.log(`${issues.length ? "✗" : "✓"} ${file}  ${title}`);
  for (const issue of issues) console.log(`    ${issue}`);
}

console.log(problems ? `\n${problems} problem(s)` : "\nNo problems found");
process.exitCode = problems ? 1 : 0;
