import { defineConfig, type Plugin } from "vite";
import brand from "../../brand.json" with { type: "json" };
import about from "./package.json" with { type: "json" };

/** Chat apps show one page and allow it to load nothing, so everything goes into it. */
const together: Plugin = {
  name: "together",
  enforce: "post",
  generateBundle(_, bundle) {
    const page = bundle["index.html"];
    if (page?.type !== "asset") throw new Error("The page is missing.");
    let html = String(page.source);
    for (const [name, output] of Object.entries(bundle)) {
      if (output === page) continue;
      const tag =
        output.type === "chunk"
          ? new RegExp(`<script[^>]*src="[^"]*${name}"[^>]*></script>`)
          : new RegExp(`<link[^>]*href="[^"]*${name}"[^>]*>`);
      if (!tag.test(html)) throw new Error(`The page does not use ${name}.`);
      const content =
        output.type === "chunk"
          ? // This would end the script too early.
            `<script type="module">${output.code.replaceAll("</script", "<\\/script")}</script>`
          : `<style>${output.source}</style>`;
      // With a function, "$&" in the code has no special meaning.
      html = html.replace(tag, () => content);
      delete bundle[name];
    }
    delete bundle["index.html"];
    this.emitFile({ type: "asset", fileName: "live.html", source: html });
  },
};

export default defineConfig({
  root: "view",
  plugins: [together],
  define: { BRAND: JSON.stringify(brand.name), VERSION: JSON.stringify(about.version) },
  build: {
    outDir: "../dist",
    emptyOutDir: false,
    target: ["chrome109", "edge109", "firefox115", "safari16.4"],
    modulePreload: { polyfill: false },
    cssCodeSplit: false,
    assetsInlineLimit: Number.POSITIVE_INFINITY,
    reportCompressedSize: false,
  },
});
