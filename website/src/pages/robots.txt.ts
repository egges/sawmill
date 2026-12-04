import type { APIRoute } from "astro";
import { INDEXABLE } from "../indexing.mjs";

// On sawmill.so everything may be indexed. There is no sitemap yet: the site
// has two pages. The development site and previews turn every crawler away.
export const GET: APIRoute = () =>
  new Response(`User-agent: *\n${INDEXABLE ? "Allow" : "Disallow"}: /\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
