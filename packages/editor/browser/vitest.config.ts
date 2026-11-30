import { defineConfig } from "vitest/config";

// The browser tests (npm run test:browser): WebKit against the demo.
export default defineConfig({
  test: {
    root: ".",
    environment: "node",
    include: ["browser/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
