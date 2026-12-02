import { expect, test } from "vitest";
import type { PageSummary, WorkspaceInfo } from "./api.ts";
import { favoritePages } from "./favorites.ts";

const page = (id: string, parent: string | null = null, kind: PageSummary["kind"] = "page"): PageSummary => ({
  id,
  title: id,
  parent,
  kind,
  database: null,
  position: null,
  icon: null,
});

const space = (path: string, favorites: string[]) => ({ path, name: path, favorites }) as WorkspaceInfo;

test("favorites show in the spaces' order, then the order they were added", () => {
  const open = [space("/b", ["b2", "b1"]), space("/a", ["a1"])];
  const pages = { "/a": [page("a1")], "/b": [page("b1"), page("b2")] };
  expect(favoritePages(open, pages).map((f) => `${f.space.path} ${f.page.id}`)).toEqual(["/b b2", "/b b1", "/a a1"]);
});

test("a favorite whose page is gone, or whose space has no pages listed yet, doesn't show", () => {
  const open = [space("/a", ["gone", "here"]), space("/unlisted", ["y"])];
  expect(favoritePages(open, { "/a": [page("here")] }).map((f) => f.page.id)).toEqual(["here"]);
});

test("a favorite knows whether pages are inside it; a database's rows don't count", () => {
  const open = [space("/a", ["parent", "db", "row"])];
  const pages = { "/a": [page("parent"), page("kid", "parent"), page("db", null, "database"), page("row", "db", "row")] };
  expect(favoritePages(open, pages).map((f) => f.hasPages)).toEqual([true, false, false]);
});
