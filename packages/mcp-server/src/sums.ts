/** Smaller values change their sign by rounding, in volts or amperes. */
const LEAST = 1e-9;
/** The direction really changes if both sides reach this part of the largest value. */
const BOTH_SIDES = 0.01;

/** What a value was like during some time. */
export interface Average {
  readonly mean: number;
  /** The effective value: the root of the mean square. */
  readonly strength: number;
  /** Whether the direction has changed. */
  readonly alternates: boolean;
}

/** Follows one quantity, step by step of the engine. */
export class Sum {
  min: number;
  max: number;
  last: number;
  #nanos = 0;
  #area = 0;
  #squares = 0;

  constructor(first: number) {
    this.min = first;
    this.max = first;
    this.last = first;
  }

  /** `nanos` is the time since the last value. */
  add(value: number, nanos: number): void {
    // The trapezium rule is nearly exact for whole periods, see `crates/wasm/src/meter.rs`.
    this.#area += (nanos * (this.last + value)) / 2;
    this.#squares += (nanos * (this.last ** 2 + value ** 2)) / 2;
    this.#nanos += nanos;
    this.last = value;
    if (value < this.min) this.min = value;
    if (value > this.max) this.max = value;
  }

  get average(): Average {
    const { min, max, last } = this;
    if (this.#nanos === 0) return { mean: last, strength: Math.abs(last), alternates: false };
    const largest = Math.max(max, -min);
    return {
      mean: this.#area / this.#nanos,
      strength: Math.sqrt(this.#squares / this.#nanos),
      alternates: largest > LEAST && Math.min(max, -min) > BOTH_SIDES * largest,
    };
  }
}

/** Going back by this share of the whole range is a change of direction, not a ripple. */
const TURN = 0.3;

/** Notices whether a value goes up and down again and again. */
export class Swing {
  low: number;
  high: number;
  #turns = 0;
  #rises: boolean | undefined;
  /** The furthest value in this direction. */
  #mark: number;

  constructor(first: number) {
    this.low = first;
    this.high = first;
    this.#mark = first;
  }

  add(value: number): void {
    if (value < this.low) this.low = value;
    if (value > this.high) this.high = value;
    const way = value - this.#mark;
    if (way === 0) return;
    this.#rises ??= way > 0;
    if (way > 0 === this.#rises) {
      this.#mark = value;
    } else if (Math.abs(way) > TURN * (this.high - this.low)) {
      this.#turns += 1;
      this.#rises = !this.#rises;
      this.#mark = value;
    }
  }

  get repeats(): boolean {
    return this.#turns >= 2;
  }
}
