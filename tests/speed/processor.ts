import { cpus } from "node:os";

/** PassMark's rating of one core of the reference laptop, a Celeron N4020 (spec 02). */
const REFERENCE = 1122;
/** The same for test computers in data centres. */
const RATINGS: [RegExp, number][] = [
  [/EPYC 7763/, 2369],
  [/EPYC 9V74/, 2881],
  [/EPYC 9V45/, 3538],
  [/Xeon.* 8370C/, 2404],
  [/Xeon.* 8573C/, 2478],
  [/Xeon.* 697\dP/, 3398],
];
/** Assumed for processors that are not in the list. */
const USUAL = 2478;

/** The processor of this computer. */
export const processor = cpus()[0]?.model ?? "";
/** Its rating, if it is in the list. */
export const known = RATINGS.find(([name]) => name.test(processor));
/** How many times slower the reference laptop is, as an estimate. */
export const slowdown = Number(process.env.LAPTOP_SLOWDOWN ?? (known?.[1] ?? USUAL) / REFERENCE);
