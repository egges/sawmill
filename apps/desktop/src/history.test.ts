import { describe, expect, it } from "vitest";
import { type History, type Place, NO_HISTORY, step, visit } from "./history.ts";

const page = (id: string): Place => ({ kind: "page", space: "/s", page: id });
const agent: Place = { kind: "agent", space: "/s", agent: "mail" };
const skill: Place = { kind: "agent", space: "/s", agent: "mail", doc: { kind: "skill", id: "reply" } };
const inbox: Place = { kind: "inbox", item: null };
const all = () => true;

const visited = (...places: Place[]) => places.reduce(visit, NO_HISTORY);

describe("visit", () => {
  it("keeps the places in order, without the same one twice in a row", () => {
    const h = visited(page("a"), page("a"), agent, skill, inbox);
    expect(h.places).toEqual([page("a"), agent, skill, inbox]);
    expect(h.at).toBe(3);
  });

  it("drops what was ahead when something new opens after going back", () => {
    const back: History = { ...visited(page("a"), page("b"), page("c")), at: 0 };
    expect(visit(back, page("d")).places).toEqual([page("a"), page("d")]);
    // Going back itself shows the history's place: nothing changes.
    expect(visit(back, page("a"))).toBe(back);
  });

  it("keeps the last hundred", () => {
    const h = visited(...Array.from({ length: 120 }, (_, i) => page(String(i))));
    expect(h.places).toHaveLength(100);
    expect(h.places[0]).toEqual(page("20"));
    expect(h.at).toBe(99);
  });
});

describe("step", () => {
  const h = visited(page("a"), agent, inbox);

  it("goes back and forward", () => {
    expect(step(h, -1, inbox, all)).toBe(1);
    expect(step(h, 1, inbox, all)).toBeNull();
    const back = { ...h, at: 1 };
    expect(step(back, -1, agent, all)).toBe(0);
    expect(step(back, 1, agent, all)).toBe(2);
    expect(step({ ...h, at: 0 }, -1, page("a"), all)).toBeNull();
    expect(step(NO_HISTORY, -1, null, all)).toBeNull();
  });

  it("skips places that are gone", () => {
    expect(step(h, -1, inbox, (p) => p.kind !== "agent")).toBe(0);
    expect(step(h, -1, inbox, (p) => p.kind === "inbox")).toBeNull();
  });

  it("goes back to the last place from nothing open, or from a skill being made", () => {
    expect(step(h, -1, null, all)).toBe(2);
    // The open page was deleted: the place before it.
    expect(step(h, -1, null, (p) => p.kind !== "inbox")).toBe(1);
    expect(step(h, 1, null, all)).toBeNull();
  });
});
