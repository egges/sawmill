// Writing commands: the app's AI rewrites the selected text ("Improve
// writing", "Shorten", an instruction of your own), and what it wrote is
// shown in place as a suggestion: the old text struck through, the new text
// after it, to accept or discard.
//
// A suggestion is not part of the page. It lives in this plugin's state and
// is drawn with decorations, so the page isn't changed by it: nothing is
// saved or synced until it's accepted, and discarding leaves no trace.
// Accepting is one ordinary edit, which undo takes back.
//
// What's rewritten is the selected text when it's inside one line of text,
// and the whole blocks when the selection runs over several: half a list
// item or half a table has no Markdown of its own. Code inside a code block
// isn't offered, as in Notion: a code block is rewritten only along with the
// blocks around it.
//
// The editor has no AI. The app passes a `Writer`, which is all this needs.
import { DOMSerializer, Fragment, type Node, NodeRange, Slice } from "@milkdown/kit/prose/model";
import { AllSelection, type EditorState, NodeSelection, Plugin, PluginKey, Selection, TextSelection } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { isContainer } from "./blocks.ts";
import { prepareForSave } from "./markdown.ts";

/** The app's AI, as the writing commands use it. */
export interface Writer {
  /**
   * `markdown` rewritten as `instruction` says, as Markdown. `onText` gets
   * what's written so far, each time there's more. A rejection's message is
   * shown to the person.
   */
  rewrite(instruction: string, markdown: string, onText: (soFar: string) => void): Promise<string>;
  /** Stops the rewrite in the making. */
  stop(): void;
}

/** A writing command with a fixed instruction. */
export interface WritingCommand {
  label: string;
  /** What the AI is told to do with the text. */
  instruction: string;
}

export const WRITING_COMMANDS: WritingCommand[] = [
  {
    label: "Improve writing",
    instruction: "Improve the writing: make it clearer and easier to read, and fix any mistakes. Keep its meaning, its tone and about its length.",
  },
  {
    label: "Fix spelling and grammar",
    instruction: "Fix the spelling, grammar and punctuation mistakes. Change nothing else: keep the wording as it is.",
  },
  {
    label: "Shorten",
    instruction: "Make it shorter: say the same in fewer words, and keep what matters most.",
  },
  {
    label: "Make longer",
    instruction: "Make it longer: say what's there in more detail, without adding facts that aren't in it.",
  },
];

export const TONES = ["Professional", "Casual", "Friendly", "Confident", "Straightforward"];

export const toneInstruction = (tone: string) =>
  `Rewrite it in a ${tone.toLowerCase()} tone. Keep its meaning and about its length.`;

/** What a writing command would rewrite: a range of the document. */
export interface WritingTarget {
  from: number;
  to: number;
  /** Text inside a block, or whole blocks. */
  kind: "text" | "blocks";
}

/** What the AI suggests in place of a piece of the page. */
export interface Suggestion extends WritingTarget {
  /** The command it came from, as its menu names it. */
  label: string;
  status: "writing" | "ready" | "failed";
  /** What would take the place of the text, as far as it's written. */
  content: Fragment | null;
  /** Why there's nothing to accept. */
  problem?: string;
  /** Tells one suggestion (and one state of it) from the next. */
  id: number;
  version: number;
  /** The text it's about, to notice when that changes under it. */
  old: Slice;
  stop: () => void;
}

const key = new PluginKey<Suggestion | null>("writing");

/** The suggestion that's showing, if any. */
export const writingSuggestion = (state: EditorState): Suggestion | null => key.getState(state) ?? null;

/**
 * What a writing command would rewrite for the selection: its text, without
 * the spaces around it, or the blocks it runs over. Null when that's
 * nothing, and inside a code block. Cells of a table
 * selected as cells count as the text from the first to the last.
 *
 * As in Notion, a selected block (Esc, the grip) has its own menu, and the
 * whole page (⌘A) is for the chat: neither is offered.
 */
export function writingTarget(state: EditorState): WritingTarget | null {
  const { selection, doc } = state;
  if (selection.empty || selection instanceof NodeSelection || selection instanceof AllSelection) return null;
  const start = Math.min(...selection.ranges.map((range) => range.$from.pos));
  const end = Math.max(...selection.ranges.map((range) => range.$to.pos));
  const text = TextSelection.between(doc.resolve(start), doc.resolve(end));
  if (!(text instanceof TextSelection)) return null;
  const { $from } = text;
  let { $to } = text;
  // Ending at the very start of a block shows nothing of that block
  // selected: the selection ends with the text before it.
  if ($to.parentOffset === 0 && !$from.sameParent($to)) {
    const before = Selection.findFrom(doc.resolve($to.before()), -1, true);
    if (!before || before.to <= $from.pos) return null;
    $to = before.$to;
  }
  if ($from.sameParent($to)) {
    const text = doc.textBetween($from.pos, $to.pos, undefined, "\ufffc");
    if (!text.trim() || $from.parent.type.spec.code) return null;
    const from = $from.pos + text.length - text.trimStart().length;
    return { from, to: $to.pos - (text.length - text.trimEnd().length), kind: "text" };
  }
  for (let depth = $from.sharedDepth($to.pos); depth >= 0; depth--) {
    const parent = $from.node(depth);
    // Never some rows or cells of a table, and the line of a list item or
    // toggle only with all of it.
    if (!doc.type.validContent(parent.content) || (isContainer(parent) && $from.index(depth) === 0)) continue;
    const range = new NodeRange($from, $to, depth);
    return { from: range.start, to: range.end, kind: "blocks" };
  }
  return null;
}

/** Reading and writing Markdown, as the editor does for a page. */
export interface MarkdownIO {
  parse(markdown: string): Node;
  serialize(doc: Node): string;
}

/** The target's text as Markdown: what the AI gets. */
function targetMarkdown(state: EditorState, target: WritingTarget, io: MarkdownIO): string {
  const { schema, doc } = state;
  const content = doc.slice(target.from, target.to).content;
  const blocks = target.kind === "blocks" ? content : schema.nodes.paragraph.create(null, content);
  return io.serialize(prepareForSave(schema.topNodeType.create(null, blocks))).trim();
}

const isInline = (content: Fragment) => content.firstChild?.isInline ?? true;

/** What `markdown` puts in the target's place. */
function contentFor(state: EditorState, target: WritingTarget, markdown: string, io: MarkdownIO): Fragment {
  const written = io.parse(markdown.trim());
  if (target.kind === "blocks") return written.content;
  // In a line of text, one paragraph is text for that line.
  if (written.childCount === 1 && written.firstChild!.type.name === "paragraph") return written.firstChild!.content;
  // More than that splits the line around it, where blocks can follow the
  // line. Where they can't (a table cell), it becomes one line.
  const $from = state.doc.resolve(target.from);
  const after = $from.indexAfter(-1);
  return $from.node(-1).canReplace(after, after, written.content) ? written.content : oneLine(written);
}

/** The text of `doc`'s blocks as one line, with a space between them. */
function oneLine(doc: Node): Fragment {
  const line: Node[] = [];
  doc.descendants((node) => {
    if (!node.isTextblock) return true;
    if (line.length && node.content.size) line.push(doc.type.schema.text(" "));
    node.forEach((child) => line.push(child));
    return false;
  });
  return Fragment.fromArray(line);
}

const NOTHING = "The AI wrote nothing. Try again, or put it another way.";

let lastId = 0;

/**
 * Has `writer` rewrite the selection as `instruction` says, and shows what
 * it writes as a suggestion, as it's written. False when there's nothing
 * selected to rewrite.
 */
export function rewrite(view: EditorView, io: MarkdownIO, writer: Writer, label: string, instruction: string): boolean {
  const target = writingTarget(view.state);
  const markdown = target && targetMarkdown(view.state, target, io);
  if (!target || !markdown) return false;
  // One at a time: a new one takes the place of the one that's showing.
  const showing = writingSuggestion(view.state);
  if (showing?.status === "writing") showing.stop();

  const id = ++lastId;
  const suggestion: Suggestion = {
    ...target,
    label,
    status: "writing",
    content: null,
    id,
    version: 0,
    old: view.state.doc.slice(target.from, target.to),
    stop: () => writer.stop(),
  };
  // The selection would cover the suggestion: the cursor goes after it.
  const end = Selection.near(view.state.doc.resolve(target.to), -1);
  view.dispatch(view.state.tr.setMeta(key, suggestion).setSelection(end));

  // Its state now: null once it's gone (discarded, or the text under it was edited).
  const current = () => {
    const now = view.isDestroyed ? null : writingSuggestion(view.state);
    return now?.id === id ? now : null;
  };
  const update = (change: (now: Suggestion) => Partial<Suggestion>) => {
    const now = current();
    if (now) view.dispatch(view.state.tr.setMeta(key, { ...now, ...change(now), version: now.version + 1 }));
  };
  const fail = (problem: string) => update(() => ({ status: "failed", content: null, problem }));
  let stopped = false;
  writer
    .rewrite(instruction, markdown, (soFar) => {
      if (!current()) {
        // Nobody is waiting for it any more.
        if (!stopped) writer.stop();
        stopped = true;
      } else if (soFar.trim()) {
        try {
          update((now) => ({ content: contentFor(view.state, now, soFar, io) }));
        } catch {
          // Half a text that can't be read yet: the next piece may make it whole.
        }
      }
    })
    .then((written) => {
      if (!written.trim()) return fail(NOTHING);
      update((now) => ({ status: "ready", content: contentFor(view.state, now, written, io) }));
    })
    .catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
  return true;
}

/** Puts the suggestion in the text's place, as one edit. False when there's none ready. */
export function acceptSuggestion(view: EditorView): boolean {
  const suggestion = writingSuggestion(view.state);
  if (!suggestion || suggestion.status !== "ready" || !suggestion.content) return false;
  const { from, to, kind, content } = suggestion;
  const tr = view.state.tr.setMeta(key, null);
  if (kind === "blocks" || isInline(content)) {
    tr.replaceWith(from, to, content);
  } else {
    // Blocks in a line of text: the line is split around them, as when
    // pasting, and the spaces that were around the text go.
    const $from = tr.doc.resolve(from);
    const $to = tr.doc.resolve(to);
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
    const after = $to.parent.textBetween($to.parentOffset, $to.parent.content.size, undefined, "\ufffc");
    const start = from - (before.length - before.trimEnd().length);
    const end = to + after.length - after.trimStart().length;
    tr.replaceRange(start, end, new Slice(content, 0, 0));
  }
  tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(to)), -1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

/**
 * Takes the suggestion away, stopping it if it's still being written. The
 * text it was about is selected again, so another command is a click away.
 */
export function discardSuggestion(view: EditorView): boolean {
  const suggestion = writingSuggestion(view.state);
  if (!suggestion) return false;
  if (suggestion.status === "writing") suggestion.stop();
  const { doc } = view.state;
  const selection = TextSelection.between(doc.resolve(suggestion.from), doc.resolve(suggestion.to));
  view.dispatch(view.state.tr.setMeta(key, null).setSelection(selection));
  view.focus();
  return true;
}

/** Draws the suggestion: the old text marked, and the new text after it. */
function decorations(state: EditorState, imageSrc: (src: string) => string): DecorationSet | null {
  const suggestion = writingSuggestion(state);
  if (!suggestion || suggestion.status === "failed") return null;
  const { from, to, content } = suggestion;
  const blocks = suggestion.kind === "blocks";
  // Until there's something to read, the text only shows it's being worked on.
  const old = { class: content ? "page-suggestion-old" : "page-suggestion-waiting" };
  const drawn: Decoration[] = [];
  if (blocks) {
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (pos >= from) drawn.push(Decoration.node(pos, pos + node.nodeSize, old));
      // Only the blocks themselves, not what's in them.
      return pos < from;
    });
  } else {
    drawn.push(Decoration.inline(from, to, old));
  }
  if (content) {
    const inline = isInline(content);
    // Blocks for a line of text go under that line.
    const at = blocks || inline ? to : state.doc.resolve(to).after();
    const show = () => {
      const dom = document.createElement(inline ? "span" : "div");
      dom.className = "page-suggestion-new";
      dom.append(DOMSerializer.fromSchema(state.schema).serializeFragment(content));
      for (const image of dom.querySelectorAll("img")) image.src = imageSrc(image.getAttribute("src") ?? "");
      return dom;
    };
    // Before the cursor, which was put after the text.
    drawn.push(Decoration.widget(at, show, { key: `suggestion-${suggestion.id}-${suggestion.version}`, side: -1 }));
  }
  return DecorationSet.create(state.doc, drawn);
}

/**
 * Keeps the suggestion and draws it. ⌘↩ accepts it and Escape discards it.
 * `imageSrc` is where an image's file is, as for the page's own images.
 */
export function writingPlugin(imageSrc: (src: string) => string = (src) => src): Plugin {
  return new Plugin<Suggestion | null>({
    key,
    state: {
      init: () => null,
      apply(tr, suggestion) {
        const next = tr.getMeta(key) as Suggestion | null | undefined;
        if (next !== undefined) return next;
        if (!suggestion || !tr.docChanged) return suggestion;
        // An edit elsewhere moves it along; one in the text it's about ends it.
        const from = tr.mapping.map(suggestion.from, 1);
        const to = tr.mapping.map(suggestion.to, -1);
        if (from >= to || !tr.doc.slice(from, to).eq(suggestion.old)) return null;
        return { ...suggestion, from, to };
      },
    },
    props: {
      decorations: (state) => decorations(state, imageSrc),
      handleKeyDown(view, event) {
        if (!writingSuggestion(view.state)) return false;
        if (event.key === "Escape") return discardSuggestion(view);
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) return acceptSuggestion(view);
        return false;
      },
    },
  });
}
