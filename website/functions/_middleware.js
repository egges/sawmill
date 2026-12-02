// Fills in the latest release on every HTML page, so a new release shows on
// the site without a redeploy. Elements with data-release="version" get its
// version, data-release="date" its date; if GitHub can't be reached they keep
// the text in the HTML.

import { latestRelease } from "./_lib/release.js";

export async function onRequest({ next }) {
  const response = await next();
  if (!response.headers.get("content-type")?.includes("text/html")) return response;

  const release = await latestRelease();
  if (!release) return response;

  const date = release.date?.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return new HTMLRewriter()
    .on('[data-release="version"]', {
      element: (el) => el.setInnerContent(release.version),
    })
    .on('[data-release="date"]', {
      element: (el) => {
        if (!date) return;
        el.setInnerContent(date);
        el.setAttribute("datetime", release.date.toISOString().slice(0, 10));
      },
    })
    .transform(response);
}
