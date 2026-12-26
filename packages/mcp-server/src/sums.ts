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

/** Follows one quantity. The engine adds up the values, because it knows how they bend. */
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

  /** The value after one more step of the engine. */
  see(value: number): void {
    this.last = value;
    if (value < this.min) this.min = value;
    if (value > this.max) this.max = value;
  }

  /** What the engine has found for so many nanoseconds more. */
  add(nanos: number, mean: number, square: number): void {
    this.#nanos += nanos;
    this.#area += nanos * mean;
    this.#squares += nanos * square;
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
/** Something dies out if no way in the second half reaches this share of the longest one. */
const LASTS = 0.7;

/** Notices whether a value goes up and down again and again. */
export class Swing {
  low: number;
  high: number;
  /** Where it began, and all places where it has changed its direction. */
  readonly #turns: number[];
  #last: number;
  #rises: boolean | undefined;

  constructor(first: number) {
    this.low = first;
    this.high = first;
    this.#turns = [first];
    this.#last = first;
  }

  add(value: number): void {
    if (value < this.low) this.low = value;
    if (value > this.high) this.high = value;
    if (value === this.#last) return;
    const rises = value > this.#last;
    if (this.#rises === !rises) this.#turns.push(this.#last);
    this.#rises = rises;
    this.#last = value;
  }

  /** How far it went each time, without ripples and without the last, unfinished way. */
  get #ways(): number[] {
    const least = TURN * (this.high - this.low);
    const ways: number[] = [];
    let begin = this.#turns[0] ?? 0;
    let end = begin;
    for (const value of [...this.#turns, this.#last]) {
      const isFar = Math.abs(value - end) > least;
      if (begin === end) {
        if (isFar) end = value;
      } else if (value > end === end > begin) {
        end = value;
      } else if (isFar) {
        ways.push(Math.abs(end - begin));
        [begin, end] = [end, value];
      }
    }
    return ways;
  }

  get repeats(): boolean {
    const ways = this.#ways;
    const longest = (some: readonly number[]) => some.reduce((most, way) => Math.max(most, way), 0);
    return (
      ways.length >= 2 && longest(ways.slice(Math.ceil(ways.length / 2))) >= LASTS * longest(ways)
    );
  }
}
