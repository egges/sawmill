// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { keepLastAgent, keepLastPage, readLastAgent, readLastPage } from "./windowPlace.ts";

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

describe("the last open agent's page", () => {
  beforeEach(() => localStorage.clear());

  it("is kept per workspace until a page is opened there", () => {
    keepLastAgent("/work", "email");
    keepLastAgent("/home", "coach");
    expect(readLastAgent("/work")).toBe("email");
    keepLastAgent("/work", null);
    expect(readLastAgent("/work")).toBeNull();
    expect(readLastAgent("/home")).toBe("coach");
  });
});
