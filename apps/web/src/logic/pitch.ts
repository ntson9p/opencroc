import type { PartDefinition } from "@lab/model";

/** What can be heard and told from the recorded moments, in hertz. */
export const LOWEST = 20;
export const HIGHEST = 5000;
/** So many periods and seconds are enough. */
const PERIODS = 10;
const SPAN = 0.05;
/** Older moments say nothing about the present, however long the recording is. */
const MOST = 20_000;

/**
 * The frequency of a current at the end of a recording. A period lasts from one
 * rise through the middle to the next. Small wiggles do not count.
 */
export function pitchOf(times: readonly number[], values: readonly number[]): number | undefined {
  const first = Math.max(values.length - MOST, 0);
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (let i = first; i < values.length; i += 1) {
    const value = values[i] ?? Number.NaN;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  if (!(high > low)) return undefined;
  const middle = (low + high) / 2;
  const room = (high - low) / 10;
  // Backwards: the newest periods come first.
  const rises: number[] = [];
  let above = false;
  for (let i = values.length - 1; i > first; i -= 1) {
    if (rises.length > PERIODS && (rises[0] ?? 0) - (rises.at(-1) ?? 0) > SPAN) break;
    const [before, after] = [values[i - 1] ?? Number.NaN, values[i] ?? Number.NaN];
    if (after > middle + room) above = true;
    if (!(above && before < middle && after >= middle)) continue;
    const [from, to] = [times[i - 1] ?? 0, times[i] ?? 0];
    rises.push(from + ((to - from) * (middle - before)) / (after - before));
    above = false;
  }
  const [latest, earliest] = [rises[0], rises.at(-1)];
  if (latest === undefined || earliest === undefined || latest <= earliest) return undefined;
  // The rises behind it have already ended long ago if the current stopped.
  const frequency = (rises.length - 1) / (latest - earliest);
  const quiet = (times.at(-1) ?? 0) - latest > 2 / frequency;
  // Measured frequencies are not exact, and the limits themselves can be heard.
  const audible = frequency > LOWEST * 0.99 && frequency < HIGHEST * 1.01;
  return quiet || !audible ? undefined : frequency;
}

/** Whether people would hear this part. */
export const hasSound = (definition: PartDefinition | undefined): boolean =>
  definition !== undefined &&
  ["loudness", "soundLevel"].some((name) => Object.hasOwn(definition.quantities, name));
