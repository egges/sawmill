// A card in the Inbox's list: the row that opens its item, the start of
// what it says, and what it asks, to answer right there (InboxView.tsx).
// The decision is drawn the same in the item opened.
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, MessageSquare } from "lucide-react";
import type { AgentSummary, WorkspaceInfo } from "./api.ts";
import { answerHtml } from "./chat.ts";
import { AgentIcon } from "./IconPicker.tsx";
import { type Decision, type SpaceItem, decisionOf, itemWhen, previewOf, wasUpdated } from "./inbox.ts";
import { keysLabel } from "./shortcuts.ts";

/** Who an item is from: its agent, and its space when several are open. */
export interface From {
  agent?: AgentSummary;
  name: string;
  space?: WorkspaceInfo;
}

export function Card({
  item,
  from,
  chosen,
  focused,
  onOpen,
  onPick,
  onAnswer,
  onChat,
  onDone,
}: {
  item: SpaceItem;
  from: From;
  /** What's chosen in its decision. */
  chosen: string[];
  /** The keyboard is on it. */
  focused: boolean;
  onOpen: () => void;
  onPick: (options: string[]) => void;
  onAnswer: (options: string[]) => void;
  onChat: () => void;
  onDone: () => void;
}) {
  const decision = useMemo(() => decisionOf(item.decision), [item.decision]);
  const preview = decision && previewOf(item);
  const { agent, name, space } = from;
  const li = useRef<HTMLLIElement>(null);
  // The card the keyboard moves to is in view.
  useLayoutEffect(() => {
    if (focused) li.current?.scrollIntoView({ block: "nearest" });
  }, [focused]);
  return (
    <li ref={li} className={"inbox-card" + (focused ? " focused" : "")}>
      <div className="inbox-card-top">
        <button className="inbox-row" title="Open it, with all of its context (O)" onClick={onOpen}>
          <span className="inbox-row-icon" aria-hidden>
            <AgentIcon icon={agent?.icon ?? null} agent={item.agent} workspace={item.space} size={20} />
          </span>
          <span className="inbox-row-text">
            <span className="inbox-row-top">
              <span className="inbox-row-title">{item.title}</span>
              <span className="muted small">{(wasUpdated(item) ? "Updated " : "") + itemWhen(item)}</span>
            </span>
            <span className="inbox-row-line muted">
              {[space ? `${name} · ${space.name}` : name, item.changed ?? item.summary].filter(Boolean).join(" · ")}
            </span>
          </span>
          <ChevronRight className="inbox-row-open" size={16} aria-hidden />
        </button>
        {/* Nothing to answer: read, and gone with a click. */}
        {!decision && (
          <button className="button small" title="Take it out of the Inbox, on all your devices (D)" onClick={onDone}>
            <Check size={14} aria-hidden /> Done
          </button>
        )}
      </div>
      {preview && <Preview text={preview} onOpen={onOpen} />}
      {decision && (
        <DecisionView card decision={decision} chosen={chosen} to={name} onPick={onPick} onAnswer={onAnswer} onChat={onChat} />
      )}
    </li>
  );
}

/** The start of what an item says, so what's decided on can be read on its card; a click opens the item for the rest. */
function Preview({ text, onOpen }: { text: string; onOpen: () => void }) {
  const html = useMemo(() => answerHtml(text), [text]);
  const box = useRef<HTMLDivElement>(null);
  // Whether there's more than fits: then it fades out at the bottom.
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) setCut(el.scrollHeight > el.clientHeight + 1);
  }, [html]);
  return (
    <div
      ref={box}
      className={"chat-answer inbox-preview" + (cut ? " cut" : "")}
      title="Open it to read all of it"
      onClick={onOpen}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * The one thing an item asks. Several options are one to choose, or boxes
 * to tick where several can be chosen, with `chosen` chosen: what its
 * agent recommends, until the person chooses. "Send" sends it. One option
 * alone is a button, something to agree to, and a click answers. The
 * answer goes to the agent `to`. As a `card` it's part of the item's card
 * in the list, with a quiet button to chat with the agent instead.
 */
export function DecisionView({
  decision,
  chosen,
  to,
  card,
  onPick,
  onAnswer,
  onChat,
}: {
  decision: Decision;
  chosen: string[];
  to: string;
  card?: boolean;
  onPick: (options: string[]) => void;
  onAnswer: (options: string[]) => void;
  onChat?: () => void;
}) {
  const name = useId();
  const { options, multiple } = decision;
  const pick = (label: string, on: boolean) =>
    onPick(multiple ? (on ? [...chosen, label] : chosen.filter((other) => other !== label)) : [label]);
  const enter = keysLabel("enter");
  const Question = card ? "h3" : "h2";
  return (
    <section className="inbox-decision" aria-label="Your answer">
      <Question className="inbox-question">{decision.question}</Question>
      {options.length > 1 && (
        <div className="inbox-options" role={multiple ? "group" : "radiogroup"} aria-label={decision.question}>
          {options.map((option) => (
            <label key={option.label} className="check">
              <input
                type={multiple ? "checkbox" : "radio"}
                name={name}
                checked={chosen.includes(option.label)}
                onChange={(e) => pick(option.label, e.target.checked)}
              />
              <span>
                {option.label}
                {option.recommended && <span className="inbox-recommended">Recommended</span>}
                {option.detail && <span className="inbox-option-detail muted">{option.detail}</span>}
              </span>
            </label>
          ))}
        </div>
      )}
      <div className="inbox-actions">
        {options.length === 1 ? (
          <>
            <button className="button primary" title={`${options[0].label} (${enter})`} onClick={() => onAnswer([options[0].label])}>
              {options[0].label}
            </button>
            {options[0].detail && <span className="muted">{options[0].detail}</span>}
          </>
        ) : (
          // Quiet: with several cards, "Send all" below them is the main button.
          <button className="button small" title={`Send (${enter})`} disabled={!chosen.length} onClick={() => onAnswer(chosen)}>
            Send
          </button>
        )}
        {onChat && (
          <button className="link inbox-chat" title={`When none of this will do: chat with ${to} about it (C)`} onClick={onChat}>
            <MessageSquare size={14} aria-hidden /> Chat
          </button>
        )}
      </div>
      {/* Said once, in the item: a list of cards doesn't repeat it. */}
      {!card && <p className="muted small">Your answer goes to {to}, which carries on from it.</p>}
    </section>
  );
}
