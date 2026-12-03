import { expect, test } from "vitest";
import type { AgentSummary } from "./api.ts";
import { agentInstead } from "./navigation.ts";

const agent = (id: string): AgentSummary => ({ id, name: id, description: "", icon: null, skills: [] });

test("after an agent is deleted, its neighbour shows, else another space's, else nothing", () => {
  const agents = { "/a": [agent("x"), agent("y"), agent("z")], "/b": [agent("q")], "/c": [] };
  expect(agentInstead(agents, ["/a", "/b"], "/a", "y")).toEqual({ space: "/a", agent: "z" });
  expect(agentInstead(agents, ["/a", "/b"], "/a", "z")).toEqual({ space: "/a", agent: "y" });
  expect(agentInstead(agents, ["/c", "/a", "/b"], "/b", "q")).toEqual({ space: "/a", agent: "x" });
  expect(agentInstead({ "/a": [agent("x")] }, ["/a"], "/a", "x")).toBe(null);
});
