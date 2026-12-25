import { EngineFailure } from "./errors.ts";
import type { ReplyMessage, RequestMessage } from "./protocol.ts";
import { createServer } from "./server.ts";
import { EngineModule } from "./wasm.ts";

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RequestMessage>) => void) | null;
  postMessage(message: ReplyMessage, transfer?: Transferable[]): void;
};

let compiled: Promise<WebAssembly.Module> | undefined;

async function fetchModule(): Promise<WebAssembly.Module> {
  const response = await fetch(new URL("../dist/lab.wasm", import.meta.url));
  if (!response.ok) throw new Error(`The engines could not be loaded (${response.status}).`);
  return WebAssembly.compile(await response.arrayBuffer());
}

const answer = createServer(
  async () => {
    compiled ??= fetchModule();
    try {
      return new EngineModule((await WebAssembly.instantiate(await compiled, {})).exports);
    } catch (error) {
      // Try again next time, in case the network was the problem.
      compiled = undefined;
      throw error;
    }
  },
  () => performance.now(),
);

// One at a time and in order, although loading takes a moment.
let queue = Promise.resolve();
scope.onmessage = ({ data: { id, name, input } }) => {
  queue = queue.then(async () => {
    try {
      const output = await answer(name, input);
      // Handing over the memory is faster than copying it.
      const buffers = Object.values(output)
        .filter((value) => value instanceof Float64Array)
        .map((value) => (value as Float64Array<ArrayBuffer>).buffer);
      scope.postMessage({ id, output }, buffers);
    } catch (error) {
      const failure =
        error instanceof EngineFailure
          ? error
          : new EngineFailure({ code: "engine.crashed", message: String(error) });
      scope.postMessage({ id, error: failure.toData() });
    }
  });
};
