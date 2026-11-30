// The AI chat: ask about the workspace, or have pages, databases and rows
// made or changed. It opens from a round button in the window's corner
// (ChatButton), as a window floating over the page or a panel beside it,
// whichever the person chose. Chats are kept on this device by the Rust
// side (src-tauri/src/chat.rs); the earlier ones are a click away. The
// logic is in chat.ts.
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  FileText,
  History,
  PanelRight,
  PanelRightClose,
  PictureInPicture2,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { ask as confirm } from "@tauri-apps/plugin-dialog";
import { type ChatSummary, type ChatTurn, type PageSummary, aiApi, errorText } from "./api.ts";
import { useSpace } from "./space.ts";
import { answerHtml, asked, changedPages, chatWhen, stepLabel, stepsLabel, withProgress } from "./chat.ts";
import { SawSpinner } from "./Graphics.tsx";
import type { ChatLayout } from "./preferences.ts";
import { Resizer } from "./Resizer.tsx";
import { tip } from "./shortcuts.ts";
import { CHAT_WIDTH } from "./sidebarLayout.ts";
import { ChatTitleBar } from "./TitleBar.tsx";

/** The round button in the window's bottom right corner that opens the chat. */
export function ChatButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button className="chat-button" title={tip("Ask AI", "toggleChat")} aria-label="Ask AI" onClick={onOpen}>
      <Sparkles size={20} />
    </button>
  );
}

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
  /** Changes when another AI may have been connected (Settings closed). */
  aiVersion: number;
  /** Saves the open page, so the AI reads what's on screen. */
  onBeforeAsk: () => Promise<void>;
  onOpenLink: (href: string) => void;
  onOpenPage: (id: string) => void;
  /** Opens Settings › AI. */
  onConnect: () => void;
  onClose: () => void;
}

export function ChatPanel(props: ChatPanelProps) {
  const { hidden, opened, layout, page, aiVersion, onBeforeAsk } = props;
  const floating = layout === "overlay";
  const chatApi = useSpace().chat;
  // Every chat, the one asked in last first; null until they've been listed.
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [ai, setAi] = useState<string | null>(null);
  // The chat that's showing; null for a new one, which starts with its first question.
  const [chat, setChat] = useState<string | null>(null);
  // Its questions and answers; null while they're read.
  const [turns, setTurns] = useState<ChatTurn[] | null>(null);
  // The answer being written.
  const [writing, setWriting] = useState<ChatTurn | null>(null);
  // The list of chats, in place of the one that's showing.
  const [listing, setListing] = useState(false);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Follow the answer down, unless the person scrolled up to read.
  const following = useRef(true);
  const started = useRef(false);

  const fail = (e: unknown) => setProblem(errorText(e));

  const open = (id: string) => {
    setChat(id);
    setTurns(null);
    setListing(false);
    setProblem(null);
    following.current = true;
    chatApi.read(id).then(setTurns, fail);
  };

  const startNew = () => {
    setChat(null);
    setTurns([]);
    setListing(false);
    setProblem(null);
    input.current?.focus();
  };

  useEffect(() => {
    chatApi.list().then((found) => {
      setChats(found.chats);
      setAi(found.ai);
      // The first time: carry on where the person left off.
      if (started.current) return;
      started.current = true;
      if (found.chats.length) open(found.chats[0].id);
      else setTurns([]);
    }, fail);
  }, [aiVersion]);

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

  const ask = async (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    const question = draft.trim();
    if (!question || writing || !ai || !turns) return;
    setDraft("");
    setProblem(null);
    setListing(false);
    following.current = true;
    setWriting(asked(question));
    try {
      await onBeforeAsk();
      const answered = await chatApi.ask(chat, question, page, (progress) =>
        setWriting((now) => now && withProgress(now, progress)),
      );
      setChat(answered.chat);
      setTurns((now) => [...(now ?? []), answered.turn]);
      void chatApi.list().then((found) => setChats(found.chats), () => {});
    } catch (e) {
      // It never got asked: give the question back to try again.
      fail(e);
      setDraft((now) => now || question);
    } finally {
      setWriting(null);
    }
  };

  const remove = async (gone: ChatSummary) => {
    try {
      const sure = await confirm(
        `Delete “${gone.title}”? It's removed from this device. What it changed in your pages stays.`,
        { title: "Delete chat", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel" },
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

  return (
    <aside
      className={`chat chat-${layout}`}
      aria-label="AI chat"
      // Beside the page it stays in the page when hidden (so it can slide
      // closed and open), but can't be clicked or tabbed into.
      hidden={floating && hidden}
      inert={hidden}
      aria-hidden={hidden || undefined}
      onKeyDown={(e) => {
        // A floating window goes away with Escape, as a menu does.
        if (floating && e.key === "Escape" && !e.nativeEvent.isComposing) props.onClose();
      }}
    >
      <div className="chat-clip">
        <div className="chat-content">
          <ChatTitleBar title={listing ? "Chats" : "AI chat"} floating={floating}>
            <button
              className={"icon-button" + (listing ? " active" : "")}
              title={listing ? "Back to the chat" : "Earlier chats"}
              aria-label="Earlier chats"
              aria-pressed={listing}
              disabled={!!writing || !chats?.length}
              onClick={() => setListing(!listing)}
            >
              <History size={15} />
            </button>
            <button
              className="icon-button"
              title="New chat"
              aria-label="New chat"
              disabled={!!writing || (!listing && !shown.length)}
              onClick={startNew}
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
              {chats?.map((c) => (
                <li key={c.id} className={"chat-list-item" + (c.id === chat ? " current" : "")}>
                  <button className="chat-list-open" aria-current={c.id === chat || undefined} onClick={() => open(c.id)}>
                    <span className="chat-list-title">{c.title}</span>
                    <span className="muted small">{chatWhen(c.asked)}</span>
                  </button>
                  <button
                    className="icon-button danger"
                    title="Delete this chat"
                    aria-label={`Delete “${c.title}”`}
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
                    <Sparkles size={20} />
                  </span>
                  {ai ? (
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
                <Turn key={turn.asked} turn={turn} writing={turn === writing} {...props} />
              ))}
            </div>
          )}
          {problem && (
            <p className="error small chat-problem" role="alert">
              {problem}
            </p>
          )}
          <form className="chat-ask" onSubmit={(e) => void ask(e)}>
            <textarea
              ref={input}
              rows={1}
              value={draft}
              placeholder={ai ? `Ask ${ai}…` : "Connect an AI to ask"}
              aria-label="Your question"
              disabled={!ai}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter asks; with Shift it's a new line. Not while a word is still being composed.
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void ask(e);
              }}
            />
            {writing ? (
              <button type="button" className="chat-send" title="Stop" aria-label="Stop" onClick={() => void aiApi.stop()}>
                <Square size={11} fill="currentColor" />
              </button>
            ) : (
              <button type="submit" className="chat-send" title="Ask" aria-label="Ask" disabled={!draft.trim() || !ai}>
                <ArrowUp size={16} />
              </button>
            )}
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

/** A question, its answer, the pages it changed and, folded away, what it did. */
function Turn({
  turn,
  writing,
  pages,
  onOpenLink,
  onOpenPage,
}: { turn: ChatTurn; writing: boolean } & Pick<ChatPanelProps, "pages" | "onOpenLink" | "onOpenPage">) {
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
      {writing && (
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
