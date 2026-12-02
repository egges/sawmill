// Dragging blocks with real layout: the level picked from the pointer, the
// drop line, the copy that follows the pointer and scrolling near the edges.
// Which drops keep the page intact is tested in jsdom (test/dragging.test.ts);
// these check what depends on where things are on screen.
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Page } from "playwright-core";
import { box, dragTo, grabGrip, line, markdown, nextFrame, openPage, start, stop } from "./harness.ts";

beforeAll(start);
afterAll(stop);

const dropLine = (page: Page) => box(page.locator(".page-block-drop"));

const IMAGE = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80"><rect width="300" height="80" fill="#c84"/></svg>',
).toString("base64")}`;

test("the level follows the pointer, and the line starts where text starts at that level", async () => {
  const page = await openPage("- apples\n  - conference\n  - williams\n- pears\n\nClosing line.\n");
  const top = (await box(line(page, "Closing"))).x;
  const item = (await box(line(page, "apples"))).x;
  const nested = (await box(line(page, "williams"))).x;
  expect(top).toBeLessThan(item);
  expect(item).toBeLessThan(nested);

  await grabGrip(page, "Closing");
  // Under "williams": nested in it, next to it (the line starts at its bullet,
  // under the text of "apples") or after the list, by how far right the pointer is.
  const y = (await box(line(page, "williams"))).bottom - 3;
  for (const [x, left] of [[nested + 50, nested], [item + 10, item], [top - 30, top]]) {
    await dragTo(page, x, y);
    expect((await dropLine(page)).x, `pointer at x ${x}`).toBeCloseTo(left, 0);
  }
  await dragTo(page, nested + 50, y);
  await page.mouse.up();
  expect(await markdown(page)).toBe("- apples\n  - conference\n  - williams\n\n    Closing line.\n- pears\n");
});

test("the line goes above a block from its top half and below it from its bottom half", async () => {
  const page = await openPage("First.\n\nSecond.\n\nThird.\n\nMoved.\n");
  const second = await box(line(page, "Second"));
  await grabGrip(page, "Moved");
  await dragTo(page, second.x + 20, second.y + 4);
  expect((await dropLine(page)).y).toBeLessThan(second.y);
  expect((await dropLine(page)).y).toBeGreaterThan((await box(line(page, "First"))).bottom);
  await dragTo(page, second.x + 20, second.bottom - 4);
  expect((await dropLine(page)).y).toBeGreaterThan(second.bottom);
  expect((await dropLine(page)).y).toBeLessThan((await box(line(page, "Third"))).y);
  await page.mouse.up();
  expect(await markdown(page)).toBe("First.\n\nSecond.\n\nMoved.\n\nThird.\n");
});

test("into an open toggle", async () => {
  const page = await openPage("Intro.\n\n<details>\n<summary>Steps</summary>\n\nInside.\n\n</details>\n\nMoved.\n");
  await page.locator(".page-toggle-arrow").click();
  const inside = await box(line(page, "Inside"));
  await grabGrip(page, "Moved");
  await dragTo(page, inside.x + 10, inside.bottom - 3);
  expect((await dropLine(page)).x).toBeCloseTo(inside.x, 0);
  await page.mouse.up();
  expect(await markdown(page)).toBe("Intro.\n\n<details>\n<summary>Steps</summary>\n\nInside.\n\nMoved.\n\n</details>\n");
});

test("an image grabbed in its middle takes its level from its left edge", async () => {
  const page = await openPage(`Intro.\n\n<details>\n<summary>Steps</summary>\n\nInside.\n\n</details>\n\nBetween.\n\n![a picture](${IMAGE})\n`);
  await page.locator(".page-toggle-arrow").click();
  const inside = await box(line(page, "Inside"));
  const image = await box(page.locator(".ProseMirror img[src]"));
  // Grabbed in its middle, far right of where the toggle's text starts.
  const middle = image.x + image.width / 2;
  expect(middle).toBeGreaterThan(inside.x + 40);
  await page.mouse.move(middle, image.y + image.height / 2);
  await page.mouse.down();
  // Straight up: it stays at the top level.
  await dragTo(page, middle, inside.bottom - 3);
  expect((await dropLine(page)).x).toBeCloseTo(image.x, 0);
  // Moved right by as much as the toggle's text is indented: into the toggle.
  await dragTo(page, middle + (inside.x - image.x) + 4, inside.bottom - 3);
  expect((await dropLine(page)).x).toBeCloseTo(inside.x, 0);
  await page.mouse.up();
  expect(await markdown(page)).toBe(`Intro.\n\n<details>\n<summary>Steps</summary>\n\nInside.\n\n![a picture](${IMAGE})\n\n</details>\n\nBetween.\n`);
});

test("a lifted copy of the block follows the pointer, and goes on drop", async () => {
  const page = await openPage("First.\n\nSecond.\n\nThird.\n\nMoved.\n");
  const grabbed = await grabGrip(page, "Moved");
  const ghost = page.locator(".page-block-ghost");
  // The block's copy, without the card it's lifted on.
  const text = ghost.locator(".ProseMirror");
  let offset: { x: number; y: number } | undefined;
  for (const [x, y] of [[grabbed.x + 10, grabbed.y - 40], [grabbed.x + 60, grabbed.y - 90], [grabbed.x - 5, grabbed.y - 20]]) {
    await dragTo(page, x, y);
    expect(await ghost.textContent()).toBe("Moved.");
    // It keeps its place relative to the pointer: right of the grip, around the pointer's height.
    const copy = await box(text);
    offset ??= { x: copy.x - x, y: copy.y - y };
    expect(offset.x).toBeGreaterThan(0);
    expect(Math.abs(offset.y)).toBeLessThan(copy.height);
    expect(Math.abs(copy.x - x - offset.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(copy.y - y - offset.y)).toBeLessThanOrEqual(1);
    expect(await page.locator(".page-block-dragging").textContent()).toBe("Moved.");
  }
  await page.mouse.up();
  await nextFrame(page);
  expect(await ghost.count()).toBe(0);
  expect(await page.locator(".page-block-dragging").count()).toBe(0);
});

test("the page scrolls while dragging near its bottom or top", async () => {
  const lines = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}.`);
  const page = await openPage(lines.join("\n\n") + "\n", { width: 1280, height: 500 });
  const scrolled = () => page.evaluate(() => document.scrollingElement!.scrollTop);
  const grabbed = await grabGrip(page, "Line 1.");
  await dragTo(page, grabbed.x + 60, 490);
  await expect.poll(scrolled).toBeGreaterThan(200);
  // Away from the edges it stops.
  await dragTo(page, grabbed.x + 60, 250);
  const stopped = await scrolled();
  await nextFrame(page);
  await nextFrame(page);
  expect(await scrolled()).toBe(stopped);
  // Near the top it scrolls back up.
  await dragTo(page, grabbed.x + 60, 10);
  await expect.poll(scrolled).toBeLessThan(stopped - 100);
  await page.keyboard.press("Escape");
});
