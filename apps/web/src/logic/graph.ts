import { lowerBound } from "@lab/bench";

/** Which moments are visible. `to` is not included. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/** A least-squares line y = mx + c. */
export interface Fit {
  readonly m: number;
  readonly c: number;
  /** 1 if the points lie exactly on the line, 0 if a horizontal line would do as well. */
  readonly r2: number;
  readonly points: number;
}

/** Numbers of 1, 2 or 5 × 10ⁿ apart, at most about `most` of them. */
export function ticks(min: number, max: number, most: number): number[] {
  const width = max - min;
  if (!(width > 0) || !Number.isFinite(width) || most < 1) return [];
  const power = Math.floor(Math.log10(width / most));
  const factor = [1, 2, 5, 10].find((one) => width / (one * 10 ** power) <= most) ?? 10;
  const step = Number(`${factor}e${power}`);
  const found: number[] = [];
  for (let k = Math.ceil(min / step - 1e-9); k * step <= max + step * 1e-9; k += 1) {
    // 3 × 0.1 is 0.3, not 0.30000000000000004.
    found.push(Number((k * step).toPrecision(12)));
  }
  return found;
}

/** Decimals that tell neighbouring ticks apart. */
export function decimalsFor(marks: readonly number[]): number {
  const [first, second] = marks;
  if (first === undefined || second === undefined) return 2;
  return Math.min(Math.max(-Math.floor(Math.log10(second - first) + 1e-9), 0), 12);
}

/** The smallest and the largest value, or nothing if there are no values. */
export function extentOf(
  values: readonly number[],
  { from, to }: Span = { from: 0, to: values.length },
): [number, number] | undefined {
  let [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = from; i < to; i += 1) {
    const value = values[i] ?? Number.NaN;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return high >= low && Number.isFinite(high - low) ? [low, high] : undefined;
}

/** A little air above and below. A line that never changes gets a range around it. */
export function roomy([low, high]: readonly [number, number]): [number, number] {
  const size = Math.max(Math.abs(low), Math.abs(high));
  // Rounding errors of a constant must not look like a wild curve.
  if (high - low <= size * 1e-9) {
    if (size === 0) return [-1, 1];
    return low > 0 ? [0, 2 * size] : [-2 * size, 0];
  }
  const air = (high - low) * 0.06;
  // Zero is a natural edge.
  return [low === 0 ? 0 : low - air, high === 0 ? 0 : high + air];
}

/** What the axis across shows if it is time. Before anything has run, there is no scale yet. */
export function spanOfTime(extent: readonly [number, number] | undefined): [number, number] {
  return extent && extent[1] > 0 ? [Math.min(0, extent[0]), extent[1]] : [0, 1];
}

/**
 * With a straight line through the points, people look for the place where it meets an
 * axis. So the axis begins at zero, unless the points would take less than half of it.
 */
export function withZero([low, high]: readonly [number, number]): [number, number] {
  if (low > 0 && low <= high / 2) return [0, high];
  if (high < 0 && high >= low / 2) return [low, 0];
  return [low, high];
}

/**
 * The place of the moment that is nearest to `value`. When something jumps, there are
 * two values for the same moment. The later one counts.
 */
export function nearest(sorted: readonly number[], value: number): number {
  const after = lowerBound(sorted, value);
  const [a, b] = [sorted[after - 1], sorted[after]];
  if (b === undefined) return Math.max(sorted.length - 1, 0);
  let at = a !== undefined && value - a <= b - value ? after - 1 : after;
  while (sorted[at + 1] === sorted[at]) at += 1;
  return at;
}

/**
 * How steep the line is: through the recorded points just before and after
 * place `at`, which are at least 1% of the visible `width` apart. Where something
 * jumps, only one side counts. `moments` tells where that is.
 */
export function gradientAt(
  xs: readonly number[],
  ys: readonly number[],
  at: number,
  width: number,
  moments: readonly number[] = [],
): number | undefined {
  const middle = xs[at];
  if (middle === undefined) return undefined;
  const least = width / 200;
  const far = (i: number) => Math.abs((xs[i] ?? middle) - middle) >= least * (1 - 1e-9);
  const usable = (i: number) => i >= 0 && i < xs.length && Number.isFinite(ys[i]);
  const joined = (i: number) => usable(i) && usable(i + 1) && moments[i] !== moments[i + 1];
  // At the first and the last point there is only one side.
  let [a, b] = [at, at];
  while ((a === at || !far(a)) && (joined(a - 1) || (moments.length === 0 && usable(a - 1))))
    a -= 1;
  while ((b === at || !far(b)) && (joined(b) || (moments.length === 0 && usable(b + 1)))) b += 1;
  const [dx, dy] = [(xs[b] ?? 0) - (xs[a] ?? 0), (ys[b] ?? Number.NaN) - (ys[a] ?? Number.NaN)];
  return dx === 0 || !Number.isFinite(dy / dx) ? undefined : dy / dx;
}

/**
 * Area between the line and zero from one place to another, by the trapezium rule. It
 * is positive above zero, also if x became smaller with time.
 */
export function areaBetween(
  xs: readonly number[],
  ys: readonly number[],
  a: number,
  b: number,
): number | undefined {
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  if (from < 0 || to >= xs.length) return undefined;
  let sum = 0;
  for (let i = from; i < to; i += 1) {
    const piece =
      ((xs[i + 1] ?? Number.NaN) - (xs[i] ?? Number.NaN)) *
      (((ys[i] ?? Number.NaN) + (ys[i + 1] ?? Number.NaN)) / 2);
    if (!Number.isFinite(piece)) return undefined;
    sum += piece;
  }
  return (xs[to] ?? 0) < (xs[from] ?? 0) ? 0 - sum : sum;
}

/** The best straight line through these points, by least squares. */
export function bestFit(
  xs: readonly number[],
  ys: readonly number[],
  kind: "line" | "proportional",
  { from, to }: Span = { from: 0, to: xs.length },
): Fit | undefined {
  let [points, meanX, meanY] = [0, 0, 0];
  const each = (visit: (x: number, y: number) => void) => {
    for (let i = from; i < to; i += 1) {
      const [x, y] = [xs[i] ?? Number.NaN, ys[i] ?? Number.NaN];
      if (Number.isFinite(x) && Number.isFinite(y)) visit(x, y);
    }
  };
  // Means that are updated step by step stay exact, however many points there are.
  each((x, y) => {
    points += 1;
    meanX += (x - meanX) / points;
    meanY += (y - meanY) / points;
  });
  if (points < 2) return undefined;
  const [originX, originY] = kind === "line" ? [meanX, meanY] : [0, 0];
  let [xx, xy, total] = [0, 0, 0];
  each((x, y) => {
    xx += (x - originX) ** 2;
    xy += (x - originX) * (y - originY);
    total += (y - meanY) ** 2;
  });
  if (xx === 0) return undefined;
  const m = xy / xx;
  const c = kind === "line" ? meanY - m * meanX : 0;
  let rest = 0;
  each((x, y) => {
    rest += (y - m * x - c) ** 2;
  });
  return { m, c, r2: total === 0 ? (rest === 0 ? 1 : 0) : 1 - rest / total, points };
}

/**
 * Turns many points into few that look the same: for each pixel across, the
 * lowest and the highest one, and the first and the last one if there are only
 * a few. `x` must never go back.
 */
export function thinned(
  count: number,
  { from, to }: Span,
  x: (index: number) => number,
  values: readonly number[],
): number[] {
  const kept: number[] = [];
  if (count === 0 || to <= from) return kept;
  const keep = (index: number) => {
    if (kept.length === 0 || index > (kept.at(-1) ?? 0)) kept.push(index);
  };
  let [first, low, high] = [from, from, from];
  let [lowest, highest] = [Number.NaN, Number.NaN];
  let column = Number.NaN;
  for (let i = from; i < to; i += 1) {
    const here = Math.floor(x(i));
    if (here !== column) {
      if (i > from) {
        const few = i - first < 8;
        if (few || first === from) keep(first);
        keep(Math.min(low, high));
        keep(Math.max(low, high));
        if (few) keep(i - 1);
      }
      [first, low, high, column] = [i, i, i, here];
      [lowest, highest] = [Number.NaN, Number.NaN];
    }
    const value = values[i] ?? Number.NaN;
    // A gap in the line must stay a gap.
    if (value < lowest || Number.isNaN(lowest)) [low, lowest] = [i, value];
    if (value > highest || Number.isNaN(highest)) [high, highest] = [i, value];
  }
  keep(first);
  keep(Math.min(low, high));
  keep(Math.max(low, high));
  keep(to - 1);
  return kept;
}
