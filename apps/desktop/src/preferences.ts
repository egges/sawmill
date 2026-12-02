// Smaller per-device settings, shown in Settings. The theme and the page
// font have their own files (theme.ts, pageFont.ts).
import { devicePref } from "./devicePref.ts";

const onOff = (fallback: "on" | "off") => (saved: string | null) =>
  saved === "on" || saved === "off" ? saved : fallback;

/**
 * Underline misspelled words in pages. The checking is the system's own
 * (its dictionaries and languages); this only turns it on or off. Inputs that
 * say otherwise (code, names, URLs) keep their own setting.
 */
export const spellcheck = devicePref("spellcheck", onOff("on"), (value) => {
  document.documentElement.spellcheck = value === "on";
});

/** Offer the developer log (⌘J) in any build, not only debug ones. */
export const devLog = devicePref("devLog", onOff("off"), () => {});

/** Whether the sidebar's list of favorites is open. */
export const favoritesOpen = devicePref("favoritesOpen", onOff("on"), () => {});

/** Whether the sidebar's list of agents is open. */
export const agentsOpen = devicePref("agentsOpen", onOff("on"), () => {});

/** Whether the AI chat is open. */
export const chatOpen = devicePref("chat", onOff("off"), () => {});

/** How the AI chat shows: a window floating over the page, or a panel beside it. */
export type ChatLayout = "overlay" | "sidebar";
export const chatLayout = devicePref<ChatLayout>(
  "chatLayout",
  (saved) => (saved === "sidebar" ? "sidebar" : "overlay"),
  () => {},
);

/** Applies them all; call once at startup. */
export function setUpPreferences() {
  spellcheck.load();
}
