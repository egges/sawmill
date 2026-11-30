// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { keepLastPage, readLastPage } from "./windowPlace.ts";

describe("the last open page", () => {
  beforeEach(() => localStorage.clear());

  it("is kept per workspace", () => {
    keepLastPage("/work", "a");
    keepLastPage("/home", "b");
    keepLastPage("/work", "c");
    expect(readLastPage("/work")).toBe("c");
    expect(readLastPage("/home")).toBe("b");
  });

  it("is none in a workspace that had no page open yet", () => {
    expect(readLastPage("/work")).toBeNull();
  });
});
