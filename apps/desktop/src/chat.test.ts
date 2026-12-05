import { expect, test } from "vitest";
import type { ChatProgress, ChatStep, ChatTurn, PageSummary } from "./api.ts";
import {
  type Answered,
  type Answering,
  Answers,
  answerHtml,
  asked,
  changedPages,
  chatWhen,
  chatsWithAnswers,
  newChatId,
  stepLabel,
  stepsLabel,
  withProgress,
} from "./chat.ts";

const step = (did: string, more: Partial<ChatStep> = {}): ChatStep => ({ did, changed: false, failed: false, ...more });
const page = (id: string, title: string): PageSummary => ({ id, title, parent: null, kind: "page", database: null, position: null, icon: null });

test("an answer grows by text and steps, in the order they come, and what it asks waits beside it", () => {
  let writing: Answering = { workspace: "/a", chat: "1", agent: "coach", turn: asked("How many pages?", 1), asking: [] };
  writing = withProgress(writing, { type: "text", text: "Let me " });
  writing = withProgress(writing, { type: "text", text: "look." });
  writing = withProgress(writing, { type: "step", step: step("Looked through the pages") });
  const asking = { id: "r1", does: "Run the command", what: "ls", why: "See the files" };
  writing = withProgress(writing, { type: "asking", asking });
  expect(writing.asking).toEqual([asking]);
  expect(writing.turn).toEqual({
    question: "How many pages?",
    asked: 1,
    answer: "Let me look.",
    steps: [step("Looked through the pages")],
    stopped: false,
  });
});

test("an answer's Markdown becomes HTML, lists and tables included", () => {
  expect(answerHtml("It has **3** pages:\n\n- [Roadmap](../abc/page.md)\n- Notes")).toBe(
    '<p>It has <strong>3</strong> pages:</p>\n<ul>\n<li><a href="../abc/page.md">Roadmap</a></li>\n<li>Notes</li>\n</ul>',
  );
  expect(answerHtml("| A | B |\n|---|---|\n| 1 | 2 |")).toContain("<table>");
  // Half-written, as while it arrives.
  expect(answerHtml("Some `code")).toBe("<p>Some `code</p>");
});

test("HTML and unsafe links in an answer can't do anything", () => {
  expect(answerHtml('<img src=x onerror="alert(1)"> hi')).toBe('<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt; hi</p>');
  expect(answerHtml("[x](javascript:alert(1))")).toBe('<p><a href="">x</a></p>');
});

test("a step reads as a sentence", () => {
  expect(stepLabel(step("Read", { what: "Roadmap" }))).toBe("Read “Roadmap”");
  expect(stepLabel(step("Looked through the pages"))).toBe("Looked through the pages");
  expect(stepsLabel([step("a")])).toBe("1 step");
  expect(stepsLabel([step("a"), step("b")])).toBe("2 steps");
});

test("a chat in the list says when it was last asked in", () => {
  const now = new Date(2026, 10, 29, 16, 30).getTime();
  const at = (...date: [number, number, number, number?, number?]) => chatWhen(new Date(...date).getTime(), now, "en-GB");
  expect(at(2026, 10, 29, 9, 5)).toBe("9:05");
  expect(at(2026, 10, 28, 23, 59)).toBe("Yesterday");
  expect(at(2026, 10, 27, 12)).toBe("27 Nov");
  expect(at(2025, 11, 3, 12)).toBe("3 Dec 2025");
});

test("changed pages are listed once, by their title now", () => {
  const pages = [page("a", "Plan"), page("b", ""), page("c", "Only read")];
  const steps = [
    step("Read", { page: "c" }),
    step("Created", { what: "Roadmap", page: "a", changed: true }),
    step("Changed", { what: "Roadmap", page: "a", changed: true }),
    step("Changed", { page: "b", changed: true }),
    step("Changed", { what: "Deleted since", page: "gone", changed: true }),
    step("Created", { what: "Refused", failed: true }),
  ];
  expect(changedPages(steps, pages)).toEqual([
    { id: "a", title: "Plan" },
    { id: "b", title: "Untitled" },
  ]);
});

test("a new chat is named by when it started, in digits", () => {
  expect(newChatId(1_795_966_109_563)).toBe("1795966109563");
  expect(newChatId(42)).toBe("0000000000042");
});

/** An `ask` that answers when told to, chat by chat. */
function scripted() {
  const waiting = new Map<string, { progress: (p: ChatProgress) => void; done: (turn: ChatTurn) => void; fail: (e: unknown) => void }>();
  const ask = (chat: string, _agent: string | null, question: string, _page: string | null, onProgress: (p: ChatProgress) => void) =>
    new Promise<ChatTurn>((done, fail) => {
      waiting.set(chat, { progress: onProgress, done: (turn) => done({ ...turn, question }), fail });
    });
  return { ask, waiting };
}

test("several chats answer at once, each on its own", async () => {
  const answers = new Answers();
  const { ask, waiting } = scripted();
  const ended: Answered[] = [];
  answers.onEnded((a) => ended.push(a));
  let changes = 0;
  answers.subscribe(() => changes++);

  const first = answers.ask(ask, { workspace: "/a", chat: "1", agent: null }, "First?", null);
  const second = answers.ask(ask, { workspace: "/a", chat: "2", agent: "coach" }, "Second?", "page1");
  // Not twice in one chat.
  await answers.ask(ask, { workspace: "/a", chat: "1", agent: null }, "Again?", null);
  await Promise.resolve();
  expect(answers.all().map((a) => a.chat)).toEqual(["1", "2"]);
  expect(answers.in("/b", "1")).toBeUndefined();

  waiting.get("2")!.progress({ type: "text", text: "Half" });
  expect(answers.in("/a", "2")!.turn.answer).toBe("Half");
  expect(answers.in("/a", "1")!.turn.answer).toBe("");

  waiting.get("2")!.done({ ...asked("", 5), answer: "Done." });
  await second;
  expect(answers.all().map((a) => a.chat)).toEqual(["1"]);
  expect(ended).toEqual([{ workspace: "/a", chat: "2", agent: "coach", turn: { ...asked("Second?", 5), answer: "Done." } }]);

  waiting.get("1")!.fail("The AI is still answering.");
  await first;
  expect(answers.all()).toEqual([]);
  expect(ended[1]).toEqual({ workspace: "/a", chat: "1", agent: null, question: "First?", problem: "The AI is still answering." });
  expect(changes).toBeGreaterThan(3);
});

test("chats being written are in the list, new ones first", () => {
  const kept = [{ id: "100", title: "About the roadmap", asked: 100, agent: null }];
  const waits = { id: "r1", does: "Run the command" };
  const writing = [
    { workspace: "/a", chat: "100", agent: null, turn: asked("More?", 300), asking: [] },
    { workspace: "/a", chat: "200", agent: "coach", turn: asked("Check the hook\nplease", 200), asking: [waits] },
    { workspace: "/b", chat: "900", agent: null, turn: asked("Elsewhere", 900), asking: [] },
  ];
  expect(chatsWithAnswers(kept, writing, "/a")).toEqual([
    { id: "200", title: "Check the hook", asked: 200, agent: "coach", answering: true, asking: true },
    { id: "100", title: "About the roadmap", asked: 100, agent: null, answering: true, asking: false },
  ]);
  expect(chatsWithAnswers(kept, [], "/a")[0].answering).toBe(false);
});

test("what an answer asked goes once it's answered, and comes back when that fails", async () => {
  const answers = new Answers();
  let progress: (progress: ChatProgress) => void = () => {};
  let done: (turn: ChatTurn) => void = () => {};
  const ask = (_c: string, _a: string | null, _q: string, _p: string | null, onProgress: (p: ChatProgress) => void) =>
    new Promise<ChatTurn>((resolve) => {
      progress = onProgress;
      done = resolve;
    });
  const where = { workspace: "/a", chat: "1", agent: "coach" };
  const answering = answers.ask(ask, where, "Cut the video", null);
  await Promise.resolve();
  progress({ type: "asking", asking: { id: "r1", does: "Run the command", what: "ffmpeg" } });
  progress({ type: "asking", asking: { id: "r2", does: "Write the file" } });

  const sent: [string, string, boolean][] = [];
  await answers.answer(where, "r1", true, async (chat, id, yes) => void sent.push([chat, id, yes]));
  expect(sent).toEqual([["1", "r1", true]]);
  expect(answers.in("/a", "1")!.asking.map((a) => a.id)).toEqual(["r2"]);

  await answers.answer(where, "r2", false, () => Promise.reject(new Error("gone")));
  expect(answers.in("/a", "1")!.asking.map((a) => a.id)).toEqual(["r2"]);
  // Nothing asked by that id: nothing sent.
  await answers.answer(where, "r9", true, async (chat, id, yes) => void sent.push([chat, id, yes]));
  expect(sent).toHaveLength(1);

  done(asked("Cut the video", 2));
  await answering;
  expect(answers.all()).toEqual([]);
});
