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

  /** Adds rows of time in nanoseconds and the chosen quantities, in their order. */
  add(rows: Float64Array): void {
    const width = this.#names.length + 1;
    if (width === 1 || rows.length === 0) return;
    const columns = this.#names.map((name) => this.#columns.get(name) ?? []);
    for (let at = 0; at + width <= rows.length; at += width) {
      this.#times.push((rows[at] ?? 0) / 1e9);
      for (const [i, column] of columns.entries()) column.push(rows[at + i + 1] ?? Number.NaN);
    }
    if (this.#times.length > MOST) this.#thin();
    this.#changes += 1;
  }

  /** Every second moment of the older half goes. */
  #thin(): void {
    const half = this.#times.length / 2;
    const kept = (_: number, index: number) => index >= half || index % 2 === 0;
    this.#times = this.#times.filter(kept);
    for (const [name, column] of this.#columns) this.#columns.set(name, column.filter(kept));
  }
}
