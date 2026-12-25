import type { RunnerState } from "@lab/engine-client";
import {
  JUNCTION,
  type Part,
  type PartDefinition,
  type Registry,
  readingOf,
  type Scene,
  splitEnd,
} from "@lab/model";
import { quantitiesOf, readingAt } from "@lab/render";

/** How long numbers on the screen stay the same, in milliseconds. */
const WINDOW = 100;

/** Everything that the engine is asked for: what parts measure, and currents and voltages of wires. */
export function measurable(scene: Scene, parts: Registry): string[] {
  const corners = new Set(scene.parts.filter(({ type }) => type === JUNCTION).map(({ id }) => id));
  const ends = new Set(scene.connections.flat().filter((end) => !corners.has(splitEnd(end)[0])));
  return [
    ...quantitiesOf(scene, parts),
    ...[...ends].flatMap((end) => [`${end}Current`, `${end}Potential`]),
  ];
}

/** The effective value that belongs to a quantity, if there is one. */
export function rmsOf(definition: PartDefinition | undefined, name: string): string | undefined {
  const rms = `rms${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  return definition && Object.hasOwn(definition.quantities, rms) ? rms : undefined;
}

export interface Measurement {
  readonly value: number;
  /** The value is an effective one, because the direction changes all the time. */
  readonly alternating: boolean;
}

/**
 * Turns the answers of the engine, one per frame, into numbers that people can
 * read: averages over a tenth of a second.
 */
export class Readings {
  #names: readonly string[] = [];
  #places = new Map<string, number>();
  #sums = new Float64Array();
  /** Simulated seconds in the sums. */
  #span = 0;
  #time = 0;
  #published = 0;
  #last: Float64Array | undefined;
  /** Averages in the order of the names, and what they cover. */
  values: Float64Array = new Float64Array();
  span = 0;
  /** Simulated seconds at the end of the averages. */
  time = 0;

  get names(): readonly string[] {
    return this.#names;
  }

  /** Takes in the newest state. Returns whether there are new numbers to show. */
  take({ averaged, averages, time, running }: RunnerState, now: number): boolean {
    const seconds = time / 1e9;
    if (averaged !== this.#names) {
      this.#names = averaged;
      this.#places = new Map(averaged.map((name, index) => [name, index]));
      this.#sums = new Float64Array(averaged.length);
      this.#span = 0;
      this.#published = Number.NEGATIVE_INFINITY;
    } else if (averages.length === this.#sums.length && seconds > this.#time) {
      const passed = seconds - this.#time;
      for (let i = 0; i < averages.length; i += 1) {
        this.#sums[i] = (this.#sums[i] ?? 0) + (averages[i] ?? 0) * passed;
      }
      this.#span += passed;
    } else if (seconds < this.#time) {
      this.#sums.fill(0);
      this.#span = 0;
    }
    this.#time = seconds;
    if (running && now - this.#published < WINDOW) return false;
    this.#published = now;
    const span = this.#span;
    if (span > 0) {
      this.values = this.#sums.map((sum) => sum / span);
      this.span = span;
    } else if (averages !== this.#last) {
      // No time has passed: these are the values of this moment.
      this.values = averages;
      this.span = 0;
    }
    this.#last = averages;
    this.time = seconds;
    this.#sums = new Float64Array(this.#sums.length);
    this.#span = 0;
    return true;
  }

  place(name: string): number {
    return this.#places.get(name) ?? -1;
  }

  /** The exact value, without the errors of instruments. */
  exact(name: string): number | undefined {
    return this.values[this.place(name)];
  }

  /** What a meter shows, with the measurement errors that the scene asks for. */
  measure(
    scene: Scene,
    seed: number,
    part: Part,
    definition: PartDefinition | undefined,
    name: string,
  ): Measurement | undefined {
    const quantity = `${part.id}.${name}`;
    const index = this.place(quantity);
    if (index < 0 || index >= this.values.length) return undefined;
    const rms = rmsOf(definition, name);
    const at = { index, rms: rms === undefined ? -1 : this.place(`${part.id}.${rms}`) };
    const { value, alternating } = readingAt(at, { readings: this.values, span: this.span });
    const shown = alternating ? `${part.id}.${rms}` : quantity;
    return {
      value: readingOf(value, scene, seed, shown, Math.round(this.time * 1e9)),
      alternating,
    };
  }
}
