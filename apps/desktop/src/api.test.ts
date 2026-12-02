import { expect, it } from "vitest";
import { failed } from "./api.ts";

it("says what couldn't be done, then why", () => {
  expect(failed("move the page", "No such file or directory (os error 2)")).toBe(
    "Couldn't move the page: No such file or directory (os error 2)",
  );
  expect(failed("rename the page", new Error("Permission denied"))).toBe("Couldn't rename the page: Permission denied");
});

it("keeps a message that says what failed already", () => {
  expect(failed("save the page", "Couldn't save notes.md: disk full")).toBe("Couldn't save notes.md: disk full");
  expect(failed("open the page", "Can't find the app's data folder")).toBe("Can't find the app's data folder");
});
