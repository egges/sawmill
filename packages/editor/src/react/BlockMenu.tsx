import { useEffect, useRef, useState } from "react";
import { type Block, blockStartingAt, focusBlock, moveBlockStep } from "../blocks.ts";
import { formatState } from "../commands.ts";
import { type ColorKind, colorBetween, hasColorableText } from "../colors.ts";
import { ColorMenu, colorChoices } from "./ColorMenu.tsx";
import type { PageEditor } from "../editor.ts";
import { BLOCKS } from "./blocks.ts";
import { placeBeside, showRow } from "../placement.ts";
import { type Line, useMenuPlacement } from "./position.ts";
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon, ColorIcon, CopyIcon, DuplicateIcon, HighlighterIcon, TrashIcon, TurnIntoIcon } from "./icons.tsx";

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = MAC ? "⌘" : "Ctrl+";
const SHIFT = MAC ? "⇧" : "Shift+";

/** Blocks "Turn into" works on: ones made of text. */
const TURNABLE = new Set(["paragraph", "heading", "list_item", "toggle", "blockquote", "callout", "code_block"]);

type Submenu = "turnInto" | ColorKind;

interface Action {
  id: string;
  label: string;
  icon: React.ReactNode;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  /** Opens a submenu beside the row (`run` opens it from the keyboard). */
  submenu?: boolean;
  run: () => void;
}

/** What the grip's menu does to a block: turn into, colour, background, duplicate, copy, move, delete. */
export function BlockMenu({ editor, block, anchor, onClose }: {
  editor: PageEditor;
  block: Block;
  /** Where the block's handle is, in window coordinates: the menu opens below it, or above. */
  anchor: () => Line;
  onClose: () => void;
}) {
  const { view, commands } = editor;
  const menu = useRef<HTMLDivElement>(null);
  const submenu = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  // The open submenu, and its active row (-1 for none, when opened by the pointer).
  const [sub, setSub] = useState<{ id: Submenu; row: number } | null>(null);
  const colorSub = sub && sub.id !== "turnInto" ? { id: sub.id, row: sub.row } : null;

  const current = () => blockStartingAt(view.state.doc, block.pos) ?? block;
  const canTurn = TURNABLE.has(block.node.type.name) && (block.node.type.name !== "heading" || block.node.attrs.level <= 3);
  // The block's type as the menus name it: read as if the cursor were inside it.
  const inside = canTurn ? focusBlock(view.state, block) : null;
  const format = inside ? formatState(view.state.apply(inside)).block : null;
  const turnOptions = BLOCKS.filter((b) => b.turnInto);
  const canColor = hasColorableText(block.node);
  const color = (kind: ColorKind) => colorBetween(view.state.doc, block.pos, block.pos + block.node.nodeSize, kind);
  // A submenu opens on the block's own kind or colour, as Notion's do.
  const opening = (id: Submenu) =>
    Math.max(0, id === "turnInto" ? turnOptions.findIndex((b) => b.format === format) : colorChoices(id).findIndex((c) => c.color === color(id)));
  const rows = (id: Submenu) => (id === "turnInto" ? turnOptions : colorChoices(id)).length;

  const done = (run: () => void) => () => {
    run();
    onClose();
  };
  const actions: Action[] = [
    ...(canTurn ? [{ id: "turnInto", label: "Turn into", icon: <TurnIntoIcon />, submenu: true, run: () => setSub({ id: "turnInto", row: opening("turnInto") }) }] : []),
    ...(canColor
      ? [
          { id: "text", label: "Text colour", icon: <ColorIcon />, submenu: true, run: () => setSub({ id: "text", row: opening("text") }) },
          { id: "background", label: "Background", icon: <HighlighterIcon />, submenu: true, run: () => setSub({ id: "background", row: opening("background") }) },
        ]
      : []),
    { id: "duplicate", label: "Duplicate", icon: <DuplicateIcon />, shortcut: `${MOD}D`, run: done(() => commands.duplicateBlock(current())) },
    { id: "copy", label: "Copy", icon: <CopyIcon />, shortcut: `${MOD}C`, run: done(() => copyBlock(editor, current())) },
    {
      id: "up",
      label: "Move up",
      icon: <ArrowUpIcon />,
      shortcut: `${MOD}${SHIFT}↑`,
      disabled: !moveBlockStep(view.state, block, -1),
      run: done(() => commands.moveBlock(current(), -1)),
    },
    {
      id: "down",
      label: "Move down",
      icon: <ArrowDownIcon />,
      shortcut: `${MOD}${SHIFT}↓`,
      disabled: !moveBlockStep(view.state, block, 1),
      run: done(() => commands.moveBlock(current(), 1)),
    },
    { id: "delete", label: "Delete", icon: <TrashIcon />, shortcut: "Del", danger: true, run: done(() => commands.deleteBlock(current())) },
  ];

  // Both inside the window. The submenu goes beside its row, on the side with room.
  useMenuPlacement(menu, anchor);
  useMenuPlacement(submenu, sub ? () => submenu.current!.parentElement!.getBoundingClientRect() : null, placeBeside);

  useEffect(() => {
    // Placed already, so focusing it doesn't scroll the page.
    menu.current?.focus({ preventScroll: true });
  }, []);

  // Keep the active row in view: the submenu scrolls when it's taller than the window.
  useEffect(() => {
    const submenu = menu.current?.querySelector(".page-block-submenu");
    const row = submenu?.querySelector(".active") ?? submenu?.querySelector('[aria-checked="true"]');
    showRow(submenu, row);
  }, [sub]);

  // Clicking anywhere else closes it.
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [onClose]);

  const pick = (id: Submenu, index: number) => {
    if (id === "turnInto") {
      const option = turnOptions[index];
      if (option) commands.turnBlockInto(current(), option.format);
    } else {
      const choice = colorChoices(id)[index];
      if (choice) commands.colorBlock(current(), id, choice.color);
    }
    onClose();
  };

  const step = (from: number, by: number, length: number, skip: (i: number) => boolean) => {
    let i = from;
    for (let n = 0; n < length; n++) {
      i = (i + by + length) % length;
      if (!skip(i)) return i;
    }
    return from;
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const length = sub ? rows(sub.id) : actions.length;
    const skip = (i: number) => !sub && !!actions[i].disabled;
    const at = sub ? sub.row : active;
    const set = (i: number) => (sub ? setSub({ ...sub, row: i }) : setActive(i));
    switch (event.key) {
      case "ArrowDown":
        set(step(at, 1, length, skip));
        break;
      case "ArrowUp":
        set(step(at, -1, length, skip));
        break;
      case "ArrowRight":
        if (!sub && actions[active]?.submenu) actions[active].run();
        break;
      case "ArrowLeft":
        if (sub) setSub(null);
        break;
      case "Enter":
      case " ":
        if (sub) pick(sub.id, sub.row);
        else if (!actions[active].disabled) actions[active].run();
        break;
      case "Escape":
        if (sub) setSub(null);
        else onClose();
        break;
      case "Backspace":
      case "Delete":
        if (!sub) actions.find((a) => a.id === "delete")!.run();
        break;
      default:
        // ⌘D and ⌘C work here too.
        if ((MAC ? event.metaKey : event.ctrlKey) && (event.key === "d" || event.key === "c")) {
          actions.find((a) => a.id === (event.key === "d" ? "duplicate" : "copy"))!.run();
          break;
        }
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={menu}
      className="page-menu page-block-menu"
      role="menu"
      aria-label="Block"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {actions.map((action, index) => (
        <div key={action.id} className="page-block-menu-row">
          <button
            type="button"
            role="menuitem"
            className={[index === active && !sub ? "active" : "", action.danger ? "danger" : ""].join(" ").trim() || undefined}
            disabled={action.disabled}
            aria-haspopup={action.submenu ? "menu" : undefined}
            aria-expanded={action.submenu ? sub?.id === action.id : undefined}
            onMouseEnter={() => {
              setActive(index);
              setSub(action.submenu ? { id: action.id as Submenu, row: sub?.id === action.id ? sub.row : -1 } : null);
            }}
            onClick={action.run}
          >
            <span className="page-block-menu-icon">{action.icon}</span>
            <span className="page-menu-label">{action.label}</span>
            {action.shortcut && <kbd>{action.shortcut}</kbd>}
            {action.submenu && <ChevronRightIcon size={14} />}
          </button>
          {action.id === "turnInto" && sub?.id === "turnInto" && (
            <div ref={submenu} className="page-menu page-block-submenu" role="menu" aria-label="Turn into">
              {turnOptions.map((option, i) => (
                <button
                  key={option.format}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.format === format}
                  className={i === sub.row ? "active" : undefined}
                  onMouseEnter={() => setSub({ id: "turnInto", row: i })}
                  onClick={() => pick("turnInto", i)}
                >
                  <span className="page-menu-icon">{option.icon}</span>
                  <span className="page-menu-label">{option.label}</span>
                  {option.format === format && <span className="page-block-menu-current">✓</span>}
                </button>
              ))}
            </div>
          )}
          {colorSub?.id === action.id && (
            <ColorMenu
              menuRef={submenu}
              className="page-block-submenu"
              kind={colorSub.id}
              current={color(colorSub.id)}
              active={colorSub.row}
              onHover={(i) => setSub({ ...colorSub, row: i })}
              onPick={(picked) => pick(colorSub.id, colorChoices(colorSub.id).findIndex((c) => c.color === picked))}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Copies the block: as the editor copies a selection (so pasting it into a
 * page keeps its formatting), with its Markdown as the plain text.
 */
function copyBlock(editor: PageEditor, block: Block) {
  const { view, commands } = editor;
  const markdown = commands.blockMarkdown(block);
  commands.selectBlock(block);
  view.focus();
  // Runs after the editor's own copy handler, and replaces its plain text.
  const onCopy = (event: ClipboardEvent) => {
    event.clipboardData?.setData("text/plain", markdown);
    event.preventDefault();
  };
  window.addEventListener("copy", onCopy);
  try {
    if (!document.execCommand("copy")) void navigator.clipboard?.writeText(markdown);
  } finally {
    window.removeEventListener("copy", onCopy);
  }
}
