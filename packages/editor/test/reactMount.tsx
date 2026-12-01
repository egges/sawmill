// Mounting PageEditorView with React for the tests in *.test.tsx.
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach } from "vitest";
import type { PageEditor, Writer } from "../src/index.ts";
import { PageEditorView } from "../src/react/index.ts";

// Tell React this is a test environment, so act() works.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export let container: HTMLDivElement;
afterEach(() => container?.remove());

/** A fresh element in the page to render into; removed after each test. */
export function newContainer(): HTMLDivElement {
  container = document.createElement("div");
  document.body.append(container);
  return container;
}

export async function mount(
  markdown: string,
  onOpenLink?: (href: string) => void,
  addImage?: (file: File) => Promise<string>,
  writer?: Writer,
): Promise<PageEditor> {
  newContainer();
  let ready!: (editor: PageEditor) => void;
  const editor = new Promise<PageEditor>((resolve) => (ready = resolve));
  await act(async () => {
    createRoot(container).render(
      <StrictMode>
        <PageEditorView markdown={markdown} onReady={ready} onOpenLink={onOpenLink} addImage={addImage} writer={writer} />
      </StrictMode>,
    );
  });
  const ed = await editor;
  await act(async () => {}); // let the double-mounted editor finish tearing down
  return ed;
}

export const press = (editor: PageEditor, key: string) =>
  act(() => {
    editor.view.someProp("handleKeyDown", (f) => f(editor.view, new KeyboardEvent("keydown", { key })));
  });
