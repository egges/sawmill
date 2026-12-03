import { expect, test } from "vitest";
import { highlight, searchSections } from "./search.ts";

const page = (id: string, title: string, parent: string | null = null) => ({
  id,
  title,
  parent,
  kind: "page" as const,
  database: null,
  position: null,
  icon: null as string | null,
});
const work = { path: "/work", name: "Work", pages: [page("a", "Alpha"), page("b", "Beta plan"), page("a1", "Plans", "a")] };
const home = { path: "/home", name: "Home", pages: [page("h", "Garden plan"), page("p", "Plan B")] };
const match = (page: string) => ({ page, before: "the ", matched: "plan", after: " is", count: 2 });

const summary = (sections: ReturnType<typeof searchSections>) =>
  sections.map((s) => [s.label, s.results.map((r) => r.key)]);

test("an empty query lists every page", () => {
  expect(summary(searchSections([work], "", {}))).toEqual([
    ["All pages", ["page:/work\na", "page:/work\na1", "page:/work\nb"]],
  ]);
});

test("titles first, then text matches, then creating a page", () => {
  const sections = searchSections([work], "plan", { "/work": [match("a"), match("gone")] });
  expect(summary(sections)).toEqual([
    ["Pages", ["page:/work\na1", "page:/work\nb"]],
    ["In pages", ["text:/work\na"]],
    ["Create", ["create"]],
  ]);
  const text = sections[1].results[0];
  expect(text.action).toEqual({ kind: "openPage", space: "/work", id: "a", reveal: "plan" });
  expect(text.detail).toBe("2 matches");
  expect(sections[0].results[0].detail).toBe("Alpha");
  expect(sections[2].results[0].detail).toBeUndefined();
});

test("every space is searched, and each result says which it's in", () => {
  const sections = searchSections([work, home], "plan", { "/home": [match("h")], "/work": [match("a")] });
  expect(summary(sections)).toEqual([
    // Best matches first, whichever space they're in.
    ["Pages", ["page:/work\na1", "page:/home\np", "page:/work\nb", "page:/home\nh"]],
    ["In pages", ["text:/work\na", "text:/home\nh"]],
    ["Create", ["create"]],
  ]);
  const [titles, text, create] = sections;
  expect(titles.results[0].detail).toBe("Work · Alpha");
  expect(titles.results[1].detail).toBe("Home");
  expect(titles.results[1].action).toEqual({ kind: "openPage", space: "/home", id: "p" });
  expect(text.results[1].detail).toBe("Home · 2 matches");
  expect(create.results[0].detail).toBe("in Work");
});

test("no create option when a page in the current space has exactly that title", () => {
  expect(summary(searchSections([work], "plans", {})).map(([label]) => label)).toEqual(["Pages"]);
  expect(summary(searchSections([home, work], "plans", {})).map(([label]) => label)).toEqual(["Pages", "Create"]);
});

test("highlight splits around the match", () => {
  expect(highlight("Beta plan", "PLAN")).toEqual(["Beta ", "plan", ""]);
  expect(highlight("Beta", "x")).toBeNull();
});

test("a page with an icon shows it", () => {
  const space = { path: "/work", name: "Work", pages: [{ ...page("r", "Roadmap"), icon: "🚀" }, page("n", "Notes on the roadmap")] };
  const sections = searchSections([space], "roadmap", { "/work": [match("r")] });
  const [titles, text] = sections;
  expect(titles.results.map((r) => r.pageIcon)).toEqual([{ space: "/work", page: "r", icon: "🚀" }, undefined]);
  expect(text.results[0].pageIcon).toEqual({ space: "/work", page: "r", icon: "🚀" });
});

test("a database page found by its title shows as a database", () => {
  const space = { path: "/work", name: "Work", pages: [page("a", "Alpha"), { ...page("d", "Deals"), kind: "database" as const }] };
  const icons = searchSections([space], "", {})[0].results.map((r) => [r.title, r.icon]);
  expect(icons).toEqual([["Alpha", "page"], ["Deals", "database"]]);
});
