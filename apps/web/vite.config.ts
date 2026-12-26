import { createHash } from "node:crypto";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import brand from "../../brand.json" with { type: "json" };
import { pages } from "./pages/plugin.ts";

/** Only our own files may load or run, even if an attacker finds a way to add HTML. */
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const page: Plugin = {
  name: "page",
  transformIndexHtml: {
    order: "post",
    handler: (html, { server }) => ({
      html: html.replace("%BRAND%", brand.name),
      // The development server needs inline scripts, so only the build is strict.
      tags: server
        ? []
        : [
            {
              tag: "meta",
              attrs: { "http-equiv": "Content-Security-Policy", content: POLICY },
              injectTo: "head-prepend",
            },
            { tag: "link", attrs: { rel: "manifest", href: "./app.webmanifest" } },
          ],
    }),
  },
};

/** What a device shows if somebody installs the app. */
const MANIFEST = {
  name: brand.name,
  start_url: "./",
  scope: "./",
  display: "standalone",
  background_color: "#fbfaf6",
  theme_color: "#0b6b61",
  icons: [{ src: "./icon.svg", type: "image/svg+xml", sizes: "any", purpose: "any maskable" }],
};

const WORKER = "service-worker.js";

/** Tells the service worker which files the app consists of. */
const offline: Plugin = {
  name: "offline",
  enforce: "post",
  apply: "build",
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      this.emitFile({
        type: "asset",
        fileName: "app.webmanifest",
        source: JSON.stringify(MANIFEST),
      });
      const worker = bundle[WORKER];
      if (worker?.type !== "chunk") throw new Error("The service worker is missing.");
      const built = Object.keys(bundle).filter((name) => name !== WORKER && name !== "index.html");
      const files = ["./", "icon.svg", "app.webmanifest", ...built].sort();
      const version = createHash("sha256");
      for (const output of Object.values(bundle)) {
        version.update(output.fileName);
        version.update(output.type === "chunk" ? output.code : output.source);
      }
      worker.code = worker.code
        .replaceAll("__FILES__", JSON.stringify([...new Set(files)]))
        .replaceAll("__VERSION__", JSON.stringify(version.digest("hex").slice(0, 16)));
    },
  },
};

export default defineConfig({
  // Relative addresses work on any host and in any folder.
  base: "./",
  plugins: [react(), page, pages, offline],
  worker: { format: "es" },
  build: {
    target: ["chrome109", "edge109", "firefox115", "safari16.4"],
    // An asset inside the code could not be cached or checked on its own.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: { index: "index.html", "service-worker": "src/service-worker.ts" },
      output: {
        // It has to lie beside the page to be responsible for it.
        entryFileNames: ({ name }) =>
          name === "service-worker" ? WORKER : "assets/[name]-[hash].js",
      },
    },
  },
});
