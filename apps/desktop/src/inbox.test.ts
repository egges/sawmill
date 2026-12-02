import { expect, test, vi } from "vitest";
import type { InboxItem } from "./api.ts";
import {
  type SpaceItem,
  HOLD_MS,
  Held,
  allItems,
  answersFor,
  blockOf,
  byAgent,
  chatAbout,
  chosenIn,
  decisionOf,
  grouped,
  itemKey,
  itemWhen,
  keyAction,
  pickKey,
  previewOf,
  sameItem,
  wasUpdated,
} from "./inbox.ts";

const item = (id: string, more: Partial<InboxItem> = {}): InboxItem => ({
  id,
  agent: "email",
  title: id,
  summary: "",
  needs: null,
  about: [],
  blocks: [],
  decision: null,
  changed: null,
  made: 100,
  updated: 100,
  ...more,
});

test("every open space's items make one list, the last updated first", () => {
  const bySpace = {
    "/private": [item("a", { updated: 300 }), item("b", { updated: 100 })],
    "/content": [item("c", { updated: 200 })],
    "/closed": [item("d", { updated: 900 })],
  };
  const all = allItems(bySpace, ["/private", "/content", "/new"]);
  expect(all.map((i) => [i.id, i.space])).toEqual([
    ["a", "/private"],
    ["c", "/content"],
    ["b", "/private"],
  ]);
});

test("what waits for a person is listed before what's only to read", () => {
  const all = allItems({ "/s": [item("read", { updated: 300 }), item("decide", { needs: "Sending asks first" })] }, ["/s"]);
  expect(grouped(all).map((g) => [g.title, g.items.map((i) => i.id)])).toEqual([
    ["Needs you", ["decide"]],
    ["To read", ["read"]],
  ]);
  expect(grouped(all.slice(0, 1)).map((g) => g.title)).toEqual(["To read"]);
  expect(grouped([])).toEqual([]);
  // Something to answer waits for a person too, without a line on why.
  const asks = allItems({ "/s": [item("ask", { decision: { question: "Send?", options: [{ label: "Send" }] } })] }, ["/s"]);
  expect(grouped(asks).map((g) => g.title)).toEqual(["Needs you"]);
});

test("a decision is read as written: options to choose from", () => {
  expect(decisionOf({ question: "Which hook?", options: [{ label: "Use A", detail: "Safer" }, { label: "Use B" }, { detail: "?" }] })).toEqual({
    question: "Which hook?",
    options: [{ label: "Use A", detail: "Safer" }, { label: "Use B" }],
    multiple: false,
  });
  // Several can be chosen only where there are several.
  const several = { question: "Which?", multiple: true, options: [{ label: "A" }, { label: "B" }] };
  expect(decisionOf(several)?.multiple).toBe(true);
  expect(decisionOf({ ...several, options: [{ label: "A" }] })?.multiple).toBe(false);
  // Nothing to choose from is nothing to answer: an answer to type is said in a chat.
  for (const none of [null, undefined, {}, { question: "What should it say?", input: "The hook" }, { options: [{ label: "No question" }] }]) {
    expect(decisionOf(none)).toBeNull();
  }
});

test("what an agent recommends is chosen until the person chooses, and all of it is sent by agent", () => {
  const ab = [{ label: "A" }, { label: "B", recommended: true }];
  // One of several, or some where several can be chosen; a lone option is no recommendation.
  expect(decisionOf({ question: "Which?", options: ab })?.options).toEqual([{ label: "A" }, { label: "B", recommended: true }]);
  const both = [{ label: "A", recommended: true }, { label: "B", recommended: true }];
  expect(decisionOf({ question: "Which?", options: both })?.options[1]).toEqual({ label: "B" });
  expect(decisionOf({ question: "Which?", options: both, multiple: true })?.options[1]).toEqual({ label: "B", recommended: true });
  expect(decisionOf({ question: "Send?", options: [{ label: "Send", recommended: true }] })?.options).toEqual([{ label: "Send" }]);

  const items = allItems(
    {
      "/s": [
        item("hook", { agent: "coach", decision: { question: "Which?", options: ab } }),
        item("open", { agent: "coach", decision: { question: "Which?", options: [{ label: "A" }, { label: "B" }] } }),
        item("extras", { agent: "email", decision: { question: "Which ones?", options: both, multiple: true } }),
        item("agree", { agent: "email", decision: { question: "Send?", options: [{ label: "Send" }] } }),
        item("read", { agent: "email" }),
      ],
    },
    ["/s"],
  );
  const [, extras, hook, open] = items;
  // Nothing is chosen where nothing is recommended, so not all can be sent yet.
  const before = answersFor(items, {});
  expect(before.answers.map((a) => [a.id, a.options])).toEqual([
    ["extras", ["A", "B"]],
    ["hook", ["B"]],
    ["open", []],
  ]);
  expect(before.ready).toBe(false);

  // The person's choice counts over the recommendation, also when it's none of them.
  const picks = { [pickKey(open)]: ["A"], [pickKey(hook)]: ["A"], [pickKey(extras)]: ["B", "gone"] };
  const after = answersFor(items, picks);
  expect(after.answers.map((a) => [a.id, a.options, a.said])).toEqual([
    ["extras", ["B"], "Which ones? B"],
    ["hook", ["A"], "Which? A"],
    ["open", ["A"], "Which? A"],
  ]);
  expect(after.ready).toBe(true);
  expect(answersFor(items, { ...picks, [pickKey(extras)]: [] }).ready).toBe(false);
  // An item its agent has updated since starts from what it recommends again.
  expect(chosenIn({ ...hook, updated: 200 }, decisionOf(hook.decision)!, picks)).toEqual(["B"]);
  // Nothing to choose in any of them is nothing to send.
  expect(answersFor(items.slice(0, 1), {}).ready).toBe(false);

  expect(byAgent(after.answers).map((group) => group.map((a) => a.id))).toEqual([["extras"], ["hook", "open"]]);
});

test("the keyboard moves between cards, chooses, sends, opens, chats and marks done", () => {
  const items = allItems(
    {
      "/s": [
        item("a", { updated: 400, decision: { question: "Which?", options: [{ label: "A" }, { label: "B", recommended: true }, { label: "C" }] } }),
        item("b", { updated: 300, decision: { question: "Which ones?", options: [{ label: "X" }, { label: "Y" }], multiple: true } }),
        item("c", { updated: 200, decision: { question: "Send?", options: [{ label: "Send it" }] } }),
        item("d", { updated: 100 }),
      ],
    },
    ["/s"],
  );
  const [a, b, c, d] = items;
  const on = (key: string, cursor: SpaceItem | null, picks = {}, mod = false) =>
    keyAction(key, mod, items, cursor && itemKey(cursor), picks);

  // The first key lands on the first card; the ends hold.
  expect(on("j", null)).toEqual({ kind: "move", to: a });
  expect(on("arrowdown", a)).toEqual({ kind: "move", to: b });
  expect(on("k", b)).toEqual({ kind: "move", to: a });
  expect(on("arrowup", a)).toEqual({ kind: "move", to: a });
  expect(on("j", d)).toEqual({ kind: "move", to: d });
  // Without a card under it, a key does nothing.
  for (const key of ["1", "enter", "o", "c", "d"]) expect(on(key, null)).toBeNull();

  // A number chooses one, or ticks and unticks where several can be chosen.
  expect(on("3", a)).toEqual({ kind: "pick", item: a, options: ["C"] });
  expect(on("4", a)).toBeNull();
  expect(on("2", b)).toEqual({ kind: "pick", item: b, options: ["Y"] });
  expect(on("2", b, { [pickKey(b)]: ["X", "Y"] })).toEqual({ kind: "pick", item: b, options: ["X"] });
  expect(on("1", c)).toBeNull();

  // Enter sends what's chosen: the recommendation, the person's choice, or the one thing to agree to.
  expect(on("enter", a)).toMatchObject({ kind: "send", answers: [{ id: "a", options: ["B"], said: "Which? B" }] });
  expect(on("enter", a, { [pickKey(a)]: ["C"] })).toMatchObject({ kind: "send", answers: [{ options: ["C"] }] });
  expect(on("enter", b)).toBeNull();
  expect(on("enter", c)).toMatchObject({ kind: "send", answers: [{ id: "c", options: ["Send it"] }] });
  expect(on("enter", d)).toBeNull();
  // ⌘Enter sends all, once something is chosen in each.
  expect(on("enter", null, {}, true)).toBeNull();
  expect(on("enter", null, { [pickKey(b)]: ["X"] }, true)).toMatchObject({
    kind: "send",
    answers: [{ id: "a", options: ["B"] }, { id: "b", options: ["X"] }],
  });
  expect(on("j", a, {}, true)).toBeNull();

  expect(on("o", a)).toEqual({ kind: "open", item: a });
  expect(on("arrowright", d)).toEqual({ kind: "open", item: d });
  expect(on("c", a)).toEqual({ kind: "chat", item: a });
  // Done is for what's only to read: a decision is answered, or left.
  expect(on("d", d)).toEqual({ kind: "done", item: d });
  expect(on("d", a)).toBeNull();
});

test("answers wait a moment before they go, and can be taken back", () => {
  vi.useFakeTimers();
  const sent: string[][] = [];
  const held = new Held((answers) => sent.push(answers.map((a) => a.id)));
  let changes = 0;
  held.subscribe(() => changes++);
  const answer = (id: string) => ({ space: "/s", agent: "email", id, options: ["A"], said: "Which? A" });

  held.hold([answer("a"), answer("b")]);
  expect(held.all().map((a) => a.id)).toEqual(["a", "b"]);
  vi.advanceTimersByTime(HOLD_MS - 1);
  expect(sent).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(sent).toEqual([["a", "b"]]);
  expect(held.all()).toEqual([]);

  // Taken back, they never go.
  held.hold([answer("c")]);
  held.undo();
  vi.advanceTimersByTime(HOLD_MS * 2);
  expect(sent).toEqual([["a", "b"]]);

  // A new round sends the one before it right away.
  held.hold([answer("d")]);
  held.hold([answer("e")]);
  expect(sent).toEqual([["a", "b"], ["d"]]);
  vi.advanceTimersByTime(HOLD_MS);
  expect(sent).toEqual([["a", "b"], ["d"], ["e"]]);
  // Each round shows, and goes.
  expect(changes).toBe(8);
  vi.useRealTimers();
});

test("a card shows the start of what its item says", () => {
  const blocks = [{ type: "facts", facts: [{ label: "New", value: "23" }] }, { type: "text", text: "Three need you." }, { type: "text", text: "More." }];
  expect(previewOf(item("a", { blocks }))).toBe("Three need you.");
  expect(previewOf(item("a", { blocks: blocks.slice(0, 1) }))).toBeNull();
});

test("a chat about an item starts by saying which", () => {
  expect(chatAbout(item("a", { title: "9 replies to approve" }))).toBe("About “9 replies to approve”: ");
});

test("a block is read as written, and one this version can't draw says so", () => {
  expect(blockOf({ type: "text", text: "Three need you." })).toEqual({ type: "text", text: "Three need you." });
  expect(blockOf({ type: "facts", facts: [{ label: "New", value: "23" }, { label: "Odd", value: 6 }] })).toEqual({
    type: "facts",
    facts: [{ label: "New", value: "23" }],
  });
  for (const odd of [{ type: "chart", series: [] }, { type: "text" }, { type: "facts", facts: [] }, "text", null]) {
    expect(blockOf(odd)).toEqual({ type: "unknown" });
  }
});

test("an item says when it was last written, and whether that was an update", () => {
  const now = new Date(2026, 11, 1, 18, 0).getTime();
  const at = (hour: number, day = 1) => new Date(2026, 11, day, hour, 0).getTime() / 1000;
  const made = item("a", { made: at(8), updated: at(8) });
  expect(wasUpdated(made)).toBe(false);
  expect(itemWhen(made, now, "en-GB")).toBe("8:00");
  const updated = item("a", { made: at(16, 0), updated: at(16, 0) + 60 });
  expect(wasUpdated(updated)).toBe(true);
  expect(itemWhen(updated, now, "en-GB")).toBe("Yesterday");
});

test("an open item is found again by its space, agent and id", () => {
  const ref = { space: "/s", agent: "email", id: "a" };
  expect(sameItem(ref, { ...ref })).toBe(true);
  expect(sameItem(ref, { ...ref, space: "/t" })).toBe(false);
  expect(sameItem(ref, { ...ref, agent: "coach" })).toBe(false);
  expect(sameItem(ref, { ...ref, id: "b" })).toBe(false);
});
