import type { EngineScene, LabError } from "@lab/model";
import { EngineFailure } from "./errors.ts";
import type { EngineLink } from "./protocol.ts";

/** Nothing has been measured. */
const NOTHING = { quantities: [], values: new Float64Array() } as const;
/** Longest real time that one frame may catch up, in milliseconds. */
const MAX_FRAME = 100;
/** Work allowed per frame. Leaves time for messages and drawing. */
const BUDGET = 12;

export interface RunnerState {
  readonly running: boolean;
  /** Simulated time in nanoseconds. */
  readonly time: number;
  /** Simulated seconds per real second that the user asked for. */
  readonly speed: number;
  /** Share of `speed` that the device really manages: 1 is all of it. */
  readonly achieved: number;
  /** Values of `quantities`, in the same order. */
  readonly quantities: readonly string[];
  readonly values: Float64Array;
  /** Why nothing can run now. */
  readonly error: EngineFailure | LabError | undefined;
}

/**
 * Connects the screen to the engines: every frame it asks for as much
 * simulated time as has really passed, times the chosen speed.
 *
 * If the device is too slow, simulated time slows down and `achieved` says so.
 * Accuracy never changes.
 */
export class Runner {
  readonly #link: EngineLink;
  readonly #changed: () => void;
  #state: RunnerState = {
    running: false,
    time: 0,
    speed: 1,
    achieved: 1,
    ...NOTHING,
    error: undefined,
  };
  /** Replies to older scenes are ignored. */
  #scene = 0;
  #busy = false;
  #lastFrame: number | undefined;

  constructor(link: EngineLink, changed: () => void = () => {}) {
    this.#link = link;
    this.#changed = changed;
  }

  get state(): RunnerState {
    return this.#state;
  }

  /**
   * Starts again from time zero with this scene. The old values stay until the
   * new ones arrive, so nothing flickers. For another scene, call `clear` first.
   */
  async reset(scene: EngineScene, quantities: readonly string[]): Promise<void> {
    this.#update({ running: false, achieved: 1 });
    await this.#replace("open", scene, quantities);
  }

  /** Forgets everything about the old scene. */
  clear(): void {
    this.#scene += 1;
    this.#update({ running: false, time: 0, achieved: 1, error: undefined, ...NOTHING });
  }

  /** Changes the scene without going back to time zero. */
  async apply(scene: EngineScene, quantities: readonly string[]): Promise<void> {
    // After an error there is no running scene left to change.
    if (this.#state.error) await this.reset(scene, quantities);
    else await this.#replace("apply", scene, quantities);
  }

  play(): void {
    if (this.#state.error) return;
    this.#lastFrame = undefined;
    this.#update({ running: true });
  }

  pause(): void {
    this.#update({ running: false, achieved: 1 });
  }

  setSpeed(speed: number): void {
    this.#update({ speed, achieved: 1 });
  }

  /** Reports a problem found before the engine was asked. */
  fail(error: LabError): void {
    this.#scene += 1;
    this.#update({ running: false, error, ...NOTHING });
  }

  /** Call once per screen frame with the current time in milliseconds. */
  async frame(now: number): Promise<void> {
    const { running, speed } = this.#state;
    if (!running || this.#busy) return;
    const passed = now - (this.#lastFrame ?? now);
    this.#lastFrame = now;
    if (passed <= 0) return;
    const nanos = Math.round(Math.min(passed, MAX_FRAME) * 1e6 * speed);
    await this.#ask(async () => {
      const reply = await this.#link.request("advance", { nanos, budget: BUDGET });
      return {
        time: reply.time,
        values: reply.values,
        // Smoothed over roughly half a second. A pause of a second or more
        // means the page was hidden, which says nothing about speed.
        achieved:
          passed < 1000 ? this.#smooth(reply.nanos / (passed * 1e6), passed) : this.#state.achieved,
      };
    });
  }

  #smooth(measured: number, passed: number): number {
    const { achieved, speed } = this.#state;
    const share = Math.min(passed / 500, 1);
    return achieved + (measured / speed - achieved) * share;
  }

  async #replace(name: "open" | "apply", scene: EngineScene, quantities: readonly string[]) {
    this.#scene += 1;
    await this.#ask(async () => {
      const { time, values } = await this.#link.request(name, { scene, quantities });
      return { time, values, quantities, error: undefined };
    });
  }

  /** Sends one request and stores the answer, unless the scene has changed since. */
  async #ask(send: () => Promise<Partial<RunnerState>>): Promise<void> {
    const scene = this.#scene;
    this.#busy = true;
    try {
      const update = await send();
      if (scene === this.#scene) this.#update(update);
    } catch (error) {
      if (scene === this.#scene) {
        // Without an answer there is nothing to show. Old values would mislead.
        this.#update({
          running: false,
          ...NOTHING,
          error:
            error instanceof EngineFailure
              ? error
              : new EngineFailure({ code: "engine.crashed", message: String(error) }),
        });
      }
    } finally {
      if (scene === this.#scene) this.#busy = false;
    }
  }

  #update(update: Partial<RunnerState>): void {
    this.#state = { ...this.#state, ...update };
    this.#changed();
  }
}
