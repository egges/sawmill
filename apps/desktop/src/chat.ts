// The AI chat's logic, apart from how it looks (ChatPanel.tsx): an answer
// as it grows, its Markdown as HTML, and what it did in words.
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import type { ChatProgress, ChatStep, ChatTurn, PageSummary } from "./api.ts";

/** The turn for a question that was just asked, before anything came back. */
export function asked(question: string, now = Date.now()): ChatTurn {
  return { question, asked: now, answer: "", steps: [], stopped: false };
}

/** `turn` with the next thing that happened. */
export function withProgress(turn: ChatTurn, progress: ChatProgress): ChatTurn {
  return progress.type === "text"
    ? { ...turn, answer: turn.answer + progress.text }
    : { ...turn, steps: [...turn.steps, progress.step] };
}

/**
 * An answer's Markdown as HTML. HTML written in the answer shows as text
 * and links only keep safe addresses (micromark's defaults), so the result
 * can be put in the window as it is. Half an answer is fine too.
 */
export function answerHtml(markdown: string): string {
  return micromark(markdown, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
}

/** "Read “Roadmap”", "Looked through the pages". */
export function stepLabel(step: ChatStep): string {
  return step.what ? `${step.did} “${step.what}”` : step.did;
}

/**
 * When a chat was last asked in, for the list of chats: the time for
 * today, "Yesterday", or the date (with its year when that isn't this one).
 */
export function chatWhen(asked: number, now = Date.now(), locale?: string): string {
  const then = new Date(asked);
  const today = new Date(now);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(today) - midnight(then)) / 86_400_000);
  if (days <= 0) return then.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  const year = then.getFullYear() === today.getFullYear() ? {} : ({ year: "numeric" } as const);
  return then.toLocaleDateString(locale, { day: "numeric", month: "short", ...year });
}

/** "1 step", "3 steps". */
export function stepsLabel(steps: ChatStep[]): string {
  return steps.length === 1 ? "1 step" : `${steps.length} steps`;
}

/**
 * The pages an answer made or changed, each once, in the order it got to
 * them, by the title they have now. One that's gone since is left out:
 * there's nothing to open.
 */
export function changedPages(steps: ChatStep[], pages: PageSummary[]): { id: string; title: string }[] {
  const changed: { id: string; title: string }[] = [];
  for (const step of steps) {
    if (!step.changed || step.failed || !step.page || changed.some((p) => p.id === step.page)) continue;
    const page = pages.find((p) => p.id === step.page);
    if (page) changed.push({ id: page.id, title: page.title || "Untitled" });
  }
  return changed;
}
