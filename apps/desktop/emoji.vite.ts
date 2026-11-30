// The emoji pages can have as icons: Microsoft's Fluent Emoji, flat style
// (MIT, https://github.com/microsoft/fluentui-emoji), from the Iconify
// package. Served as `virtual:emoji` (see src/emoji.ts), trimmed at build
// time to what the picker shows: no skin tone variants.
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

const ID = "virtual:emoji";

/** The order of Unicode's emoji chart. */
const CATEGORIES = [
  "Smileys & Emotion",
  "People & Body",
  "Animals & Nature",
  "Food & Drink",
  "Travel & Places",
  "Activities",
  "Objects",
  "Symbols",
  "Flags",
];

interface IconSet {
  icons: Record<string, { body: string }>;
  aliases?: Record<string, { parent: string; hFlip?: boolean }>;
  width: number;
}

/** `[emoji, name, category, svg]` for each emoji, in chart order. */
export function emojiList(): [string, string, string, string][] {
  const require = createRequire(import.meta.url);
  const read = (file: string) => JSON.parse(readFileSync(require.resolve(`@iconify-json/fluent-emoji-flat/${file}`), "utf8"));
  const set: IconSet = read("icons.json");
  const chars: Record<string, string> = read("chars.json");
  const categories: Record<string, string[]> = read("metadata.json").categories;

  // Several spellings can name one emoji (with or without U+FE0F): keep the longest.
  const emojiOf = new Map<string, string>();
  for (const [hex, name] of Object.entries(chars)) {
    const emoji = withEmojiStyle(String.fromCodePoint(...hex.split("-").map((h) => parseInt(h, 16))));
    if (emoji.length > (emojiOf.get(name)?.length ?? 0)) emojiOf.set(name, emoji);
  }
  const size = set.width;
  const svg = (name: string): string | null => {
    const alias = set.aliases?.[name];
    const body = set.icons[alias?.parent ?? name]?.body;
    if (!body) return null;
    const inner = alias?.hFlip ? `<g transform="matrix(-1 0 0 1 ${size} 0)">${body}</g>` : body;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${inner}</svg>`;
  };
  const skinTone = /[\u{1F3FB}-\u{1F3FF}]/u;
  const out: [string, string, string, string][] = [];
  for (const category of CATEGORIES) {
    const entries = (categories[category] ?? [])
      .map((name) => ({ name, emoji: emojiOf.get(name), svg: svg(name) }))
      .filter((e): e is { name: string; emoji: string; svg: string } => !!e.emoji && !!e.svg && !skinTone.test(e.emoji))
      .sort((a, b) => chartOrder(a.emoji) - chartOrder(b.emoji) || a.name.localeCompare(b.name));
    for (const e of entries) out.push([e.emoji, e.name.replaceAll("-", " "), category, e.svg]);
  }
  return out;
}

/**
 * Close to the chart's order without its data: by code point, with the
 * faces (😀 to 🙏) first and the older symbols (☺, ☀, ✏) last.
 */
function chartOrder(emoji: string): number {
  const c = emoji.codePointAt(0)!;
  if (c >= 0x1f600 && c <= 0x1f64f) return c - 0x10000;
  return c < 0x1f000 ? c + 0x110000 : c;
}

/**
 * `emoji` as keyboards type it: U+FE0F after each symbol that is text by
 * default (☠, ❤), or it shows in black and white where it's shown as text.
 */
function withEmojiStyle(emoji: string): string {
  return emoji.replace(/(\p{Extended_Pictographic})(?!\uFE0F)/gu, (c) => (/\p{Emoji_Presentation}/u.test(c) ? c : `${c}\uFE0F`));
}

export function fluentEmoji(): Plugin {
  return {
    name: "fluent-emoji",
    resolveId: (source) => (source === ID ? `\0${ID}` : undefined),
    load(id) {
      if (id !== `\0${ID}`) return;
      // As a string to parse: much faster to load than the same as code.
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(emojiList()))});`;
    },
  };
}
