import { metersOf, type RunnerState, type Selection } from "@lab/engine-client";
import { hasAverage, hasErrors, type Registry, readingOf, type Scene } from "@lab/model";
import { quantitiesOf, wiringOf } from "@lab/render";
import { unitOf } from "./units.ts";

/** How long numbers on the screen stay the same, in milliseconds. */
const WINDOW = 100;

/** Everything that instruments can show: what parts measure, and currents and voltages of wires. */
export interface Measurable {
  /** All of it: first what the engine knows, then sums, which are currents in shared wires. */
  readonly names: readonly string[];
  readonly averages: readonly string[];
  readonly combined: NonNullable<Selection["combined"]>;
  /** In the same order. */
  readonly units: readonly string[];
}

export function measurable(scene: Scene, parts: Registry): Measurable {
  const { quantities, sums } = wiringOf(scene);
  const measured = quantitiesOf(scene, parts);
  const averages = [...measured, ...quantities];
  const places = new Map(averages.map((name, index) => [name, index]));
  return {
    names: [...averages, ...sums.keys()],
    averages,
    combined: [...sums.values()].map((terms) =>
      terms.map(({ quantity, factor }) => [places.get(quantity) ?? 0, factor] as const),
    ),
    units: [
      ...measured.map((name) => unitOf(scene, parts, name)),
      ...quantities.map((name) => (name.endsWith(":potential") ? "V" : "A")),
      ...[...sums].map(() => "A"),
    ],
  };
}

export interface Measurement {
  readonly value: number;
  /** The value is an effective one, because the direction changes all the time. */
  readonly alternating: boolean;
}

/**
 * Turns the answers of the engine, one per frame, into numbers that people can
 * read. They change ten times per second while the lab is running. While it is
 * paused, they are those of this moment, unless they repeat all the time.
 */
export class Readings {
  #names: readonly string[] = [];
  #places = new Map<string, number>();
  #plan: { readonly scene: Scene; readonly measurable: Measurable } | undefined;
  readonly #units = new WeakMap<readonly string[], readonly string[]>();
  #published = Number.NEGATIVE_INFINITY;
  #answered = 0;
  /** In the order of the names. */
  values: Float64Array = new Float64Array();
  /** 1 for effective values. */
  alternating: Uint8Array = new Uint8Array();
  /** Simulated seconds that people see with the values. */
  time = 0;
  /**
   * When the values were really measured. After a change, meters need a while. Until then,
   * the old values stay, or those of the moment if the lab is paused.
   */
  measured = 0;

  /** The names of the present values. */
  get names(): readonly string[] {
    return this.#names;
  }

  /** What to ask the engine for. The same object as before if nothing has changed. */
  plan(scene: Scene, parts: Registry): Measurable {
    const old = this.#plan;
    if (old?.scene === scene) return old.measurable;
    const next = measurable(scene, parts);
    const same = old && JSON.stringify(old.measurable) === JSON.stringify(next);
    this.#plan = { scene, measurable: same ? old.measurable : next };
    this.#units.set(this.#plan.measurable.names, this.#plan.measurable.units);
    return this.#plan.measurable;
  }

  /** Takes in the newest state. Returns whether there are new numbers to show. */
  take(state: RunnerState, now: number): boolean {
    const { averaged, averages, time, running } = state;
    const seconds = time / 1e9;
    const isNew = averaged !== this.#names;
    const again = seconds < this.#answered;
    this.#answered = seconds;
    if (running && !isNew && !again && now - this.#published < WINDOW) return false;
    this.#published = now;
    this.time = seconds;

    const before = { places: this.#places, values: this.values, alternating: this.alternating };
    if (isNew) {
      this.#names = averaged;
      this.#places = new Map(averaged.map((name, index) => [name, index]));
    }
    const meters = state.meters && metersOf(state.meters, averages.length);
    if (meters && meters.means.length > 0 && (running || meters.rhythm)) {
      this.measured = seconds;
      // An effective value of power, for example, would mean nothing.
      const units = this.#units.get(averaged) ?? [];
      const effective = meters.effective.map((value, i) =>
        units[i] === "V" || units[i] === "A" ? value : Number.NaN,
      );
      this.alternating = Uint8Array.from(effective, (value) => (Number.isNaN(value) ? 0 : 1));
      this.values = meters.means.map((mean, i) => {
        if (this.alternating[i]) return effective[i] ?? 0;
        // Nobody wants to read that a counter shows 4.6.
        return hasAverage(averaged[i] ?? "", units[i] ?? "") ? mean : (meters.present[i] ?? mean);
      });
    } else if (!running || again) {
      // Where everything repeats, one moment says nothing about the whole.
      if (!meters?.rhythm) this.measured = seconds;
      this.values = meters?.present ?? averages;
      this.alternating = new Uint8Array(this.values.length);
    } else if (isNew) {
      // Right after an edit, there is no new reading yet. The old one stays that long.
      const places = averaged.map((name) => before.places.get(name) ?? -1);
      this.values = averages.map((value, i) => before.values[places[i] ?? -1] ?? value);
      this.alternating = Uint8Array.from(places, (place) => before.alternating[place] ?? 0);
    }
    return true;
  }

  /** What an instrument without errors shows. */
  exact(name: string): number | undefined {
    return this.values[this.#places.get(name) ?? -1];
  }

  /** All values as `measure` gives them. */
  all(scene: Scene, seed: number): Float64Array {
    if (!hasErrors(scene)) return this.values;
    return this.values.map((value, index) => this.#read(value, scene, seed, index));
  }

  #read(value: number, scene: Scene, seed: number, index: number): number {
    const [name = "", unit = ""] = [this.#names[index], this.#units.get(this.#names)?.[index]];
    return readingOf(value, scene, seed, name, Math.round(this.time * 1e9), unit);
  }

  /** What a meter shows, with the measurement errors that the scene asks for. */
  measure(scene: Scene, seed: number, name: string): Measurement | undefined {
    const index = this.#places.get(name) ?? -1;
    const value = this.values[index];
    if (value === undefined) return undefined;
    return {
      value: this.#read(value, scene, seed, index),
      alternating: this.alternating[index] === 1,
    };
  }
}
