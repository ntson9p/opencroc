import { EngineFailure, type EngineNotice, type Explanation } from "@lab/engine-client";
import { LONGEST_PERIOD, periodsFor, shortened } from "./rhythm.ts";
import { type Simulation, seconds, TRIPPED, type Visitor, worse } from "./simulation.ts";
import { type Average, Sum, Swing } from "./sums.ts";
import { keyOf } from "./warnings.ts";
import { TooLong, type Work } from "./work.ts";

type Numbers = Float64Array<ArrayBuffer>;

const SECOND = 1e9;
/** When to look what has become of a value, in nanoseconds. */
const LATER = [SECOND, 10 * SECOND] as const;
/** Seconds that this looks ahead, if that does not take too long. */
export const FURTHEST = 10;
/** Steps that averages may take. The same on every computer, so that replies are too. */
const STEPS = 400_000;
/** With more parts than this, each step takes longer, so that fewer have to do. */
const USUAL_PARTS = 20;

/** What instruments can show at one moment. */
export interface Meters {
  readonly present: Numbers;
  /** Over whole periods, if there is an alternating supply. */
  readonly averages?: readonly Average[];
}

export interface Later extends Meters {
  /** Seconds after the present moment. */
  readonly after: number;
}

/** What instruments show now, and what comes next. */
export interface Ahead extends Meters {
  /** How accurate the values are. */
  readonly explanations: readonly Explanation[];
  /** Whether averages depend on the moment, because the supplies have no common period. */
  readonly uneven: boolean;
  /** Empty if nobody has asked, or if it would take too long to find out. */
  readonly later: readonly Later[];
  /** How values have moved during the second half of this time. */
  readonly swings: readonly Swing[];
  /** What breaks or trips first. Nothing after that is known. */
  readonly breaking?: Coming;
  /** Protected parts that will be overloaded. Everything goes on all the same. */
  readonly overloads: readonly Coming[];
  /** Seconds that this has looked ahead. */
  readonly reach: number;
}

/** Something that is not so yet. */
export interface Coming {
  /** Seconds from now, as a round number that is not too small. */
  readonly within: number;
  readonly notices: readonly EngineNotice[];
}

export interface Looking {
  /** Longer periods are not waited for, in nanoseconds. */
  readonly longest?: number;
  /** Steps for finding out what comes next. */
  readonly steps?: number;
}

/** After that, nothing is as it was before. */
const isBroken = ({ code }: EngineNotice) => code === "circuit.broken" || code === TRIPPED;
const isOverloaded = ({ code }: EngineNotice) => code === "circuit.overloaded";

/** Moments at which to look whether something has happened: ten in the first second. */
const between = (after: number) => (after < SECOND * (1 - 1e-9) ? SECOND / 10 : SECOND);
const nextLook = (after: number) =>
  (Math.floor(after / between(after) + 1e-6) + 1) * between(after);
const roundedUp = (after: number) => {
  const step = after <= SECOND ? SECOND / 10 : SECOND;
  return Math.ceil(after / step - 1e-6) * step;
};

/** 0.5 for 0.57, or 0.57 for 0.578 with two digits. */
export function roundedDown(value: number, digits = 1): number {
  const power = 10 ** (Math.floor(Math.log10(value)) - digits + 1);
  return Math.floor(value / power + 1e-9) * power;
}

/** One look into the future of a scene. It has to end where it began, see `Simulation.ahead`. */
class Look {
  readonly #simulation: Simulation;
  readonly #work: Work;
  readonly #begin: number;
  readonly #count: number;
  /** What was so before, or has been noticed. */
  readonly #known: Set<string>;
  readonly #values: Numbers;
  #sums: Sum[] = [];
  swings: Swing[] = [];
  breaking: Coming | undefined;
  readonly overloads: Coming[] = [];
  /** Steps that are left, and those that were made. */
  left = 0;
  taken = 0;
  /** Nanoseconds since the beginning. */
  after = 0;

  constructor(simulation: Simulation, present: Numbers, work: Work) {
    this.#simulation = simulation;
    this.#work = work;
    this.#begin = simulation.time;
    this.#count = present.length;
    this.#values = present.slice();
    this.#known = new Set(simulation.troubles().map(keyOf));
  }

  readonly #visitor: Visitor = {
    see: (time, row) => {
      for (const [i, sum] of this.#sums.entries()) sum.see(row[i] ?? Number.NaN);
      for (const [i, swing] of this.swings.entries()) swing.add(row[i] ?? Number.NaN);
      this.after = time - this.#begin;
      this.#values.set(row);
    },
    add: (nanos, means, squares) => {
      for (const [i, sum] of this.#sums.entries()) {
        sum.add(nanos, means[i] ?? Number.NaN, squares[i] ?? Number.NaN);
      }
    },
  };

  /** Tells whether it has got there: not if something breaks, or if there are no steps left. */
  async goTo(after: number): Promise<boolean> {
    const goal = Math.round(after);
    while (this.after < goal && !this.breaking) {
      if (this.left <= 0) return false;
      const next = this.#begin + Math.min(nextLook(this.after), goal);
      const taken = await this.#simulation.walk(
        next,
        this.#count,
        this.#work,
        this.#visitor,
        this.left,
      );
      this.left -= taken;
      this.taken += taken;
      const fresh = this.#simulation.troubles().filter((one) => !this.#known.has(keyOf(one)));
      const within = seconds(roundedUp(this.after));
      const broken = fresh.filter(isBroken);
      const overloaded = fresh.filter(isOverloaded);
      if (broken.length > 0) this.breaking = { within, notices: broken };
      if (overloaded.length > 0) this.overloads.push({ within, notices: overloaded });
      for (const notice of [...broken, ...overloaded]) this.#known.add(keyOf(notice));
    }
    return !this.breaking;
  }

  #list<Item>(create: (value: number) => Item): Item[] {
    return Array.from({ length: this.#count }, (_, i) => create(this.#values[i] ?? Number.NaN));
  }

  startAverages(): void {
    this.#sums = this.#list((value) => new Sum(value));
  }

  get averages(): Average[] {
    return this.#sums.map(({ average }) => average);
  }

  startSwings(): void {
    this.swings = this.#list((value) => new Swing(value));
  }

  get present(): Numbers {
    return this.#values.slice();
  }
}

/**
 * What instruments show now, and with `steps` also what comes next, so that nobody
 * takes the first moment for the usual state. Without any quantity, only what breaks is
 * of interest. The clock does not move.
 */
export async function look(
  simulation: Simulation,
  wanted: readonly string[],
  work: Work,
  { longest = LONGEST_PERIOD, steps = 0 }: Looking = {},
): Promise<Ahead> {
  // The engine only tells its steps if something is recorded.
  const quantities = wanted.length > 0 ? wanted : simulation.example;
  const present = simulation.read(quantities).slice(0, quantities.length);
  const explainAll = () => quantities.map((name) => simulation.explain(name));
  const explanations = explainAll();
  const rhythm = shortened(simulation.rhythm, longest);
  const uneven = rhythm?.fits === false;
  const now: Ahead = {
    ...{ present, explanations, uneven },
    ...{ later: [], swings: [], overloads: [], reach: 0 },
  };
  if (!rhythm && steps === 0) return now;

  return simulation.ahead(async () => {
    simulation.record(quantities);
    const one = new Look(simulation, present, work);
    const share = Math.min(USUAL_PARTS / Math.max(simulation.size, 1), 1);
    if (!rhythm) {
      one.left = Math.round(share * steps);
      return { ...now, ...(await whatFollows(one, 0, Number.POSITIVE_INFINITY)) };
    }

    one.left = Math.round(share * STEPS);
    one.startAverages();
    const count = periodsFor(rhythm.period);
    let averages: Average[] | undefined;
    for (let k = 1; k <= count && (await one.goTo(k * rhythm.period)); k += 1) {
      averages = one.averages;
    }
    const shown: Ahead = {
      ...now,
      ...(averages ? { averages } : {}),
      overloads: one.overloads,
      // At the first moment, the engine has not seen the largest values yet.
      explanations: explainAll().map((after, i) => worse(explanations[i] ?? after, after)),
    };
    if (one.breaking) return { ...shown, breaking: one.breaking };
    if (steps === 0 || !averages) return shown;
    one.left = Math.round(share * steps);
    const possible = (0.9 * one.left * one.after) / Math.max(one.taken, 1);
    return { ...shown, ...(await whatFollows(one, count * rhythm.period, possible)) };
  });
}

/**
 * Looks at values after 1 s and after 10 s, as far as that is possible. Averages need
 * some time before that, called `span`. All times are in nanoseconds.
 */
async function whatFollows(
  one: Look,
  span: number,
  possible: number,
): Promise<Pick<Ahead, "later" | "swings" | "breaking" | "overloads" | "reach">> {
  const later: Later[] = [];
  const note = () => {
    const averages = span > 0 ? { averages: one.averages } : {};
    later.push({ after: seconds(one.after), present: one.present, ...averages });
  };
  let goals = LATER.filter((goal) => goal >= 2 * span && goal <= possible);
  if (goals.length === 0) {
    const last = 2 * span > SECOND ? 2 * span : roundedDown(Math.min(possible, SECOND));
    goals = last >= 2 * span && last <= possible ? [last] : [];
  }
  one.startSwings();
  const start = one.after;
  try {
    for (const goal of goals) {
      // Without a rhythm, the first second shows how many steps ten would take.
      if (start === 0 && one.after > 0 && one.taken * (goal / one.after - 1) > one.left) break;
      if (!(await one.goTo(goal / 2))) break;
      one.startSwings();
      if (!(await one.goTo(goal - span))) break;
      one.startAverages();
      if (!(await one.goTo(goal))) break;
      note();
    }
  } catch (error) {
    // The values of this moment are right all the same. Whoever goes on learns the reason.
    if (!(error instanceof EngineFailure || error instanceof TooLong)) throw error;
  }
  // A quick circuit without a rhythm of its own: better a shorter look than none.
  if (later.length === 0 && !one.breaking && span === 0 && one.after > 0) note();
  const { breaking, overloads, swings, after } = one;
  return { later, swings, overloads, reach: seconds(after), ...(breaking ? { breaking } : {}) };
}
