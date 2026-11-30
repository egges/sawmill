// What a selected block looks like: WebKit paints selections in ways jsdom
// can't show.
import { afterAll, beforeAll, expect, test } from "vitest";
import { box, colours, openPage, start, stop } from "./harness.ts";

beforeAll(start);
afterAll(stop);

const PAGE = "First paragraph.\n\n## A heading\n\nSome text.\n\n```js\nconst a = 1;\n```\n\n- an item\n- another item\n";

test("no bar is painted in the gap above a selected block", async () => {
  const page = await openPage(PAGE);
  const blocks = await page.locator(".ProseMirror > *").all();
  // The gap above each block (a pixel in from each side), as painted with nothing selected.
  const gaps = [];
  for (const [i, block] of blocks.entries()) {
    if (i === 0) continue;
    const above = await box(blocks[i - 1]);
    const target = await box(block);
    const gap = { x: target.x, y: Math.ceil(above.bottom) + 1, width: target.width, height: Math.floor(target.y) - Math.ceil(above.bottom) - 2 };
    if (gap.height > 0) gaps.push({ block, target, gap, painted: await colours(page, gap) });
  }
  expect(gaps.length).toBeGreaterThan(3);
  for (const { block, target, gap, painted } of gaps) {
    await page.mouse.click(target.x + 20, target.y + target.height / 2);
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator(".ProseMirror-selectednode").count()).toBe(1);
    expect(await colours(page, gap), `above ${await block.textContent()}`).toEqual(painted);
  }
});

test("a selected code block is tinted over its own background", async () => {
  const page = await openPage(PAGE);
  const code = page.locator(".page-code-block pre");
  const area = await box(code);
  const background = async () => (await colours(page, { x: area.x + area.width - 20, y: area.y + 2, width: 16, height: 4 }))[0];
  const plain = await background();
  await page.mouse.click(area.x + 20, area.y + area.height / 2);
  await page.keyboard.press("Escape");
  await expect.poll(background).not.toBe(plain);
});
