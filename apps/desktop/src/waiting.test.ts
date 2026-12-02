// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLongWait } from "./Waiting.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let shown: boolean[] = [];
function Probe({ waiting }: { waiting: boolean }) {
  shown.push(useLongWait(waiting));
  return null;
}

const root = () => createRoot(document.createElement("div"));
const last = () => shown[shown.length - 1];

beforeEach(() => {
  shown = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it("shows a wait only once it has lasted a while", () => {
  const r = root();
  act(() => r.render(createElement(Probe, { waiting: true })));
  act(() => vi.advanceTimersByTime(250));
  expect(shown.every((s) => !s)).toBe(true);
  act(() => vi.advanceTimersByTime(100));
  expect(last()).toBe(true);
  // It goes as soon as the wait ends.
  act(() => r.render(createElement(Probe, { waiting: false })));
  expect(last()).toBe(false);
  act(() => r.unmount());
});

it("never shows a quick one, nor the next one early", () => {
  const r = root();
  act(() => r.render(createElement(Probe, { waiting: true })));
  act(() => vi.advanceTimersByTime(100));
  act(() => r.render(createElement(Probe, { waiting: false })));
  act(() => r.render(createElement(Probe, { waiting: true })));
  act(() => vi.advanceTimersByTime(250));
  expect(shown.every((s) => !s)).toBe(true);
  act(() => r.unmount());
});
