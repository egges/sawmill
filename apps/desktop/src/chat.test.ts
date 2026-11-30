import { expect, test } from "vitest";
import type { ChatStep, PageSummary } from "./api.ts";
import { answerHtml, asked, changedPages, chatWhen, stepLabel, stepsLabel, withProgress } from "./chat.ts";

const step = (did: string, more: Partial<ChatStep> = {}): ChatStep => ({ did, changed: false, failed: false, ...more });
const page = (id: string, title: string): PageSummary => ({ id, title, parent: null, kind: "page", database: null, position: null, icon: null });

test("an answer grows by text and steps, in the order they come", () => {
  let turn = asked("How many pages?", 1);
  turn = withProgress(turn, { type: "text", text: "Let me " });
  turn = withProgress(turn, { type: "text", text: "look." });
  turn = withProgress(turn, { type: "step", step: step("Looked through the pages") });
  expect(turn).toEqual({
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
