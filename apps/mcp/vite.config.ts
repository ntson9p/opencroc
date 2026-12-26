import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import {
  builtInto,
  crates,
  ourLicence,
  packages,
  standardLibrary,
  terms,
} from "../../tools/licences.ts";

/** What the program loads from its own folder while it runs. */
const FILES = {
  "lab.wasm": "../../packages/engine-client/dist/lab.wasm",
  "fonts/noto-sans-regular.ttf": "fonts/noto-sans-regular.ttf",
  "fonts/noto-sans-semibold.ttf": "fonts/noto-sans-semibold.ttf",
  "fonts/noto-sans-math.ttf": "fonts/noto-sans-math.ttf",
};

const files: Plugin = {
  name: "files",
  generateBundle() {
    for (const [fileName, from] of Object.entries(FILES)) {
      this.emitFile({
        type: "asset",
        fileName,
        source: readFileSync(new URL(from, import.meta.url)),
      });
    }
    const about = readFileSync(new URL("fonts/README.md", import.meta.url), "utf8");
    const source = about.replace(/\((\.\.\/)+LICENSES\/[^)]+\)/, "(../licences.md)");
    this.emitFile({ type: "asset", fileName: "fonts/README.md", source });
  },
};

/** What we have made ourselves, see LICENSE.md, and the fonts, which only have a short note. */
const OURS = [
  ["This program", "AGPL-3.0-only"],
  ["Its tools for agents, the calculation and the file format", "Apache-2.0"],
  ["Fonts: parts of Noto Sans 2.015 and Noto Sans Math 3.000", "OFL-1.1"],
] as const;

const licences: Plugin = {
  name: "licences",
  generateBundle(_, bundle) {
    const files = Object.values(bundle)
      .flatMap((file) => (file.type === "chunk" ? file.moduleIds : []))
      .filter((id) => id.startsWith("/") || /^[A-Z]:/.test(id))
      .map((id) => id.replace(/\?.*$/, ""));
    const works = [
      ...packages("apps/mcp"),
      ...builtInto(files),
      ...crates("lab-wasm", "lab-picture"),
      ...standardLibrary(),
    ];
    const all = [
      ...OURS.map(([names, licence]) => ({ names: [names], licence, text: ourLicence(licence) })),
      ...terms(works),
    ];
    const list = all.map(
      ({ names, licence, text }) =>
        `## ${names.join(", ")}\n\nLicence: ${licence}\n\n\`\`\`text\n${text}\n\`\`\`\n`,
    );
    const source = ["# Licences of everything in this program\n", ...list].join("\n");
    this.emitFile({ type: "asset", fileName: "licences.md", source });
  },
};

/** One file with everything in it, so that nothing has to be installed next to it. */
export default defineConfig({
  plugins: [files, licences],
  // `picture.wasm` is already there, see tools/build-wasm.ts.
  publicDir: false,
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "src/main.ts",
    target: "node22",
    emptyOutDir: false,
    minify: false,
    rolldownOptions: {
      output: { entryFileNames: "server.js", codeSplitting: false },
    },
  },
});
