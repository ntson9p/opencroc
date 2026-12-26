import { EngineFailure, type EngineNotice, type Explanation } from "@lab/engine-client";
import {
  type Lab,
  type PropDefinition,
  problemWith,
  type Registry,
  type Scene,
  type Value,
} from "@lab/model";
import { withValue } from "./commands.ts";
import { explain, fail } from "./problem.ts";
import { type Certainty, certaintyOf, differ, type Quantity, Reader, rounder } from "./readings.ts";
import { type Ahead, periodOf, type Simulation, worse } from "./simulation.ts";
import { quantity, rounded, shown, shownValue } from "./values.ts";
import { brokenBecause, circuitWarnings, keyOf, limited, noticeText } from "./warnings.ts";
import { TooLong, type Work } from "./work.ts";

type Numbers = Float64Array<ArrayBuffer>;

const SECOND = 1e9;
/** How often to look for events if the agent does not see the time in between. */
const LOOKS = 50;
/** A run hides something if values reach this share of the whole range beyond its samples. */
const HIDDEN = 0.05;

const seconds = (nanos: number) => nanos / SECOND;
const isElectric = (unit: string) => unit === "V" || unit === "A";

/** What a call is about. */
export interface Job {
  readonly lab: Lab;
  readonly scene: Scene;
  readonly parts: Registry;
  readonly simulation: Simulation;
  readonly work: Work;
}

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

/** That a circuit is no longer complete only follows from something else. */
const isEvent = ({ code }: EngineNotice) => code !== "circuit.incomplete";

/** Remembers what happens while time goes on. */
class Diary {
  readonly #job: Job;
  readonly #open = new Map<string, { notice: EngineNotice; time: number }>();
  readonly #before = new Set<string>();
  readonly #over: Seen[] = [];

  constructor(job: Job) {
    this.#job = job;
    for (const notice of job.simulation.notices()) {
      this.#before.add(keyOf(notice));
      this.#open.set(keyOf(notice), { notice, time: this.#now });
    }
  }

  get #now(): number {
    return seconds(this.#job.simulation.time);
  }

  look(): void {
    const { simulation } = this.#job;
    const present = new Map(simulation.notices().map((notice) => [keyOf(notice), notice]));
    for (const [key, { notice, time }] of this.#open) {
      if (present.has(key)) continue;
      this.#open.delete(key);
      if (isEvent(notice)) this.#over.push({ notice, time, until: this.#now });
    }
    for (const [key, notice] of present) {
      if (!this.#open.has(key)) this.#open.set(key, { notice, time: this.#now });
    }
  }

  /**
   * What has changed. What was so all the time is a warning instead. `tell` puts it
   * into words.
   */
  events(tell = noticeText): Event[] {
    const open = [...this.#open]
      .filter(([key, { notice }]) => !this.#before.has(key) && isEvent(notice))
      .map(([, { notice, time }]): Seen => ({ notice, time }));
    // What lasts, such as a broken part, is more important than what is over.
    const rank = ({ until }: Seen) => (until === undefined ? 0 : 1);
    const { scene, parts } = this.#job;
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

/** Leaves out empty lists, so that replies stay small. */
export const filled = <Item>(name: string, items: readonly Item[]) =>
  items.length > 0 ? { [name]: items } : {};

// ---- run_lab ----

/** Adds up one quantity over time. */
class Sum {
  min: number;
  max: number;
  last: number;
  /** At the end of the last whole period, or of the run. */
  #mean: number;
  #effective: number | undefined;
  #area = 0;
  #squares = 0;
  #low: number;
  #high: number;

  constructor(first: number) {
    this.min = first;
    this.max = first;
    this.last = first;
    this.#mean = first;
    this.#low = first;
    this.#high = first;
  }

  add(value: number, nanos: number): void {
    // The trapezium rule is nearly exact for whole periods, see `crates/wasm/src/meter.rs`.
    this.#area += (nanos * (this.last + value)) / 2;
    this.#squares += (nanos * (this.last ** 2 + value ** 2)) / 2;
    this.last = value;
    if (value < this.min) this.min = value;
    if (value > this.max) this.max = value;
  }

  /** The end of the time that averages cover. */
  cut(nanos: number, alternates: boolean): void {
    if (nanos > 0) this.#mean = this.#area / nanos;
    [this.#low, this.#high] = [this.min, this.max];
    this.#effective =
      alternates &&
      nanos > 0 &&
      Math.min(this.#high, -this.#low) > 0.01 * Math.max(this.#high, -this.#low)
        ? Math.sqrt(this.#squares / nanos)
        : undefined;
  }

  get average(): number {
    return this.#mean;
  }

  get effective(): number | undefined {
    return this.#effective;
  }
}

export interface RunInput {
  readonly quantities: readonly Quantity[];
  readonly seconds: number;
  readonly samples: number;
}

export async function run(job: Job, { quantities, samples, ...input }: RunInput) {
  const { lab, scene, parts, simulation, work } = job;
  await simulation.use(lab, scene);
  const nanos = Math.round(input.seconds * SECOND);
  if (nanos < samples - 1) {
    fail(`"seconds" is too short for ${samples} samples. The least distance is 1 nanosecond.`);
  }
  const names = quantities.map(({ name }) => name);
  const reader = new Reader(lab, scene);
  const start = simulation.time;
  const first = simulation.record(names);
  const sums = quantities.map((_, i) => new Sum(first[i] ?? Number.NaN));
  const explanations: Explanation[] = names.map((name) => simulation.explain(name));
  const diary = new Diary(job);

  const times = [start];
  const values = quantities.map((one, i) => [reader.read(one, first[i] ?? Number.NaN, start)]);

  // Averages of something that alternates only make sense for whole periods.
  const period = periodOf(scene, parts);
  const periods = period === undefined ? 0 : Math.floor(nanos / period + 1e-9);
  const cut =
    start + (period === undefined || periods === 0 ? nanos : Math.round(periods * period));
  let last = start;
  const visit = (time: number, row: Numbers) => {
    for (const [i, sum] of sums.entries()) sum.add(row[i] ?? Number.NaN, time - last);
    last = time;
  };
  const goTo = async (goal: number) => {
    if (goal > simulation.time) {
      await simulation.advance(goal - simulation.time, names.length, work, visit);
    }
  };
  let isCut = false;
  const finish = () => {
    for (const sum of sums) sum.cut(last - start, periods > 0);
    isCut = true;
  };

  let stopped: { time: number; reason: string } | undefined;
  try {
    for (let i = 1; i < samples; i += 1) {
      const goal = start + Math.round((nanos * i) / (samples - 1));
      if (!isCut && cut <= goal) {
        await goTo(cut);
        finish();
      }
      await goTo(goal);
      times.push(goal);
      for (const [k, one] of quantities.entries()) {
        values[k]?.push(reader.read(one, sums[k]?.last ?? Number.NaN, goal));
        const now = simulation.explain(one.name);
        explanations[k] = worse(explanations[k] ?? now, now);
      }
      diary.look();
    }
  } catch (error) {
    if (!(error instanceof EngineFailure || error instanceof TooLong)) throw error;
    // After a crash, the clock is at 0 again.
    stopped = { time: seconds(simulation.time), reason: explain(error) };
  }
  if (!isCut) finish();

  const hidden: string[] = [];
  const results = quantities.map((one, k): [string, RunResult] => {
    const sum = sums[k] ?? new Sum(Number.NaN);
    const explanation = explanations[k] as Explanation;
    const round = rounder(one, explanation);
    const read = (value: number) => reader.read(one, value, last);
    const shownValues = values[k] ?? [];
    const min = Math.min(read(sum.min), ...shownValues);
    const max = Math.max(read(sum.max), ...shownValues);
    const beyond = Math.max(Math.min(...shownValues) - min, max - Math.max(...shownValues));
    if (beyond > HIDDEN * (max - min) && beyond > (explanation.tolerance ?? 0)) {
      hidden.push(one.name);
    }
    const { effective } = sum;
    return [
      one.name,
      {
        unit: one.unit,
        values: shownValues.map(round),
        min: round(min),
        max: round(max),
        average: round(read(sum.average)),
        final: round(stopped ? read(sum.last) : (shownValues.at(-1) ?? Number.NaN)),
        ...(effective !== undefined && isElectric(one.unit)
          ? { effective: round(read(effective)) }
          : {}),
        ...certaintyOf(explanation),
      },
    ];
  });
  const notes = [
    ...reader.notes,
    ...(hidden.length > 0
      ? [
          `${hidden.join(", ")} went further between the samples than "values" shows, see "min" and "max". Use more samples or a shorter time to see it.`,
        ]
      : []),
    ...(periods > 0
      ? [
          `"average" and "effective" cover the first ${shown(seconds(cut - start), "s")}: whole periods of the alternating supply.`,
        ]
      : []),
  ];
  return {
    from: seconds(start),
    to: seconds(last),
    time: { unit: "s", values: times.map(seconds) },
    quantities: Object.fromEntries(results),
    ...(stopped ? { stopped } : {}),
    ...filled("events", diary.events()),
    ...filled("warnings", circuitWarnings(scene, parts, diary.lasting).warnings),
    ...filled("notes", notes),
  };
}

interface RunResult extends Certainty {
  readonly unit: string;
  readonly values: readonly number[];
  readonly min: number;
  readonly max: number;
  readonly average: number;
  readonly final: number;
  readonly effective?: number;
}

// ---- measure ----

export type Shows = "now" | "average" | "effective";

interface Reading {
  readonly value: number;
  readonly shows: Shows;
}

/** What an instrument shows, see "measure" in docs/spec/10a-mcp-details.md. */
export function shownBy(
  { present, means, effective }: Pick<Ahead, "present" | "means" | "effective">,
  { unit }: Quantity,
  index: number,
): Reading {
  const [now = Number.NaN, mean, strength = Number.NaN] = [
    present[index],
    means?.[index],
    effective?.[index],
  ];
  if (mean === undefined) return { value: now, shows: "now" };
  return isElectric(unit) && !Number.isNaN(strength)
    ? { value: strength, shows: "effective" }
    : { value: mean, shows: "average" };
}

interface Measured extends Reading {
  readonly now: number;
  readonly explanation: Explanation;
  /** What it will be, if that is something else. */
  readonly next?: number;
  /** Least and greatest value, if it goes up and down. */
  readonly range?: readonly [number, number];
}

function judge(ahead: Ahead, quantities: readonly Quantity[]): Measured[] {
  const { present, later, explanations } = ahead;
  return quantities.map((one, i): Measured => {
    const reading = shownBy(ahead, one, i);
    const explanation = explanations[i] as Explanation;
    const measured = { ...reading, now: present[i] ?? Number.NaN, explanation };
    if (!later) return measured;
    const { value: next, shows } = shownBy(later, one, i);
    if (differ(reading.value, next, explanation.tolerance)) return { ...measured, next };
    const range = [later.low[i] ?? 0, later.high[i] ?? 0] as const;
    const isUneven = shows === "now" && differ(range[0], range[1], explanation.tolerance);
    return isUneven ? { ...measured, range } : measured;
  });
}

/** Moves the clock on and writes down what happens. */
async function wait({ simulation, work }: Job, nanos: number, diary: Diary): Promise<void> {
  const start = simulation.time;
  if (nanos === 0) return;
  simulation.read([]);
  for (let i = 1; i <= LOOKS; i += 1) {
    const goal = start + Math.round((nanos * i) / LOOKS);
    if (goal > simulation.time) await simulation.advance(goal - simulation.time, 0, work);
    diary.look();
  }
}

export interface MeasureInput {
  readonly quantities: readonly Quantity[];
  readonly wait: number;
}

export async function measure(job: Job, input: MeasureInput) {
  const { lab, scene, parts, simulation, work } = job;
  const { quantities } = input;
  await simulation.use(lab, scene);
  const diary = new Diary(job);
  await wait(job, Math.round(input.wait * SECOND), diary);
  const names = quantities.map(({ name }) => name);
  const lasting = diary.lasting;
  const ahead = await simulation.meters(names, work, true);
  const measured = judge(ahead, quantities);
  const reader = new Reader(lab, scene);
  const nanos = simulation.time;

  const results = quantities.map((one, i): [string, MeasureResult] => {
    const { value, shows, now, explanation } = measured[i] as Measured;
    const round = rounder(one, explanation);
    const read = (exact: number) => round(reader.read(one, exact, nanos));
    return [
      one.name,
      {
        value: read(value),
        unit: one.unit,
        shows,
        ...(shows === "now" ? {} : { now: read(now) }),
        ...certaintyOf(explanation),
      },
    ];
  });

  const after = shown(ahead.later?.after ?? 1, "s");
  const told = new Set(lasting.map(keyOf));
  const happened = new Set(diary.events().map(({ part }) => part));
  const breaking = (ahead.later?.notices ?? []).filter(
    (notice) =>
      notice.code === "circuit.broken" && !told.has(keyOf(notice)) && !happened.has(notice.part),
  );
  const changing = quantities.flatMap(({ name, unit }, i) => {
    const { next, range } = measured[i] as Measured;
    const show = (value: number) => shown(rounded(value, unit), unit);
    if (next !== undefined)
      return `${name} is still changing: ${after} later it will be ${show(next)}.`;
    if (range) return `${name} goes up and down between ${show(range[0])} and ${show(range[1])}.`;
    return [];
  });
  const warnings = [
    ...breaking.map(
      (notice) =>
        `Within the next ${after}, ${brokenBecause(notice, scene, parts, true)}. These values are those before that.`,
    ),
    // Everything changes then, which is nothing to wait for.
    ...(changing.length > 0 && breaking.length === 0
      ? [`${changing.join(" ")} Use "wait" to measure later, or run_lab to see how values change.`]
      : []),
    ...circuitWarnings(scene, parts, lasting).warnings,
  ];
  return {
    time: seconds(nanos),
    quantities: Object.fromEntries(results),
    ...filled("events", diary.events()),
    ...filled("warnings", limited(warnings)),
    ...filled("notes", reader.notes),
  };
}

interface MeasureResult extends Certainty {
  readonly value: number;
  readonly unit: string;
  readonly shows: Shows;
  readonly now?: number;
}

// ---- sweep ----

export interface SweepInput {
  readonly property: {
    readonly name: string;
    readonly part: string;
    readonly prop: string;
    readonly definition: PropDefinition;
  };
  readonly values: readonly Value[];
  readonly quantities: readonly Quantity[];
  readonly wait: number;
}

/** For a copy that nobody can repair, it is enough to say what happened. */
const shortly: typeof noticeText = (notice, scene, parts) =>
  notice.code === "circuit.broken"
    ? `${brokenBecause(notice, scene, parts)}.`
    : noticeText(notice, scene, parts);

const some = (places: readonly string[]) =>
  places.length > 5 ? `${places.slice(0, 5).join(", ")} and others` : places.join(", ");

/** Checks all values first, because nobody wants to wait for an error. */
function valuesFor({ property, values }: SweepInput): Value[] {
  const { name, definition } = property;
  return values.map((value) => {
    const isNumber = definition.kind === "number" && typeof value !== "boolean";
    const read = isNumber ? quantity(value, definition.unit, name) : value;
    const problem = problemWith(definition, read);
    return problem === undefined
      ? read
      : fail(`${JSON.stringify(value).slice(0, 60)} is not possible: ${name} must be ${problem}.`);
  });
}

export async function sweep(job: Job, input: SweepInput) {
  const { lab, scene, parts, simulation, work } = job;
  const { property, quantities } = input;
  const values = valuesFor(input);
  const unit = property.definition.kind === "number" ? property.definition.unit : "";
  const titled = (name: string, of: string) => (of === "" ? name : `${name} (${of})`);
  const at = (value: Value) => `${property.name} = ${shownValue(value, unit)}`;
  const names = quantities.map(({ name }) => name);

  const kinds = quantities.map(() => new Set<Shows>());
  const changing = new Map<string, string[]>();
  const events: string[] = [];
  const problems: string[] = [];
  const rows: (Value | null)[][] = [];
  /** Warnings, and where they are true. */
  const told = new Map<string, string[]>();
  for (const value of values) {
    const changed = withValue(lab, scene, property.part, property.prop, value);
    const copy = changed.scenes.find(({ id }) => id === scene.id) ?? scene;
    const own = { ...job, lab: changed, scene: copy };
    try {
      simulation.restart();
      await simulation.use(changed, copy);
      const diary = new Diary(own);
      await wait(own, Math.round(input.wait * SECOND), diary);
      const measured = judge(await simulation.meters(names, work, true), quantities);
      const reader = new Reader(changed, copy);
      const nanos = simulation.time;
      rows.push([
        value,
        ...quantities.flatMap((one, i) => {
          const { value: exact, shows, explanation, next, range } = measured[i] as Measured;
          kinds[i]?.add(shows);
          if (next !== undefined || range) {
            changing.set(one.name, [...(changing.get(one.name) ?? []), shownValue(value, unit)]);
          }
          const round = rounder(one, explanation);
          return [round(reader.read(one, exact, nanos)), certaintyOf(explanation).tolerance];
        }),
      ]);
      for (const { message } of diary.events(shortly)) events.push(`At ${at(value)}: ${message}`);
      for (const text of circuitWarnings(copy, parts, diary.lasting).warnings) {
        told.set(text, [...(told.get(text) ?? []), at(value)]);
      }
    } catch (error) {
      if (!(error instanceof EngineFailure)) throw error;
      rows.push([value, ...quantities.flatMap(() => [null, null])]);
      problems.push(`At ${at(value)}: ${explain(error)}`);
    }
  }

  const warnings = [
    ...[...changing].map(
      ([name, places]) =>
        `${name} was still changing at ${
          places.length === values.length ? "all values" : some(places)
        }. Use a longer "wait", or run_lab to see how it changes.`,
    ),
    ...[...told].map(([text, places]) =>
      places.length === values.length ? text : `At ${some(places)}: ${text}`,
    ),
  ];
  const mixed = quantities.filter((_, i) => (kinds[i]?.size ?? 0) > 1).map(({ name }) => name);
  const notes = [
    ...new Reader(lab, scene).notes,
    ...(mixed.length > 0
      ? [
          `${mixed.join(", ")}: effective values where the direction changes all the time, otherwise averages.`,
        ]
      : []),
  ];
  return {
    columns: [
      titled(property.name, unit),
      ...quantities.flatMap((one) => [
        titled(one.name, one.unit),
        titled(`± ${one.name}`, one.unit),
      ]),
    ],
    shows: Object.fromEntries(
      quantities.map(({ name }, i) => [name, [...(kinds[i] ?? [])].sort().join(" or ") || "now"]),
    ),
    rows,
    ...filled("problems", problems),
    ...filled("events", limited(events)),
    ...filled("warnings", limited(warnings)),
    ...filled("notes", notes),
  };
}
