// The emoji pages can have as icons, drawn with Fluent Emoji (emoji.vite.ts)
// so they're in colour and look the same on every system. The pictures
// (about 3 MB) load the first time an icon is shown; until then an emoji is
// shown as text.
import { useSyncExternalStore } from "react";

export interface Emoji {
  /** As it's kept in a page's meta.json. */
  emoji: string;
  /** "grinning face": what search matches. */
  name: string;
  category: string;
  /** The picture, as an address for an `<img>`. */
  src: string;
}

let all: Emoji[] | null = null;
let bySpelling = new Map<string, Emoji>();
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Without U+FE0F, which some spellings of an emoji have and others don't. */
const key = (emoji: string) => emoji.replaceAll("️", "");

function load() {
  loading ??= import("virtual:emoji").then(({ default: list }) => {
    all = list.map(([emoji, name, category, svg]) => ({
      emoji,
      name,
      category,
      src: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    }));
    bySpelling = new Map(all.map((e) => [key(e.emoji), e]));
    for (const listener of listeners) listener();
  });
}

function subscribe(listener: () => void) {
  load();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every emoji in chart order, or null while they load. */
export function useEmojiList(): Emoji[] | null {
  return useSyncExternalStore(subscribe, () => all);
}

/** The picture for `emoji`, or null while they load or when there's none (it's shown as text then). */
export function useEmoji(emoji: string): Emoji | null {
  useSyncExternalStore(subscribe, () => all);
  return bySpelling.get(key(emoji)) ?? null;
}

/** The emoji whose name has every word of `query`, in chart order. */
export function searchEmoji(list: Emoji[], query: string): Emoji[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((e) => {
    const names = e.name.split(" ");
    return words.every((w) => names.some((n) => n.startsWith(w)) || e.emoji === w);
  });
}

/** Whether a page's icon is an image in its folder rather than an emoji. */
export const isImageIcon = (icon: string) => icon.startsWith("assets/");
