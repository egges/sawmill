import { expect, test } from "vitest";
import type { PageSummary, WorkspaceEntry, WorkspaceInfo } from "./api.ts";
import { favoritePages, isFavorite } from "./favorites.ts";

const page = (id: string, parent: string | null = null, kind: PageSummary["kind"] = "page"): PageSummary => ({
  id,
  title: id,
  parent,
  kind,
  database: null,
  position: null,
  icon: null,
});

const space = (path: string, favorites: string[], open = true): WorkspaceEntry => ({
  path,
  name: path,
  missing: !open,
  info: open ? ({ path, name: path } as WorkspaceInfo) : null,
  lastOpened: 0,
  favorites,
});

test("favorites show in the spaces' order, then the order they were added", () => {
  const spaces = [space("/b", ["b2", "b1"]), space("/a", ["a1"])];
  const pages = { "/a": [page("a1")], "/b": [page("b1"), page("b2")] };
  expect(favoritePages(spaces, pages).map((f) => `${f.space.path} ${f.page.id}`)).toEqual(["/b b2", "/b b1", "/a a1"]);
});

test("a favorite whose page is gone, or whose space is closed, doesn't show", () => {
  const spaces = [space("/a", ["gone", "here"]), space("/closed", ["x"], false), space("/unlisted", ["y"])];
  const pages = { "/a": [page("here")], "/closed": [page("x")] };
  expect(favoritePages(spaces, pages).map((f) => f.page.id)).toEqual(["here"]);
});

test("a favorite knows whether pages are inside it; a database's rows don't count", () => {
  const spaces = [space("/a", ["parent", "db", "row"])];
  const pages = { "/a": [page("parent"), page("kid", "parent"), page("db", null, "database"), page("row", "db", "row")] };
  expect(favoritePages(spaces, pages).map((f) => f.hasPages)).toEqual([true, false, false]);
});

test("a page is a favorite in its own space only", () => {
  const spaces = [space("/a", ["one"]), space("/b", [])];
  expect(isFavorite(spaces, "/a", "one")).toBe(true);
  expect(isFavorite(spaces, "/b", "one")).toBe(false);
  expect(isFavorite(spaces, "/a", "two")).toBe(false);
});
