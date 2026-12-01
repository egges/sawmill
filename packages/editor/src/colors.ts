// Coloured text and backgrounds, as in Notion: a few named colours for a
// piece of text, or for all the text in a block. In Markdown a colour is a
// `<span>` with its name, as Notion writes it, so other apps still show the
// text (without the colour):
//
//     The shoot is <span color="red">on Friday</span>, <span color="yellow_bg">not Thursday</span>.
//
// A name alone is a text colour, a name with `_bg` a background. Text can
// have one of each, as two marks; both at once are nested spans, the text
// colour outside. A new colour replaces the old one of its kind. The colours
// themselves are the editor's `--page-color-*` variables, so they suit light
// and dark.
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { Node, Schema } from "@milkdown/kit/prose/model";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import { $markSchema, $remark } from "@milkdown/kit/utils";

/** The colours, in the order the menus list them. */
export const COLORS = [
  { name: "gray", label: "Grey" },
  { name: "brown", label: "Brown" },
  { name: "orange", label: "Orange" },
  { name: "yellow", label: "Yellow" },
  { name: "green", label: "Green" },
  { name: "blue", label: "Blue" },
  { name: "purple", label: "Purple" },
  { name: "pink", label: "Pink" },
  { name: "red", label: "Red" },
] as const;

/** A colour as text has it: `red` for red text, `red_bg` for a red background. */
export type TextColor = `${(typeof COLORS)[number]["name"]}${"" | "_bg"}`;

const NAMES = new Set<string>(COLORS.flatMap(({ name }) => [name, `${name}_bg`]));
const isTextColor = (value: unknown): value is TextColor => typeof value === "string" && NAMES.has(value);

/** A text colour (`red`) or a background (`red_bg`): each is a mark of its own. */
export type ColorKind = "text" | "background";

const MARKS = { text: "text_color", background: "text_background" } as const;
const kindOf = (color: string): ColorKind => (color.endsWith("_bg") ? "background" : "text");

const colorSchema = (kind: ColorKind) =>
  $markSchema(MARKS[kind], () => ({
    attrs: { color: { validate: "string" } },
    // `span[color]` is also how a toggle's line (toggles.ts) and Notion's HTML spell it.
    parseDOM: [
      {
        tag: "span[color]",
        getAttrs: (dom) => {
          const color = (dom as HTMLElement).getAttribute("color");
          return isTextColor(color) && kindOf(color) === kind ? { color } : false;
        },
      },
    ],
    toDOM: (mark) => ["span", { color: mark.attrs.color }, 0],
    parseMarkdown: {
      match: (node) => node.type === "textColor" && kindOf(String(node.color)) === kind,
      runner: (state, node, markType) => {
        state.openMark(markType, { color: node.color });
        state.next(node.children);
        state.closeMark(markType);
      },
    },
    toMarkdown: {
      match: (mark) => mark.type.name === MARKS[kind],
      runner: (state, mark) => {
        state.withMark(mark, "textColor", undefined, { color: mark.attrs.color });
      },
    },
  }));

// --- Reading Markdown ---------------------------------------------------------

interface MarkdownNode {
  type: string;
  value?: string;
  color?: string;
  children?: MarkdownNode[];
}

const OPEN = /^<span\s+color="([a-z_]+)"\s*>$/i;
const OPEN_ANY = /^<span\b/i;
const CLOSE = /^<\/span\s*>$/i;

/**
 * Turns `<span color="…">`, text, `</span>` (remark reads the tags as
 * separate pieces of inline HTML) into one `textColor` node around the
 * text. A span of a colour we don't know, or whose end is in another piece
 * of formatting, stays raw HTML.
 */
export function groupColors(node: MarkdownNode): void {
  const children = node.children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    const color = children[i].type === "html" ? children[i].value?.match(OPEN)?.[1] : undefined;
    const end = isTextColor(color) ? closingIndex(children, i) : -1;
    if (end > i) children.splice(i, end - i + 1, { type: "textColor", color, children: children.slice(i + 1, end) });
  }
  children.forEach(groupColors);
}

/** Where the `<span>` opened at `start` closes among its siblings, counting spans opened in between. */
function closingIndex(children: MarkdownNode[], start: number): number {
  let depth = 0;
  for (let i = start; i < children.length; i++) {
    if (children[i].type !== "html") continue;
    const value = children[i].value ?? "";
    if (OPEN_ANY.test(value)) depth++;
    else if (CLOSE.test(value) && --depth === 0) return i;
  }
  return -1;
}

const remarkColors = $remark("pageColors", () => () => (tree) => groupColors(tree as MarkdownNode));

// --- Writing Markdown ---------------------------------------------------------

interface Phrasing {
  containerPhrasing(node: unknown, info: Record<string, unknown>): string;
  createTracker(info: unknown): { move(value: string): string; current(): Record<string, unknown> };
}

/** How remark writes a `textColor` node: its text inside a `<span>`. */
function textColor(node: MarkdownNode, _parent: unknown, state: Phrasing, info: unknown): string {
  const tracker = state.createTracker(info);
  let value = tracker.move(`<span color="${node.color}">`);
  value += tracker.move(state.containerPhrasing(node, { ...tracker.current(), before: ">", after: "<" }));
  return value + tracker.move("</span>");
}
textColor.peek = () => "<";

/** remark-stringify's handlers for colours (see configureHouseStyle). */
export const colorHandlers = { textColor };

// --- Commands -----------------------------------------------------------------

const markType = (schema: Schema, kind: ColorKind) => schema.marks[MARKS[kind]];

/**
 * The colour of the kind `kind` of the text between `from` and `to`, when it
 * all has the same one (text that can't have one, as in code, doesn't count).
 */
export function colorBetween(doc: Node, from: number, to: number, kind: ColorKind): TextColor | null {
  const type = markType(doc.type.schema, kind);
  let color: string | null | undefined;
  doc.nodesBetween(from, to, (node, _pos, parent) => {
    if (!node.isText || !parent?.type.allowsMarkType(type)) return;
    const here = (type.isInSet(node.marks)?.attrs.color as string | undefined) ?? null;
    color = color === undefined || color === here ? here : null;
  });
  return (color as TextColor | null | undefined) ?? null;
}

/** Whether `node` holds text that can have a colour (code can't). */
export function hasColorableText(node: Node): boolean {
  const type = markType(node.type.schema, "text");
  let found = false;
  node.descendants((child, _pos, parent) => {
    if (child.isText && parent?.type.allowsMarkType(type)) found = true;
    return !found;
  });
  return found;
}

/** The colour of the kind `kind` of the selected text (or what's typed at the cursor). */
export function colorAt(state: EditorState, kind: ColorKind): TextColor | null {
  const { from, to, empty, $from } = state.selection;
  if (!empty) return colorBetween(state.doc, from, to, kind);
  const mark = markType(state.schema, kind).isInSet(state.storedMarks ?? $from.marks());
  return (mark?.attrs.color as TextColor | undefined) ?? null;
}

/**
 * Gives the text from `from` to `to` the colour `color` of the kind `kind`,
 * replacing the one of that kind it had, or takes it away (`null`). Code
 * keeps its own colours.
 */
export function setColor(state: EditorState, from: number, to: number, kind: ColorKind, color: TextColor | null): Transaction {
  const type = markType(state.schema, kind);
  const tr = state.tr.removeMark(from, to, type);
  if (color) tr.addMark(from, to, type.create({ color }));
  return tr;
}

export const colors: MilkdownPlugin[] = [colorSchema("text"), colorSchema("background"), remarkColors].flat();
