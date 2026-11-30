import { expect, test } from "vitest";
import { reordered } from "./spaceOrder.ts";

test("a dragged space goes before the one it's dropped on, or last", () => {
  const order = ["a", "b", "c"];
  expect(reordered(order, "c", "a")).toEqual(["c", "a", "b"]);
  expect(reordered(order, "a", "c")).toEqual(["b", "a", "c"]);
  expect(reordered(order, "a", null)).toEqual(["b", "c", "a"]);
  expect(reordered(order, "b", "c")).toEqual(order);
  expect(reordered(order, "a", "gone")).toEqual(order);
});
