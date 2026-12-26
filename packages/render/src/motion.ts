import type { Drawing, DrawnWire } from "./scene.ts";

/** Distance between moving dots on a wire, in millimetres. */
export const DOT_GAP = 10;
/** The largest current moves the dots at most this fast, in millimetres per second. */
const FASTEST = 62.5;
/** If the largest current moves the dots slower than this, their charge is chosen anew after an edit. */
const SLOWEST = 1;
/**
 * So long after the start, in seconds, the largest current is taken anew from the
 * second half of this time. Otherwise the inrush current of a cold lamp would make
 * the dots slow for ever.
 */
const SETTLED = 0.5;
/** Smaller currents are within the error of the calculation, in amperes. */
const NO_CURRENT = 1e-9;
/** The fastest thing of its kind turns like this on the screen, in radians per second. */
const FASTEST_TURN = 3 * Math.PI;

export const currentIn = ({ flow }: DrawnWire, values: Float64Array): number =>
  flow ? (values[flow.index] ?? 0) * flow.factor : 0;

/** The smallest of 1, 2, 5 × 10ⁿ that is not below `value`. */
export function roundUp(value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) return 0;
  const power = Math.floor(Math.log10(value) + 1e-9);
  // Numbers such as 1e-3 are exact as text, but not as a product.
  const step = [1, 2, 5, 10].find((one) => one * 10 ** power >= value * (1 - 1e-9)) ?? 10;
  return Number(`${step}e${power}`);
}

/** The charge per dot for which this current moves the dots as fast as they may be. */
const chargeFor = (current: number, speed: number): number =>
  roundUp((current * speed * DOT_GAP) / FASTEST);

/** Everything that moves on the screen and is not a measured value. */
export class Motion {
  /** The charge for which one dot stands, in coulombs. 0 until a current flows. */
  charge = 0;
  /** The largest potential since the start, for the colours of wires. */
  highest = 0;
  /** The largest current since the charge was chosen. */
  largest = 0;
  #edited = false;
  /** Seconds for the user since the charge was chosen, and the largest current lately. */
  #since = 0;
  #lately = 0;
  readonly #phases = new Map<string, number>();
  readonly #angles = new Map<string, number>();
  /** By type of part, the fastest turning since the start, in radians per simulated second. */
  readonly #fastest = new Map<string, number>();

  /** How far the dots of a wire have moved, as a part of the distance between them. */
  phase({ from, to }: DrawnWire): number {
    return this.#phases.get(`${from} ${to}`) ?? 0;
  }

  /** In radians. */
  angle(part: string): number {
    return this.#angles.get(part) ?? 0;
  }

  /** After a reset, everything begins anew. */
  reset(): void {
    this.rescale();
    this.highest = 0;
    this.#phases.clear();
    this.#angles.clear();
    this.#fastest.clear();
  }

  /**
   * The charge per dot is chosen anew, because something has changed. If it is only
   * the speed, in simulated seconds per second, the largest current is still known.
   */
  rescale(speed?: number): void {
    this.charge = speed === undefined ? 0 : chargeFor(this.largest, speed);
    if (speed !== undefined) return;
    this.largest = 0;
    this.#edited = false;
    this.#since = 0;
    this.#lately = 0;
  }

  /**
   * The circuit was changed. Usually the dots keep their charge, so that people
   * can compare. But after a short circuit was removed, they would stand still.
   */
  edited(): void {
    this.#edited = true;
  }

  /**
   * Time has passed: `simulated` seconds in the lab and `real` seconds for the
   * user. The values are averages over this time.
   */
  step(drawing: Drawing, values: Float64Array, simulated: number, real: number): void {
    for (const { index } of drawing.nets) {
      this.highest = Math.max(this.highest, Math.abs(values[index] ?? 0));
    }
    const currents = drawing.wires.map((wire) => currentIn(wire, values));
    const most = currents.reduce((so, one) => Math.max(so, Math.abs(one)), 0);
    if (!(simulated > 0) || !(real > 0)) return;
    if (this.#edited && most > NO_CURRENT) {
      this.#edited = false;
      if ((most * (simulated / real) * DOT_GAP) / this.charge < SLOWEST) this.rescale();
    }
    this.largest = Math.max(this.largest, most > NO_CURRENT ? most : 0);
    if (this.#since < SETTLED) {
      this.#since += real;
      if (this.#since > SETTLED / 2) this.#lately = Math.max(this.#lately, most);
      if (this.#since >= SETTLED && this.#lately > NO_CURRENT) {
        this.largest = this.#lately;
        this.charge = 0;
      }
    }
    this.charge = Math.max(this.charge, chargeFor(this.largest, simulated / real));
    if (this.charge > 0) {
      for (const [index, wire] of drawing.wires.entries()) {
        const moved = this.phase(wire) + ((currents[index] ?? 0) * simulated) / this.charge;
        this.#phases.set(`${wire.from} ${wire.to}`, moved - Math.floor(moved));
      }
    }
    for (const part of drawing.parts) {
      for (const { effects } of part.layers) {
        const spin = effects.find(({ effect }) => effect.kind === "spin");
        if (spin?.effect.kind !== "spin") continue;
        const { index, fixed } = spin.source;
        const speed = (index < 0 ? fixed : (values[index] ?? 0)) * spin.effect.scale;
        const fastest = Math.max(this.#fastest.get(part.type) ?? 0, Math.abs(speed));
        this.#fastest.set(part.type, fastest);
        // Slow turning is shown as it is. Faster turning would only flicker, so it is slowed
        // down in proportion. People can still compare speeds.
        const slower = Math.min(1, (FASTEST_TURN * real) / (fastest * simulated));
        const turned = speed === 0 ? 0 : speed * simulated * slower;
        this.#angles.set(part.id, (this.angle(part.id) + turned) % (2 * Math.PI));
        break;
      }
    }
  }
}
