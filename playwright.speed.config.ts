import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.ts";

/** Measures speed, so tests run alone and one after another. */
export default defineConfig({
  ...base,
  testDir: "tests/speed",
  timeout: 60_000,
  workers: 1,
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 } },
    },
  ],
});
