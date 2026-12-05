// The agent panel, the AI chat: talk to Sawyer, the built-in assistant, or
// one of the space's agents about what's open, or have pages, databases and rows
// made or changed. "New agent" makes an agent by talking about what it should
// do; the chat is with that agent from then on, and any agent can be asked to
// change how it works in the same way. It opens from a round button in the window's corner
// (ChatButton), as a window floating over the page or a panel beside it,
// whichever the person chose. Chats are kept on this device by the Rust
// side (src-tauri/src/chat.rs); the earlier ones are a click away, and
// several can be answering at once (`answers`). Sawyer and each agent have
// tools on this device (DeviceSettings.tsx) and ask before some of what they do there:
// the answer being written shows that, with Allow and Don't allow. The logic
// is in chat.ts.
import { type MouseEvent, type ReactNode, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  FileText,
  Plus,
  History,
  PanelRight,
  PanelRightClose,
  PictureInPicture2,
  Settings2,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { type AgentSummary, type ChatAsking, type ChatSummary, type ChatTurn, type PageSummary, errorText } from "./api.ts";
import { ask as confirm } from "./Dialogs.tsx";
import { useEmojiInput } from "./EmojiInput.tsx";
import { AgentIcon } from "./IconPicker.tsx";
import { SpaceContext, useSpace } from "./space.ts";
import {
  Answers,
  NEW_AGENT,
  answerHtml,
  changedPages,
  chatWhen,
  chatsWithAnswers,
  newChatId,
  stepLabel,
  stepsLabel,
} from "./chat.ts";
import { SawSpinner } from "./Graphics.tsx";
import { Popover } from "./Popover.tsx";
import type { ChatLayout } from "./preferences.ts";
import { Resizer } from "./Resizer.tsx";
import { tip } from "./shortcuts.ts";
import { CHAT_WIDTH } from "./sidebarLayout.ts";
import { ChatTitleBar } from "./TitleBar.tsx";

/** The answers being written, in every space and chat. */
// The built-in assistant, named for who runs the saw in a mill.
const ASSISTANT = "Sawyer";

export const answers = new Answers();

/** Every answer being written, as it changes. */
function useAnswers() {
  return useSyncExternalStore(answers.subscribe, answers.all);
}

/** The round button in the window's bottom right corner that opens the chat, with a mark while an answer is written. */
export function ChatButton({ onOpen }: { onOpen: () => void }) {
  const writing = useAnswers();
  const working = writing.length > 0;
  // An answer waits for the person's yes.
  const asking = writing.some((a) => a.asking.length > 0);
  // An answer that came while the chat was closed: a check for a moment, where the dot was.
  const [done, setDone] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = answers.onEnded((answered) => {
      if (!("turn" in answered) || answered.turn.problem || answered.turn.stopped) return;
      setDone(true);
      clearTimeout(timer);
      timer = setTimeout(() => setDone(false), DONE_SHOWS);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, []);
  const state = asking ? " working asking" : working ? " working" : done ? " done" : "";
  const now = asking ? "waiting for you" : working ? "answering" : done ? "answered" : null;
  return (
    <button
      className={"chat-button" + state}
      title={tip(now ? `Ask AI (${now})` : "Ask AI", "toggleChat")}
      aria-label={now ? `Ask AI, ${now}` : "Ask AI"}
      onClick={onOpen}
    >
      <Sparkles size={20} />
      {done && !working && <Check className="chat-button-done" size={10} strokeWidth={3.5} aria-hidden />}
    </button>
  );
}

/** How long the chat button shows that an answer came. */
const DONE_SHOWS = 4000;

interface ChatPanelProps {
  /** Closed: kept as it is, out of sight, so an answer in the making isn't lost. */
  hidden: boolean;
  /** Goes up each time the person opens the chat: the question field takes the keyboard then. */
  opened: number;
  layout: ChatLayout;
  onLayout: (layout: ChatLayout) => void;
  /** Its width when it's beside the page; a floating one keeps its own size. */
  width: number;
  onResize: (width: number) => void;
  pages: PageSummary[];
  /** The open page, which goes along with each question. */
  page: string | null;
  /** The space's name, for what the conversation is about when no page is open. */
  spaceName: string;
  /** Changes when another AI may have been connected (Settings closed). */
  aiVersion: number;
  /** Saves the open page, so the AI reads what's on screen. */
  onBeforeAsk: () => Promise<void>;
  onOpenLink: (href: string) => void;
  onOpenPage: (id: string) => void;
  /** Open an agent's page: who it is and its notes, changed by hand. */
  onOpenAgent: (id: string) => void;
  /** Opens Settings › AI. */
  onConnect: () => void;
  onClose: () => void;
  /**
   * A new chat to start with this agent (from its page or the Inbox), or
   * making one (`NEW_AGENT`), with what the question starts with if it's
   * about something; null: none asked for.
   */
  startWith: { agent: string; draft?: string } | null;
  /** The chat asked for in `startWith` is showing. */
  onStarted: () => void;
}

export function ChatPanel(props: ChatPanelProps) {
  const { hidden, opened, layout, page, aiVersion, onBeforeAsk } = props;
  const floating = layout === "overlay";
  const { chat: chatApi, agents: agentApi } = useSpace();
  const workspace = useContext(SpaceContext)!;
  // Every chat, the one asked in last first; null until they've been listed.
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [ai, setAi] = useState<string | null>(null);
  // The space's agents, to talk to besides Sawyer.
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  // The chat that's showing; null for a new one, which starts with its first question.
  const [chat, setChat] = useState<string | null>(null);
  const showing = useRef(chat);
  showing.current = chat;
  // Who it's with: an agent's id, or null for Sawyer.
  const [agent, setAgent] = useState<string | null>(null);
  // Its questions and answers; null while they're read.
  const [turns, setTurns] = useState<ChatTurn[] | null>(null);
  // The answer being written in it, if any.
  const allWriting = useAnswers();
  const inChat = chat ? answers.in(workspace, chat) : undefined;
  const writing = inChat?.turn;
  // The list of chats, in place of the one that's showing.
  const [listing, setListing] = useState(false);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const emoji = useEmojiInput(input, draft, setDraft);
  const scroller = useRef<HTMLDivElement>(null);
  // Follow the answer down, unless the person scrolled up to read.
  const following = useRef(true);
  const started = useRef(false);

  const fail = (e: unknown) => setProblem(errorText(e));

  const open = (opened: ChatSummary) => {
    setChat(opened.id);
    setAgent(opened.agent);
    setTurns(null);
    setListing(false);
    setProblem(null);
    following.current = true;
    chatApi.read(opened.id).then(setTurns, fail);
  };

  const startNew = (withAgent = agent) => {
    setChat(null);
    setAgent(withAgent);
    setTurns([]);
    setListing(false);
    setProblem(null);
    input.current?.focus();
  };

  const listAgents = () => agentApi.list().then(setAgents, () => {});
  // The chats again, and who the one showing is with: a "New agent" chat
  // is with the agent it made once it has.
  const relist = () =>
    chatApi.list().then((found) => {
      setChats(found.chats);
      const now = found.chats.find((c) => c.id === showing.current);
      if (now) setAgent(now.agent);
    }, () => {});

  useEffect(() => {
    chatApi.list().then((found) => {
      setChats(found.chats);
      setAi(found.ai);
      // The first time: carry on where the person left off.
      if (started.current) return;
      started.current = true;
      if (found.chats.length) open(found.chats[0]);
      else setTurns([]);
    }, fail);
    void listAgents();
  }, [aiVersion]);

  // A chat with an agent asked for from its page: a new one, not the last.
  const { startWith, onStarted } = props;
  useEffect(() => {
    if (!startWith) return;
    started.current = true;
    startNew(startWith.agent);
    // What it's about, unless a question is being written already.
    if (startWith.draft) setDraft((now) => now || startWith.draft!);
    // It may be new since the agents were listed.
    void listAgents();
    onStarted();
  }, [startWith]);

  // An answer that ends shows in its chat, if that's the one showing.
  useEffect(
    () =>
      answers.onEnded((answered) => {
        if (answered.workspace !== workspace) return;
        // An agent may have been made or changed itself.
        void listAgents();
        void relist();
        if (answered.chat !== showing.current) return;
        if ("turn" in answered) {
          const turn = answered.turn;
          setTurns((now) => (now?.some((t) => t.asked === turn.asked) ? now : [...(now ?? []), turn]));
        } else {
          // It never got asked: give the question back to try again.
          setProblem(answered.problem);
          setDraft((now) => now || answered.question);
        }
      }),
    [workspace],
  );

  // Not when the app starts with the chat showing: the page comes first
  // then. `ai` because the field can't be typed in before it's known.
  useEffect(() => {
    if (opened && !hidden) input.current?.focus();
  }, [opened, hidden, ai]);

  useEffect(() => {
    const el = scroller.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [turns, writing, hidden, listing, layout]);

  // As tall as what's typed, up to a few lines (styles/chat.css has the limit).
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft, hidden, layout]);

  const ask = (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    const question = draft.trim();
    if (!question || writing || !ai || !turns) return;
    const id = chat ?? newChatId();
    setChat(id);
    setDraft("");
    setProblem(null);
    setListing(false);
    following.current = true;
    void answers.ask(chatApi.ask, { workspace, chat: id, agent }, question, page, onBeforeAsk);
  };

  /** Talk to someone else: in a new chat, unless this one hasn't started. */
  const choose = (who: string | null) => {
    if (who === agent) return;
    if (chat || turns?.length) startNew(who);
    else setAgent(who);
  };

  const remove = async (gone: ChatSummary) => {
    try {
      const sure = await confirm(
        `Delete “${gone.title}”? It's removed from this device. What it changed in your pages stays.`,
        { title: "Delete chat", okLabel: "Delete", danger: true },
      );
      if (!sure) return;
      await chatApi.delete(gone.id);
      setChats((now) => now?.filter((c) => c.id !== gone.id) ?? null);
      if (gone.id === chat) {
        setChat(null);
        setTurns([]);
      }
    } catch (e) {
      fail(e);
    }
  };

  const shown = [...(turns ?? []), ...(writing ? [writing] : [])];
  const listed = chatsWithAnswers(chats ?? [], allWriting, workspace);
  const agentName = (id: string) =>
    id === NEW_AGENT ? "New agent" : (agents.find((a) => a.id === id)?.name ?? "An agent");
  const who = agent ? agentName(agent) : ASSISTANT;
  const about = page ? props.pages.find((p) => p.id === page)?.title || "Untitled" : props.spaceName;

  return (
    <aside
      className={`chat chat-${layout}`}
      aria-label="AI chat"
      // It stays in the page when hidden, so it can slide (beside the page)
      // or sink into its button (floating), but can't be clicked or tabbed into.
      inert={hidden}
      aria-hidden={hidden || undefined}
      onKeyDown={(e) => {
        // A floating window goes away with Escape, as a menu does.
        if (floating && e.key === "Escape" && !e.nativeEvent.isComposing) props.onClose();
      }}
    >
      <div className="chat-clip">
        <div className="chat-content">
          <ChatTitleBar
            title={
              listing ? (
                "Chats"
              ) : (
                <Popover
                  label="Talk to"
                  trigger={(toggle, expanded) => (
                    <button
                      className="chat-picker"
                      title="Who you're talking to"
                      aria-haspopup="menu"
                      aria-expanded={expanded}
                      onClick={() => {
                        if (!expanded) void listAgents();
                        toggle();
                      }}
                    >
                      <span>{who}</span>
                      <ChevronDown size={14} aria-hidden />
                    </button>
                  )}
                >
                  {(close) => (
                    <>
                      <PickerItem
                        name={ASSISTANT}
                        line="The general assistant, works with any page"
                        icon={<Sparkles size={14} />}
                        selected={agent === null}
                        onPick={() => {
                          choose(null);
                          close();
                        }}
                      />
                      {agents.length > 0 && <div className="menu-separator" role="separator" />}
                      {agents.map((a) => (
                        <PickerItem
                          key={a.id}
                          name={a.name}
                          line={a.description}
                          icon={<AgentIcon icon={a.icon} agent={a.id} workspace={workspace} size={14} />}
                          selected={agent === a.id}
                          onPick={() => {
                            choose(a.id);
                            close();
                          }}
                        />
                      ))}
                      <div className="menu-separator" role="separator" />
                      <PickerItem
                        name="New agent"
                        line="Say what it should do, and it's made for you"
                        icon={<Plus size={14} />}
                        selected={agent === NEW_AGENT}
                        onPick={() => {
                          choose(NEW_AGENT);
                          close();
                        }}
                      />
                      {agent !== NEW_AGENT && (
                        <>
                          <div className="menu-separator" role="separator" />
                          <button
                            role="menuitem"
                            className="menu-item"
                            onClick={() => {
                              close();
                              // Sawyer's are in Settings › AI.
                              if (agent) props.onOpenAgent(agent);
                              else props.onConnect();
                            }}
                          >
                            <span className="menu-check">
                              <Settings2 size={14} />
                            </span>
                            <span className="menu-label">{agent ? "Agent settings" : `${ASSISTANT} settings`}</span>
                          </button>
                        </>
                      )}
                    </>
                  )}
                </Popover>
              )
            }
            floating={floating}
          >
            <button
              className={"icon-button" + (listing ? " active" : "")}
              title={listing ? "Back to the chat" : "Earlier chats"}
              aria-label="Earlier chats"
              aria-pressed={listing}
              disabled={!listed.length}
              onClick={() => setListing(!listing)}
            >
              <History size={15} />
            </button>
            <button
              className="icon-button"
              title="New chat"
              aria-label="New chat"
              disabled={!listing && !shown.length}
              onClick={() => startNew()}
            >
              <SquarePen size={15} />
            </button>
            <button
              className="icon-button"
              title={floating ? "Show beside the page" : "Show as a floating window"}
              aria-label={floating ? "Show beside the page" : "Show as a floating window"}
              onClick={() => props.onLayout(floating ? "sidebar" : "overlay")}
            >
              {floating ? <PanelRight size={15} /> : <PictureInPicture2 size={15} />}
            </button>
            <button
              className="icon-button"
              title={tip("Close the chat", "toggleChat")}
              aria-label="Close the chat"
              onClick={props.onClose}
            >
              {floating ? <X size={16} /> : <PanelRightClose size={16} />}
            </button>
          </ChatTitleBar>
          {listing ? (
            <ul className="chat-list">
              {listed.map((c) => (
                <li key={c.id} className={"chat-list-item" + (c.id === chat ? " current" : "")}>
                  <button className="chat-list-open" aria-current={c.id === chat || undefined} onClick={() => open(c)}>
                    <span className="chat-list-title">{c.title}</span>
                    <span className="chat-list-line muted small">
                      {c.answering && <SawSpinner size={12} />}
                      {[
                        c.agent ? agentName(c.agent) : ASSISTANT,
                        c.asking ? "Waiting for you" : c.answering ? "Answering" : chatWhen(c.asked),
                      ].join(" · ")}
                    </span>
                  </button>
                  <button
                    className="icon-button danger"
                    title={c.answering ? "Wait for the answer, or stop it, to delete this chat" : "Delete this chat"}
                    aria-label={`Delete “${c.title}”`}
                    disabled={c.answering}
                    onClick={() => void remove(c)}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div
              className="chat-scroll"
              ref={scroller}
              onScroll={(e) => {
                const el = e.currentTarget;
                following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
              }}
            >
              {turns && !shown.length && (
                <div className="chat-empty">
                  <span className="choice-icon tint-accent" aria-hidden>
                    {agent === NEW_AGENT ? (
                      <Plus size={20} />
                    ) : agent ? (
                      <AgentIcon
                        icon={agents.find((a) => a.id === agent)?.icon ?? null}
                        agent={agent}
                        workspace={workspace}
                        size={20}
                      />
                    ) : (
                      <Sparkles size={20} />
                    )}
                  </span>
                  {ai && agent === NEW_AGENT ? (
                    <>
                      <h2>Make a new agent</h2>
                      <p>
                        Say what it should do. It's set up in “{props.spaceName}” with a name and its first skills, and
                        you can talk to it here from then on.
                      </p>
                    </>
                  ) : ai && agent ? (
                    <>
                      <h2>Talk to {who}</h2>
                      <p>{agents.find((a) => a.id === agent)?.description || "Ask it in your own words."}</p>
                    </>
                  ) : ai ? (
                    <>
                      <h2>Ask about your pages</h2>
                      <p>
                        Or have a page, a database or rows made or changed. {ai} only looks at this workspace when you ask.
                      </p>
                    </>
                  ) : (
                    <>
                      <h2>No AI is connected yet</h2>
                      <p>Sawmill works with the AI you already have.</p>
                      <button className="button primary" onClick={props.onConnect}>
                        Connect an AI…
                      </button>
                    </>
                  )}
                </div>
              )}
              {shown.map((turn) => (
                <Turn
                  key={turn.asked}
                  turn={turn}
                  writing={turn === writing}
                  asking={turn === writing ? inChat!.asking : []}
                  onAnswer={(id, yes) =>
                    void answers.answer({ workspace, chat: chat!, agent }, id, yes, chatApi.answer)
                  }
                  {...props}
                />
              ))}
            </div>
          )}
          {problem && (
            <p className="error small chat-problem" role="alert">
              {problem}
            </p>
          )}
          {ai && !listing && (
            <p className="chat-about muted small" title="What goes along with your question">
              About: <span>{about}</span>
            </p>
          )}
          <form className="chat-ask" onSubmit={ask}>
            <textarea
              ref={input}
              rows={1}
              value={draft}
              placeholder={!ai ? "Connect an AI to ask" : agent === NEW_AGENT ? "What should it do?" : `Ask ${who}…`}
              aria-label="Your question"
              disabled={!ai}
              {...emoji.fieldProps}
              onKeyDown={(e) => {
                if (emoji.onKeyDown(e)) return;
                // Enter asks; with Shift it's a new line. Not while a word is still being composed.
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) ask(e);
              }}
            />
            {writing ? (
              <button type="button" className="chat-send" title="Stop" aria-label="Stop" onClick={() => void chatApi.stop(chat!)}>
                <Square size={11} fill="currentColor" />
              </button>
            ) : (
              <button type="submit" className="chat-send" title="Ask" aria-label="Ask" disabled={!draft.trim() || !ai}>
                <ArrowUp size={16} />
              </button>
            )}
            {emoji.menu}
          </form>
        </div>
      </div>
      {!floating && (
        <Resizer
          edge="left"
          label="Resize the AI chat"
          width={props.width}
          limits={CHAT_WIDTH}
          onResize={props.onResize}
        />
      )}
    </aside>
  );
}

/** Someone to talk to, in the picker. */
function PickerItem({
  name,
  line,
  icon,
  selected,
  onPick,
}: {
  name: string;
  line: string;
  icon: ReactNode;
  selected: boolean;
  onPick: () => void;
}) {
  return (
    <button
      role="menuitemradio"
      aria-checked={selected}
      className={"menu-item chat-picker-item" + (selected ? " selected" : "")}
      title={line || undefined}
      onClick={onPick}
    >
      <span className="menu-check">{icon}</span>
      <span className="menu-label">
        {name}
        {line && <span className="muted small">{line}</span>}
      </span>
    </button>
  );
}

/**
 * A question, its answer, the pages it changed and, folded away, what it did.
 * While it's written, what it asks to do on this device, for the person's yes.
 */
function Turn({
  turn,
  writing,
  asking,
  onAnswer,
  pages,
  onOpenLink,
  onOpenPage,
}: {
  turn: ChatTurn;
  writing: boolean;
  asking: ChatAsking[];
  onAnswer: (id: string, yes: boolean) => void;
} & Pick<ChatPanelProps, "pages" | "onOpenLink" | "onOpenPage">) {
  const html = useMemo(() => answerHtml(turn.answer), [turn.answer]);
  const changed = changedPages(turn.steps, pages);

  // Links in the answer open here (a page) or in the browser, never in the window itself.
  const openLink = (e: MouseEvent) => {
    const link = (e.target as HTMLElement).closest("a");
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute("href");
    if (href) onOpenLink(href);
  };

  return (
    <div className="chat-turn">
      <div className="chat-question">{turn.question}</div>
      {turn.answer.trim() && (
        <div className="chat-answer" onClick={openLink} dangerouslySetInnerHTML={{ __html: html }} />
      )}
      {asking.map((one) => (
        <AskingCard key={one.id} asking={one} onAnswer={(yes) => onAnswer(one.id, yes)} />
      ))}
      {writing && !asking.length && (
        <div className="chat-working muted">
          <SawSpinner size={14} />
          {!turn.answer.trim() && (turn.steps.length ? `${stepLabel(turn.steps[turn.steps.length - 1])}…` : "Thinking…")}
        </div>
      )}
      {turn.problem && (
        <p className="error chat-note" role="alert">
          {turn.problem}
        </p>
      )}
      {turn.stopped && <p className="muted small chat-note">Stopped.</p>}
      {changed.length > 0 && (
        <div className="chat-changed">
          {changed.map((p) => (
            <button key={p.id} className="chat-page" title={`Open “${p.title}”`} onClick={() => onOpenPage(p.id)}>
              <FileText size={13} aria-hidden />
              <span>{p.title}</span>
            </button>
          ))}
        </div>
      )}
      {turn.steps.length > 0 && (
        <details className="chat-steps">
          <summary>{stepsLabel(turn.steps)}</summary>
          <ul>
            {turn.steps.map((step, i) => (
              <li key={i} className={step.failed ? "chat-step-failed" : undefined}>
                {step.page && pages.some((p) => p.id === step.page) ? (
                  <button className="link" onClick={() => onOpenPage(step.page!)}>
                    {stepLabel(step)}
                  </button>
                ) : (
                  stepLabel(step)
                )}
                {step.failed && " (didn't work)"}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Something the agent asks to do on this device: what exactly, why, and the person's answer. */
function AskingCard({ asking, onAnswer }: { asking: ChatAsking; onAnswer: (yes: boolean) => void }) {
  return (
    <div className="chat-asking" role="group" aria-label="It asks first">
      <p className="chat-asking-does">{asking.does}{asking.what ? ":" : "?"}</p>
      {asking.what && <pre className="chat-asking-what">{asking.what}</pre>}
      {asking.why && <p className="muted small chat-asking-why">{asking.why}</p>}
      <div className="chat-asking-buttons">
        <button className="button" onClick={() => onAnswer(false)}>
          Don't allow
        </button>
        <button className="button primary" onClick={() => onAnswer(true)}>
          Allow
        </button>
      </div>
    </div>
  );
}
