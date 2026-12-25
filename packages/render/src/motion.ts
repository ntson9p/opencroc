import type { Drawing, DrawnWire } from "./scene.ts";

/** Distance between moving dots on a wire, in millimetres. */
export const DOT_GAP = 10;
/** The largest current moves the dots at most this fast, in millimetres per second. */
const FASTEST = 62.5;
/** If the largest current moves the dots slower than this, their charge is chosen anew after an edit. */
const SLOWEST = 1;
/** Smaller currents are within the error of the calculation, in amperes. */
const NO_CURRENT = 1e-9;
/** Things that turn never turn faster than this on the screen, in radians per second. */
const FASTEST_TURN = 3 * Math.PI;

export const currentIn = ({ flow }: DrawnWire, values: Float64Array): number =>
  flow.reduce((sum, { index, factor }) => sum + (values[index] ?? 0) * factor, 0);

/** The smallest of 1, 2, 5 × 10ⁿ that is not below `value`. */
export function roundUp(value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) return 0;
  const power = Math.floor(Math.log10(value) + 1e-9);
  // Numbers such as 1e-3 are exact as text, but not as a product.
  const step = [1, 2, 5, 10].find((one) => one * 10 ** power >= value * (1 - 1e-9)) ?? 10;
  return Number(`${step}e${power}`);
}

/** Everything that moves on the screen and is not a measured value. */
export class Motion {
  /** The charge for which one dot stands, in coulombs. 0 until a current flows. */
  charge = 0;
  /** The largest potential since the start, for the colours of wires. */
  highest = 0;
  /** The largest current since the charge was chosen. */
  largest = 0;
  #edited = false;
  readonly #phases = new Map<string, number>();
  readonly #angles = new Map<string, number>();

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
  }

  /** The charge per dot is chosen anew, because the scene or the speed has changed. */
  rescale(): void {
    this.charge = 0;
    this.largest = 0;
    this.#edited = false;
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
    for (const index of drawing.potentials) {
      this.highest = Math.max(this.highest, Math.abs(values[index] ?? 0));
    }
    const currents = drawing.wires.map((wire) => currentIn(wire, values));
    const most = currents.reduce((so, one) => Math.max(so, Math.abs(one)), 0);
    if (!(simulated > 0) || !(real > 0)) {
      this.largest = Math.max(this.largest, most);
      return;
    }
    if (this.#edited && most > NO_CURRENT) {
      this.#edited = false;
      if ((most * (simulated / real) * DOT_GAP) / this.charge < SLOWEST) this.rescale();
    }
    this.largest = Math.max(this.largest, most > NO_CURRENT ? most : 0);

    const least = roundUp((this.largest * (simulated / real) * DOT_GAP) / FASTEST);
    this.charge = Math.max(this.charge, least);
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
        // Slow turning is shown as it is. Faster turning would only flicker.
        const turned = FASTEST_TURN * real * Math.tanh((speed * simulated) / (FASTEST_TURN * real));
        this.#angles.set(part.id, (this.angle(part.id) + turned) % (2 * Math.PI));
        break;
      }
    }
  }
}
