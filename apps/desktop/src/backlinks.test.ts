import { describe, expect, it } from "vitest";
import { linkedFrom } from "./Backlinks.tsx";

describe("linkedFrom", () => {
  it("counts each kind of text that links here", () => {
    expect(linkedFrom(["page"])).toBe("Linked from 1 page");
    expect(linkedFrom(["page", "page", "skill"])).toBe("Linked from 2 pages and 1 skill");
    expect(linkedFrom(["skill", "agent", "page", "agent"])).toBe("Linked from 1 page, 2 agents and 1 skill");
  });
});
