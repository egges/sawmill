import { expect, test } from "vitest";
import { iconList } from "../icons.vite.ts";
import { type IconChoice, findEmoji, isImageIcon, isNamedIcon, searchIcons } from "./icons.ts";

const list: IconChoice[] = iconList().map(([value, name, section]) => ({ value, name, section, src: "" }));
const find = (name: string) => list.filter((c) => c.name === name).map((c) => c.value);

test("the icons come first, then the emoji, faces first and without skin tones", () => {
  const icons = list.filter((c) => isNamedIcon(c.value));
  expect(icons.length).toBeGreaterThan(150);
  expect(list.slice(0, icons.length).every((c) => c.section === "Icons")).toBe(true);
  expect(list[icons.length]).toMatchObject({ value: "😀", section: "Smileys & Emotion" });
  expect(list.some((c) => /[\u{1F3FB}-\u{1F3FF}]/u.test(c.value))).toBe(false);
  expect(new Set(list.map((c) => c.value)).size).toBe(list.length);
});

test("an icon is kept by name, an emoji as keyboards type it", () => {
  expect(find("calendar")).toEqual(["fluent:calendar", "📅"]);
  expect(find("red heart")).toEqual(["❤️"]);
  expect(find("rainbow flag")).toEqual(["🏳️‍🌈"]);
});

test("one search finds icons and emoji by the start of each word of their name", () => {
  const found = searchIcons(list, "cal").map((c) => c.value);
  expect(found).toEqual(expect.arrayContaining(["fluent:calendar", "fluent:calendar-clock", "📅", "🗓️"]));
  expect(found.indexOf("fluent:calendar")).toBeLessThan(found.indexOf("📅"));
  expect(searchIcons(list, "calendar clock").map((c) => c.value)).toEqual(["fluent:calendar-clock"]);
  expect(searchIcons(list, "alendar")).toEqual([]);
  expect(searchIcons(list, "  ")).toBe(list);
});

test("an icon is an image of the page's, a named icon or an emoji", () => {
  expect(isImageIcon("assets/icon.png")).toBe(true);
  expect(isNamedIcon("fluent:calendar")).toBe(true);
  expect([isImageIcon("🚀"), isNamedIcon("🚀")]).toEqual([false, false]);
});

test("emoji for a :name: no icons, the shortest names first, at most `limit`", () => {
  const found = findEmoji(list, "heart", 8);
  expect(found.length).toBe(8);
  expect(found.every((e) => !isNamedIcon(e.emoji))).toBe(true);
  expect(found[0]).toEqual({ emoji: "❤️", name: "red heart" });
  expect(findEmoji(list, "fire")[0].emoji).toBe("🔥");
  expect(findEmoji(list, "thumbs_up")).toEqual([{ emoji: "👍", name: "thumbs up" }]);
  expect(findEmoji(list, "Party").map((e) => e.emoji)).toEqual(["🎉", "🥳"]);
  expect(findEmoji(list, "tada")).toEqual([]);
  // A ":" alone: every emoji, faces first.
  expect(findEmoji(list, "").slice(0, 2).map((e) => e.emoji)).toEqual(["😀", "😁"]);
});
