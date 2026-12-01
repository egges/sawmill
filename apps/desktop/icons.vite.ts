// The pictures pages can have as icons, from Iconify's packages of two
// Microsoft sets (MIT): Fluent UI's colour icons
// (https://github.com/microsoft/fluentui-system-icons) and Fluent Emoji,
// flat style (https://github.com/microsoft/fluentui-emoji). Served as
// `virtual:icons` (see src/icons.ts), trimmed at build time to what the
// picker shows: one size of each icon, no skin tone variants.
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

const ID = "virtual:icons";

/** What a page's meta.json holds for one of the Fluent UI icons: `fluent:<name>`. */
const ICON_PREFIX = "fluent:";

/** The section the Fluent UI icons are listed in, before the emoji. */
const ICONS = "Icons";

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

/** `[value, name, section, svg]`: `value` is what a page's meta.json holds. */
export type IconEntry = [string, string, string, string];

interface IconSet {
  icons: Record<string, { body: string; width?: number; height?: number }>;
  aliases?: Record<string, { parent: string; hFlip?: boolean }>;
  width: number;
  height: number;
}

const require = createRequire(import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(require.resolve(`@iconify-json/${path}`), "utf8"));

const svg = (body: string, width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`;

/** Every icon, then every emoji in chart order. */
export function iconList(): IconEntry[] {
  return [...fluentIcons(), ...emoji()];
}

/** The Fluent UI colour icons, by name, each at the size that looks best small and large. */
function fluentIcons(): IconEntry[] {
  const set: IconSet = read("fluent-color/icons.json");
  const sizes = new Map<string, number[]>();
  for (const name of Object.keys(set.icons)) {
    const [, base, size] = name.match(/^(.*)-(\d+)$/) ?? [];
    if (base) sizes.set(base, [...(sizes.get(base) ?? []), Number(size)]);
  }
  const preferred = [24, 20, 28, 32, 48, 16];
  return [...sizes]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([base, have]) => {
      const icon = set.icons[`${base}-${preferred.find((s) => have.includes(s))}`];
      const picture = svg(icon.body, icon.width ?? set.width, icon.height ?? set.height);
      return [`${ICON_PREFIX}${base}`, base.replaceAll("-", " "), ICONS, picture];
    });
}

function emoji(): IconEntry[] {
  const set: IconSet = read("fluent-emoji-flat/icons.json");
  const chars: Record<string, string> = read("fluent-emoji-flat/chars.json");
  const categories: Record<string, string[]> = read("fluent-emoji-flat/metadata.json").categories;

  // Several spellings can name one emoji (with or without U+FE0F): keep the longest.
  const emojiOf = new Map<string, string>();
  for (const [hex, name] of Object.entries(chars)) {
    const emoji = withEmojiStyle(String.fromCodePoint(...hex.split("-").map((h) => parseInt(h, 16))));
    if (emoji.length > (emojiOf.get(name)?.length ?? 0)) emojiOf.set(name, emoji);
  }
  const picture = (name: string): string | null => {
    const alias = set.aliases?.[name];
    const body = set.icons[alias?.parent ?? name]?.body;
    if (!body) return null;
    const inner = alias?.hFlip ? `<g transform="matrix(-1 0 0 1 ${set.width} 0)">${body}</g>` : body;
    return svg(inner, set.width, set.height);
  };
  const skinTone = /[\u{1F3FB}-\u{1F3FF}]/u;
  const out: IconEntry[] = [];
  for (const category of CATEGORIES) {
    const entries = (categories[category] ?? [])
      .map((name) => ({ name, emoji: emojiOf.get(name), svg: picture(name) }))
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
  return emoji.replace(/(\p{Extended_Pictographic})(?!️)/gu, (c) => (/\p{Emoji_Presentation}/u.test(c) ? c : `${c}️`));
}

export function pageIcons(): Plugin {
  return {
    name: "page-icons",
    resolveId: (source) => (source === ID ? `\0${ID}` : undefined),
    load(id) {
      if (id !== `\0${ID}`) return;
      // As a string to parse: much faster to load than the same as code.
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(iconList()))});`;
    },
  };
}
