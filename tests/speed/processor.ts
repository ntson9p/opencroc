import { cpus } from "node:os";

/** PassMark's rating of one core of the reference laptop, a Celeron N4020 (spec 02). */
const REFERENCE = 1122;
interface Known {
  readonly name: RegExp;
  /** PassMark's rating of one core. */
  readonly rating: number;
  /**
   * What the ordinary circuit needed on it, as a share of the reference laptop's core, if
   * converted with that rating. The code was the same each time, so the differences show how
   * wrong the ratings are for our calculation. The average of two runs, where there were two.
   */
  readonly share: number;
}

/** Test computers in data centres. */
const KNOWN: readonly Known[] = [
  { name: /EPYC 7763/, rating: 2369, share: 0.505 },
  { name: /EPYC 9V74/, rating: 2881, share: 0.475 },
  { name: /EPYC 9V45/, rating: 3538, share: 0.41 },
  { name: /Xeon.* 6973P/, rating: 3398, share: 0.45 },
  { name: /Xeon.* 6975P/, rating: 3398, share: 0.51 },
  { name: /Xeon.* 8370C/, rating: 2404, share: Number.NaN },
  { name: /Xeon.* 8573C/, rating: 2478, share: Number.NaN },
];
/** Assumed for processors that are not in the list. */
const USUAL = 2478;

/** The processor of this computer. */
export const processor = cpus()[0]?.model ?? "";
const mine = KNOWN.find(({ name }) => name.test(processor));
/** Whether its rating is in the list. */
export const known = mine !== undefined;
/** How many times slower the reference laptop is, as an estimate. */
export const slowdown = Number(process.env.LAPTOP_SLOWDOWN ?? (mine?.rating ?? USUAL) / REFERENCE);

const shares = KNOWN.map(({ share }) => share).filter((share) => !Number.isNaN(share));
/** The best estimate for the laptop: the errors of the ratings mostly cancel. */
const usual = shares.reduce((sum, share) => sum + share, 0) / shares.length;
/** The same for calculation, without the error that the rating of this processor has. */
export const calculationSlowdown =
  slowdown * (mine && !Number.isNaN(mine.share) ? usual / mine.share : 1);
