import { readFileSync } from "node:fs";
import { LANGUAGES } from "@lab/bench/translator";
import type { Plugin } from "vite";
import { accuracyFile, accuracyPage } from "./accuracy.ts";
import { LICENCES_FILE, licencesPage } from "./licences.ts";

const styles = () =>
  [import.meta.resolve("@lab/bench/colours.css"), new URL("page.css", import.meta.url)]
    .map((file) => readFileSync(new URL(file), "utf8"))
    .join("\n");

/** Pages that lie beside the app and need no JavaScript, by the name of their file. */
const PAGES = new Map<string, () => string>([
  ["pages.css", styles],
  [LICENCES_FILE, licencesPage],
  ...LANGUAGES.map((language) => [accuracyFile(language), () => accuracyPage(language)] as const),
]);

export const pages: Plugin = {
  name: "pages",
  generateBundle() {
    for (const [fileName, make] of PAGES) {
      this.emitFile({ type: "asset", fileName, source: make() });
    }
  },
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const name = request.url?.replace(/^\/|[?#].*$/g, "") ?? "";
      const make = PAGES.get(name);
      if (!make) return next();
      const type = name.endsWith(".css") ? "text/css" : "text/html";
      response.setHeader("Content-Type", `${type}; charset=utf-8`);
      response.end(make());
    });
  },
};
