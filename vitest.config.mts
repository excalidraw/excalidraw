import path from "path";
import { fileURLToPath } from "url";

import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // resolve workspace packages (linked through node_modules) to their
    // sources: see the "excalidraw-source" condition in their `exports`
    conditions: ["excalidraw-source"],
  },
  //@ts-ignore
  test: {
    // git worktrees created inside this checkout have their own test runs
    // e2e/ holds the Playwright browser tests (`pnpm test:e2e`)
    exclude: [...configDefaults.exclude, "worktree-*/**", "e2e/**"],
    // Since hooks are running in stack in v2, which means all hooks run serially whereas
    // we need to run them in parallel
    sequence: {
      hooks: "parallel",
    },
    // absolute: vitest resolves a relative path next to the root dir, so a
    // worktree nested in another checkout would load that one's setupTests.ts
    setupFiles: [fileURLToPath(new URL("./setupTests.ts", import.meta.url))],
    globals: true,
    environment: "jsdom",
    // don't list skipped tests in the failure tree — keeps output readable
    hideSkippedTests: true,
    coverage: {
      reporter: ["text", "json-summary", "json", "html", "lcovonly"],
      // Since v2, it ignores empty lines by default and we need to disable it as it affects the coverage
      // Additionally the thresholds also needs to be updated slightly as a result of this change
      ignoreEmptyLines: false,
      thresholds: {
        lines: 60,
        branches: 70,
        functions: 63,
        statements: 60,
      },
    },
  },
});
