import type { EngineScene } from "@lab/model";
import { type EngineErrorData, EngineFailure } from "./errors.ts";

const ABI_VERSION = 5;

/** So many that an engine never gets there. */
const MOST_STEPS = 2 ** 32 - 1;

/** The functions that `crates/wasm` offers. */
interface Exports {
  memory: WebAssembly.Memory;
  lab_abi(): number;
  lab_alloc(length: number): number;
  lab_reply_ptr(): number;
  lab_reply_len(): number;
  lab_values_ptr(): number;
  lab_values_len(): number;
  lab_rows_ptr(): number;
  lab_rows_len(): number;
  lab_crash_ptr(): number;
  lab_crash_len(): number;
  lab_open(ptr: number, length: number): number;
  lab_close(session: number): number;
  lab_apply(session: number, ptr: number, length: number): number;
  lab_select(session: number, ptr: number, length: number): number;
  lab_advance(session: number, nanos: number, steps: number, window: number): number;
  lab_time(session: number): number;
  lab_snapshot(session: number): number;
  lab_restore(session: number, ptr: number, length: number): number;
  lab_explain(session: number, ptr: number, length: number): number;
  lab_notices(session: number): number;
  lab_selftest(): number;
}

export interface Explanation {
  readonly grade: "checked" | "trendOnly";
  readonly tolerance: number | null;
  readonly unit: string;
  readonly method: string;
  readonly sources: readonly string[];
}

/** A hint about the present state, such as "short circuit". */
export interface EngineNotice {
  readonly code: string;
  readonly part: string;
  /** English, for developers and AI agents. */
  readonly message: string;
  /** The property whose limit was exceeded. */
  readonly limit?: string;
  /** For a circuit that is not complete: the only reason is that a switch is open. */
  readonly switched?: boolean;
}

/** What to measure. All names are quantities such as "lamp1.current". */
export interface Selection {
  /** Values at the end of each call. */
  readonly quantities: readonly string[];
  /** Mean values over each call. Meters show the same quantities. */
  readonly averages?: readonly string[];
  /**
   * Sums of some `averages`, as their places in the list and factors. They count as
   * further averages.
   */
  readonly combined?: readonly (readonly (readonly [index: number, factor: number])[])[];
  /** Whether the means of the squares of all averages and sums follow. */
  readonly squares?: boolean;
  /** What the averages and sums are called. Only the caller needs to know. */
  readonly names?: readonly string[];
  /** Values at the end of each step of the engine, for graphs. */
  readonly recorded?: readonly string[];
  /** Least time between two recorded moments, in nanoseconds. */
  readonly interval?: number;
}

/** One loaded copy of the engines. Used in the browser's worker and in Node.js. */
export class EngineModule {
  readonly #exports: Exports;
  #crashed = false;

  constructor(exports: WebAssembly.Exports) {
    this.#exports = exports as unknown as Exports;
    if (this.#exports.lab_abi() !== ABI_VERSION) {
      throw new Error("The engine file does not match this version of the app.");
    }
  }

  static async compile(bytes: BufferSource): Promise<EngineModule> {
    return EngineModule.copy(await WebAssembly.compile(bytes));
  }

  /** A copy with its own memory. This is much faster than compiling again. */
  static async copy(compiled: WebAssembly.Module): Promise<EngineModule> {
    return new EngineModule((await WebAssembly.instantiate(compiled, {})).exports);
  }

  open(scene: EngineScene): EngineSession {
    this.#send(scene, (ptr, length) => this.#exports.lab_open(ptr, length));
    const { session } = this.#reply() as { session: number };
    return new EngineSession(this, session);
  }

  /** Results that must be equal on every device. */
  selftest(): Record<string, string> {
    this.#call(() => this.#exports.lab_selftest());
    return this.#reply() as Record<string, string>;
  }

  /** @internal */
  request(action: "apply" | "select" | "explain", session: number, data: unknown): void {
    const run = this.#exports[`lab_${action}`];
    this.#send(data, (ptr, length) => run(session, ptr, length));
  }

  /** @internal */
  advance(
    session: number,
    nanos: number,
    steps: number,
    window: number,
  ): Float64Array<ArrayBuffer> {
    this.#call(() => this.#exports.lab_advance(session, nanos, steps, window));
    return this.values();
  }

  /** @internal */
  time(session: number): number {
    return this.#exports.lab_time(session);
  }

  /** @internal */
  snapshot(session: number): Uint8Array {
    this.#call(() => this.#exports.lab_snapshot(session));
    return this.#bytes(this.#exports.lab_reply_ptr(), this.#exports.lab_reply_len());
  }

  /** @internal */
  restore(session: number, snapshot: Uint8Array): Float64Array<ArrayBuffer> {
    this.#write(snapshot, (ptr, length) => this.#exports.lab_restore(session, ptr, length));
    return this.values();
  }

  /** @internal */
  close(session: number): void {
    this.#call(() => this.#exports.lab_close(session));
  }

  /** @internal */
  explanation(): Explanation {
    return this.#reply() as Explanation;
  }

  /** @internal */
  notices(session: number): readonly EngineNotice[] {
    this.#call(() => this.#exports.lab_notices(session));
    return this.#reply() as EngineNotice[];
  }

  /** @internal */
  values(): Float64Array<ArrayBuffer> {
    const { memory, lab_values_ptr, lab_values_len } = this.#exports;
    // A copy, because the memory may move or be overwritten by the next call.
    return new Float64Array(memory.buffer, lab_values_ptr(), lab_values_len()).slice() as never;
  }

  /** @internal */
  rows(): Float64Array<ArrayBuffer> {
    const { memory, lab_rows_ptr, lab_rows_len } = this.#exports;
    return new Float64Array(memory.buffer, lab_rows_ptr(), lab_rows_len()).slice() as never;
  }

  #bytes(ptr: number, length: number): Uint8Array {
    return new Uint8Array(this.#exports.memory.buffer, ptr, length).slice();
  }

  #reply(): unknown {
    const { lab_reply_ptr, lab_reply_len } = this.#exports;
    return JSON.parse(new TextDecoder().decode(this.#bytes(lab_reply_ptr(), lab_reply_len())));
  }

  #send(data: unknown, run: (ptr: number, length: number) => number): void {
    this.#write(new TextEncoder().encode(JSON.stringify(data)), run);
  }

  #write(bytes: Uint8Array, run: (ptr: number, length: number) => number): void {
    this.#call(() => {
      const ptr = this.#exports.lab_alloc(bytes.length);
      new Uint8Array(this.#exports.memory.buffer, ptr, bytes.length).set(bytes);
      return run(ptr, bytes.length);
    });
  }

  #call(run: () => number): void {
    if (this.#crashed) throw this.#crash("The engine stopped earlier and must be restarted.");
    let status: number;
    try {
      status = run();
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error;
      // Its memory can no longer be trusted.
      this.#crashed = true;
      const { lab_crash_ptr, lab_crash_len } = this.#exports;
      const reason = new TextDecoder().decode(this.#bytes(lab_crash_ptr(), lab_crash_len()));
      throw this.#crash(reason || error.message);
    }
    if (status !== 0) throw new EngineFailure(this.#reply() as EngineErrorData);
  }

  #crash(message: string): EngineFailure {
    return new EngineFailure({ code: "engine.crashed", message });
  }
}

/** One running scene. */
export class EngineSession {
  readonly #module: EngineModule;
  readonly #number: number;

  constructor(module: EngineModule, number: number) {
    this.#module = module;
    this.#number = number;
  }

  /** Replaces the scene while running. Quantities must be selected again. */
  apply(scene: EngineScene): void {
    this.#module.request("apply", this.#number, scene);
  }

  /**
   * Chooses what `advance` and `restore` return: first the quantities, then the
   * averages, then the means of their squares.
   */
  select({ names: _names, ...selection }: Selection): Float64Array<ArrayBuffer> {
    this.#module.request("select", this.#number, selection);
    return this.#module.values();
  }

  /**
   * What was recorded during the last call, as rows of the simulated time in
   * nanoseconds and the recorded values.
   */
  rows(): Float64Array<ArrayBuffer> {
    return this.#module.rows();
  }

  /**
   * Moves simulated time forward by a whole number of nanoseconds. Stops earlier
   * after about `steps` steps of calculation; `time` tells how far it came.
   *
   * With a `window` in nanoseconds, further values follow the averages, for meters:
   * the present values, 1 if meters cover whole periods, and as soon as they are
   * known, mean and effective values over that time.
   */
  advance(nanos: number, steps = MOST_STEPS, window = 0): Float64Array<ArrayBuffer> {
    return this.#module.advance(this.#number, nanos, Math.min(steps, MOST_STEPS), window);
  }

  /** Simulated nanoseconds since the start. */
  get time(): number {
    return this.#module.time(this.#number);
  }

  snapshot(): Uint8Array {
    return this.#module.snapshot(this.#number);
  }

  restore(snapshot: Uint8Array): Float64Array<ArrayBuffer> {
    return this.#module.restore(this.#number, snapshot);
  }

  explain(quantity: string): Explanation {
    this.#module.request("explain", this.#number, quantity);
    return this.#module.explanation();
  }

  notices(): readonly EngineNotice[] {
    return this.#module.notices(this.#number);
  }

  close(): void {
    this.#module.close(this.#number);
  }
}
