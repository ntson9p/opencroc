import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Pictures take their colours from this style sheet.
    css: { include: /colours\.css/ },
    include: [
      "packages/*/test/**/*.test.ts",
      "apps/*/test/**/*.test.ts",
      "tests/node/**/*.test.ts",
    ],
  },
});
