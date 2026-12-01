// The pictures a page's icon can be: Fluent UI's colour icons and Fluent
// Emoji (icons.vite.ts), in colour and the same on every system. They
// (about 3.5 MB) load the first time an icon is shown; until then an emoji
// is shown as text.
import { useSyncExternalStore } from "react";

export interface IconChoice {
  /** As it's kept in a page's meta.json: an emoji, or `fluent:<name>` for an icon. */
  value: string;
  /** "grinning face": what search matches. */
  name: string;
  /** "Icons", or the emoji's category. */
  section: string;
  /** The picture, as an address for an `<img>`. */
  src: string;
}

let all: IconChoice[] | null = null;
let byValue = new Map<string, IconChoice>();
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Without U+FE0F, which some spellings of an emoji have and others don't. */
const key = (value: string) => value.replaceAll("️", "");

function load() {
  loading ??= import("virtual:icons").then(({ default: list }) => {
    all = list.map(([value, name, section, svg]) => ({
      value,
      name,
      section,
      src: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    }));
    byValue = new Map(all.map((c) => [key(c.value), c]));
    for (const listener of listeners) listener();
  });
}

function subscribe(listener: () => void) {
  load();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every icon, then every emoji in chart order; null while they load. */
export function useIconList(): IconChoice[] | null {
  return useSyncExternalStore(subscribe, () => all);
}

/** The picture for a page's icon, or null while they load or when there's none (an emoji is shown as text then). */
export function useIconPicture(value: string): IconChoice | null {
  useSyncExternalStore(subscribe, () => all);
  return byValue.get(key(value)) ?? null;
}

/** The icons and emoji whose name has every word of `query`, in list order. */
export function searchIcons(list: IconChoice[], query: string): IconChoice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((c) => {
    const names = c.name.split(" ");
    return words.every((w) => names.some((n) => n.startsWith(w)) || c.value === w);
  });
}

/** Whether a page's icon is an image in its folder. */
export const isImageIcon = (icon: string) => icon.startsWith("assets/");

/** Whether a page's icon is one of the Fluent UI icons rather than an emoji. */
export const isNamedIcon = (icon: string) => icon.startsWith("fluent:");
