import type { EngineScene } from "@lab/model";
import type { EngineErrorData } from "./errors.ts";
import type { Explanation } from "./wasm.ts";

/** What the worker can be asked to do, and what it answers. */
export interface Requests {
  /** Starts a scene from time zero, replacing any earlier one. */
  open: { input: { scene: EngineScene; quantities: readonly string[] }; output: Values };
  apply: { input: { scene: EngineScene; quantities: readonly string[] }; output: Values };
  /** Stops early after about `budget` milliseconds of work. */
  advance: { input: { nanos: number; budget: number }; output: Values & { nanos: number } };
  explain: { input: { quantity: string }; output: Explanation };
  selftest: { input: Record<string, never>; output: Record<string, string> };
}

export interface Values {
  /** Simulated time in nanoseconds, counted where the engine runs. */
  readonly time: number;
  readonly values: Float64Array<ArrayBuffer>;
}

export type RequestName = keyof Requests;

export interface RequestMessage<Name extends RequestName = RequestName> {
  readonly id: number;
  readonly name: Name;
  readonly input: Requests[Name]["input"];
}

export type ReplyMessage =
  | { readonly id: number; readonly output: unknown }
  | { readonly id: number; readonly error: EngineErrorData };

/** Sends requests to engines, wherever they run. Requests are answered in order. */
export interface EngineLink {
  request<Name extends RequestName>(
    name: Name,
    input: Requests[Name]["input"],
  ): Promise<Requests[Name]["output"]>;
}
