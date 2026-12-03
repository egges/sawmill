// @vitest-environment jsdom
import { expect, test } from "vitest";
import { plainText } from "./LinkPreview.tsx";

test("a page's text in the card reads as sentences, without markers", () => {
  expect(plainText("> [!NOTE]\n> Draft, still open.\n\n## Goals\n\n- Ship the **beta**\n- Hire\n\n![x](assets/a.png)\n")).toBe(
    "Draft, still open. Goals. Ship the beta. Hire.",
  );
  expect(plainText("x".repeat(300))).toBe(`${"x".repeat(200)}…`);
  expect(plainText("")).toBe("");
});
