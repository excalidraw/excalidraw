import { defineConfig, devices } from "@playwright/test";

// the app's dev server (see VITE_APP_PORT in .env.development)
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3001";

/**
 * Browser tests pressing real keys, for what jsdom can't show (focus, native
 * key handling). They read editor state through `window.h`, which only dev
 * builds expose, so they run against the dev server.
 */
export default defineConfig({
  testDir: "./e2e",
  // a single browser keeps the dev server responsive
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    viewport: { width: 1400, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm start",
    url: baseURL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
