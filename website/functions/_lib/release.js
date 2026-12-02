// The latest Sawmill release, read from the latest.json the release workflow
// attaches for the app's updater. Its download link always points at the
// newest release, and unlike GitHub's API it isn't rate limited per IP
// (Cloudflare's IPs are shared by many sites).

const LATEST = "https://github.com/sawmillhq/sawmill/releases/latest/download/latest.json";
const KEEP_MS = 5 * 60 * 1000;

let cached = null; // { at, release }, per worker instance

/** `{ version, date }` of the latest release, or null if GitHub can't be reached. */
export async function latestRelease() {
  if (cached && Date.now() - cached.at < KEEP_MS) return cached.release;
  let release = null;
  try {
    const response = await fetch(LATEST, {
      headers: { "User-Agent": "sawmill.so" },
      cf: { cacheTtl: KEEP_MS / 1000, cacheEverything: true },
    });
    if (response.ok) {
      const { version, pub_date } = await response.json();
      if (version) release = { version, date: pub_date ? new Date(pub_date) : null };
    }
  } catch {
    // Keep the page's own text; try again on the next request.
  }
  if (release) cached = { at: Date.now(), release };
  return release;
}
