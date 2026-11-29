// How Settings › AI shows a provider: one line about where it stands, and
// what the person can do next.
import type { AiProvider } from "./api.ts";

export type AiAction = "get" | "check" | "signIn" | "connect" | "try" | "disconnect";

export interface AiCard {
  line: string;
  tone: "muted" | "good" | "problem";
  /** The main thing to do first. */
  actions: AiAction[];
}

export function aiCard({ status, connected }: AiProvider): AiCard {
  // Something connected earlier can always be let go, whatever became of it.
  const leave: AiAction[] = connected ? ["disconnect"] : [];
  switch (status.state) {
    case "missing":
      return { line: "Not on this computer yet.", tone: "muted", actions: ["get", "check", ...leave] };
    case "signedOut":
      return { line: "Installed, but not signed in.", tone: "muted", actions: ["signIn", ...leave] };
    case "broken":
      return { line: status.problem, tone: "problem", actions: ["check", ...leave] };
    case "ready": {
      const who = [status.account, status.plan].filter(Boolean).join(" · ");
      return connected
        ? { line: who ? `Connected · ${who}` : "Connected", tone: "good", actions: ["try", "disconnect"] }
        : { line: who ? `Signed in as ${who}` : "Signed in", tone: "muted", actions: ["connect"] };
    }
  }
}

/** What "Try it" asks: an answer that proves the AI can read this workspace. */
export const TRY_PROMPT = "Say hello in one short sentence, and say how many pages this workspace has.";
