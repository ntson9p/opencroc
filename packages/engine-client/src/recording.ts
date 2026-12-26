import { simplified } from "./thin.ts";

/** Moments that are kept. */
const MOST = 100_000;

/** What graphs show: quantities at the moments that the engine calculated. */
export class Recording {
  #names: readonly string[] = [];
  /** Simulated seconds. */
  #times: number[] = [];
  #columns = new Map<string, number[]>();
  #changes = 0;

  /** Goes up with every change, so that a graph knows when to draw. */
  get changes(): number {
    return this.#changes;
  }

  get times(): readonly number[] {
    return this.#times;
  }

  /** Values in SI units. `NaN` where the quantity was not recorded yet. */
  values(name: string): readonly number[] {
    return this.#columns.get(name) ?? [];
  }

  clear(): void {
    this.#times = [];
    this.#columns = new Map(this.#names.map((name) => [name, []]));
    this.#changes += 1;
  }

  /** Quantities that are no longer wanted are forgotten. New ones begin now. */
  choose(names: readonly string[]): void {
    this.#names = [...names];
    const length = this.#times.length;
    this.#columns = new Map(
      names.map((name) => [name, this.#columns.get(name) ?? new Array(length).fill(Number.NaN)]),
    );
    if (names.length === 0) this.#times = [];
    this.#changes += 1;
  }

  /** Adds rows of time in nanoseconds and these quantities, in their order. */
  add(rows: Float64Array, names: readonly string[]): void {
    const width = names.length + 1;
    if (this.#names.length === 0 || rows.length < width) return;
    const [begin = 0] = rows;
    const last = this.#times.at(-1) ?? 0;
    // Another run has begun, or something was changed before the first one.
    if (begin / 1e9 < last || (begin === 0 && last === 0)) this.clear();
    // The list may have changed while the answer was on its way.
    const places = this.#names.map((name) => names.indexOf(name) + 1);
    const columns = this.#names.map((name) => this.#columns.get(name) ?? []);
    for (let at = 0; at + width <= rows.length; at += width) {
      // One answer can hold what was there before the change, and what is there now.
      if (rows[at] === 0 && rows[at + width] === 0) continue;
      this.#times.push((rows[at] ?? 0) / 1e9);
      for (const [i, column] of columns.entries()) {
        const place = places[i] ?? 0;
        column.push(place > 0 ? (rows[at + place] ?? Number.NaN) : Number.NaN);
      }
    }
    if (this.#times.length > MOST) this.#thin();
    this.#changes += 1;
  }

  /** Half of the points go, so that the whole course stays in sight. */
  #thin(): void {
    const kept = simplified(this.#times, [...this.#columns.values()], MOST / 2);
    const pick = (list: readonly number[]) => kept.map((index) => list[index] ?? Number.NaN);
    this.#times = pick(this.#times);
    for (const [name, column] of this.#columns) this.#columns.set(name, pick(column));
  }
}
