import { expect, test } from "vitest";
import type { TrashItem } from "./api.ts";
import { allDeleted, keysBySpace, matches, trashLine, whereItWas } from "./trash.ts";

const item = (over: Partial<TrashItem>): TrashItem => ({
  key: "c:pages/a",
  kind: "page",
  id: "a",
  title: "Plans",
  icon: null,
  parent: null,
  parentTitle: null,
  time: 1_700_000_000,
  by: "Ada",
  ...over,
});

test("every open space's items come in one list, the last deleted first", () => {
  const list = allDeleted(
    {
      "/a": [item({ key: "1", time: 10 }), item({ key: "2", time: 30 })],
      "/b": [item({ key: "3", time: 20 })],
      "/closed": [item({ key: "4", time: 40 })],
    },
    ["/a", "/b"],
  );
  expect(list.map((i) => [i.key, i.space])).toEqual([
    ["2", "/a"],
    ["3", "/b"],
    ["1", "/a"],
  ]);
});

test("the filter looks in the title and where it was, ignoring case", () => {
  const trip = item({ title: "Trip", parentTitle: "Plans" });
  expect(matches(trip, "")).toBe(true);
  expect(matches(trip, " trip ")).toBe(true);
  expect(matches(trip, "PLANS")).toBe(true);
  expect(matches(trip, "notes")).toBe(false);
  expect(matches(item({ title: "" }), "untitled")).toBe(true);
});

test("an item says where it was, when it went and who deleted it", () => {
  expect(whereItWas(item({}))).toBe(null);
  expect(whereItWas(item({ parent: "p", parentTitle: "Plans" }))).toBe("In Plans");
  expect(whereItWas(item({ kind: "row", parent: "db", parentTitle: "Contacts" }))).toBe("In Contacts");
  expect(whereItWas(item({ kind: "skill", parent: "x", parentTitle: "Helper" }))).toBe("Skill of Helper");
  expect(whereItWas(item({ kind: "table" }))).toBe("Database");
  expect(whereItWas(item({ kind: "agent" }))).toBe("Agent");
  expect(whereItWas(item({ parent: "p", parentTitle: "" }))).toBe("In Untitled");

  const now = new Date(2026, 11, 3, 12).getTime();
  const yesterday = new Date(2026, 11, 2, 9).getTime() / 1000;
  expect(trashLine(item({ time: yesterday, parentTitle: "Plans" }), now, "en-GB")).toBe("In Plans · Yesterday by Ada");
  expect(trashLine(item({ time: yesterday, by: "" }), now, "en-GB")).toBe("Yesterday by someone");
});

test("emptying the Trash deletes each space's items in one go", () => {
  const list = allDeleted({ "/a": [item({ key: "1" }), item({ key: "2" })], "/b": [item({ key: "3" })] }, ["/a", "/b"]);
  expect([...keysBySpace(list)]).toEqual([
    ["/a", ["1", "2"]],
    ["/b", ["3"]],
  ]);
});
