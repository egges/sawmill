// The Inbox's logic, apart from how it looks (InboxView.tsx): every open
// space's items in one list, an item's blocks as the window draws them, and
// when it was made or updated in words (agents-design.md, "Inbox items").
import type { InboxItem } from "./api.ts";
import { chatWhen } from "./chat.ts";

/** An item with the space its agent lives in, by folder. */
export interface SpaceItem extends InboxItem {
  space: string;
}

/** Which item is open: ids alone, so it stays open while the list is read again. */
export interface ItemRef {
  space: string;
  agent: string;
  id: string;
}

export const sameItem = (a: ItemRef, b: ItemRef) => a.space === b.space && a.agent === b.agent && a.id === b.id;

/** An item among every space's, in a word: a list's key, and which card the keyboard is on. */
export const itemKey = (item: ItemRef) => `${item.space}\n${item.agent}\n${item.id}`;

/** Every space's items in one list, the last updated first. */
export function allItems(bySpace: Record<string, InboxItem[]>, spaces: string[]): SpaceItem[] {
  return spaces
    .flatMap((space) => (bySpace[space] ?? []).map((item) => ({ ...item, space })))
    .sort((a, b) => b.updated - a.updated || a.id.localeCompare(b.id));
}

/** The items in the order the Inbox lists them: what waits for a person, then what's only to read. */
export function grouped(items: SpaceItem[]): { title: string; items: SpaceItem[] }[] {
  return [
    { title: "Needs you", items: items.filter(needsYou) },
    { title: "To read", items: items.filter((item) => !needsYou(item)) },
  ].filter((group) => group.items.length > 0);
}

/** Whether an item waits for a person: it says why, or has something to answer. */
const needsYou = (item: InboxItem) => !!item.needs || !!decisionOf(item.decision);

/**
 * The one thing an item asks: options to choose one of, or several when
 * `multiple`; one alone is something to agree to. Where there's a choice,
 * its agent may say which it recommends.
 */
export interface Decision {
  question: string;
  options: { label: string; detail?: string; recommended?: true }[];
  multiple: boolean;
}

/** An item's decision as written by its agent; null when it asks nothing this version can show. */
export function decisionOf(raw: unknown): Decision | null {
  const asked = (raw ?? {}) as { question?: unknown; options?: unknown; multiple?: unknown };
  if (typeof asked.question !== "string") return null;
  const written = (Array.isArray(asked.options) ? asked.options : []).filter(
    (option: { label?: unknown } | null) => typeof option?.label === "string",
  ) as { label: string; detail?: unknown; recommended?: unknown }[];
  if (!written.length) return null;
  const multiple = asked.multiple === true && written.length > 1;
  // One of several is recommended, or some of them where several can be chosen.
  const recommended = written.filter((option) => option.recommended === true).slice(0, multiple ? undefined : 1);
  const options = written.map((option) => ({
    label: option.label,
    ...(typeof option.detail === "string" ? { detail: option.detail } : {}),
    ...(written.length > 1 && recommended.includes(option) ? { recommended: true as const } : {}),
  }));
  return { question: asked.question, options, multiple };
}

/** An answer as the agent's chat shows it, on one line with what was asked: "Which hook? Use A". */
export function saidOf(decision: Decision, options: string[]): string {
  return `${decision.question} ${options.join(", ")}`;
}

/** An item's answer on its way to its agent: the options chosen, by their labels, and `said`, the answer as the agent's chat shows it. */
export interface ItemAnswer extends ItemRef {
  options: string[];
  said: string;
}

/**
 * What the person chose in the decisions they touched, by `pickKey`. One
 * they haven't touched has what its agent recommends chosen.
 */
export type Picks = Record<string, string[]>;

/** An item as it stands now: once its agent updates it, what was chosen in it before no longer counts. */
export const pickKey = (item: SpaceItem) => `${itemKey(item)}\n${item.updated}`;

/**
 * The options chosen in an item's decision: the person's choice, or else
 * what its agent recommends; none when neither. In the item's order, and
 * only what it offers.
 */
export function chosenIn(item: SpaceItem, decision: Decision, picks: Picks): string[] {
  const picked =
    picks[pickKey(item)] ?? decision.options.filter((option) => option.recommended).map((option) => option.label);
  return decision.options.map((option) => option.label).filter((label) => picked.includes(label));
}

/**
 * The answers to send for all of `items` that have something to choose,
 * each with what's chosen in it; `ready` once something is chosen in every
 * one. An item with one option alone, to agree to, is answered by itself.
 */
export function answersFor(items: SpaceItem[], picks: Picks): { answers: ItemAnswer[]; ready: boolean } {
  const answers = items.flatMap((item) => {
    const decision = decisionOf(item.decision);
    if (!decision || decision.options.length < 2) return [];
    const options = chosenIn(item, decision, picks);
    return [{ space: item.space, agent: item.agent, id: item.id, options, said: saidOf(decision, options) }];
  });
  return { answers, ready: answers.length > 0 && answers.every((answer) => answer.options.length > 0) };
}

/** What a key does in the Inbox: the keyboard on another card, a choice made, answers sent, or an item opened, chatted about or marked done. */
export type InboxAction =
  | { kind: "move"; to: SpaceItem }
  | { kind: "pick"; item: SpaceItem; options: string[] }
  | { kind: "send"; answers: ItemAnswer[] }
  | { kind: "open" | "chat" | "done"; item: SpaceItem };

/**
 * What `key` does (as `KeyboardEvent.key`, in lower case; `mod` with ⌘ or
 * Ctrl held) with `items` listed in this order and the keyboard on the
 * card `cursor`; null when it does nothing. J and K, or the arrows, move
 * between cards; a number chooses that option; Enter sends the card's
 * answer and ⌘Enter everyone's; O opens the item, C chats with its agent
 * and D marks one that's only to read done.
 */
export function keyAction(
  key: string,
  mod: boolean,
  items: SpaceItem[],
  cursor: string | null,
  picks: Picks,
): InboxAction | null {
  if (mod) {
    const all = key === "enter" ? answersFor(items, picks) : null;
    return all?.ready ? { kind: "send", answers: all.answers } : null;
  }
  const at = items.findIndex((item) => itemKey(item) === cursor);
  const step = key === "j" || key === "arrowdown" ? 1 : key === "k" || key === "arrowup" ? -1 : 0;
  if (step) {
    // The first key puts it on the first card.
    const to = items[at < 0 ? 0 : Math.min(Math.max(at + step, 0), items.length - 1)];
    return to ? { kind: "move", to } : null;
  }
  const item = items[at];
  if (!item) return null;
  if (key === "o" || key === "arrowright") return { kind: "open", item };
  if (key === "c") return { kind: "chat", item };
  const decision = decisionOf(item.decision);
  if (!decision) return key === "d" ? { kind: "done", item } : null;
  const chosen = chosenIn(item, decision, picks);
  const { options } = decision;
  if (key === "enter") {
    // One alone is what Enter agrees to.
    const answer = options.length === 1 ? [options[0].label] : chosen;
    if (!answer.length) return null;
    const { space, agent, id } = item;
    return { kind: "send", answers: [{ space, agent, id, options: answer, said: saidOf(decision, answer) }] };
  }
  const option = options.length > 1 && /^[1-9]$/.test(key) ? options[Number(key) - 1] : undefined;
  if (!option) return null;
  // Where several can be chosen, its number ticks it or unticks it.
  const picked = !decision.multiple
    ? [option.label]
    : chosen.includes(option.label)
      ? chosen.filter((label) => label !== option.label)
      : [...chosen, option.label];
  return { kind: "pick", item, options: picked };
}

/** How long an answer waits before it goes to its agent, so it can be taken back. */
export const HOLD_MS = 5000;

/**
 * Answers on their way: held for a moment before `send` gets them, so
 * they can be taken back. One round at a time: a new one sends the one
 * before it right away.
 */
export class Held {
  private held: ItemAnswer[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private changed = new Set<() => void>();

  constructor(private send: (answers: ItemAnswer[]) => void) {}

  /** The answers being held; a new array each time they change. */
  all = (): ItemAnswer[] => this.held;

  subscribe = (listener: () => void) => {
    this.changed.add(listener);
    return () => void this.changed.delete(listener);
  };

  hold(answers: ItemAnswer[]) {
    this.flush();
    this.set(answers);
    this.timer = setTimeout(() => this.flush(), HOLD_MS);
  }

  /** Send what's held now. */
  flush() {
    const answers = this.take();
    if (answers.length) this.send(answers);
  }

  /** Take back what's held: it never reaches an agent. */
  undo() {
    this.take();
  }

  private take(): ItemAnswer[] {
    clearTimeout(this.timer);
    const answers = this.held;
    if (answers.length) this.set([]);
    return answers;
  }

  private set(held: ItemAnswer[]) {
    this.held = held;
    this.changed.forEach((listener) => listener());
  }
}

/** Answers by the agent they go to: an agent gets its answers as one message. */
export function byAgent(answers: ItemAnswer[]): ItemAnswer[][] {
  const groups = new Map<string, ItemAnswer[]>();
  for (const answer of answers) {
    const key = `${answer.space}\n${answer.agent}`;
    groups.set(key, [...(groups.get(key) ?? []), answer]);
  }
  return [...groups.values()];
}

/** What the chat with an item's agent starts with, so the agent knows which item it's about. */
export const chatAbout = (item: InboxItem) => `About “${item.title}”: `;

/**
 * A block of an item, as the window draws it. Blocks are written by an
 * agent, maybe through a newer version of the app: one this version can't
 * draw is "unknown", and says so in a line.
 */
export type Block =
  | { type: "text"; text: string }
  | { type: "facts"; facts: { label: string; value: string }[] }
  | { type: "unknown" };

export function blockOf(raw: unknown): Block {
  const block = (raw ?? {}) as { type?: unknown; text?: unknown; facts?: unknown };
  if (block.type === "text" && typeof block.text === "string") return { type: "text", text: block.text };
  if (block.type === "facts" && Array.isArray(block.facts)) {
    const facts = block.facts.flatMap((fact: { label?: unknown; value?: unknown } | null) =>
      typeof fact?.label === "string" && typeof fact.value === "string" ? [{ label: fact.label, value: fact.value }] : [],
    );
    if (facts.length) return { type: "facts", facts };
  }
  return { type: "unknown" };
}

/** The start of what an item says, for its card: its first text, as Markdown; null when it has none. */
export function previewOf(item: InboxItem): string | null {
  for (const raw of item.blocks) {
    const block = blockOf(raw);
    if (block.type === "text") return block.text;
  }
  return null;
}

/** When an item was last written, for the list: "16:00", "Yesterday", "3 Nov". */
export function itemWhen(item: InboxItem, now = Date.now(), locale?: string): string {
  return chatWhen(item.updated * 1000, now, locale);
}

/** Whether the agent has changed the item since it made it. */
export const wasUpdated = (item: InboxItem) => item.updated > item.made;
