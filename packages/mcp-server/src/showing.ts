import { EngineFailure } from "@lab/engine-client";
import { LabError, type Registry, type Scene, splitEnd } from "@lab/model";
import type { Recorded, Shown, Sum } from "./drawing.ts";
import { look } from "./looking.ts";
import { type Job, STEPS_AHEAD, shownBy } from "./measuring.ts";
import { type Quantity, Reader } from "./readings.ts";
import { READING } from "./simulation.ts";

/** Pictures and their descriptions show what the app shows. It does not wait for slow supplies. */
export const APP = { longest: 1.5 * READING, steps: STEPS_AHEAD } as const;

/** Runs the action. A scene that cannot be calculated is still worth a picture. */
async function orElse<Result>(action: () => Promise<Result>, instead: Result): Promise<Result> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof EngineFailure || error instanceof LabError) return instead;
    throw error;
  }
}

/** Names of wiring, such as "b1.plus:potential", are not in the list of a part. */
export function unitIn(name: string, scene: Scene, parts: Registry): string {
  const [id, key] = splitEnd(name);
  const type = scene.parts.find((part) => part.id === id)?.type;
  const own = type === undefined ? undefined : parts.find(type)?.quantities[key];
  return own?.unit ?? (/potential$/i.test(key) ? "V" : "A");
}

/** Everything that a picture shows at this moment. Without a job, nothing can be measured. */
export function shownFor(
  job: Job | undefined,
  names: readonly string[],
  sums: readonly Sum[] = [],
): Promise<Shown> {
  const count = names.length + sums.length;
  const nothing = {
    values: new Float64Array(count),
    readings: new Float64Array(count),
    alternating: new Uint8Array(count),
    trends: new Uint8Array(count),
  };
  if (!job) return Promise.resolve(nothing);
  const { lab, scene, simulation, work } = job;
  const action = async (): Promise<Shown> => {
    await simulation.use(lab, scene);
    const ahead = await look(simulation, names, work, { longest: APP.longest });
    const reader = new Reader(lab, scene);
    const values = new Float64Array(count);
    const readings = new Float64Array(count);
    const alternating = new Uint8Array(count);
    for (const [i, name] of names.entries()) {
      const quantity: Quantity = { name, unit: unitIn(name, scene, job.parts) };
      const { value, shows } = shownBy(ahead, quantity, i);
      const isAlternating = shows === "effective";
      values[i] = isAlternating ? 0 : value;
      readings[i] = reader.read(quantity, value, simulation.time);
      alternating[i] = isAlternating ? 1 : 0;
    }
    for (const [k, terms] of sums.entries()) {
      const i = names.length + k;
      const isAlternating = terms.some(([index]) => alternating[index] === 1);
      const sum = terms.reduce((so, [index, by]) => so + by * (values[index] ?? 0), 0);
      values[i] = isAlternating ? 0 : sum;
      readings[i] = values[i] ?? 0;
      alternating[i] = isAlternating ? 1 : 0;
    }
    const trends = new Uint8Array(count);
    for (const [i, { grade }] of ahead.explanations.entries()) {
      trends[i] = grade === "trendOnly" ? 1 : 0;
    }
    return { values, readings, alternating, trends };
  };
  return orElse(action, nothing);
}

/** What an oscilloscope sees from this moment on. The clock does not move. */
export function recordFor(job: Job | undefined, names: readonly string[]): Promise<Recorded> {
  const nothing = { times: [], channels: names.map(() => []) };
  if (!job) return Promise.resolve(nothing);
  const { lab, scene, simulation, work } = job;
  const action = async (): Promise<Recorded> => {
    await simulation.use(lab, scene);
    const times: number[] = [];
    const channels = names.map((): number[] => []);
    await simulation.watch(names, work, (nanos, values) => {
      times.push(nanos / 1e9);
      for (const [i, channel] of channels.entries()) channel.push(values[i] ?? Number.NaN);
    });
    return { times, channels };
  };
  return orElse(action, nothing);
}
