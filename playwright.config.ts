import { defineConfig, devices } from "@playwright/test";

// Without this, Chromium on Linux cannot save files with Vietnamese names.
process.env.LC_ALL ||= "C.UTF-8";

const all = {
  chromium: {
    ...devices["Desktop Chrome"],
    // Most people with a mouse see scroll bars, and those take room.
    launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
  },
  firefox: devices["Desktop Firefox"],
  webkit: devices["Desktop Safari"],
  phone: devices["Pixel 7"],
};
// For example BROWSERS=chromium,phone. Without it, every browser is tested.
const wanted = process.env.BROWSERS?.split(",") ?? Object.keys(all);

export default defineConfig({
  testDir: "tests/browser",
  // Everything in it is removed before each run. Conversations with agents are beside it.
  outputDir: "test-results/browser",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // A test that passes only sometimes is a defect, so nothing is retried.
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 20_000,
  use: {
    actionTimeout: 5_000,
    baseURL: "http://localhost:4173",
    viewport: { width: 1366, height: 768 },
    locale: "en-US",
  },
  webServer: {
    command: "npm run preview -w @lab/web -- --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
  },
  projects: Object.entries(all)
    .filter(([name]) => wanted.includes(name))
    .map(([name, { viewport, ...device }]) => ({
      name,
      use: { ...device, ...(name === "phone" ? { viewport } : {}) },
    })),
});
