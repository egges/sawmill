// @vitest-environment jsdom
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Dialogs, ask, message } from "./Dialogs.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
beforeEach(() => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(createElement(Dialogs)));
});
afterEach(() => act(() => root.unmount()));

const dialog = () => document.querySelector<HTMLElement>("[role=alertdialog]");
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".dialog button")].find((b) => b.textContent === label)!;

it("asks in the app, with the answer focused", async () => {
  let answer: Promise<boolean>;
  act(() => void (answer = ask("Line one\n\nLine two", { title: "Delete page", okLabel: "Delete", danger: true })));
  expect(dialog()?.querySelector("h2")?.textContent).toBe("Delete page");
  expect([...dialog()!.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["Line one", "Line two"]);
  expect(document.activeElement).toBe(button("Delete"));
  expect(button("Delete").className).toContain("danger");
  act(() => button("Delete").click());
  expect(await answer!).toBe(true);
  expect(dialog()).toBeNull();
});

it("takes Escape and a click outside as no", async () => {
  let first: Promise<boolean>;
  act(() => void (first = ask("Sure?", { title: "Remove sort", okLabel: "Remove" })));
  act(() => dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(await first!).toBe(false);

  let second: Promise<boolean>;
  act(() => void (second = ask("Sure?", { title: "Remove sort", okLabel: "Remove" })));
  act(() => document.querySelector(".overlay")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
  expect(await second!).toBe(false);
});

it("shows one at a time, in order, and gives focus back", async () => {
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  let notice: Promise<void>;
  act(() => {
    notice = message("Imported 3 pages.", { title: "Import" });
    void ask("Trust it?", { title: "Trust this folder?", okLabel: "Trust and open" });
  });
  expect(dialog()?.querySelector("h2")?.textContent).toBe("Import");
  act(() => button("OK").click());
  await notice!;
  expect(dialog()?.querySelector("h2")?.textContent).toBe("Trust this folder?");
  act(() => button("Cancel").click());
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(field);
});
