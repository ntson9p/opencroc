import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Pictures take their colours from this style sheet.
    css: { include: /colours\.css/ },
    // Only for tests that hang. Some calculate for seconds, on slow computers for longer.
    testTimeout: 30_000,
    include: [
      "packages/*/test/**/*.test.ts",
      "apps/*/test/**/*.test.ts",
      "tests/node/**/*.test.ts",
    ],
  },
});
