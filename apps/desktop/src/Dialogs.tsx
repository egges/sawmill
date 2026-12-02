// Questions and notices in the app's own look, in place of the system's
// message boxes: they match the rest of the window, and carry over to a
// web or phone version. Call `ask` or `message` from anywhere; `<Dialogs />`
// (mounted once, in main.tsx) shows them one at a time.
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

type Open = {
  id: number;
  title: string;
  /** Paragraphs split on blank lines; a single line break stays one. */
  text: string;
  okLabel: string;
  /** None for a notice, which has only the one button. */
  cancelLabel?: string;
  /** The answer deletes or loses something: its button is red. */
  danger?: boolean;
  answer: (ok: boolean) => void;
};

let queue: Open[] = [];
let opened = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function show(dialog: Omit<Open, "id" | "answer">): Promise<boolean> {
  return new Promise((resolve) => {
    const answer = (ok: boolean) => {
      queue = queue.filter((d) => d !== open);
      listeners.forEach((l) => l());
      resolve(ok);
    };
    const open = { ...dialog, id: ++opened, answer };
    queue = [...queue, open];
    listeners.forEach((l) => l());
  });
}

/** A yes-or-no question: true when the person chose `okLabel`. */
export function ask(
  text: string,
  options: { title: string; okLabel: string; cancelLabel?: string; danger?: boolean },
): Promise<boolean> {
  return show({ cancelLabel: "Cancel", ...options, text });
}

/** A notice; resolves once it's closed. */
export async function message(text: string, options: { title: string; okLabel?: string }): Promise<void> {
  await show({ okLabel: "OK", ...options, text });
}

/** Shows the first open question or notice. */
export function Dialogs() {
  const first = useSyncExternalStore(subscribe, () => queue[0]);
  return first ? <Dialog key={first.id} dialog={first} /> : null;
}

function Dialog({ dialog }: { dialog: Open }) {
  const id = useId();
  // Focus goes back to where it was (the page, say) once it's answered;
  // taken while rendering, before the button takes it.
  const [before] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    },
    [before],
  );
  const { title, text, okLabel, cancelLabel, danger, answer } = dialog;
  return createPortal(
    <div className="overlay" onMouseDown={() => answer(false)}>
      <div
        className="dialog confirm"
        role="alertdialog"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        onKeyDown={(e) => {
          if (e.key === "Escape") answer(false);
          e.stopPropagation();
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id={`${id}-title`}>{title}</h2>
        <div id={`${id}-text`} className="dialog-text">
          {text.split("\n\n").map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        <div className="row end">
          {cancelLabel && (
            <button className="button" onClick={() => answer(false)}>
              {cancelLabel}
            </button>
          )}
          <button
            className={`button ${danger ? "danger" : "primary"}`}
            ref={(el) => el?.focus()}
            onClick={() => answer(true)}
          >
            {okLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
