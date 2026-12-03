// Where the window goes when what it shows goes away. For now only one
// rule: after an agent is deleted (see "Navigation rules" in the roadmap).
import type { AgentSummary } from "./api.ts";

/**
 * The agent to show once agent `id` of `space` is gone: the one after it in
 * its space's list, else the one before it, else the first of another open
 * space (in `spaces` order). Null when there's no other agent: then the Inbox.
 */
export function agentInstead(
  agents: Record<string, AgentSummary[]>,
  spaces: string[],
  space: string,
  id: string,
): { space: string; agent: string } | null {
  const list = agents[space] ?? [];
  const at = list.findIndex((a) => a.id === id);
  const neighbour = at < 0 ? undefined : (list[at + 1] ?? list[at - 1]);
  if (neighbour) return { space, agent: neighbour.id };
  for (const other of spaces) {
    const first = (agents[other] ?? []).find((a) => other !== space || a.id !== id);
    if (first) return { space: other, agent: first.id };
  }
  return null;
}
