import { cpus } from "node:os";

/** PassMark's rating of one core of the reference laptop, a Celeron N4020 (spec 02). */
const REFERENCE = 1122;
/** PassMark's ratings of one core of test computers in data centres. */
const RATINGS: readonly (readonly [name: RegExp, rating: number])[] = [
  [/EPYC 7763/, 2369],
  [/EPYC 9V74/, 2881],
  [/EPYC 9V45/, 3538],
  [/Xeon.* 697[35]P/, 3398],
  [/Xeon.* 8370C/, 2404],
  [/Xeon.* 8573C/, 2478],
];
/** Assumed for processors that are not in the list. */
const USUAL = 2478;

const processor = cpus()[0]?.model ?? "";
const rating = RATINGS.find(([name]) => name.test(processor))?.[1] ?? USUAL;
/** How many times slower the reference laptop is, as an estimate. */
export const slowdown = Number(process.env.LAPTOP_SLOWDOWN ?? rating / REFERENCE);
