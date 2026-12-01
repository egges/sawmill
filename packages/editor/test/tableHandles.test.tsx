import { act } from "react";
import { describe, expect, test } from "vitest";
import { container, mount } from "./reactMount.tsx";

describe("table handles", () => {
  const TABLE = "| Name | Role |\n| - | - |\n| Ada | Lead |\n| Alan | Staff |\n";
  const hover = (text: string) =>
    act(() => {
      const cell = [...container.querySelectorAll("td, th")].find((c) => c.textContent === text)!;
      cell.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
  const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector);
  const item = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>(".page-table-menu button")].find((b) => b.textContent === label)!;

  test("appear on the cell under the pointer and edit its row and column", async () => {
    const editor = await mount(TABLE);
    expect(button(".page-table-grip")).toBeNull();
    await hover("Lead");
    expect(button(".page-table-grip.row")).not.toBeNull();
    // The block handle steps aside meanwhile.
    expect(container.querySelector(".page-editor")!.classList.contains("page-table-hover")).toBe(true);
    expect(button(".page-table-grip.column")).not.toBeNull();

    await act(() => button(".page-table-grip.row")!.click());
    expect(item("Insert above").disabled).toBe(false);
    await act(() => item("Delete row").click());
    expect(editor.save()).toBe("| Name | Role |\n| - | - |\n| Alan | Staff |\n");
    expect(container.querySelector(".page-table-menu")).toBeNull();

    await hover("Staff");
    await act(() => button(".page-table-grip.column")!.click());
    await act(() => item("Insert left").click());
    expect(editor.save()).toBe("| Name | | Role |\n| - | - | - |\n| Alan | | Staff |\n");
  });

  test("the header row can't move or go, nor can the last row under it", async () => {
    await mount("| Name |\n| - |\n| Ada |\n");
    await hover("Name");
    await act(() => button(".page-table-grip.row")!.click());
    expect(item("Insert above").disabled).toBe(true);
    expect(item("Delete row").disabled).toBe(true);
    expect(item("Delete row").title).toContain("header");
    expect(item("Insert below").disabled).toBe(false);
    await act(() => button(".page-table-grip.row")!.click()); // the grip closes its menu
    expect(container.querySelector(".page-table-menu")).toBeNull();
    await hover("Ada");
    await act(() => button(".page-table-grip.row")!.click());
    expect(item("Delete row").title).toContain("at least one row");
  });

  test("the + bars add a row and a column at the end", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    await act(() => button(".page-table-add.row")!.click());
    expect(editor.save()).toBe("| Name | Role |\n| - | - |\n| Ada | Lead |\n| Alan | Staff |\n| | |\n");
    await hover("Ada");
    await act(() => button(".page-table-add.column")!.click());
    expect(editor.save()).toContain("| Name | Role | |");
  });

  /** Gives the table's rows and header cells a layout: rows 20px tall, columns 100px wide. */
  const layOut = () => {
    const rows = [...container.querySelectorAll("tr")];
    rows.forEach((row, i) => {
      Object.defineProperty(row, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, i * 20, 200, 20) });
      [...row.cells].forEach((cell, j) =>
        Object.defineProperty(cell, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(j * 100, i * 20, 100, 20) }),
      );
    });
  };
  const gripEvent = (type: string, target: Element, x = 0, y = 0) =>
    act(() => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y }));
    });

  test("stay while the pointer goes right of a full-width table, outside the editor, to its + bar", async () => {
    await mount(`<!-- table-widths: full -->\n\n${TABLE}`);
    await hover("Lead");
    layOut();
    const table = container.querySelector("table")!;
    Object.defineProperty(table, "getBoundingClientRect", { configurable: true, value: () => new DOMRect(0, 0, 200, 60) });
    const outside = document.createElement("div");
    document.body.append(outside);
    const moveTo = (x: number, y: number) =>
      act(() => {
        outside.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: x, clientY: y }));
      });
    try {
      // Where the column's "+" bar is: just right of the table, past the editor.
      await moveTo(214, 30);
      expect(button(".page-table-add.column")).not.toBeNull();
      // Further away, the handles go.
      await moveTo(400, 30);
      expect(button(".page-table-add.column")).toBeNull();
    } finally {
      outside.remove();
    }
  });

  test("pressing a grip opens its menu", async () => {
    await mount(TABLE);
    await hover("Ada");
    await gripEvent("pointerdown", button(".page-table-grip.row")!);
    await gripEvent("pointerup", button(".page-table-grip.row")!);
    expect(container.querySelector(".page-table-menu")?.getAttribute("aria-label")).toBe("Row");
  });

  test("dragging a row's grip moves the row, with a line where it goes", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    layOut();
    const grip = button(".page-table-grip.row")!;
    await gripEvent("pointerdown", grip, 0, 30);
    await gripEvent("pointermove", grip, 0, 55); // below Alan's middle
    expect(container.querySelector(".page-table-drop")).not.toBeNull();
    expect(container.querySelector(".page-table-dragged")).not.toBeNull();
    // A copy of the row follows the pointer, moving only up and down.
    const ghost = container.querySelector<HTMLElement>(".page-table-ghost")!;
    expect(ghost.textContent).toBe("AdaLead");
    expect(ghost.style.transform).toBe("translate(0px, 45px)");
    await gripEvent("pointerup", grip, 0, 55);
    expect(container.querySelector(".page-table-ghost")).toBeNull();
    expect(container.querySelector(".page-table-menu")).toBeNull();
    expect(editor.save()).toBe("| Name | Role |\n| - | - |\n| Alan | Staff |\n| Ada | Lead |\n");
  });

  test("dragging a column's grip moves the column", async () => {
    const editor = await mount(TABLE);
    await hover("Role");
    layOut();
    const grip = button(".page-table-grip.column")!;
    await gripEvent("pointerdown", grip, 150, 0);
    await gripEvent("pointermove", grip, 20, 0);
    expect(container.querySelector(".page-table-ghost")!.textContent).toBe("RoleLeadStaff");
    // Released anywhere, not just over the grip.
    await gripEvent("pointerup", document.body, 20, 0);
    expect(editor.save()).toBe("| Role | Name |\n| - | - |\n| Lead | Ada |\n| Staff | Alan |\n");
  });

  test("dragging a column's right edge widens it, and the table with it", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    layOut();
    const edges = [...container.querySelectorAll<HTMLElement>(".page-table-resize")];
    expect(edges).toHaveLength(2); // between the columns, and the right edge
    await gripEvent("pointerdown", edges[1], 200, 10);
    await gripEvent("pointermove", document.body, 260, 10);
    // Drawn as it moves, saved when released.
    const table = container.querySelector("table")!;
    expect(table.style.width).toBe("260px");
    expect(editor.save()).toBeNull();
    await gripEvent("pointerup", document.body, 260, 10);
    expect(editor.save()).toBe(`<!-- table-widths: 100px 160px -->\n\n${TABLE}`);
    // Now it can go back to fitting its content, or go full width.
    await hover("Ada");
    expect(container.querySelectorAll(".page-table-size button")).toHaveLength(2);
    await act(() => button('.page-table-size [aria-label="Fit table to content"]')!.click());
    expect(editor.save()).toBeNull();
  });

  test("Escape puts a column's width back", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    layOut();
    const edge = container.querySelector<HTMLElement>(".page-table-resize")!;
    await gripEvent("pointerdown", edge, 100, 10);
    await gripEvent("pointermove", document.body, 60, 10);
    expect(container.querySelector("table")!.style.width).toBe("160px");
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector("table")!.style.width).toBe("");
    await gripEvent("pointerup", document.body, 60, 10);
    expect(editor.save()).toBeNull();
  });

  test("full width keeps its edges at the page's, and an inner edge moves width between columns", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    layOut();
    // Two buttons on the table's top right, each highlighted while it's on.
    const fit = () => button('.page-table-size [aria-label="Fit table to content"]')!;
    const full = () => button('.page-table-size [aria-label="Full-width table"]')!;
    const on = (b: HTMLButtonElement) => b.getAttribute("aria-pressed") === "true";
    expect([on(fit()), on(full())]).toEqual([true, false]);

    // Full width, still sharing the width by content.
    await act(() => full().click());
    expect(editor.save()).toBe(`<!-- table-widths: full -->\n\n${TABLE}`);
    expect(container.querySelector("table")!.style.width).toBe("100%");
    expect([on(fit()), on(full())]).toEqual([true, true]);

    // Dragging the edge between the columns sets their widths.
    await hover("Ada");
    layOut();
    const edges = [...container.querySelectorAll<HTMLElement>(".page-table-resize")];
    expect(edges).toHaveLength(1); // only the one between the columns
    await gripEvent("pointerdown", edges[0], 100, 10);
    await gripEvent("pointermove", document.body, 130, 10);
    await gripEvent("pointerup", document.body, 130, 10);
    expect(editor.save()).toBe(`<!-- table-widths: 65% 35% -->\n\n${TABLE}`);
    expect([on(fit()), on(full())]).toEqual([false, true]);

    // Fit to content keeps it full width.
    await act(() => fit().click());
    expect(editor.save()).toBe(`<!-- table-widths: full -->\n\n${TABLE}`);

    // Full width again turns it off.
    await act(() => full().click());
    expect(editor.save()).toBeNull();
    expect([on(fit()), on(full())]).toEqual([true, false]);
  });

  test("a table with dragged widths keeps its proportions when it goes full width", async () => {
    const editor = await mount(`<!-- table-widths: 100px 300px -->\n\n${TABLE}`);
    await hover("Ada");
    layOut(); // as drawn here: 100px each
    expect(button('.page-table-size [aria-label="Fit table to content"]')!.getAttribute("aria-pressed")).toBe("false");
    await act(() => button('.page-table-size [aria-label="Full-width table"]')!.click());
    expect(editor.save()).toBe(`<!-- table-widths: 50% 50% -->\n\n${TABLE}`);
  });

  test("the header row doesn't drag, nothing drops above it, and Escape cancels", async () => {
    const editor = await mount(TABLE);
    await hover("Name");
    layOut();
    let grip = button(".page-table-grip.row")!;
    expect(grip.classList.contains("fixed")).toBe(true);
    await gripEvent("pointerdown", grip, 0, 10);
    await gripEvent("pointermove", grip, 0, 55);
    expect(container.querySelector(".page-table-drop")).toBeNull();
    await gripEvent("pointerup", grip, 0, 55);
    expect(editor.save()).toBeNull();

    await act(() => button(".page-table-grip.row")!.click()); // close the menu that opened
    await hover("Alan");
    layOut();
    grip = button(".page-table-grip.row")!;
    await gripEvent("pointerdown", grip, 0, 50);
    await gripEvent("pointermove", grip, 0, 2); // above the header: lands under it
    expect(container.querySelector(".page-table-drop")).not.toBeNull();
    await act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(container.querySelector(".page-table-drop")).toBeNull();
    await gripEvent("pointerup", grip, 0, 2);
    expect(editor.save()).toBeNull();
  });

  /** Gives the table's rows and header cells a layout: rows 20px tall, columns 100px wide. */
  test("the menu works from the keyboard", async () => {
    const editor = await mount(TABLE);
    await hover("Ada");
    await act(() => button(".page-table-grip.row")!.click());
    const menu = container.querySelector<HTMLElement>(".page-table-menu")!;
    const key = (k: string) => act(() => menu.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
    await key("ArrowDown"); // Insert below
    await key("Enter");
    expect(editor.save()).toBe("| Name | Role |\n| - | - |\n| Ada | Lead |\n| | |\n| Alan | Staff |\n");
  });
});
