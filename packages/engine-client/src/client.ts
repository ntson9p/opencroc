import { EngineFailure } from "./errors.ts";
import type {
  EngineLink,
  ReplyMessage,
  RequestMessage,
  RequestName,
  Requests,
} from "./protocol.ts";

interface Waiting {
  resolve(output: never): void;
  reject(error: Error): void;
}

/** Runs the engines in a background thread, so the page never freezes. */
export class WorkerLink implements EngineLink {
  readonly #worker: Worker;
  readonly #waiting = new Map<number, Waiting>();
  #last = 0;

  constructor() {
    this.#worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.#worker.onmessage = ({ data }: MessageEvent<ReplyMessage>) => {
      const waiting = this.#waiting.get(data.id);
      this.#waiting.delete(data.id);
      if ("error" in data) waiting?.reject(new EngineFailure(data.error));
      else waiting?.resolve(data.output as never);
    };
    this.#worker.onerror = (event) => {
      const message = event.message || "The background thread could not start.";
      for (const { reject } of this.#waiting.values()) {
        reject(new EngineFailure({ code: "engine.crashed", message }));
      }
      this.#waiting.clear();
    };
  }

  request<Name extends RequestName>(name: Name, input: Requests[Name]["input"]) {
    this.#last += 1;
    const message: RequestMessage<Name> = { id: this.#last, name, input };
    return new Promise<Requests[Name]["output"]>((resolve, reject) => {
      this.#waiting.set(message.id, { resolve, reject });
      this.#worker.postMessage(message);
    });
  }

  close(): void {
    this.#worker.terminate();
  }
}
