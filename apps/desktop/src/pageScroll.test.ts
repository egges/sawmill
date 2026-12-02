// @vitest-environment jsdom
import { expect, it } from "vitest";
import { keepPlace } from "./pageScroll.ts";

const scroller = (top: number) => {
  const el = document.createElement("div");
  el.scrollTop = top;
  return el;
};
const scrollTo = (el: HTMLElement, top: number) => {
  el.scrollTop = top;
  el.dispatchEvent(new Event("scroll"));
};

it("opens a page it hasn't seen at the top, and one it has where it was left", () => {
  const el = scroller(500); // where the page before was
  const stop = keepPlace(el, "a");
  expect(el.scrollTop).toBe(0);
  scrollTo(el, 300);
  stop();
  // The next page replaces it: what the scroller does now isn't this page's.
  scrollTo(el, 0);
  keepPlace(el, "b")();
  keepPlace(el, "a");
  expect(el.scrollTop).toBe(300);
});

it("leaves the scroller alone when told to (opened at a search result)", () => {
  const el = scroller(120);
  keepPlace(el, "c", false);
  expect(el.scrollTop).toBe(120);
});
