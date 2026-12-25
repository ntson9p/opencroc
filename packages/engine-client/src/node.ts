import { readFile } from "node:fs/promises";
import { EngineModule } from "./wasm.ts";

/** Loads the engines in Node.js, from the same file that browsers use. */
export async function loadEngines(): Promise<EngineModule> {
  return EngineModule.compile(await readFile(new URL("../dist/lab.wasm", import.meta.url)));
}
