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
import type { Work } from "./work.ts";

type Numbers = Float64Array<ArrayBuffer>;

/** Milliseconds of calculation without a pause for other calls. */
const SLICE = 25;
const FIRST_STEPS = 16;
const SECOND = 1e9;

/** Supplies whose voltage changes its direction. */
const ALTERNATING = new Set(["circuit.acSupply", "circuit.signalGenerator"]);
/** These only have pulses, so that they alone do not make anything alternating. */
const CLOCKS = new Set(["circuit.clock"]);
/** Longer periods than this are not waited for, in nanoseconds. */
const LONGEST_PERIOD = 10 * SECOND;
/** Meters look at so many periods, or at a tenth of a second if that is less. */
const PERIODS = 20;
/** An oscilloscope looks at so many seconds, or periods of the supply. */
const SCOPE_SECONDS = 0.4;
const SCOPE_PERIODS = 8;
/** Moments that an oscilloscope keeps. */
const SCOPE_MOMENTS = 40_000;
/** Steps that a look ahead may take. The same on every computer, so that replies are too. */
const STEPS_AHEAD = 400_000;

/** What instruments show at one moment. */
export interface Meters {
  readonly present: Numbers;
  /** Mean values over whole periods, if there is an alternating supply. */
  readonly means?: Numbers;
  /** Not a number, unless the direction changes all the time. */
  readonly effective?: Numbers;
}

/** What will happen during the next second or so. */
export interface Later extends Meters {
  /** Seconds after this moment. */
  readonly after: number;
  /** Least and greatest values until then. */
  readonly low: Numbers;
  readonly high: Numbers;
  readonly notices: readonly EngineNotice[];
}

export interface Ahead extends Meters {
  /** How accurate the values are. */
  readonly explanations: readonly Explanation[];
  /** Missing if it would take too long to find out. */
  readonly later?: Later;
}

/** What the live view plays: one piece of time, divided into frames. */
export interface Film {
  /** Average values during each frame. */
  readonly frames: Numbers[];
  /** What instruments show after every third frame, and after the last one. */
  readonly meters: Omit<Meters, "present">[];
}

/** Nanoseconds that instruments of the live view cover: people read numbers that slowly. */
const READING = SECOND / 10;
/** Moments that the live view can go back to. */
const MARKS = 8;

/** One moment of a run, for everything that adds up values over time. */
export type Visit = (nanos: number, values: Numbers) => void;

/** One scene with its own clock. It goes on from call to call. */
export class Simulation {
  readonly #load: () => Promise<EngineModule>;
  readonly #parts: Registry;
  #module: EngineModule | undefined;
  #session: EngineSession | undefined;
  /** What the engine has now, also as the text that it got. */
  #scene: Scene | undefined;
  #input = "";
  /** Where pieces of the live view began, and where the clock stands after them. */
  #marks: { readonly time: number; readonly state: Uint8Array }[] = [];
  #played = -1;

  constructor(load: () => Promise<EngineModule>, parts: Registry) {
    this.#load = load;
    this.#parts = parts;
  }

  /** Simulated nanoseconds since the start. */
  get time(): number {
    return this.#session?.time ?? 0;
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

  #running(): EngineSession {
    if (!this.#session) throw new Error("The scene is not in use.");
    return this.#session;
  }

  /** Values at this moment. */
  read(quantities: readonly string[]): Numbers {
    return this.#guard(() => this.#running().select({ quantities }));
  }

  explain(quantity: string): Explanation {
    return this.#guard(() => this.#running().explain(quantity));
  }

  notices(): readonly EngineNotice[] {
    return this.#guard(() => this.#running().notices());
  }

  /**
   * Moves the clock on, and visits every step of the engine and the end. `select` must
   * have been called with the same quantities as `quantities` and `recorded`.
   */
  async advance(nanos: number, count: number, work: Work, visit?: Visit): Promise<Numbers> {
    const session = this.#running();
    const goal = session.time + nanos;
    let values: Numbers = new Float64Array(count);
    let steps = FIRST_STEPS;
    do {
      const before = work.now();
      values = this.#guard(() => session.advance(goal - session.time, steps));
      if (visit) {
        const rows = session.rows();
        for (let at = 0; at < rows.length; at += count + 1) {
          visit(rows[at] ?? 0, rows.subarray(at + 1, at + 1 + count));
        }
        visit(session.time, values.subarray(0, count));
      }
      steps = nextSteps(steps, work.now() - before);
      await work.breathe();
    } while (session.time < goal);
    return values;
  }

  /** Records what follows from this moment on. */
  record(quantities: readonly string[]): Numbers {
    return this.#guard(() => this.#running().select({ quantities, recorded: quantities }));
  }

  /**
   * Calculates what comes next and then goes back to this moment. What the action
   * returns may only depend on the scene, not on the speed of the computer.
   */
  async ahead<Result>(action: (session: EngineSession) => Promise<Result>): Promise<Result> {
    const session = this.#running();
    const here = this.#guard(() => session.snapshot());
    try {
      return await action(session);
    } finally {
      // After a crash, there is nothing to go back to.
      if (this.#session === session) this.#guard(() => session.restore(here));
    }
  }

  /**
   * What instruments show now. With `further`, also what they will show a second later,
   * so that nobody takes the first moment for the usual state.
   */
  async meters(quantities: readonly string[], work: Work, further: boolean): Promise<Ahead> {
    const count = quantities.length;
    const present = this.read(quantities).slice(0, count);
    const explainAll = () => quantities.map((name) => this.explain(name));
    const explanations = explainAll();
    const window = this.#window();
    if (window === undefined && !further) return { present, explanations };
    return this.ahead(async (session) => {
      const selection: Selection = { quantities, averages: quantities, recorded: quantities };
      this.#guard(() => session.select(selection));
      const begin = session.time;
      const low = present.slice();
      const high = present.slice();
      let left = STEPS_AHEAD;
      /** Goes on to this time after the beginning. Gives up if that takes too many steps. */
      const goTo = async (nanos: number): Promise<Meters | undefined> => {
        const goal = begin + nanos;
        let packed: Numbers = new Float64Array();
        let steps = FIRST_STEPS;
        while (session.time < goal) {
          if (left <= 0) return undefined;
          const before = work.now();
          const most = Math.min(steps, left);
          packed = this.#guard(() => session.advance(goal - session.time, most, window ?? 0));
          const rows = session.rows();
          // Steps, not calls: how many calls it takes depends on the computer.
          left -= Math.max(rows.length / (count + 1), 1);
          for (let at = 0; at < rows.length; at += count + 1) {
            for (let i = 0; i < count; i += 1) {
              const value = rows[at + 1 + i] ?? Number.NaN;
              if (value < (low[i] ?? 0)) low[i] = value;
              if (value > (high[i] ?? 0)) high[i] = value;
            }
          }
          steps = nextSteps(steps, work.now() - before);
          await work.breathe();
        }
        const values = packed.slice(0, count);
        if (window === undefined) return { present: values };
        const { rhythm, means, effective } = metersOf(packed.slice(2 * count), count);
        const isKnown = rhythm && means.length === count;
        return isKnown ? { present: values, means, effective } : { present: values };
      };

      let now: Ahead = { present, explanations };
      if (window !== undefined) {
        // A little more, because the pieces of a meter end at whole nanoseconds.
        const { means, effective } = (await goTo(window + 10)) ?? {};
        if (!means || !effective) return now;
        // At the first moment, the engine has not seen the largest values yet.
        const after = explainAll().map((one, i) => worse(explanations[i] ?? one, one));
        now = { present, means, effective, explanations: after };
      }
      if (!further) return now;
      const nanos = Math.max(SECOND, 2 * (window ?? 0) + 10);
      let later: Meters | undefined;
      try {
        later = await goTo(nanos);
      } catch (error) {
        // The values of this moment are right all the same. Whoever goes on learns the reason.
        if (!(error instanceof EngineFailure)) throw error;
      }
      if (!later) return now;
      return {
        ...now,
        later: { ...later, after: nanos / SECOND, low, high, notices: this.notices() },
      };
    });
  }

  /**
   * Goes back to a moment that the live view shows, because pieces are calculated ahead
   * of it. Does nothing if somebody else has used the clock since then.
   */
  async back(nanos: number, work: Work): Promise<void> {
    const session = this.#running();
    if (session.time !== this.#played || nanos >= session.time) return;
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
   * Moves the clock on for the live view, frame by frame. `goesOn` may stop it earlier,
   * because it is better to play slowly than to wait.
   */
  async play(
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
    const meters: Omit<Meters, "present">[] = [];
    let steps = FIRST_STEPS;
    while (frames.length < count && (frames.length === 0 || goesOn())) {
      const begin = session.time;
      const sums = new Float64Array(size);
      let packed: Numbers = new Float64Array();
      while (session.time < begin + frame) {
        const [before, from] = [work.now(), session.time];
        packed = this.#guard(() => session.advance(begin + frame - from, steps, READING));
        // Averages are those of each call.
        const share = (session.time - from) / frame;
        for (let i = 0; i < size; i += 1) sums[i] = (sums[i] ?? 0) + share * (packed[i] ?? 0);
        steps = nextSteps(steps, work.now() - before);
        await work.breathe();
      }
      frames.push(sums);
      if (frames.length % 3 === 0 || frames.length === count) {
        const { means, effective } = metersOf(packed.slice(size), size);
        meters.push(means.length === size ? { means, effective } : {});
      }
    }
    this.#played = session.time;
    return { frames, meters };
  }

  /** What an oscilloscope sees from this moment on, step by step. The clock does not move. */
  async watch(quantities: readonly string[], work: Work, visit: Visit): Promise<void> {
    const period = periodOf(this.#scene, this.#parts) ?? LONGEST_PERIOD;
    const nanos =
      period < LONGEST_PERIOD ? Math.ceil(SCOPE_PERIODS * period) : SCOPE_SECONDS * SECOND;
    const count = quantities.length;
    await this.ahead(async (session) => {
      this.record(quantities);
      const goal = session.time + nanos;
      let left = SCOPE_MOMENTS;
      let steps = FIRST_STEPS;
      while (session.time < goal && left > 0) {
        const before = work.now();
        this.#guard(() => session.advance(goal - session.time, Math.min(steps, left)));
        const rows = session.rows();
        left -= Math.max(rows.length / (count + 1), 1);
        for (let at = 0; at < rows.length; at += count + 1) {
          visit(rows[at] ?? 0, rows.subarray(at + 1, at + 1 + count));
        }
        steps = nextSteps(steps, work.now() - before);
        await work.breathe();
      }
    });
  }

  /** Nanoseconds that a meter should cover, if there is an alternating supply. */
  #window(): number | undefined {
    const period = periodOf(this.#scene, this.#parts);
    if (period === undefined || period > LONGEST_PERIOD) return undefined;
    // A whole number of periods, in at most eight pieces, as the meters want it.
    const wanted = Math.min(SECOND / 10, PERIODS * period);
    const pieces = Math.max(Math.round(wanted / period / 8), 1);
    const whole = Math.max(Math.round(wanted / period / pieces), 1) * pieces;
    return Math.ceil(whole * period);
  }
}

/** So many steps that the next piece takes about as long as a slice should. */
const nextSteps = (steps: number, took: number): number =>
  Math.ceil((steps * SLICE) / Math.max(took, SLICE / 8));

/** The explanation that promises less. */
export function worse(one: Explanation, other: Explanation): Explanation {
  if (one.tolerance === null || other.tolerance === null) {
    return one.tolerance === null ? one : other;
  }
  return one.tolerance > other.tolerance ? one : other;
}

/** The period of the slowest supply or clock in nanoseconds, if any supply alternates. */
export function periodOf(scene: Scene | undefined, parts: Registry): number | undefined {
  const all = scene?.parts ?? [];
  if (!all.some(({ type }) => ALTERNATING.has(type))) return undefined;
  const periods = all
    .filter(({ type }) => ALTERNATING.has(type) || CLOCKS.has(type))
    .map(({ type, props }) => {
      const frequency = props.frequency ?? parts.find(type)?.props.frequency?.default;
      return SECOND / (typeof frequency === "number" ? frequency : 1);
    });
  return Math.max(...periods);
}
