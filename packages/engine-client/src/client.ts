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
  /** Missing until it is needed, and again after it has failed. */
  #worker: Worker | undefined;
  readonly #waiting = new Map<number, Waiting>();
  #last = 0;

  constructor() {
    this.#start();
  }

  #start(): Worker {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.#worker = worker;
    worker.onmessage = ({ data }: MessageEvent<ReplyMessage>) => {
      const waiting = this.#waiting.get(data.id);
      this.#waiting.delete(data.id);
      if ("error" in data) waiting?.reject(new EngineFailure(data.error));
      else waiting?.resolve(data.output as never);
    };
    worker.onerror = (event) => {
      const message = event.message || "The background thread could not start.";
      // It never answers again, for example because the network failed while it
      // was loading. The next request starts a new one.
      worker.terminate();
      if (this.#worker === worker) this.#worker = undefined;
      this.#giveUp(message);
    };
    return worker;
  }

  /** Nobody waits for ever for an answer that cannot come. */
  #giveUp(message: string): void {
    for (const { reject } of this.#waiting.values()) {
      reject(new EngineFailure({ code: "engine.crashed", message }));
    }
    this.#waiting.clear();
  }

  request<Name extends RequestName>(name: Name, input: Requests[Name]["input"]) {
    this.#last += 1;
    const message: RequestMessage<Name> = { id: this.#last, name, input };
    return new Promise<Requests[Name]["output"]>((resolve, reject) => {
      this.#waiting.set(message.id, { resolve, reject });
      (this.#worker ?? this.#start()).postMessage(message);
    });
  }

  close(): void {
    this.#worker?.terminate();
    this.#worker = undefined;
    this.#giveUp("The engine was closed.");
  }
}
