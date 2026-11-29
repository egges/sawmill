import { expect, test } from "vitest";
import { aiCard } from "./ai.ts";
import type { AiProvider, AiStatus } from "./api.ts";

const claude = (status: AiStatus, connected = false): AiProvider => ({
  id: "claude",
  name: "Claude",
  description: "",
  getUrl: "https://example.com",
  status,
  connected,
});

const ready: AiStatus = { state: "ready", version: "2.1", account: "ada@example.com", plan: "Claude Pro" };

test("each state offers the next step", () => {
  expect(aiCard(claude({ state: "missing" })).actions).toEqual(["get", "check"]);
  expect(aiCard(claude({ state: "signedOut", version: "2.1" })).actions).toEqual(["signIn"]);
  expect(aiCard(claude(ready)).actions).toEqual(["connect"]);
  expect(aiCard(claude(ready, true)).actions).toEqual(["try", "disconnect"]);
});

test("says whose account it is, as far as the provider tells", () => {
  expect(aiCard(claude(ready)).line).toBe("Signed in as ada@example.com · Claude Pro");
  expect(aiCard(claude(ready, true)).line).toBe("Connected · ada@example.com · Claude Pro");
  const key: AiStatus = { state: "ready", version: "2.1", account: null, plan: null };
  expect(aiCard(claude(key)).line).toBe("Signed in");
  expect(aiCard(claude(key, true)).line).toBe("Connected");
});

test("a connected provider that stopped working can be fixed or let go", () => {
  expect(aiCard(claude({ state: "signedOut", version: "2.1" }, true)).actions).toEqual(["signIn", "disconnect"]);
  expect(aiCard(claude({ state: "missing" }, true)).actions).toEqual(["get", "check", "disconnect"]);
  const broken = aiCard(claude({ state: "broken", problem: "Update Claude Code." }, true));
  expect(broken).toEqual({ line: "Update Claude Code.", tone: "problem", actions: ["check", "disconnect"] });
});
