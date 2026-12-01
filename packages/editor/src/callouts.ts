// Callouts, as in Notion: a framed block with an icon and a colour, holding
// text and other blocks. In Markdown a callout is a blockquote alert, so
// GitHub and Obsidian show it too:
//
//     > [!NOTE]
//     > Footage for this episode lives on the external drive.
//
// The five GitHub types (`NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`)
// each have a fixed icon and colour; any other type is the callout's own
// icon, an emoji (`> [!💡]`) or one of the app's icons (`> [!fluent:…]`),
// on grey. The type is kept as written. Clicking the icon picks one of the
// five types or, when the app has a picker (`CalloutOptions`), any icon.
//
// Obsidian also writes a title after the marker, and `-` or `+` to start
// the callout folded or open:
//
//     > [!faq]- Why two hours?
//     > The batteries are old.
//
// The title is just the first line of the callout's text here, and the
// fold sign is kept but does nothing. Two attributes remember how the
// marker was written, so the file is saved as it was: `titled` (the first
// line goes on the marker's line) and `fold`. GitHub only shows an alert
// for a marker alone on its line, so we never add a title ourselves.
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { Node } from "@milkdown/kit/prose/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@milkdown/kit/prose/state";
import { findWrapping } from "@milkdown/kit/prose/transform";
import type { EditorView, NodeView } from "@milkdown/kit/prose/view";
import { $nodeSchema, $remark } from "@milkdown/kit/utils";
import { placeInArea, placeMenu, visibleArea } from "./placement.ts";

const svg = (body: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** The GitHub types, in the order the menu lists them, with their Lucide icons (ISC licence). */
export const CALLOUT_TYPES = [
  { type: "NOTE", label: "Note", icon: svg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>') },
  {
    type: "TIP",
    label: "Tip",
    icon: svg('<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>'),
  },
  {
    type: "IMPORTANT",
    label: "Important",
    icon: svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v2"/><path d="M12 13h.01"/>'),
  },
  {
    type: "WARNING",
    label: "Warning",
    icon: svg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>'),
  },
  {
    type: "CAUTION",
    label: "Caution",
    icon: svg('<path d="M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z"/><path d="M12 8v4"/><path d="M12 16h.01"/>'),
  },
] as const;

/** One of the five GitHub types (any case, as GitHub reads them), or undefined. */
const knownType = (type: string) => CALLOUT_TYPES.find((t) => t.type === type.toUpperCase());

const calloutSchema = $nodeSchema("callout", () => ({
  group: "block",
  content: "block+",
  defining: true,
  attrs: {
    type: { default: "NOTE", validate: "string" },
    fold: { default: "", validate: "string" },
    titled: { default: false, validate: "boolean" },
  },
  parseDOM: [
    {
      tag: "div.page-callout",
      contentElement: ".page-callout-content",
      getAttrs: (dom) => ({ type: (dom as HTMLElement).dataset.callout || "NOTE" }),
    },
  ],
  toDOM: (node) => ["div", { class: "page-callout", "data-callout": node.attrs.type }, ["div", { class: "page-callout-content" }, 0]],
  parseMarkdown: {
    match: ({ type }) => type === "callout",
    runner: (state, node, type) => {
      const { calloutType, fold, titled } = node as typeof node & CalloutNotes;
      state.openNode(type, { type: calloutType, fold, titled });
      state.next(node.children);
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "callout",
    runner: (state, node) => {
      // The marker as HTML, so it's written as it is (as text, `[` would be
      // escaped). The house style puts a paragraph on the next line, or,
      // for a titled callout, the first line of text after it.
      const marker = `[!${node.attrs.type}]${node.attrs.fold}`;
      const first = node.firstChild!;
      state.openNode("blockquote");
      if (node.attrs.titled && first.type.name === "paragraph" && first.content.size > 0) {
        state.openNode("paragraph");
        state.addNode("html", undefined, `${marker} `);
        state.next(first.content);
        state.closeNode();
        state.next(node.content.cut(first.nodeSize));
      } else {
        state.addNode("html", undefined, marker);
        state.next(node.content);
      }
      state.closeNode();
    },
  },
}));

// --- Reading Markdown ---------------------------------------------------------

/** What a callout read from Markdown carries, besides its blocks. */
interface CalloutNotes {
  calloutType: string;
  fold: string;
  titled: boolean;
}

interface MarkdownNode extends Partial<CalloutNotes> {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  position?: { start: { offset?: number } };
}

/** `[!TYPE]` at the start of a quote, maybe with a fold sign, then the end of the line or a space. */
const MARKER = /^\[!([^\]\s]+)\]([-+]?)(?:[ \t]+|$)/;

/** Whether an HTML node is the marker the house style writes (see `joinMarker`). */
const isMarker = (node: { type: string; value?: unknown }) =>
  node.type === "html" && typeof node.value === "string" && /^\[![^\]\s]+\][-+]?$/.test(node.value);

/**
 * Turns each quote whose first line starts with `[!TYPE]` into a callout of
 * that type, holding the rest of the quote, at every level. The text is
 * already parsed, so a marker written escaped (`\[!NOTE]`) is found in the
 * source: that one stays a quote.
 */
function groupCallouts(node: MarkdownNode, source: string): void {
  node.children?.forEach((child) => groupCallouts(child, source));
  if (node.type !== "blockquote") return;
  const first = node.children?.[0];
  const line = first?.type === "paragraph" ? first.children! : [];
  const match = line[0]?.type === "text" ? line[0].value!.match(MARKER) : null;
  if (!first || !match || source[first.position?.start.offset ?? -1] === "\\") return;
  node.type = "callout";
  node.calloutType = match[1];
  node.fold = match[2];
  line[0].value = line[0].value!.slice(match[0].length);
  // Milkdown has already turned the line's end into a `break` node; anything
  // before it is a title.
  node.titled = !!line[0].value || (line.length > 1 && line[1].type !== "break");
  if (!line[0].value) line.splice(0, line[1]?.type === "break" ? 2 : 1);
  if (!line.length) node.children!.shift();
}

const remarkCallouts = $remark("pageCallouts", () => () => (tree, file) => groupCallouts(tree as MarkdownNode, String(file.value)));

/**
 * The house style's `join` rule: a paragraph goes right under a callout's
 * marker, as GitHub writes them. Anything else gets a blank line, so it
 * can't read as more of the marker's line (a table, a setext underline).
 */
export function joinMarker(left: { type: string; value?: unknown }, right: { type: string }, parent: { type: string }): number | undefined {
  return parent.type === "blockquote" && isMarker(left) && right.type === "paragraph" ? 0 : undefined;
}

// --- Commands -----------------------------------------------------------------

/** Wraps the block the cursor is in in a new callout. Null where one can't go (a table cell). */
export function wrapInCallout(state: EditorState, type = "NOTE"): Transaction | null {
  const range = state.selection.$from.blockRange();
  const wrapping = range && findWrapping(range, state.schema.nodes.callout, { type });
  return range && wrapping ? state.tr.wrap(range, wrapping) : null;
}

/** Changes the callout at `pos` to `type`: one of the five, or an icon of its own. */
export function setCalloutType(state: EditorState, pos: number, type: string): Transaction {
  return state.tr.setNodeAttribute(pos, "type", type);
}

// --- Picking an icon ------------------------------------------------------------

export interface CalloutOptions {
  /** Whether the app has an icon picker (`PageEditorViewProps.renderIconPicker`), offered in the icon's menu. */
  pickIcon?: boolean;
  /** The picture of an icon of a callout's own (an emoji, `fluent:…`), as an address for an `<img>`; null for none. */
  iconPicture?: (icon: string) => Promise<string | null>;
}

const pickerKey = new PluginKey<number | null>("calloutIconPicker");

/** Opens the app's icon picker for the callout at `pos`. */
export function openIconPicker(view: EditorView, pos: number) {
  view.dispatch(view.state.tr.setMeta(pickerKey, pos));
}

export function closeIconPicker(view: EditorView) {
  view.dispatch(view.state.tr.setMeta(pickerKey, null));
}

/** The callout the icon picker is open for, with its own icon (null for one of the five types); null when it's closed. */
export function iconPicker(state: EditorState): { pos: number; icon: string | null } | null {
  const pos = pickerKey.getState(state);
  const node = pos == null ? null : state.doc.nodeAt(pos);
  if (pos == null || node?.type.name !== "callout") return null;
  return { pos, icon: knownType(node.attrs.type) ? null : node.attrs.type };
}

/** Draws callouts (`CalloutView`) and keeps which one the icon picker is open for. */
export function calloutsPlugin(options: CalloutOptions): Plugin {
  return new Plugin({
    key: pickerKey,
    state: {
      init: () => null,
      apply(tr, pos: number | null): number | null {
        const meta = tr.getMeta(pickerKey) as number | null | undefined;
        if (meta !== undefined) return meta;
        if (pos == null || !tr.docChanged) return pos;
        const mapped = tr.mapping.mapResult(pos, 1);
        return mapped.deleted ? null : mapped.pos;
      },
    },
    props: {
      nodeViews: { callout: (node, view, getPos) => new CalloutView(node, view, getPos, options) },
    },
  });
}

/** Lucide's smile-plus (ISC licence), for the menu's row that opens the picker. */
const PICK_ICON = svg(
  '<path d="M22 11v1a10 10 0 1 1-9-10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/><path d="M16 5h6"/><path d="M19 2v6"/>',
);

// --- Drawing ------------------------------------------------------------------

/** A callout: its icon (a button that opens the menu of types and the picker) and its blocks. */
class CalloutView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private button: HTMLButtonElement;
  private menu: HTMLElement | null = null;
  /** The type the icon shows, so it's only drawn again when that changes. */
  private shown: string | null = null;

  constructor(
    private node: Node,
    private view: EditorView,
    private getPos: () => number | undefined,
    private options: CalloutOptions,
  ) {
    const doc = view.dom.ownerDocument;
    this.dom = doc.createElement("div");
    this.dom.className = "page-callout";
    this.button = doc.createElement("button");
    this.button.type = "button";
    this.button.className = "page-callout-icon";
    this.button.contentEditable = "false";
    this.button.tabIndex = -1;
    this.button.title = "Change icon";
    this.button.setAttribute("aria-haspopup", "menu");
    this.button.addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (this.menu) this.closeMenu();
      else if (view.editable) this.openMenu();
    });
    this.contentDOM = doc.createElement("div");
    this.contentDOM.className = "page-callout-content";
    this.dom.append(this.button, this.contentDOM);
    this.render();
  }

  private render() {
    const type = this.node.attrs.type as string;
    if (type === this.shown) return;
    this.shown = type;
    const known = knownType(type);
    this.dom.dataset.callout = known?.type ?? "OTHER";
    this.button.setAttribute("aria-label", `${known?.label ?? type}: change icon`);
    if (known) {
      this.button.innerHTML = known.icon;
      return;
    }
    // An icon of its own: its picture once the app has it, else the type as text.
    const { iconPicture } = this.options;
    this.button.textContent = iconPicture ? "" : type;
    void iconPicture?.(type).then((src) => {
      if (this.shown !== type) return;
      if (!src) {
        this.button.textContent = type;
        return;
      }
      const img = this.dom.ownerDocument.createElement("img");
      img.className = "page-callout-picture";
      img.src = src;
      img.alt = "";
      img.draggable = false;
      this.button.replaceChildren(img);
    });
  }

  private openMenu() {
    const doc = this.dom.ownerDocument;
    const menu = doc.createElement("div");
    menu.className = "page-callout-menu";
    menu.setAttribute("role", "menu");
    const current = knownType(this.node.attrs.type)?.type;
    for (const { type, label, icon } of CALLOUT_TYPES) {
      const row = doc.createElement("button");
      row.type = "button";
      row.className = "page-callout-choice";
      row.dataset.callout = type;
      row.setAttribute("role", "menuitemradio");
      row.setAttribute("aria-checked", String(type === current));
      row.innerHTML = `<span class="page-callout-choice-icon">${icon}</span>`;
      row.append(label);
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.choose(type);
      });
      menu.append(row);
    }
    if (this.options.pickIcon) {
      const line = doc.createElement("div");
      line.className = "page-callout-separator";
      line.setAttribute("role", "separator");
      const row = doc.createElement("button");
      row.type = "button";
      row.className = "page-callout-choice page-callout-pick";
      row.setAttribute("role", "menuitem");
      row.innerHTML = `<span class="page-callout-choice-icon">${PICK_ICON}</span>`;
      row.append("Emoji or icon…");
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        this.closeMenu();
        const pos = this.getPos();
        if (pos !== undefined) openIconPicker(this.view, pos);
      });
      menu.append(line, row);
    }
    this.menu = menu;
    this.dom.append(menu);
    this.dom.classList.add("menu-open");
    this.button.setAttribute("aria-expanded", "true");
    const line = this.button.getBoundingClientRect();
    const place = placeInArea(visibleArea(this.button), placeMenu, line, { width: menu.offsetWidth, height: menu.offsetHeight });
    menu.classList.toggle("above", place.top < line.top);
    doc.addEventListener("mousedown", this.closeOutside, true);
    doc.addEventListener("keydown", this.closeOnEscape, true);
  }

  private closeOutside = (e: MouseEvent) => {
    const target = e.target as globalThis.Node;
    // The icon opens and closes the menu itself.
    if (!this.menu?.contains(target) && !this.button.contains(target)) this.closeMenu();
  };

  private closeOnEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    this.closeMenu();
  };

  private closeMenu() {
    if (!this.menu) return;
    const doc = this.dom.ownerDocument;
    doc.removeEventListener("mousedown", this.closeOutside, true);
    doc.removeEventListener("keydown", this.closeOnEscape, true);
    this.menu.remove();
    this.menu = null;
    this.dom.classList.remove("menu-open");
    this.button.setAttribute("aria-expanded", "false");
  }

  private choose(type: string) {
    this.closeMenu();
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(setCalloutType(this.view.state, pos, type));
    this.view.focus();
  }

  update(node: Node): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.render();
    return true;
  }

  stopEvent(event: Event): boolean {
    const target = event.target as globalThis.Node;
    return this.button.contains(target) || !!this.menu?.contains(target);
  }

  ignoreMutation(mutation: MutationRecord | { type: "selection"; target: globalThis.Node }): boolean {
    if (mutation.type === "selection") return false;
    const target = mutation.target;
    return this.button.contains(target) || !!this.menu?.contains(target) || target === this.dom;
  }

  destroy() {
    this.closeMenu();
  }
}

/** The callout's schema and Markdown; it's drawn by `calloutsPlugin`. */
export const callouts: MilkdownPlugin[] = [calloutSchema, remarkCallouts].flat();
