import type { EngineScene } from "@lab/model";
import type { EngineErrorData } from "./errors.ts";
import type { Explanations } from "./packed.ts";
import type { EngineNotice, Selection } from "./wasm.ts";

/** What the worker can be asked to do, and what it answers. */
export interface Requests {
  /** Starts a scene from time zero, replacing any earlier one. */
  open: { input: { scene: EngineScene; selection: Selection }; output: Values };
  apply: { input: { scene: EngineScene; selection: Selection }; output: Values };
  /** Measures something else from now on. */
  select: { input: { selection: Selection }; output: Values };
  /**
   * Stops early after about `budget` milliseconds of work. Meters look back over
   * `window` nanoseconds.
   */
  advance: {
    input: { nanos: number; budget: number; window: number };
    output: Values & { nanos: number };
  };
  explain: { input: { quantities: readonly string[] }; output: Explanations };
  selftest: { input: Record<string, never>; output: Record<string, string> };
}

export interface Values {
  /** Simulated time in nanoseconds, counted where the engine runs. */
  readonly time: number;
  readonly values: Float64Array<ArrayBuffer>;
  /** Mean values since the last answer. */
  readonly averages: Float64Array<ArrayBuffer>;
  /** For `metersOf`. */
  readonly meters?: Float64Array<ArrayBuffer>;
  /** Rows of time in nanoseconds and the recorded values. */
  readonly rows: Float64Array<ArrayBuffer>;
  /** Missing if nobody has looked. That happens about ten times per second. */
  readonly notices?: readonly EngineNotice[];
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
