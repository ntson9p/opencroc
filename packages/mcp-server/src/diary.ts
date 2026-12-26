import { EngineFailure, type EngineNotice } from "@lab/engine-client";
import type { Registry, Scene } from "@lab/model";
import { LONGEST_PERIOD } from "./rhythm.ts";
import { type Simulation, seconds } from "./simulation.ts";
import { keyOf, noticeText } from "./warnings.ts";
import { TooLong, type Work } from "./work.ts";

/** Looks during one period of an alternating supply. */
const LOOKS = 16;

export interface Event {
  /** Seconds. The moment at which it was seen first. */
  readonly time: number;
  readonly part: string;
  readonly message: string;
  /** When it was over. */
  readonly until?: number;
}

interface Seen {
  readonly notice: EngineNotice;
  readonly time: number;
  readonly until?: number;
}

export type Notices = ReadonlyMap<string, EngineNotice>;

/** What was noticed at some moment, in nanoseconds. */
interface Look {
  readonly time: number;
  readonly notices: Map<string, EngineNotice>;
}

const OVERLOADED = "circuit.overloaded";
/** With alternating current, these come and go although their cause does not. */
const FLICKERING: readonly string[] = ["circuit.shortCircuit", OVERLOADED];

/** That a circuit is no longer complete only follows from something else. */
const isEvent = ({ code }: EngineNotice) => code !== "circuit.incomplete";

/**
 * Remembers what happens while time goes on. With an alternating supply, notices come
 * and go within each period, so what counts is the whole last period.
 */
export class Diary {
  readonly #simulation: Simulation;
  /** Nanoseconds. 0 if nothing alternates. */
  readonly #period: number;
  /** What was seen during the last period. */
  #looks: Look[];
  /** What has begun and is not over. */
  readonly #open = new Map<string, { notice: EngineNotice; time: number }>();
  readonly #before: ReadonlySet<string>;
  readonly #over: Seen[] = [];

  private constructor(simulation: Simulation, period: number, looks: Look[]) {
    this.#simulation = simulation;
    this.#period = period;
    this.#looks = looks;
    this.look();
    this.#before = new Set(this.#open.keys());
  }

  /** The scene must be in use. */
  static async begin(simulation: Simulation, work: Work): Promise<Diary> {
    const { supply = 0 } = simulation.rhythm ?? {};
    const period = supply <= LONGEST_PERIOD ? supply : 0;
    const looks: Look[] = [];
    if (period > 0) {
      // The period that follows stands for the one before, which nobody has seen.
      const begin = simulation.time;
      await simulation.ahead(async () => {
        try {
          for (let i = 1; i < LOOKS; i += 1) {
            const after = Math.round((i * period) / LOOKS);
            await simulation.walk(begin + after, 0, work);
            looks.push({ time: begin + after - period, notices: listed(simulation.troubles()) });
          }
        } catch (error) {
          // Whoever goes on learns the reason.
          if (!(error instanceof EngineFailure || error instanceof TooLong)) throw error;
        }
      });
      // A part that is overloaded at the end of that period, but not now, only begins to be so.
      const [now, last] = [listed(simulation.troubles()), looks.at(-1)?.notices];
      for (const { notices } of looks) {
        for (const [key, { code }] of notices) {
          if (code === OVERLOADED && last?.has(key) && !now.has(key)) notices.delete(key);
        }
      }
    }
    return new Diary(simulation, period, looks);
  }

  /** The moments until `goal` at which `look` should be called. The last one is `goal`. */
  moments(goal: number): number[] {
    if (this.#period === 0) return [goal];
    const start = this.#simulation.time;
    return Array.from({ length: LOOKS }, (_, i) =>
      Math.round(goal - ((LOOKS - 1 - i) * this.#period) / LOOKS),
    ).filter((moment) => moment > start || moment === goal);
  }

  look(): void {
    const { time } = this.#simulation;
    this.#looks = this.#looks.filter((one) => one.time > time - this.#period * (1 - 1e-6));
    this.#looks.push({ time, notices: listed(this.#simulation.troubles()) });
    const present = this.#lasting();
    for (const [key, { notice, time: from }] of this.#open) {
      if (present.has(key)) continue;
      this.#open.delete(key);
      if (isEvent(notice)) this.#over.push({ notice, time: from, until: seconds(time) });
    }
    for (const [key, notice] of present) {
      if (!this.#open.has(key)) this.#open.set(key, { notice, time: seconds(time) });
    }
  }

  /** What counts at this moment. */
  #lasting(): Notices {
    const looks = this.#period === 0 ? this.#looks.slice(-1) : this.#looks;
    return counting(looks.map(({ notices }) => notices));
  }

  /**
   * What has changed. What was so all the time is a warning instead. `tell` puts it
   * into words.
   */
  events(scene: Scene, parts: Registry, tell = noticeText): Event[] {
    const open = [...this.#open]
      .filter(([key, { notice }]) => !this.#before.has(key) && isEvent(notice))
      .map(([, { notice, time }]): Seen => ({ notice, time }));
    // What lasts, such as a broken part, is more important than what is over.
    const rank = ({ until }: Seen) => (until === undefined ? 0 : 1);
    return [...open, ...this.#over]
      .sort((a, b) => rank(a) - rank(b) || a.time - b.time)
      .map(({ notice, time, until }) => ({
        time,
        part: notice.part,
        message: tell(notice, scene, parts),
        ...(until === undefined ? {} : { until }),
      }));
  }

  /** What was so from the beginning to the end, or is so without any time in between. */
  get lasting(): EngineNotice[] {
    return [...this.#open].filter(([key]) => this.#before.has(key)).map(([, { notice }]) => notice);
  }
}

/**
 * What counts after several looks during one period: a short circuit or an overload even
 * if it was only seen once, and otherwise the last look.
 */
export function counting(looks: readonly Notices[]): Notices {
  const counts = new Map(looks.at(-1));
  for (const [key, notice] of looks.flatMap((notices) => [...notices])) {
    if (FLICKERING.includes(notice.code)) counts.set(key, notice);
  }
  return counts;
}

export const listed = (notices: readonly EngineNotice[]): Map<string, EngineNotice> =>
  new Map(notices.map((notice) => [keyOf(notice), notice]));
