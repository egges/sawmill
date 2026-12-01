import { useEffect, useRef, useState } from "react";
import { TextSelection } from "@milkdown/kit/prose/state";
import { type InlineFormat, formatState } from "../commands.ts";
import type { PageEditor } from "../editor.ts";
import { type Writer, writingSuggestion, writingTarget } from "../writing.ts";
import { type ColorKind, colorAt } from "../colors.ts";
import { AiMenu } from "./AiMenu.tsx";
import { ColorMenu } from "./ColorMenu.tsx";
import { BLOCKS } from "./blocks.ts";
import { firstLine } from "./geometry.ts";
import { HighlighterIcon, SparklesIcon } from "./icons.tsx";
import { placeToolbar, showRow } from "../placement.ts";
import { useMenuPlacement } from "./position.ts";

const INLINE: { format: InlineFormat; label: string; icon: string; shortcut?: string }[] = [
  { format: "bold", label: "Bold", icon: "B", shortcut: "⌘B" },
  { format: "italic", label: "Italic", icon: "I", shortcut: "⌘I" },
  { format: "strikethrough", label: "Strikethrough", icon: "S" },
  { format: "code", label: "Code", icon: "</>", shortcut: "⌘E" },
];

// Buttons must not take focus from the editor, or the selection disappears.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

/**
 * Formatting toolbar shown above a text selection. With a `writer` it
 * starts with the writing commands: the AI rewrites the selection, and what
 * it writes shows as a suggestion (SuggestionBar.tsx).
 */
export function SelectionToolbar({ editor, container, writer }: {
  editor: PageEditor;
  container: React.RefObject<HTMLDivElement | null>;
  writer?: Writer;
}) {
  const { view, commands } = editor;
  const { selection } = view.state;
  const [turnIntoOpen, setTurnIntoOpen] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  // The open colour menu: text colours or backgrounds.
  const [colorMenuOpen, setColorMenuOpen] = useState<ColorKind | null>(null);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  // The instruction being typed for "Ask AI…".
  const [askDraft, setAskDraft] = useState<string | null>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const askInput = useRef<HTMLInputElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const turnIntoMenu = useRef<HTMLDivElement>(null);
  const colorMenu = useRef<HTMLDivElement>(null);
  const format = formatState(view.state);

  const canWrite = !!writer && writingTarget(view.state) !== null;
  // Formatting is for selected text, outside code. The writing commands also
  // take the cells of a table selected as cells.
  const canFormat = selection instanceof TextSelection && !format.inCode;
  const visible =
    !selection.empty &&
    (canFormat || canWrite) &&
    // A suggestion has its own bar, in this one's place.
    !writingSuggestion(view.state) &&
    (view.hasFocus() || linkDraft !== null || askDraft !== null);

  // Close the sub-menus when the toolbar goes away or the selection moves.
  const selectionKey = `${selection.from}-${selection.to}`;
  useEffect(() => {
    setTurnIntoOpen(false);
    setAiMenuOpen(false);
    setColorMenuOpen(null);
  }, [selectionKey]);
  useEffect(() => {
    if (!visible) {
      setLinkDraft(null);
      setAskDraft(null);
    }
  }, [visible]);
  // The block's own kind is marked in the menu: keep it in view when the menu scrolls.
  useEffect(() => {
    if (turnIntoOpen) showRow(turnIntoMenu.current, turnIntoMenu.current?.querySelector(".active"));
  }, [turnIntoOpen]);
  useEffect(() => {
    if (linkDraft !== null) linkInput.current?.focus();
  }, [linkDraft !== null]);
  useEffect(() => {
    if (askDraft !== null) askInput.current?.focus();
  }, [askDraft !== null]);

  // Inside the window: below the selection when there's no room above it,
  // and the Turn into menu above its button when there's none below.
  useMenuPlacement(toolbar, visible ? () => firstLine(view, selection.from, selection.to) : null, placeToolbar);
  useMenuPlacement(turnIntoMenu, turnIntoOpen ? () => turnIntoMenu.current!.previousElementSibling!.getBoundingClientRect() : null);
  useMenuPlacement(colorMenu, colorMenuOpen ? () => colorMenu.current!.previousElementSibling!.getBoundingClientRect() : null);

  if (!visible || !container.current) return null;
  const current = BLOCKS.find((b) => b.format === format.block);

  const applyLink = (href: string) => {
    commands.setLink(href.trim());
    setLinkDraft(null);
    view.focus();
  };

  const write = (label: string, instruction: string) => {
    setAiMenuOpen(false);
    setAskDraft(null);
    if (writer && instruction.trim()) commands.rewrite(writer, label, instruction.trim());
    view.focus();
  };

  return (
    <div ref={toolbar} className="page-toolbar" role="toolbar" aria-label="Formatting">
      {askDraft !== null ? (
        <form
          className="page-toolbar-link"
          onSubmit={(e) => {
            e.preventDefault();
            write("Ask AI", askDraft);
          }}
        >
          <input
            ref={askInput}
            type="text"
            aria-label="What the AI should do with the selected text"
            placeholder="Tell the AI what to do with this text"
            value={askDraft}
            onChange={(e) => setAskDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setAskDraft(null);
                view.focus();
              }
            }}
          />
          <button type="submit" disabled={!askDraft.trim()}>
            Ask
          </button>
        </form>
      ) : linkDraft !== null ? (
        <form
          className="page-toolbar-link"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink(linkDraft);
          }}
        >
          <input
            ref={linkInput}
            // Text, not type="url": that silently refuses "example.com" or a link to a page.
            type="text"
            inputMode="url"
            spellCheck={false}
            autoCapitalize="off"
            placeholder="Paste or type a link"
            value={linkDraft}
            onChange={(e) => setLinkDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setLinkDraft(null);
                view.focus();
              }
            }}
          />
          <button type="submit">Apply</button>
          {format.link && (
            <button type="button" onClick={() => applyLink("")}>
              Remove
            </button>
          )}
        </form>
      ) : (
        <>
          {canWrite && (
            <>
              <div className="page-toolbar-group">
                <button
                  type="button"
                  className="page-toolbar-ai"
                  aria-haspopup="menu"
                  aria-expanded={aiMenuOpen}
                  onMouseDown={keepFocus}
                  onClick={() => {
                    setTurnIntoOpen(false);
                    setColorMenuOpen(null);
                    setAiMenuOpen((open) => !open);
                  }}
                >
                  <SparklesIcon /> AI <span aria-hidden>▾</span>
                </button>
                {aiMenuOpen && (
                  <AiMenu
                    onWrite={write}
                    onAsk={() => {
                      setAiMenuOpen(false);
                      setAskDraft("");
                    }}
                  />
                )}
              </div>
              {canFormat && <span className="page-toolbar-separator" />}
            </>
          )}
          {canFormat && (
            <>
            <div className="page-toolbar-group">
              <button
                type="button"
                className="page-toolbar-turn-into"
                aria-haspopup="menu"
                aria-expanded={turnIntoOpen}
                onMouseDown={keepFocus}
                onClick={() => {
                  setAiMenuOpen(false);
                  setColorMenuOpen(null);
                  setTurnIntoOpen((open) => !open);
                }}
              >
                {current?.label ?? "Turn into"} <span aria-hidden>▾</span>
              </button>
              {turnIntoOpen && (
                <div ref={turnIntoMenu} className="page-menu page-toolbar-menu" role="menu">
                  {BLOCKS.filter((b) => b.turnInto).map((block) => (
                    <button
                      key={block.format}
                      type="button"
                      role="menuitem"
                      className={block.format === format.block ? "active" : undefined}
                      onMouseDown={keepFocus}
                      onClick={() => {
                        commands.setBlock(block.format);
                        setTurnIntoOpen(false);
                      }}
                    >
                      <span className="page-menu-icon">{block.icon}</span>
                      {block.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <span className="page-toolbar-separator" />
            {INLINE.map(({ format: f, label, icon, shortcut }) => (
              <button
                key={f}
                type="button"
                className={`page-toolbar-${f}${format.inline.has(f) ? " active" : ""}`}
                aria-label={label}
                aria-pressed={format.inline.has(f)}
                title={shortcut ? `${label} (${shortcut})` : label}
                onMouseDown={keepFocus}
                onClick={() => commands.toggle(f)}
              >
                {icon}
              </button>
            ))}
            <button
              type="button"
              className={format.link ? "active" : undefined}
              aria-label="Link"
              title="Link"
              onMouseDown={keepFocus}
              onClick={() => setLinkDraft(format.link ?? "")}
            >
              Link
            </button>
            {(["text", "background"] as const).map((kind) => {
              const color = colorAt(view.state, kind);
              const label = kind === "text" ? "Text colour" : "Background";
              return (
                <div key={kind} className="page-toolbar-group">
                  <button
                    type="button"
                    className={`page-toolbar-color page-toolbar-${kind}`}
                    aria-label={label}
                    title={label}
                    aria-haspopup="menu"
                    aria-expanded={colorMenuOpen === kind}
                    onMouseDown={keepFocus}
                    onClick={() => {
                      setAiMenuOpen(false);
                      setTurnIntoOpen(false);
                      setColorMenuOpen((open) => (open === kind ? null : kind));
                    }}
                  >
                    <span className="page-toolbar-color-icon" color={color ?? undefined}>
                      {kind === "text" ? "A" : <HighlighterIcon />}
                    </span>{" "}
                    <span aria-hidden>▾</span>
                  </button>
                  {colorMenuOpen === kind && (
                    <ColorMenu
                      menuRef={colorMenu}
                      className="page-toolbar-menu"
                      kind={kind}
                      current={color}
                      onPick={(picked) => {
                        commands.setColor(kind, picked);
                        setColorMenuOpen(null);
                      }}
                    />
                  )}
                </div>
              );
            })}
            </>
          )}
        </>
      )}
    </div>
  );
}
