import { readFile } from "node:fs/promises";
import { engineLoader } from "@lab/engine-client/node";
import { createTools, openFolder, serve } from "@lab/mcp-server";
import { standardParts } from "@lab/model";
import brand from "../../../brand.json" with { type: "json" };
import about from "../package.json" with { type: "json" };
import { createDrawing } from "./drawing.ts";
import { help, readOptions } from "./options.ts";
import { Painter } from "./painter.ts";

/** Everything lies next to the finished program. */
const beside = (name: string) => new URL(name, import.meta.url);

/** Standard output belongs to the protocol. */
const report = (error: unknown) => console.error(error);

async function main(args: readonly string[]): Promise<void> {
  const options = readOptions(args);
  if (options.help || options.version) {
    process.stdout.write(options.help ? help(brand.name) : `${about.version}\n`);
    return;
  }
  let painter: Promise<Painter> | undefined;
  const loadPainter = () => {
    painter ??= Painter.load(beside("picture.wasm"), beside("fonts/"));
    return painter;
  };
  const tools = createTools({
    engines: engineLoader(beside("lab.wasm")),
    parts: standardParts,
    app: options.app,
    folder: options.folder === undefined ? undefined : await openFolder(options.folder),
    drawing: createDrawing(standardParts, loadPainter),
    onError: report,
  });
  serve({
    tools,
    name: brand.name,
    version: about.version,
    view: { name: "Live lab", html: () => readFile(beside("live.html"), "utf8") },
    onError: report,
  });
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
