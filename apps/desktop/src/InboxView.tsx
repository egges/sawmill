// The Inbox, in the middle of the window: what the agents of every open
// space have for you, as a list of cards, and one item opened from it. An
// item is a report its agent wrote and keeps up to date: a title, its
// context (who, about what, why it needs you, what changed), blocks drawn
// here and at most one decision, answered by choosing from its options,
// which goes to the agent (agents-design.md, "Inbox items"). A card
// (InboxCard.tsx) holds its item's decision, to answer from the list, with
// what its agent recommends chosen; the item opened holds all of it. One
// button sends all that's chosen in the cards, and the list works from the
// keyboard (`keyAction` in inbox.ts). An answer or "Done" takes the item
// out of the Inbox, on every device.
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, FileText, Inbox, MessageSquare, Send } from "lucide-react";
import type { AgentSummary, PageSummary, WorkspaceInfo } from "./api.ts";
import { answerHtml } from "./chat.ts";
import { WorkspaceAvatar } from "./Graphics.tsx";
import { AgentIcon, PageIcon } from "./IconPicker.tsx";
import { Card, DecisionView, type From } from "./InboxCard.tsx";
import {
  type InboxAction,
  type ItemAnswer,
  type ItemRef,
  type Picks,
  type SpaceItem,
  answersFor,
  blockOf,
  chosenIn,
  decisionOf,
  grouped,
  itemKey,
  itemWhen,
  keyAction,
  pickKey,
  saidOf,
  sameItem,
  wasUpdated,
} from "./inbox.ts";
import { keysLabel, modHeld } from "./shortcuts.ts";
import { SpaceContext } from "./space.ts";

interface InboxViewProps {
  /** Every open space's items, the last updated first. */
  items: SpaceItem[];
  /** The open spaces, with each one's agents and pages by its folder. */
  spaces: WorkspaceInfo[];
  agents: Record<string, AgentSummary[]>;
  pages: Record<string, PageSummary[]>;
  /** The item that's open; the list without one. */
  open: ItemRef | null;
  onOpen: (item: ItemRef | null) => void;
  onDone: (item: ItemRef) => void;
  /** Answer an item's decision, or those of several items at once. */
  onAnswer: (answers: ItemAnswer[]) => void;
  /** Take back the answers just sent, while they can be; undefined when there are none. */
  onUndo?: () => void;
  /** Start a chat with an item's agent, about the item. */
  onChat: (item: SpaceItem) => void;
  /** Open a page of the open item's space. */
  onOpenPage: (id: string) => void;
  onOpenLink: (href: string) => void;
}

/** Keys that a button, a link or a choice with the keyboard's focus keeps for itself. */
const OWN_KEYS: [selector: string, keys: string[]][] = [
  ["button, a, summary", ["enter", " "]],
  ["input", [" ", "arrowup", "arrowdown", "arrowleft", "arrowright"]],
];

export function InboxView(props: InboxViewProps) {
  const { items, open, onOpen, onAnswer, onUndo, onChat, onDone } = props;
  const item = open && items.find((item) => sameItem(item, open));
  // What's chosen in the decisions the person touched, in the list and in an item opened from it.
  const [picks, setPicks] = useState<Picks>({});
  const onPick = (item: SpaceItem, options: string[]) => setPicks((now) => ({ ...now, [pickKey(item)]: options }));
  // Done on another device, or withdrawn by its agent: back to the list.
  useEffect(() => {
    if (open && !item) onOpen(null);
  }, [open, item, onOpen]);

  const groups = grouped(items);
  // The cards in the order they show, and the one the keyboard is on.
  const listed = groups.flatMap((group) => group.items);
  const [cursor, setCursor] = useState<string | null>(null);
  // When its card goes (answered, done), the keyboard is on the one that takes its place.
  const at = useRef(-1);
  useEffect(() => {
    const now = listed.findIndex((item) => itemKey(item) === cursor);
    if (now >= 0) at.current = now;
    else if (cursor !== null) setCursor(listed.length ? itemKey(listed[Math.min(at.current, listed.length - 1)]) : null);
  });

  // Where the keyboard was when answers were last sent with it: taking them back puts it there again.
  const sentFrom = useRef<string | null>(null);
  const act = (action: InboxAction) => {
    if (action.kind === "move") setCursor(itemKey(action.to));
    else if (action.kind === "pick") onPick(action.item, action.options);
    else if (action.kind === "send") {
      sentFrom.current = cursor;
      onAnswer(action.answers);
    }
    else if (action.kind === "open") onOpen(action.item);
    else if (action.kind === "chat") onChat(action.item);
    else onDone(action.item);
  };
  // The keys, while nothing is being typed: on the list, or on the item that's open.
  const keys = useRef((_: KeyboardEvent) => {});
  keys.current = (e) => {
    const target = e.target instanceof Element ? e.target : document.body;
    const typing = target.closest("input:not([type=radio], [type=checkbox]), textarea, select, [contenteditable]");
    if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || typing || document.querySelector(".overlay")) return;
    const mod = modHeld(e);
    if ((e.metaKey || e.ctrlKey) && !mod) return;
    const key = e.key.toLowerCase();
    let done = true;
    if (mod && key === "z" && onUndo) {
      onUndo();
      setCursor((now) => sentFrom.current ?? now);
    }
    else if (!mod && key === "escape" && item) onOpen(null);
    else if (!mod && OWN_KEYS.some(([selector, own]) => own.includes(key) && target.closest(selector))) done = false;
    else {
      const action = keyAction(key, mod, item ? [item] : listed, item ? itemKey(item) : cursor, picks);
      // The item is open already.
      if (action && !(item && action.kind === "open")) act(action);
      else done = false;
    }
    if (done) e.preventDefault();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Who an item is from: its agent, and its space when there are several.
  const from = (item: SpaceItem): From => {
    const agent = props.agents[item.space]?.find((agent) => agent.id === item.agent);
    const space = props.spaces.find((space) => space.path === item.space);
    return { agent, name: agent?.name ?? "An agent", space: props.spaces.length > 1 ? space : undefined };
  };

  if (item) {
    return (
      // Its pages' icons are the item's space's.
      <SpaceContext.Provider value={item.space}>
        <ItemView {...props} item={item} from={from(item)} picks={picks} onPick={onPick} />
      </SpaceContext.Provider>
    );
  }

  if (items.length === 0) {
    return (
      <div className="empty">
        <span className="choice-icon tint-accent" aria-hidden>
          <Inbox size={20} />
        </span>
        <h2>Nothing in your Inbox</h2>
        <p>What your agents have for you to read or decide on shows here.</p>
      </div>
    );
  }
  return (
    <article className="page inbox-page">
      <header className="page-header">
        <h1 className="page-title">Inbox</h1>
      </header>
      {groups.map((group) => {
        const all = answersFor(group.items, picks);
        const open = all.answers.filter((answer) => !answer.options.length).length;
        return (
          <section key={group.title} aria-label={group.title}>
            <h2 className="inbox-group">
              {group.title} <span className="muted">{group.items.length}</span>
            </h2>
            <ul className="inbox-list">
              {group.items.map((item) => {
                const ref = { space: item.space, agent: item.agent, id: item.id };
                const decision = decisionOf(item.decision);
                return (
                  <Card
                    key={itemKey(item)}
                    item={item}
                    from={from(item)}
                    chosen={decision ? chosenIn(item, decision, picks) : []}
                    focused={itemKey(item) === cursor}
                    onOpen={() => onOpen(ref)}
                    onPick={(options) => onPick(item, options)}
                    onAnswer={(options) => decision && onAnswer([{ ...ref, options, said: saidOf(decision, options) }])}
                    onChat={() => onChat(item)}
                    onDone={() => onDone(ref)}
                  />
                );
              })}
            </ul>
            {/* In view while its cards are: it stays at the bottom of the window. */}
            {all.answers.length > 1 && (
              <div className="inbox-all">
                <button
                  className="button primary"
                  title={`Send what's chosen in each of them (${keysLabel("mod+enter")})`}
                  disabled={!all.ready}
                  onClick={() => onAnswer(all.answers)}
                >
                  <Send size={15} aria-hidden /> Send all {all.answers.length} answers
                </button>
                {open > 0 && <span className="muted small">{open === 1 ? "1 still needs a choice" : `${open} still need a choice`}</span>}
              </div>
            )}
          </section>
        );
      })}
    </article>
  );
}

function ItemView({
  item,
  from,
  pages,
  onOpen,
  onDone,
  onAnswer,
  onChat,
  onOpenPage,
  onOpenLink,
  picks,
  onPick,
}: InboxViewProps & {
  item: SpaceItem;
  from: From;
  picks: Picks;
  onPick: (item: SpaceItem, options: string[]) => void;
}) {
  const ref = { space: item.space, agent: item.agent, id: item.id };
  // A page that's gone since has nothing to open.
  const about = item.about.flatMap((id) => pages[item.space]?.find((page) => page.id === id) ?? []);
  const when = itemWhen(item);
  const decision = useMemo(() => decisionOf(item.decision), [item.decision]);
  return (
    <article className="page inbox-page inbox-item">
      <div className="inbox-item-bar">
        <button className="link agent-doc-back" onClick={() => onOpen(null)}>
          <ChevronLeft size={14} aria-hidden /> Inbox
        </button>
        <button className="button" onClick={() => onChat(item)}>
          <MessageSquare size={15} aria-hidden /> Chat with {from.name}
        </button>
        <button
          // With something to answer, that is what the item is for.
          className={"button" + (decision ? "" : " primary")}
          title={(decision ? "Without answering: take" : "Take") + " it out of the Inbox, on all your devices"}
          onClick={() => onDone(ref)}
        >
          <Check size={15} aria-hidden /> Done
        </button>
      </div>
      <p className="inbox-item-from">
        <AgentIcon icon={from.agent?.icon ?? null} agent={item.agent} workspace={item.space} size={16} />
        <span>{from.name}</span>
        {from.space && (
          <>
            <span className="muted">in</span>
            <WorkspaceAvatar name={from.space.name} icon={from.space.icon} workspace={from.space.path} size={16} />
            <span>{from.space.name}</span>
          </>
        )}
      </p>
      <header className="page-header">
        <h1 className="page-title">{item.title}</h1>
      </header>
      {item.summary && <p className="agent-page-about">{item.summary}</p>}
      <dl className="inbox-context">
        {about.length > 0 && (
          <>
            <dt>About</dt>
            <dd className="inbox-about">
              {about.map((page) => (
                <button key={page.id} className="chat-page" title={`Open “${page.title || "Untitled"}”`} onClick={() => onOpenPage(page.id)}>
                  {page.icon ? <PageIcon icon={page.icon} page={page.id} size={13} /> : <FileText size={13} aria-hidden />}
                  <span>{page.title || "Untitled"}</span>
                </button>
              ))}
            </dd>
          </>
        )}
        {item.needs && (
          <>
            <dt>Needs you</dt>
            <dd>{item.needs}</dd>
          </>
        )}
        <dt>{wasUpdated(item) ? "Updated" : "Reported"}</dt>
        <dd>{item.changed ? `${when}: ${item.changed}` : when}</dd>
      </dl>
      {item.blocks.map((block, i) => (
        <BlockView key={i} block={block} onOpenLink={onOpenLink} />
      ))}
      {decision && (
        <DecisionView
          decision={decision}
          chosen={chosenIn(item, decision, picks)}
          to={from.name}
          onPick={(options) => onPick(item, options)}
          onAnswer={(options) => onAnswer([{ ...ref, options, said: saidOf(decision, options) }])}
        />
      )}
    </article>
  );
}

/** One block of an item, as its agent wrote it. */
function BlockView({ block: raw, onOpenLink }: { block: unknown; onOpenLink: (href: string) => void }) {
  const block = useMemo(() => blockOf(raw), [raw]);
  const html = useMemo(() => (block.type === "text" ? answerHtml(block.text) : ""), [block]);
  if (block.type === "facts") {
    return (
      <dl className="inbox-facts">
        {block.facts.map((fact, i) => (
          <div key={i} className="inbox-fact">
            <dd>{fact.value}</dd>
            <dt>{fact.label}</dt>
          </div>
        ))}
      </dl>
    );
  }
  if (block.type === "unknown") return <p className="inbox-block muted small">This part needs a newer version of Sawmill.</p>;
  // Links open here (a page) or in the browser, never in the window itself.
  const openLink = (e: MouseEvent) => {
    const link = (e.target as HTMLElement).closest("a");
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute("href");
    if (href) onOpenLink(href);
  };
  return <div className="chat-answer inbox-block" onClick={openLink} dangerouslySetInnerHTML={{ __html: html }} />;
}
