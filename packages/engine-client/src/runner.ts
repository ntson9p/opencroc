import type { EngineScene, LabError } from "@lab/model";
import { EngineFailure } from "./errors.ts";
import type { EngineLink, Values } from "./protocol.ts";
import type { EngineNotice, Selection } from "./wasm.ts";

const NO_VALUES = new Float64Array();
/** Nothing has been measured. */
const NOTHING = {
  quantities: [],
  values: NO_VALUES,
  averaged: [],
  averages: NO_VALUES,
  notices: [],
} as const;
/** Longest real time that one frame may catch up, in milliseconds. */
const MAX_FRAME = 100;
/** Work allowed per frame. Leaves time for messages and drawing. */
const BUDGET = 12;
/** One single step at normal speed, in nanoseconds. */
const STEP = 20e6;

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
  /** Mean values of `averaged` since the last answer, for everything that eyes cannot follow. */
  readonly averaged: readonly string[];
  readonly averages: Float64Array;
  readonly notices: readonly EngineNotice[];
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
  readonly #recorded: (rows: Float64Array) => void;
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

  constructor(
    link: EngineLink,
    changed: () => void = () => {},
    recorded: (rows: Float64Array) => void = () => {},
  ) {
    this.#link = link;
    this.#changed = changed;
    this.#recorded = recorded;
  }

  get state(): RunnerState {
    return this.#state;
  }

  /**
   * Starts again from time zero with this scene. The old values stay until the
   * new ones arrive, so nothing flickers. For another scene, call `clear` first.
   */
  async reset(scene: EngineScene, selection: Selection): Promise<void> {
    this.#update({ running: false, achieved: 1 });
    await this.#replace("open", scene, selection);
  }

  /** Forgets everything about the old scene. */
  clear(): void {
    this.#scene += 1;
    this.#update({ running: false, time: 0, achieved: 1, error: undefined, ...NOTHING });
  }

  /** Changes the scene without going back to time zero. */
  async apply(scene: EngineScene, selection: Selection): Promise<void> {
    // After an error there is no running scene left to change.
    if (this.#state.error) await this.reset(scene, selection);
    else await this.#replace("apply", scene, selection);
  }

  /** Measures something else, without any change to the scene. */
  async select(selection: Selection): Promise<void> {
    if (this.#state.error) return;
    this.#scene += 1;
    await this.#ask(
      () => this.#link.request("select", { selection }),
      () => ({ quantities: selection.quantities, averaged: selection.averages ?? [] }),
    );
  }

  /** Moves on by a fixed time, while paused. */
  async step(): Promise<void> {
    const { running, error, speed } = this.#state;
    if (running || error || this.#busy) return;
    const scene = this.#scene;
    let left = Math.round(STEP * speed);
    while (left > 0 && scene === this.#scene && !this.#state.error) {
      const before = left;
      await this.#ask(
        () => this.#link.request("advance", { nanos: left, budget: MAX_FRAME }),
        ({ nanos }) => {
          left -= nanos;
          return {};
        },
      );
      if (left === before) return;
    }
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
    await this.#ask(
      () => this.#link.request("advance", { nanos, budget: BUDGET }),
      // Smoothed over roughly half a second. A pause of a second or more means the
      // page was hidden, which says nothing about speed.
      (reply) =>
        passed < 1000 ? { achieved: this.#smooth(reply.nanos / (passed * 1e6), passed) } : {},
    );
  }

  #smooth(measured: number, passed: number): number {
    const { achieved, speed } = this.#state;
    const share = Math.min(passed / 500, 1);
    return achieved + (measured / speed - achieved) * share;
  }

  async #replace(name: "open" | "apply", scene: EngineScene, selection: Selection) {
    this.#scene += 1;
    await this.#ask(
      () => this.#link.request(name, { scene, selection }),
      () => ({
        quantities: selection.quantities,
        averaged: selection.averages ?? [],
        error: undefined,
      }),
    );
  }

  /** Sends one request and stores the answer, unless the scene has changed since. */
  async #ask<Reply extends Values>(
    send: () => Promise<Reply>,
    also: (reply: Reply) => Partial<RunnerState>,
  ): Promise<void> {
    const scene = this.#scene;
    this.#busy = true;
    try {
      const reply = await send();
      if (scene !== this.#scene) return;
      const { time, values, averages, rows, notices = this.#state.notices } = reply;
      this.#recorded(rows);
      this.#update({ time, values, averages, notices, ...also(reply) });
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
