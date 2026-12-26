import { setImmediate } from "node:timers/promises";
import { Problem } from "./problem.ts";

/** The user or the app has stopped a call. */
export class Cancelled extends Problem {
  constructor() {
    super("This call was cancelled. The clock stands where the calculation had come to.");
  }
}

/** The calculation has used up its time. */
export class TooLong extends Problem {}

/** Watches over the calculation of one call. */
export class Work {
  readonly #clock: () => number;
  readonly #limit: number;
  readonly #signal: AbortSignal | undefined;
  #start: number;
  #pause: number;

  constructor(clock: () => number, limit: number, signal?: AbortSignal) {
    this.#clock = clock;
    this.#limit = limit;
    this.#signal = signal;
    this.#start = clock();
    this.#pause = this.#start;
  }

  /** Call this when it is the turn of this call, which may have waited for others. */
  begin(): void {
    if (this.#signal?.aborted) throw new Cancelled();
    this.#start = this.#clock();
    this.#pause = this.#start;
  }

  now(): number {
    return this.#clock();
  }

  /**
   * Lets other calls run for a moment, several times per second, and notices whether
   * this one shall stop. Call it after each piece of calculation.
   */
  async breathe(): Promise<void> {
    const now = this.#clock();
    if (now - this.#pause >= 50) {
      await setImmediate();
      this.#pause = this.#clock();
    }
    if (this.#signal?.aborted) throw new Cancelled();
    if (now - this.#start > this.#limit) {
      const seconds = Math.round(this.#limit / 1000);
      throw new TooLong(
        `The calculation takes longer than ${seconds} seconds. Ask for a shorter time or for lower frequencies.`,
      );
    }
  }
}

/** Calls that use the same thing wait for each other, in the order in which they came. */
export class Queue {
  #last: Promise<unknown> = Promise.resolve();

  run<Result>(action: () => Promise<Result>): Promise<Result> {
    const next = this.#last.then(action, action);
    this.#last = next.catch(() => {});
    return next;
  }
}
