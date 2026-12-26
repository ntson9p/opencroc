import {
  EngineFailure,
  type EngineModule,
  type EngineNotice,
  type EngineSession,
  type Explanation,
  metersOf,
  type Selection,
} from "@lab/engine-client";
import { type Lab, type Registry, type Scene, toEngineScene } from "@lab/model";
import { LONGEST_PERIOD, type Rhythm, rhythmOf } from "./rhythm.ts";
import type { Work } from "./work.ts";

type Numbers = Float64Array<ArrayBuffer>;

/**
 * Steps of calculation without a pause for other calls. Always the same number, because
 * no result may depend on the speed of the computer. They take a few milliseconds, or
 * about 50 with hundreds of parts.
 */
const SLICE = 256;
const SECOND = 1e9;
export const seconds = (nanos: number): number => nanos / SECOND;

/** An oscilloscope looks at so many seconds, or periods of the supply. */
const SCOPE_SECONDS = 0.4;
const SCOPE_PERIODS = 8;
/** Moments that an oscilloscope keeps. */
const SCOPE_MOMENTS = 40_000;

/** What the live view plays: one piece of time, divided into frames. */
export interface Film {
  /** Average values during each frame. */
  readonly frames: Numbers[];
  /** What instruments show after every third frame, and after the last one. */
  readonly meters: Shown[];
  /** What the engine has noticed until then, look by look. */
  readonly looks: (readonly EngineNotice[])[][];
}

/** What the meters of the engine show, see `metersOf`. */
interface Shown {
  readonly present: Numbers;
  readonly means?: Numbers;
  readonly effective?: Numbers;
}

/** Nanoseconds that instruments of the live view cover: people read numbers that slowly. */
export const READING = SECOND / 10;
const BREAKER = "circuit.circuitBreaker";
/** Not a notice of the engine: the part itself shows it. But agents do not see that. */
export const TRIPPED = "circuit.tripped";
/** Parts of a frame at which to look for notices. Uneven, because a supply could fit. */
const LOOKS = [0.21, 0.47, 0.78, 1] as const;
/** Moments that the live view can go back to. */
const MARKS = 8;

/** Follows a run, which is recorded. */
export interface Visitor {
  /** What everything was at the end of a step. Before and after a jump, both are told. */
  see(nanos: number, values: Numbers): void;
  /** During the last nanoseconds: means, and means of the squares. */
  add?(nanos: number, means: Numbers, squares: Numbers): void;
}

/** One scene with its own clock. It goes on from call to call. */
export class Simulation {
  readonly #load: () => Promise<EngineModule>;
  readonly #parts: Registry;
  #module: EngineModule | undefined;
  #session: EngineSession | undefined;
  /** What the engine has now, also as the text that it got. */
  #scene: Scene | undefined;
  #input = "";
  #selection: Selection = { quantities: [] };
  /** Where pieces of the live view began, and where the clock stands after them. */
  #marks: { readonly time: number; readonly state: Uint8Array }[] = [];
  #played = -1;
  #player: string | undefined;

  constructor(load: () => Promise<EngineModule>, parts: Registry) {
    this.#load = load;
    this.#parts = parts;
  }

  /** Simulated nanoseconds since the start. */
  get time(): number {
    return this.#session?.time ?? 0;
  }

  /** The live view that has used the clock last. */
  get player(): string | undefined {
    return this.#player;
  }

  /** Back to 0. */
  restart(): void {
    const session = this.#session;
    this.#session = undefined;
    this.#scene = undefined;
    this.#input = "";
    this.#marks = [];
    // After a crash, there is no module any more, and its memory goes as a whole.
    if (this.#module) session?.close();
  }

  /**
   * Brings the engine up to date. Edits happen at the present moment, and everything
   * keeps its state. Throws the reason if the scene cannot be calculated. The engine
   * then waits for the next edit where it was.
   */
  async use(lab: Lab, scene: Scene): Promise<EngineSession> {
    const input = toEngineScene(lab, scene, this.#parts);
    const text = JSON.stringify(input);
    // Moving a part, for example, is nothing new for the engine.
    if (!this.#session || this.#input !== text) {
      this.#marks = [];
      // Nothing has happened yet, so this is simply another beginning.
      if (this.#session?.time === 0) this.restart();
      this.#module ??= await this.#load();
      const { session, module } = { session: this.#session, module: this.#module };
      if (session) this.#guard(() => session.apply(input));
      else this.#session = this.#guard(() => module.open(input));
    }
    this.#input = text;
    this.#scene = scene;
    return this.#running();
  }

  #guard<Result>(action: () => Result): Result {
    try {
      return action();
    } catch (error) {
      if (error instanceof EngineFailure && error.code === "engine.crashed") {
        // Its memory can no longer be trusted.
        this.#module = undefined;
        this.restart();
      }
      throw error;
    }
  }

  #select(selection: Selection): Numbers {
    this.#selection = selection;
    return this.#guard(() => this.#running().select(selection));
  }

  #running(): EngineSession {
    if (!this.#session) throw new Error("The scene is not in use.");
    return this.#session;
  }

  /** Values at this moment. */
  read(quantities: readonly string[]): Numbers {
    return this.#select({ quantities });
  }

  explain(quantity: string): Explanation {
    return this.#guard(() => this.#running().explain(quantity));
  }

  /** What the engine has noticed at this moment. */
  notices(): readonly EngineNotice[] {
    return this.#guard(() => this.#running().notices());
  }

  /** The same, and circuit breakers that have tripped. */
  troubles(): readonly EngineNotice[] {
    const breakers = (this.#scene?.parts ?? []).filter(({ type }) => type === BREAKER);
    if (breakers.length === 0) return this.notices();
    const before = this.#selection;
    const tripped = this.read(breakers.map(({ id }) => `${id}.tripped`));
    const found = breakers.filter((_, i) => tripped[i] === 1);
    this.#select(before);
    return [
      ...found.map(({ id: part }) => ({
        code: TRIPPED,
        part,
        limit: "tripCurrent",
        message: `'${part}' has tripped.`,
      })),
      ...this.notices(),
    ];
  }

  /**
   * Moves the clock on, and shows every step of the engine and the end to the visitor,
   * if `record` was called last, with `count` quantities.
   */
  async advance(nanos: number, count: number, work: Work, visitor?: Visitor): Promise<void> {
    await this.walk(this.time + nanos, count, work, visitor);
  }

  /** The same, up to this time, but with at most `most` steps. Tells how many it took. */
  async walk(
    goal: number,
    count: number,
    work: Work,
    visitor?: Visitor,
    most = Number.POSITIVE_INFINITY,
  ): Promise<number> {
    const session = this.#running();
    let taken = 0;
    while (session.time < goal && taken < most) {
      let last = session.time;
      const values = this.#guard(() => session.advance(goal - last, Math.min(SLICE, most - taken)));
      if (visitor) {
        visitor.add?.(
          session.time - last,
          values.subarray(count, 2 * count),
          values.subarray(2 * count, 3 * count),
        );
        const rows = session.rows();
        for (let at = 0; at < rows.length; at += count + 1) {
          const time = rows[at] ?? 0;
          visitor.see(time, rows.subarray(at + 1, at + 1 + count));
          // A jump has two rows, but it is only one step.
          if (time > last) taken += 1;
          last = time;
        }
        // The end can lie within a step.
        if (session.time > last) taken += 1;
        visitor.see(session.time, values.subarray(0, count));
      }
      await work.breathe();
    }
    return taken;
  }

  /** Records what follows from this moment on. */
  record(quantities: readonly string[]): Numbers {
    return this.#select({
      quantities,
      averages: quantities,
      squares: true,
      recorded: quantities,
    }).subarray(0, quantities.length);
  }

  /**
   * Calculates what comes next and then goes back to this moment. What the action
   * returns may only depend on the scene, not on the speed of the computer.
   */
  async ahead<Result>(action: () => Promise<Result>): Promise<Result> {
    const session = this.#running();
    const here = this.#guard(() => session.snapshot());
    try {
      return await action();
    } finally {
      // After a crash, there is nothing to go back to.
      if (this.#session === session) this.#guard(() => session.restore(here));
    }
  }

  /**
   * Goes back to a moment that the live view shows, because pieces are calculated ahead
   * of it. Does nothing if somebody else has used the clock since then.
   */
  async back(nanos: number, view: string | undefined, work: Work): Promise<void> {
    const session = this.#running();
    if (view !== this.#player || session.time !== this.#played || nanos >= session.time) return;
    // Not to before the last change, because the lab was another one then.
    const mark = this.#marks.findLast(({ time }) => time <= nanos) ?? this.#marks[0];
    if (!mark) return;
    this.#guard(() => session.restore(mark.state));
    this.#marks = this.#marks.filter(({ time }) => time <= mark.time);
    if (nanos > mark.time) {
      this.read([]);
      await this.advance(nanos - mark.time, 0, work);
    }
    this.#played = session.time;
  }

  /**
   * Moves the clock on for a live view, frame by frame. `goesOn` may stop it earlier,
   * because it is better to play slowly than to wait.
   */
  async play(
    view: string | undefined,
    selection: Pick<Selection, "combined"> & { readonly averages: readonly string[] },
    frame: number,
    count: number,
    work: Work,
    goesOn: () => boolean,
  ): Promise<Film> {
    const session = this.#running();
    const size = selection.averages.length + (selection.combined?.length ?? 0);
    if (session.time !== this.#played) this.#marks = [];
    this.#marks.push({ time: session.time, state: this.#guard(() => session.snapshot()) });
    this.#marks.splice(0, this.#marks.length - MARKS);
    this.#guard(() => session.select({ quantities: [], ...selection }));
    const frames: Numbers[] = [];
    const meters: Shown[] = [];
    const looks: Film["looks"] = [];
    let latest: (readonly EngineNotice[])[] = [];
    this.#player = view;
    for (let isLast = false; !isLast; ) {
      const begin = session.time;
      const sums = new Float64Array(size);
      let packed: Numbers = new Float64Array();
      for (const part of LOOKS) {
        const goal = begin + Math.round(part * frame);
        while (session.time < goal) {
          const from = session.time;
          packed = this.#guard(() => session.advance(goal - from, SLICE, READING));
          // Averages are those of each call.
          const share = (session.time - from) / frame;
          for (let i = 0; i < size; i += 1) sums[i] = (sums[i] ?? 0) + share * (packed[i] ?? 0);
          await work.breathe();
        }
        latest.push(this.notices());
      }
      frames.push(sums);
      isLast = frames.length >= count || !goesOn();
      if (frames.length % 3 === 0 || isLast) {
        const { present, means, effective } = metersOf(packed.slice(size), size);
        meters.push(means.length === size ? { present, means, effective } : { present });
        looks.push(latest);
        latest = [];
      }
    }
    this.#played = session.time;
    return { frames, meters, looks };
  }

  /** What an oscilloscope sees from this moment on, step by step. The clock does not move. */
  async watch(quantities: readonly string[], work: Work, see: Visitor["see"]): Promise<void> {
    const period = this.rhythm?.slowest ?? LONGEST_PERIOD;
    const nanos =
      period < LONGEST_PERIOD ? Math.ceil(SCOPE_PERIODS * period) : SCOPE_SECONDS * SECOND;
    await this.ahead(async () => {
      this.record(quantities);
      await this.walk(this.time + nanos, quantities.length, work, { see }, SCOPE_MOMENTS);
    });
  }

  /** How the supplies alternate, if any does. */
  get rhythm(): Rhythm | undefined {
    return rhythmOf(this.#scene, this.#parts);
  }

  /** Any quantity of this scene, if there is one. */
  get example(): string[] {
    for (const { id, type } of this.#scene?.parts ?? []) {
      const [name] = Object.keys(this.#parts.find(type)?.quantities ?? {});
      if (name !== undefined) return [`${id}.${name}`];
    }
    return [];
  }

  /** Number of parts. */
  get size(): number {
    return this.#scene?.parts.length ?? 0;
  }
}

/** The explanation that promises less. */
export function worse(one: Explanation, other: Explanation): Explanation {
  if (one.tolerance === null || other.tolerance === null) {
    return one.tolerance === null ? one : other;
  }
  return one.tolerance > other.tolerance ? one : other;
}
