import type { Scene } from "./schema.ts";
import { fromShown, toShown } from "./units.ts";

/** 32 well-mixed bits from a text and two numbers. Equal on every device. */
function hash(text: string, ...numbers: number[]): number {
  let state = 0x811c9dc5;
  const mix = (value: number) => {
    state = Math.imul(state ^ value, 0x01000193);
    state ^= state >>> 15;
  };
  for (const char of text) mix(char.codePointAt(0) ?? 0);
  for (const number of numbers) {
    mix(number >>> 0);
    mix(Math.floor(number / 2 ** 32) >>> 0);
  }
  return state >>> 0;
}

/**
 * A random number with mean 0 and standard deviation 1: twelve evenly
 * distributed ones, added up. No logarithm or cosine is needed, whose last
 * digits differ between browsers.
 */
function normal(seed: number): number {
  let state = seed;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    // The "mulberry32" generator.
    state = (state + 0x6d2b79f5) | 0;
    let bits = Math.imul(state ^ (state >>> 15), 1 | state);
    bits = (bits + Math.imul(bits ^ (bits >>> 7), 61 | bits)) ^ bits;
    sum += ((bits ^ (bits >>> 14)) >>> 0) / 2 ** 32;
  }
  return sum - 6;
}

const share = (scene: Scene, name: string): number => {
  const value = scene.settings[name];
  return typeof value === "number" ? value : 0;
};

export const hasErrors = (scene: Scene): boolean =>
  share(scene, "systematicError") !== 0 || share(scene, "randomError") !== 0;

/** Shares, such as "half as bright as usual". What else has no unit is counted, or yes or no. */
const SHARES = /\.(brightness|deflection|loudness)$/;
/** What adds up over time: energy and charge. */
const TOTALS: ReadonlySet<string> = new Set(["C", "J"]);

const isState = (quantity: string, unit: string) => unit === "" && !SHARES.test(quantity);

/** Whether an average over some time says anything. Otherwise only the present value does. */
export const hasAverage = (quantity: string, unit: string): boolean =>
  !TOTALS.has(unit) && !isState(quantity, unit);

/**
 * What an instrument with errors would show. It depends only on the lab, the
 * quantity and the simulated time in nanoseconds, so everybody reads the same.
 * Temperatures are wrong by a share of what the instrument shows, in °C. States, such
 * as "closed", are never wrong.
 */
export function readingOf(
  value: number,
  scene: Scene,
  seed: number,
  quantity: string,
  time: number,
  unit: string,
): number {
  const [systematic, random] = [share(scene, "systematicError"), share(scene, "randomError")];
  if ((systematic === 0 && random === 0) || isState(quantity, unit)) return value;
  const z = random === 0 ? 0 : normal(hash(`${scene.id} ${quantity}`, seed, time));
  return fromShown(toShown(value, unit) * (1 + systematic + random * z), unit);
}
