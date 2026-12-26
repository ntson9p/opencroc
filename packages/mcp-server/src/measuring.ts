import { EngineFailure, type Explanation } from "@lab/engine-client";
import {
  hasAverage,
  type Lab,
  type PropDefinition,
  problemWith,
  type Registry,
  type Scene,
  type Value,
} from "@lab/model";
import { withValue } from "./commands.ts";
import { Diary } from "./diary.ts";
import { type Ahead, FURTHEST, look, type Meters, roundedDown } from "./looking.ts";
import { explain, fail } from "./problem.ts";
import { type Certainty, certaintyOf, differ, type Quantity, Reader, rounder } from "./readings.ts";
import { type Simulation, seconds, type Visitor, worse } from "./simulation.ts";
import { type Average, Sum } from "./sums.ts";
import { quantity, shown, shownValue } from "./values.ts";
import { brokenBecause, circuitWarnings, comingTexts, limited, noticeText } from "./warnings.ts";
import { TooLong, type Work } from "./work.ts";

const SECOND = 1e9;
/** How often to look for events if the agent does not see the time in between. */
const LOOKS = 50;
/** A run hides something if values reach this share of the whole range beyond its samples. */
const HIDDEN = 0.05;
/** Steps for looking ahead. About half a second of calculation for `STEPS_AHEAD`. */
export const STEPS_AHEAD = 100_000;
const STEPS_FOR_MEASURING = 400_000;

const isElectric = (unit: string) => unit === "V" || unit === "A";

/** What a call is about. */
export interface Job {
  readonly lab: Lab;
  readonly scene: Scene;
  readonly parts: Registry;
  readonly simulation: Simulation;
  readonly work: Work;
}

/** Leaves out empty lists, so that replies stay small. */
export const filled = <Item>(name: string, items: readonly Item[]) =>
  items.length > 0 ? { [name]: items } : {};

/** For supplies without a common period. */
const UNEVEN =
  "The supplies have frequencies that do not fit together, so averages and effective values depend on the moment. For better ones, use run_lab over a longer time.";
/** The same for pictures, which wait less long than `measure`. */
export const UNEVEN_HERE =
  "The supplies have frequencies that only fit together after a long time. The averages and effective values here do not wait for that, so they depend on the moment. For better ones, use measure.";

/** What is not known about the future, if anything. */
export function limitsOf({ reach, breaking }: Ahead): string[] {
  if (breaking || reach > FURTHEST * (1 - 1e-6)) return [];
  const later = "What breaks or changes after that is not known.";
  return [
    reach > 0
      ? `This looks only ${shown(roundedDown(reach, 2), "s")} ahead, because so much happens in this circuit that more would take too long. ${later}`
      : `So much happens in this circuit that looking ahead would take too long. ${later}`,
  ];
}

// ---- run_lab ----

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
  const diary = await Diary.begin(simulation, work);
  const first = simulation.record(names).slice(0, names.length);
  const sums = quantities.map((_, i) => new Sum(first[i] ?? Number.NaN));
  const explanations: Explanation[] = names.map((name) => simulation.explain(name));

  const times = [start];
  const values = quantities.map((one, i) => [reader.read(one, first[i] ?? Number.NaN, start)]);
  let last = start;
  const visitor: Visitor = {
    see: (time, row) => {
      for (const [i, sum] of sums.entries()) sum.see(row[i] ?? Number.NaN);
      last = time;
    },
    add: (nanos, means, squares) => {
      for (const [i, sum] of sums.entries()) {
        sum.add(nanos, means[i] ?? Number.NaN, squares[i] ?? Number.NaN);
      }
    },
  };
  const goTo = async (goal: number) => {
    if (goal > simulation.time) {
      await simulation.advance(goal - simulation.time, names.length, work, visitor);
    }
  };

  // Averages of something that alternates only make sense for whole periods.
  const { rhythm } = simulation;
  let averages: readonly Average[] | undefined;
  /** Whole periods that the averages cover. */
  let covered = 0;
  /** Where periods end until `goal`. Not all of them: a run that is stopped keeps at least half. */
  const cutsUntil = (goal: number) => {
    const cuts = new Map<number, number>();
    const all = rhythm ? Math.floor((goal - start) / rhythm.period + 1e-9) : 0;
    for (let count = covered; rhythm && count < all; ) {
      count = Math.min(Math.max(2 * count, 1), all);
      cuts.set(start + Math.round(count * rhythm.period), count);
    }
    return cuts;
  };

  let stopped: { time: number; reason: string } | undefined;
  try {
    for (let i = 1; i < samples; i += 1) {
      const goal = start + Math.round((nanos * i) / (samples - 1));
      const cuts = cutsUntil(goal);
      const moments = new Set(diary.moments(goal));
      for (const stop of [...new Set([...cuts.keys(), ...moments])].sort((a, b) => a - b)) {
        await goTo(stop);
        const count = cuts.get(stop);
        if (count !== undefined) {
          averages = sums.map(({ average }) => average);
          covered = count;
        }
        if (moments.has(stop)) diary.look();
      }
      times.push(goal);
      for (const [k, one] of quantities.entries()) {
        values[k]?.push(reader.read(one, sums[k]?.last ?? Number.NaN, goal));
      }
      explainAgain();
    }
  } catch (error) {
    if (!(error instanceof EngineFailure || error instanceof TooLong)) throw error;
    // After a crash, the clock is at 0 again.
    stopped = { time: seconds(simulation.time), reason: explain(error) };
    if (simulation.time > 0) explainAgain();
  }

  function explainAgain(): void {
    for (const [k, name] of names.entries()) {
      const now = simulation.explain(name);
      explanations[k] = worse(explanations[k] ?? now, now);
    }
  }

  const hidden: string[] = [];
  const results = quantities.map((one, k): [string, RunResult] => {
    const sum = sums[k] ?? new Sum(Number.NaN);
    const explanation = explanations[k] as Explanation;
    const round = rounder(one, explanation);
    const read = (value: number) => reader.read(one, value, last);
    // Both directions cancel each other, but not to the last digit.
    const balance = rounder(one, { tolerance: 10 * (explanation.tolerance ?? 0) });
    const shownValues = values[k] ?? [];
    const min = Math.min(read(sum.min), ...shownValues);
    const max = Math.max(read(sum.max), ...shownValues);
    const beyond = Math.max(Math.min(...shownValues) - min, max - Math.max(...shownValues));
    if (beyond > HIDDEN * (max - min) && beyond > (explanation.tolerance ?? 0)) {
      hidden.push(one.name);
    }
    const { mean, strength, alternates } = averages?.[k] ?? sum.average;
    return [
      one.name,
      {
        unit: one.unit,
        values: shownValues.map(round),
        min: round(min),
        max: round(max),
        average: (alternates ? balance : round)(read(mean)),
        final: round(stopped ? read(sum.last) : (shownValues.at(-1) ?? Number.NaN)),
        ...(averages && alternates && isElectric(one.unit)
          ? { effective: round(read(strength)) }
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
    ...(rhythm
      ? [
          averages
            ? `"average" and "effective" cover the first ${shown(seconds(covered * rhythm.period), "s")}: whole periods of the alternating supply.`
            : `This run is shorter than one period of the alternating supply (${shown(seconds(rhythm.period), "s")}), so "average" says little.`,
        ]
      : []),
    ...(rhythm?.fits === false ? [UNEVEN] : []),
  ];
  return {
    from: seconds(start),
    to: seconds(last),
    time: { unit: "s", values: times.map(seconds) },
    quantities: Object.fromEntries(results),
    ...(stopped ? { stopped } : {}),
    ...filled("events", diary.events(scene, parts)),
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
  { present, averages }: Meters,
  { name, unit }: Quantity,
  index: number,
  /** Whether the direction changes at some other time, so that the kind stays the same. */
  alternates = false,
): Reading {
  const average = averages?.[index];
  if (!average || !hasAverage(name, unit)) {
    return { value: present[index] ?? Number.NaN, shows: "now" };
  }
  return isElectric(unit) && (alternates || average.alternates)
    ? { value: average.strength, shows: "effective" }
    : { value: average.mean, shows: "average" };
}

interface Measured extends Reading {
  readonly now: number;
  readonly explanation: Explanation;
  /** What it will be later, if that is something else. */
  readonly next: readonly { readonly after: number; readonly value: number }[];
  /** Least and greatest value, if it goes up and down. */
  readonly range?: readonly [number, number];
}

/** What instruments show, and how that will change. */
export function judge(ahead: Ahead, quantities: readonly Quantity[]): Measured[] {
  const { present, later, explanations, swings } = ahead;
  return quantities.map((one, i): Measured => {
    const alternates = [ahead, ...later].some(({ averages }) => averages?.[i]?.alternates);
    const reading = shownBy(ahead, one, i, alternates);
    const explanation = explanations[i] as Explanation;
    const { tolerance } = explanation;
    const measured = { ...reading, now: present[i] ?? Number.NaN, explanation };
    const swing = swings[i];
    if (
      reading.shows === "now" &&
      swing?.repeats &&
      differ(swing.low, swing.high, one, tolerance)
    ) {
      return { ...measured, next: [], range: [swing.low, swing.high] };
    }
    const next: { after: number; value: number }[] = [];
    for (const moment of later) {
      const { value } = shownBy(moment, one, i, alternates);
      const before = next.at(-1)?.value ?? reading.value;
      if (differ(before, value, one, tolerance)) next.push({ after: moment.after, value });
    }
    return { ...measured, next };
  });
}

/** Moves the clock on and writes down what happens. */
async function wait({ simulation, work }: Job, nanos: number, diary: Diary): Promise<void> {
  const start = simulation.time;
  if (nanos === 0) return;
  simulation.read([]);
  for (let i = 1; i <= LOOKS; i += 1) {
    const goal = start + Math.round((nanos * i) / LOOKS);
    for (const stop of diary.moments(goal)) {
      if (stop > simulation.time) await simulation.advance(stop - simulation.time, 0, work);
      diary.look();
    }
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
  const diary = await Diary.begin(simulation, work);
  try {
    await wait(job, Math.round(input.wait * SECOND), diary);
  } catch (error) {
    if (!(error instanceof TooLong)) throw error;
    const time = shown(seconds(simulation.time), "s");
    fail(`${error.message} The clock stands at ${time} now. Measure again to go on from there.`);
  }
  const names = quantities.map(({ name }) => name);
  const ahead = await look(simulation, names, work, { steps: STEPS_FOR_MEASURING });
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

  const events = diary.events(scene, parts);
  const { breaking } = ahead;
  const changing = quantities.flatMap((quantity, i) => {
    const { name, unit } = quantity;
    const { next, range, explanation } = measured[i] as Measured;
    const round = rounder(quantity, explanation);
    const show = (value: number) => shown(round(reader.read(quantity, value, nanos)), unit);
    if (range) return `${name} goes up and down between ${show(range[0])} and ${show(range[1])}.`;
    const [one, other] = next;
    if (!one) return [];
    const further = other ? `, and ${shown(other.after, "s")} later ${show(other.value)}` : "";
    return `${name} is still changing: ${shown(one.after, "s")} later it will be ${show(one.value)}${further}.`;
  });
  const warnings = [
    ...comingTexts(ahead, diary.lasting, scene, parts),
    // Everything changes then, which is nothing to wait for.
    ...(changing.length > 0 && !breaking
      ? [`${changing.join(" ")} Use "wait" to measure later, or run_lab to see how values change.`]
      : []),
    ...(ahead.uneven ? [UNEVEN] : []),
    ...circuitWarnings(scene, parts, diary.lasting).warnings,
  ];
  const notes = [...reader.notes, ...limitsOf(ahead)];
  return {
    time: seconds(nanos),
    quantities: Object.fromEntries(results),
    ...filled("events", events),
    ...filled("warnings", limited(warnings)),
    ...filled("notes", notes),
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
  /** Warnings and notes, and where they are true. */
  const told = new Map<string, string[]>();
  const limits = new Map<string, string[]>();
  const placed = (texts: ReadonlyMap<string, readonly string[]>) =>
    [...texts].map(([text, places]) =>
      places.length === values.length ? text : `At ${some(places)}: ${text}`,
    );
  for (const value of values) {
    const changed = withValue(lab, scene, property.part, property.prop, value);
    const copy = changed.scenes.find(({ id }) => id === scene.id) ?? scene;
    const own = { ...job, lab: changed, scene: copy };
    try {
      simulation.restart();
      await simulation.use(changed, copy);
      const diary = await Diary.begin(simulation, work);
      await wait(own, Math.round(input.wait * SECOND), diary);
      const ahead = await look(simulation, names, work, { steps: STEPS_AHEAD });
      const { breaking } = ahead;
      const measured = judge(ahead, quantities);
      const reader = new Reader(changed, copy);
      const nanos = simulation.time;
      rows.push([
        value,
        ...quantities.flatMap((one, i) => {
          const { value: exact, shows, explanation, next, range } = measured[i] as Measured;
          kinds[i]?.add(shows);
          if ((next.length > 0 || range) && !breaking) {
            changing.set(one.name, [...(changing.get(one.name) ?? []), shownValue(value, unit)]);
          }
          const round = rounder(one, explanation);
          return [round(reader.read(one, exact, nanos)), certaintyOf(explanation).tolerance];
        }),
      ]);
      for (const { message } of diary.events(copy, parts, shortly)) {
        events.push(`At ${at(value)}: ${message}`);
      }
      for (const text of [
        ...comingTexts(ahead, diary.lasting, copy, parts),
        ...(ahead.uneven ? [UNEVEN] : []),
        ...circuitWarnings(copy, parts, diary.lasting).warnings,
      ]) {
        told.set(text, [...(told.get(text) ?? []), at(value)]);
      }
      for (const text of limitsOf(ahead)) {
        limits.set(text, [...(limits.get(text) ?? []), at(value)]);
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
    ...placed(told),
  ];
  const mixed = quantities.filter((_, i) => (kinds[i]?.size ?? 0) > 1).map(({ name }) => name);
  const notes = [
    ...new Reader(lab, scene).notes,
    ...(mixed.length > 0
      ? [
          `${mixed.join(", ")}: effective values where the direction changes all the time, otherwise averages.`,
        ]
      : []),
    ...placed(limits),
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
