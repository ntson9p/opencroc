import { readFile } from "node:fs/promises";
import { EngineModule } from "./wasm.ts";

const FILE = new URL("../dist/lab.wasm", import.meta.url);

/** Loads the engines in Node.js, from the same file that browsers use. */
export const loadEngines = async (): Promise<EngineModule> =>
  EngineModule.compile(await readFile(FILE));

/** Gives as many separate copies of the engines as wanted. The file is only read once. */
export function engineLoader(file: string | URL = FILE): () => Promise<EngineModule> {
  let compiled: Promise<WebAssembly.Module> | undefined;
  return async () => {
    compiled ??= readFile(file).then((bytes) => WebAssembly.compile(bytes));
    return EngineModule.copy(await compiled);
  };
}
