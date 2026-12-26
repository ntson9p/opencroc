import { circuitParts, type Scene } from "@lab/model";

/** Graphs get at most this many moments per second on the screen. */
export const MOMENTS = 200 * 60;

/** To tell the pitch of a loudspeaker at 5 kHz, six of them per period are needed. */
export const MOMENTS_FOR_SOUND = 30_000;

/** Divisions of the screen in each direction. */
const DIVISIONS = 4;
/** Points of one line. More would not be visible. */
const POINTS = 400;

/** The nearest of 1, 2, 5 × 10ⁿ that is not smaller. */
export function niceAbove(value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) return 1;
  const power = Math.floor(Math.log10(value) + 1e-9);
  const step = [1, 2, 5, 10].find((one) => one * 10 ** power >= value * (1 - 1e-9)) ?? 10;
  return Number(`${step}e${power}`);
}

export interface Screen {
  /** Seconds per division. */
  readonly time: number;
  /** Units per division, for each line. */
  readonly scales: readonly number[];
  readonly lines: readonly (readonly number[])[];
}

/**
 * Sets up an oscilloscope by itself, like the button "Auto" of a real one: a
 * few periods in the width, each line as high as fits, and the picture stands
 * still because it always begins where channel 1 rises.
 */
export function autoScope(
  times: readonly number[],
  channels: readonly (readonly number[])[],
  usual: number,
): Screen | undefined {
  const count = times.length;
  const last = times[count - 1];
  const first = channels.find((values) => spread(values, Math.max(count - 20_000, 0)) > 1e-9);
  if (last === undefined || count < 2) return undefined;
  const crossings = first ? rises(times, first) : [];
  const [older, newer] = [crossings.at(-1 - Math.min(crossings.length - 1, 4)), crossings.at(-1)];
  const periods = Math.min(crossings.length - 1, 4);
  const period =
    older !== undefined && newer !== undefined && periods > 0 ? (newer - older) / periods : 0;
  const width = period > 0 && 3 * period < last - (times[0] ?? 0) ? 3 * period : usual;
  const time = niceAbove(width / DIVISIONS);
  const shown = time * DIVISIONS;
  // The latest rise after which the whole width has been recorded.
  let start = last - shown;
  for (const at of crossings) if (at + shown <= last && at > last - 3 * shown) start = at;
  const from = lowerBound(times, start);
  const to = Math.min(lowerBound(times, start + shown) + 1, count);
  const step = Math.max(1, Math.floor((to - from) / POINTS));
  const scales: number[] = [];
  const lines = channels.map((values) => {
    let most = 0;
    for (let i = from; i < to; i += 1) most = Math.max(most, Math.abs(values[i] ?? 0));
    const scale = niceAbove(most > 1e-9 ? most / (DIVISIONS / 2) : 1);
    scales.push(scale);
    const line: number[] = [];
    for (let i = from; i < to; i += step) {
      const [t, value] = [times[i] ?? 0, values[i] ?? Number.NaN];
      const x = (t - start) / shown;
      if (x < 0 || x > 1 || Number.isNaN(value)) continue;
      line.push(x, 0.5 + value / scale / DIVISIONS);
    }
    return line;
  });
  return { time, scales, lines };
}

function spread(values: readonly number[], from: number): number {
  let [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = from; i < values.length; i += 1) {
    const value = values[i] ?? Number.NaN;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return high > low ? high - low : 0;
}

/** The moments at which a line rises through its middle, oldest first. */
function rises(times: readonly number[], values: readonly number[]): number[] {
  const from = Math.max(values.length - 20_000, 0);
  let [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = from; i < values.length; i += 1) {
    const value = values[i] ?? Number.NaN;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  const middle = (low + high) / 2;
  const tenth = (high - low) / 10;
  const found: number[] = [];
  // Small ripples do not count: the line has to come from clearly below.
  let armed = false;
  for (let i = from + 1; i < values.length; i += 1) {
    const [before, now] = [values[i - 1] ?? Number.NaN, values[i] ?? Number.NaN];
    if (before < middle - tenth) armed = true;
    if (!armed || !(before <= middle && now > middle)) continue;
    const [t0, t1] = [times[i - 1] ?? 0, times[i] ?? 0];
    found.push(t0 + ((middle - before) / (now - before)) * (t1 - t0));
    armed = false;
  }
  return found;
}

/** The first place whose value is not smaller. The list is sorted. */
export function lowerBound(sorted: readonly number[], value: number): number {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

const SOURCES = new Set(["circuit.acSupply", "circuit.signalGenerator", "circuit.clock"]);

/** Frequencies of all sources in a scene, in hertz. */
function frequenciesOf(scene: Scene): number[] {
  return scene.parts
    .filter(({ type }) => SOURCES.has(type))
    .map(({ type, props }) => props.frequency ?? circuitParts.find(type)?.props.frequency?.default)
    .filter((frequency) => typeof frequency === "number");
}

/**
 * The highest speed at which graphs have ten points in each period, if the
 * present one is too high. Fewer points would draw a wrong picture.
 */
export function speedForGraphs(
  scene: Scene,
  speed: number,
  moments: number,
  speeds: readonly number[],
): number | undefined {
  const fastest = Math.max(0, ...frequenciesOf(scene));
  const fits = (one: number) => fastest * 10 * one <= moments;
  if (fits(speed)) return undefined;
  return speeds.filter(fits).at(-1) ?? speeds[0];
}
