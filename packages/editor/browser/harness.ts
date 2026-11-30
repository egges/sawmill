// Runs the editor demo in WebKit (the engine the app runs in), for what jsdom
// can't check: anything that depends on layout or on what's painted.
import { fileURLToPath } from "node:url";
import { type Browser, type Locator, type Page, webkit } from "playwright-core";
import { type ViteDevServer, createServer } from "vite";

let server: ViteDevServer;
let browser: Browser;
let url: string;

/** Starts the demo and WebKit; call from `beforeAll`. */
export async function start() {
  server = await createServer({
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    server: { port: 0, host: "127.0.0.1" },
    logLevel: "error",
  });
  await server.listen();
  url = server.resolvedUrls!.local[0];
  browser = await webkit.launch();
}

/** Stops them; call from `afterAll`. */
export async function stop() {
  await browser?.close();
  await server?.close();
}

/** A fresh window with `markdown` open in the demo's editor. */
export async function openPage(markdown: string, viewport = { width: 1280, height: 800 }): Promise<Page> {
  const page = await browser.newPage({ viewport, colorScheme: "light", reducedMotion: "reduce" });
  await page.goto(url);
  await page.locator(".ProseMirror").waitFor();
  await page.getByRole("button", { name: "Open your own Markdown…" }).click();
  await page.locator("dialog textarea").fill(markdown);
  await page.locator("dialog").getByRole("button", { name: "Open" }).click();
  // The new editor has the page's first line.
  const first = markdown.trim().split("\n")[0].replace(/^[#>*\-\d.\s]+/, "").slice(0, 20);
  await page.locator(".ProseMirror", { hasText: first }).waitFor();
  return page;
}

/** The line (paragraph, heading, summary) whose text starts with `text`. */
export function line(page: Page, text: string): Locator {
  const start = new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  return page.locator(".ProseMirror").locator("p, h1, h2, h3, summary").filter({ hasText: start }).first();
}

/** Where `locator` is on screen. */
export async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error(`${locator} isn't on screen`);
  return { ...found, right: found.x + found.width, bottom: found.y + found.height };
}

/** Points the pointer at the block of `text`'s line, then takes its grip: the handle shows on hover. */
export async function grabGrip(page: Page, text: string) {
  const target = await box(line(page, text));
  await page.mouse.move(target.x + 5, target.y + 5);
  const grip = page.locator(".page-block-grip");
  await grip.waitFor();
  const at = await box(grip);
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  return { x: at.x + at.width / 2, y: at.y + at.height / 2 };
}

/** Moves the held pointer to (x, y) in small steps, as a hand would, and lets a frame pass. */
export async function dragTo(page: Page, x: number, y: number) {
  await page.mouse.move(x, y, { steps: 8 });
  await nextFrame(page);
}

/** Waits until the page has drawn a frame (the handle and drop line follow the pointer by frames). */
export const nextFrame = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/**
 * The colours painted in a rectangle of the window, as "r,g,b" strings, most
 * common first. The screenshot is decoded by the page itself (a canvas), so
 * no image library is needed.
 */
export async function colours(page: Page, rect: { x: number; y: number; width: number; height: number }): Promise<string[]> {
  const png = (await page.screenshot({ clip: rect, scale: "css" })).toString("base64");
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const counts = new Map<string, number>();
    for (let i = 0; i < pixels.length; i += 4) {
      const key = `${pixels[i]},${pixels[i + 1]},${pixels[i + 2]}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([key]) => key);
  }, png);
}

/** The page as it would be saved now (the demo's Save, then its "On disk" view). */
export async function markdown(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "On disk" }).click();
  return (await page.locator("#file").textContent()) ?? "";
}
