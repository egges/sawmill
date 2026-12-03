import { createElement } from "react";
import type { BlockFormat } from "../commands.ts";
import { ImageIcon, LinkIcon, PageIcon } from "./icons.tsx";

export interface BlockOption {
  format: BlockFormat;
  label: string;
  /** Short symbol shown in menus. */
  icon: React.ReactNode;
  /** Extra words the slash menu matches on. */
  keywords: string;
  /** Markdown shortcut, shown as a hint. */
  shortcut?: string;
  /** Whether "Turn into" in the toolbar offers it (it only offers text-like blocks). */
  turnInto: boolean;
}

export const BLOCKS: BlockOption[] = [
  { format: "text", label: "Text", icon: "T", keywords: "paragraph plain", turnInto: true },
  { format: "heading1", label: "Heading 1", icon: "H1", keywords: "title h1", shortcut: "#", turnInto: true },
  { format: "heading2", label: "Heading 2", icon: "H2", keywords: "subtitle h2", shortcut: "##", turnInto: true },
  { format: "heading3", label: "Heading 3", icon: "H3", keywords: "h3", shortcut: "###", turnInto: true },
  { format: "bulletList", label: "Bulleted list", icon: "•", keywords: "unordered ul", shortcut: "-", turnInto: true },
  { format: "numberedList", label: "Numbered list", icon: "1.", keywords: "ordered ol", shortcut: "1.", turnInto: true },
  { format: "taskList", label: "To-do list", icon: "☐", keywords: "task checkbox todo", turnInto: true },
  { format: "toggle", label: "Toggle list", icon: "▸", keywords: "collapse fold details", turnInto: true },
  { format: "toggleHeading1", label: "Toggle heading 1", icon: "▸H1", keywords: "collapse fold details h1", turnInto: true },
  { format: "toggleHeading2", label: "Toggle heading 2", icon: "▸H2", keywords: "collapse fold details h2", turnInto: true },
  { format: "toggleHeading3", label: "Toggle heading 3", icon: "▸H3", keywords: "collapse fold details h3", turnInto: true },
  { format: "callout", label: "Callout", icon: "ⓘ", keywords: "note tip warning alert admonition aside", turnInto: true },
  { format: "quote", label: "Quote", icon: "❝", keywords: "blockquote citation", shortcut: ">", turnInto: true },
  { format: "codeBlock", label: "Code", icon: "</>", keywords: "code block snippet", shortcut: "```", turnInto: true },
  { format: "divider", label: "Divider", icon: "—", keywords: "rule hr line separator", shortcut: "---", turnInto: false },
  { format: "table", label: "Table", icon: "▦", keywords: "grid", turnInto: false },
  { format: "image", label: "Image", icon: createElement(ImageIcon, { size: 14 }), keywords: "picture photo upload file", turnInto: false },
];

/** What the slash menu offers: a block, "emoji" for the emoji menu, or one of the page options below. */
export type SlashOption = Omit<BlockOption, "format" | "turnInto"> & { format: BlockFormat | "emoji" | "page" | "linkToPage" };

/** In the slash menu after the blocks, when the app offers emoji: puts a ":" in, which opens the emoji menu. */
export const EMOJI_OPTION: SlashOption = { format: "emoji", label: "Emoji", icon: "☺︎", keywords: "smiley emoticon face" };

/** When the app can make pages: a new page under this one, linked from here, and opened. */
export const PAGE_OPTION: SlashOption = { format: "page", label: "Page", icon: createElement(PageIcon, { size: 14 }), keywords: "new subpage document" };

/** When the app offers pages to link to: puts "[[" in, which opens the page link menu. */
export const LINK_TO_PAGE_OPTION: SlashOption = {
  format: "linkToPage",
  label: "Link to page",
  icon: createElement(LinkIcon, { size: 14 }),
  keywords: "mention reference",
  shortcut: "[[",
};

/** Options matching what's typed after "/": any word of the label or keywords starts with the query. */
export function matchBlocks(query: string, options: SlashOption[] = BLOCKS): SlashOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return options;
  return options.filter((block) =>
    `${block.label} ${block.keywords}`.toLowerCase().split(/[\s-]+/).some((word) => word.startsWith(q)) ||
    block.label.toLowerCase().startsWith(q),
  );
}
