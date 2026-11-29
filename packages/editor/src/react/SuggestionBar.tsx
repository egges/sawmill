import { useRef } from "react";
import type { PageEditor } from "../editor.ts";
import { placeToolbar } from "../placement.ts";
import { writingSuggestion } from "../writing.ts";
import { firstLine } from "./geometry.ts";
import { SparklesIcon } from "./icons.tsx";
import { useMenuPlacement } from "./position.ts";

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const ACCEPT_KEY = MAC ? "⌘↩" : "Ctrl+↩";

// The cursor stays in the page, so its keys (⌘↩, Escape) keep working.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

/**
 * The bar over a suggestion from a writing command (writing.ts), where the
 * formatting toolbar was: what's being written and "Stop", then "Accept"
 * and "Discard", or why there's nothing to accept.
 */
export function SuggestionBar({ editor, container }: {
  editor: PageEditor;
  container: React.RefObject<HTMLDivElement | null>;
}) {
  const { view, commands } = editor;
  const suggestion = writingSuggestion(view.state);
  const bar = useRef<HTMLDivElement>(null);
  useMenuPlacement(bar, suggestion ? () => firstLine(view, suggestion.from, suggestion.to) : null, placeToolbar);

  if (!suggestion || !container.current) return null;
  const { status, label, problem } = suggestion;
  return (
    <div ref={bar} className="page-toolbar page-suggestion-bar" role="toolbar" aria-label="AI suggestion">
      {status === "failed" ? (
        <span className="page-suggestion-problem" role="alert">
          {problem}
        </span>
      ) : (
        <span className={`page-suggestion-label${status === "writing" ? " writing" : ""}`} aria-live="polite">
          <SparklesIcon /> {status === "writing" ? `${label}…` : label}
        </span>
      )}
      <span className="page-toolbar-separator" />
      {status === "ready" && (
        <button type="button" className="page-suggestion-accept" title={`Accept (${ACCEPT_KEY})`} onMouseDown={keepFocus} onClick={() => commands.acceptSuggestion()}>
          Accept
        </button>
      )}
      <button type="button" title={`${status === "writing" ? "Stop" : status === "ready" ? "Discard" : "Close"} (Esc)`} onMouseDown={keepFocus} onClick={() => commands.discardSuggestion()}>
        {status === "writing" ? "Stop" : status === "ready" ? "Discard" : "Close"}
      </button>
    </div>
  );
}
