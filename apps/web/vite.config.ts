import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import brand from "../../brand.json" with { type: "json" };

/** Only our own files may load or run, even if an attacker finds a way to add HTML. */
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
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
          ],
    }),
  },
};

export default defineConfig({
  // Relative addresses work on any host and in any folder.
  base: "./",
  plugins: [react(), page],
  worker: { format: "es" },
  build: {
    target: ["chrome109", "edge109", "firefox115", "safari16.4"],
    // An asset inside the code could not be cached or checked on its own.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
});
