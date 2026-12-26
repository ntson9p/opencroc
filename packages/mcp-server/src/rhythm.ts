import type { Registry, Scene } from "@lab/model";

const SECOND = 1e9;
/** Supplies whose voltage changes its direction. */
const ALTERNATING = new Set(["circuit.acSupply", "circuit.signalGenerator"]);
/** These only have pulses, so that they alone do not make anything alternating. */
const CLOCKS = new Set(["circuit.clock"]);
/** Longer periods than this are not waited for, in nanoseconds. */
export const LONGEST_PERIOD = 10 * SECOND;
/** Nor are more periods of the fastest supply. */
const MOST_PERIODS = 3000;
/** Part of a period that nobody would notice. */
const NEARLY = 1e-4;
/** Averages cover so many periods, or a tenth of a second if that is less. */
const PERIODS = 20;

/** How the supplies of a scene alternate. All times are in nanoseconds. */
export interface Rhythm {
  /** After this time, all supplies and clocks are where they were. */
  readonly period: number;
  /** Period of the slowest one. */
  readonly slowest: number;
  /** The same, without clocks. */
  readonly supply: number;
  /** Otherwise there is no such time, and `period` is only that of the slowest one. */
  readonly fits: boolean;
}

/** Nothing if no supply alternates. */
export function rhythmOf(scene: Scene | undefined, parts: Registry): Rhythm | undefined {
  const all = scene?.parts ?? [];
  if (!all.some(({ type }) => ALTERNATING.has(type))) return undefined;
  const periodsOf = (types: ReadonlySet<string>) =>
    all
      .filter(({ type }) => types.has(type))
      .map(({ type, props }) => {
        const frequency = props.frequency ?? parts.find(type)?.props.frequency?.default;
        return SECOND / (typeof frequency === "number" ? frequency : 1);
      });
  const supplies = periodsOf(ALTERNATING);
  const periods = [...new Set([...supplies, ...periodsOf(CLOCKS)])];
  const supply = Math.max(...supplies);
  const [slowest, fastest] = [Math.max(...periods), Math.min(...periods)];
  const most = Math.max(Math.min(LONGEST_PERIOD, MOST_PERIODS * fastest) / slowest, 1);
  for (let times = 1; times <= most + NEARLY; times += 1) {
    const period = times * slowest;
    const isWhole = (one: number) => Math.abs(period / one - Math.round(period / one)) < NEARLY;
    if (periods.every(isWhole)) return { period, slowest, supply, fits: true };
  }
  return { period: slowest, slowest, supply, fits: false };
}

/** The rhythm that averages follow if nobody waits longer than `longest` for a period. */
export function shortened(rhythm: Rhythm | undefined, longest: number): Rhythm | undefined {
  if (!rhythm || rhythm.period <= longest) return rhythm;
  const { slowest } = rhythm;
  return slowest <= longest ? { ...rhythm, period: slowest, fits: false } : undefined;
}

/** So many periods are enough for an average. */
export const periodsFor = (period: number): number =>
  Math.max(Math.round(Math.min(SECOND / 10, PERIODS * period) / period), 1);
