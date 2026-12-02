// A small box floating over the bottom of the window while answers from
// the Inbox are held back (`Held` in inbox.ts): it says they're about to
// go, runs down a line for the time left, and takes them back with "Undo".
// It rises in when they're held and sinks away when they've gone.
import { useState } from "react";
import { HOLD_MS, type ItemAnswer } from "./inbox.ts";
import { keysLabel } from "./shortcuts.ts";
import { useSlide } from "./slide.ts";

export function SendingNote({ held, onUndo }: { held: ItemAnswer[]; onUndo: () => void }) {
  const slide = useSlide<HTMLDivElement>(held.length > 0);
  // What it said while it leaves, when nothing is held any more.
  const [shown, setShown] = useState(held);
  if (held.length && held !== shown) setShown(held);
  if (!slide.mounted) return null;
  return (
    <div ref={slide.ref} className={`sending-note${slide.closing ? " closing" : ""}`} role="status">
      <span>
        {shown.length === 1
          ? "Your answer goes to its agent in a moment."
          : `Your ${shown.length} answers go to their agents in a moment.`}
      </span>
      <button
        className="button small"
        title={`Take ${shown.length === 1 ? "it" : "them"} back (${keysLabel("mod+z")})`}
        disabled={slide.closing}
        onClick={onUndo}
      >
        Undo
      </button>
      {/* A new round starts the line again. */}
      {!slide.closing && (
        <span key={shown.map((a) => a.id).join("\n")} className="sending-time" style={{ animationDuration: `${HOLD_MS}ms` }} />
      )}
    </div>
  );
}
