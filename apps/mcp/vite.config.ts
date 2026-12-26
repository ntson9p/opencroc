import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

/** What the program loads from its own folder while it runs. */
const FILES = {
  "lab.wasm": "../../packages/engine-client/dist/lab.wasm",
  "fonts/noto-sans-regular.ttf": "fonts/noto-sans-regular.ttf",
  "fonts/noto-sans-semibold.ttf": "fonts/noto-sans-semibold.ttf",
  "fonts/noto-sans-math.ttf": "fonts/noto-sans-math.ttf",
  "fonts/README.md": "fonts/README.md",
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
  },
};

/** One file with everything in it, so that nothing has to be installed next to it. */
export default defineConfig({
  plugins: [files],
  // `picture.wasm` is already there, see tools/build-wasm.ts.
  publicDir: false,
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: "src/main.ts",
    target: "node22",
    emptyOutDir: false,
    minify: false,
    license: { fileName: "licences.md" },
    rolldownOptions: {
      output: { entryFileNames: "server.js", codeSplitting: false },
    },
  },
});
