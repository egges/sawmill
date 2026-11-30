import { expect, test } from "vitest";
import { emojiList } from "../emoji.vite.ts";
import { type Emoji, isImageIcon, searchEmoji } from "./emoji.ts";

const list: Emoji[] = emojiList().map(([emoji, name, category]) => ({ emoji, name, category, src: "" }));
const find = (name: string) => list.find((e) => e.name === name);

test("the list has a picture for each emoji, faces first, and no skin tones", () => {
  expect(list.length).toBeGreaterThan(1500);
  expect(list[0]).toMatchObject({ emoji: "😀", category: "Smileys & Emotion" });
  expect(list.some((e) => /[\u{1F3FB}-\u{1F3FF}]/u.test(e.emoji))).toBe(false);
  expect(new Set(list.map((e) => e.emoji)).size).toBe(list.length);
});

test("emoji are spelled as keyboards type them, in colour", () => {
  expect(find("rocket")?.emoji).toBe("🚀");
  expect(find("red heart")?.emoji).toBe("❤️");
  expect(find("rainbow flag")?.emoji).toBe("🏳️‍🌈");
});

test("search matches the start of each word of the name", () => {
  expect(searchEmoji(list, "rock").map((e) => e.name)).toContain("rocket");
  expect(searchEmoji(list, "cal").map((e) => e.name)).toEqual(expect.arrayContaining(["calendar", "spiral calendar"]));
  expect(searchEmoji(list, "ocket")).toEqual([]);
  expect(searchEmoji(list, "  ")).toBe(list);
});

test("an icon is an image of the page's or an emoji", () => {
  expect(isImageIcon("assets/icon.png")).toBe(true);
  expect(isImageIcon("🚀")).toBe(false);
});
