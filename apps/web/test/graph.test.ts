import { describe, expect, test } from "vitest";
import {
  areaBetween,
  bestFit,
  decimalsFor,
  extentOf,
  gradientAt,
  nearest,
  roomy,
  spanOfTime,
  thinned,
  ticks,
  withZero,
} from "../src/logic/graph.ts";

const range = (count: number, of: (index: number) => number) =>
  Array.from({ length: count }, (_, i) => of(i));

describe("WB-31 axes", () => {
  test.each([
    [0, 1, 5, [0, 0.2, 0.4, 0.6, 0.8, 1]],
    [0, 1, 4, [0, 0.5, 1]],
    [-0.35, 0.35, 8, [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]],
    [990, 1010, 5, [990, 995, 1000, 1005, 1010]],
    [2e-6, 9e-6, 5, [2e-6, 4e-6, 6e-6, 8e-6]],
    [5, 5, 5, []],
    [0, Number.NaN, 5, []],
  ])("%s to %s with at most about %s marks", (min, max, most, expected) => {
    expect(ticks(min, max, most)).toEqual(expected);
  });

  test("marks have as many decimals as they need", () => {
    expect(decimalsFor([0, 0.5])).toBe(1);
    expect(decimalsFor([0, 0.02])).toBe(2);
    expect(decimalsFor([0, 20])).toBe(0);
  });

  test("the scale shows everything, and a constant value is not blown up", () => {
    expect(extentOf([3, Number.NaN, -2, 7])).toEqual([-2, 7]);
    expect(extentOf([3, -2, 7], { from: 0, to: 1 })).toEqual([3, 3]);
    expect(extentOf([Number.NaN])).toBeUndefined();
    const [low, high] = roomy([-2, 7]);
    expect(low).toBeLessThan(-2);
    expect(high).toBeGreaterThan(7);
    // 6 V with an error of 1e-12 V is a straight line.
    expect(roomy([6, 6 + 1e-12])).toEqual([0, 12 + 2e-12]);
    expect(roomy([0, 0])).toEqual([-1, 1]);
    expect(roomy([0, 10])[0]).toBe(0);
  });

  test("time begins at zero, and there is a second of it before anything has run", () => {
    expect(spanOfTime([0, 2.5])).toEqual([0, 2.5]);
    expect(spanOfTime([1, 2.5])).toEqual([0, 2.5]);
    // Gates answer after a few nanoseconds.
    expect(spanOfTime([0, 2e-8])).toEqual([0, 2e-8]);
    expect(spanOfTime([0, 0])).toEqual([0, 1]);
    expect(spanOfTime(undefined)).toEqual([0, 1]);
  });
});

describe("WB-32 cursor, gradient and area", () => {
  test("the cursor goes to the nearest recorded moment", () => {
    const times = [0, 1, 2, 5];
    expect([-3, 0.4, 0.6, 3.4, 3.6, 99].map((time) => nearest(times, time))).toEqual([
      0, 0, 1, 2, 3, 3,
    ]);
  });

  test("the gradient of a straight line is its slope, whatever the distance of the points", () => {
    const xs = [0, 0.1, 0.15, 0.4, 0.8, 1];
    const ys = xs.map((x) => 3 * x - 2);
    for (const at of xs.keys()) expect(gradientAt(xs, ys, at, 1)).toBeCloseTo(3, 12);
  });

  test("the gradient uses points at least 1% of the visible width apart", () => {
    const xs = range(1001, (i) => i / 1000);
    // Fast noise of 1 mV on a slope of 1 V/s would give nonsense from point to point.
    const ys = xs.map((x, i) => x + (i % 2 === 0 ? 0.0005 : -0.0005));
    expect(gradientAt(xs, ys, 500, 1)).toBeGreaterThan(0.85);
    expect(gradientAt(xs, ys, 500, 1)).toBeLessThan(1.15);
    // The wider the view, the farther apart.
    expect(gradientAt(xs, ys, 500, 100)).toBeCloseTo(1, 2);
  });

  test("the gradient of a sine is its cosine", () => {
    const xs = range(1001, (i) => i / 1000);
    const ys = xs.map((x) => Math.sin(2 * Math.PI * x));
    expect(gradientAt(xs, ys, 250, 1)).toBeCloseTo(0, 6);
    expect(gradientAt(xs, ys, 500, 1)).toBeCloseTo(-2 * Math.PI, 2);
  });

  test("a vertical line and a gap have no gradient", () => {
    expect(gradientAt([1, 1, 1], [0, 1, 2], 1, 1)).toBeUndefined();
    expect(gradientAt([0, 1, 2], [Number.NaN, Number.NaN, 1], 1, 1)).toBeUndefined();
    expect(gradientAt([], [], 0, 1)).toBeUndefined();
  });

  test("where something jumps, the later value counts, and gradients stay on one side", () => {
    // Zero for a second, then 5 + 2t.
    const times = [0, 0.5, 1, 1, 1.5, 2];
    const values = [0, 0, 0, 7, 8, 9];
    expect(nearest(times, 1)).toBe(3);
    expect(nearest(times, 0.9)).toBe(3);
    const gradient = (at: number) => gradientAt(times, values, at, 100, times);
    expect([0, 1, 2, 3, 4, 5].map(gradient)).toEqual([0, 0, 0, 2, 2, 2]);
    expect(areaBetween(times, values, 0, 5)).toBe(8);
  });

  test("the area above zero is positive, whichever way x goes", () => {
    // A capacitor of 2 F is discharged from 3 V to 0: 9 J.
    expect(areaBetween([3, 2, 1, 0], [6, 4, 2, 0], 0, 3)).toBe(9);
    expect(areaBetween([0, 1, 2, 3], [0, 2, 4, 6], 0, 3)).toBe(9);
    expect(areaBetween([3, 0], [-1, -1], 0, 1)).toBe(-3);
  });

  test("the area is that of trapeziums, and negative below zero", () => {
    const xs = [0, 1, 3, 4];
    const ys = [0, 2, 2, -2];
    expect(areaBetween(xs, ys, 0, 2)).toBeCloseTo(1 + 4, 12);
    expect(areaBetween(xs, ys, 2, 3)).toBeCloseTo(0, 12);
    // Mark B may lie before mark A.
    expect(areaBetween(xs, ys, 2, 0)).toBeCloseTo(5, 12);
    expect(areaBetween(xs, ys, 1, 1)).toBe(0);
    expect(areaBetween(xs, [0, Number.NaN, 2, 2], 0, 3)).toBeUndefined();
    const fine = range(10_001, (i) => (Math.PI * i) / 10_000);
    expect(areaBetween(fine, fine.map(Math.sin), 0, 10_000)).toBeCloseTo(2, 6);
  });
});

describe("WB-33 best fit", () => {
  test("the axis begins at zero, unless the points would take less than half of it", () => {
    expect(withZero([2, 10])).toEqual([0, 10]);
    expect(withZero([5, 10])).toEqual([0, 10]);
    expect(withZero([5.1, 10])).toEqual([5.1, 10]);
    expect(withZero([-3, -1])).toEqual([-3, 0]);
    expect(withZero([-3, -2])).toEqual([-3, -2]);
    expect(withZero([-1, 4])).toEqual([-1, 4]);
    expect(withZero([0, 4])).toEqual([0, 4]);
    // A single point has no width.
    expect(withZero([4, 4])).toEqual([4, 4]);
  });

  // Worked by hand: means 2.5 and 5, sums of products 9.8 and squares 5.
  const xs = [1, 2, 3, 4];
  const ys = [2.1, 3.9, 6.2, 7.8];
  test("least squares with a constant", () => {
    const fit = bestFit(xs, ys, "line");
    expect(fit?.m).toBeCloseTo(1.94, 12);
    expect(fit?.c).toBeCloseTo(0.15, 12);
    // Total 18.9, rest 0.082.
    expect(fit?.r2).toBeCloseTo(1 - 0.082 / 18.9, 12);
    expect(fit?.points).toBe(4);
  });

  test("least squares through the origin", () => {
    // Sum of xy: 2.1 + 7.8 + 18.6 + 31.2 = 59.7. Sum of xx: 30.
    const fit = bestFit(xs, ys, "proportional");
    expect(fit?.m).toBeCloseTo(1.99, 12);
    expect(fit?.c).toBe(0);
  });

  test("only visible points count, and gaps are left out", () => {
    const fit = bestFit([0, 1, 2, 3], [100, 1, Number.NaN, 3], "line", { from: 1, to: 4 });
    expect(fit).toMatchObject({ m: 1, c: 0, r2: 1, points: 2 });
  });

  test("points far from zero lose no digits", () => {
    const far = range(1000, (i) => 1e6 + i * 1e-3);
    const fit = bestFit(
      far,
      far.map((x) => 2 * (x - 1e6) + 5),
      "line",
    );
    expect(fit?.m).toBeCloseTo(2, 6);
  });

  test("one point, or points above each other, have no line", () => {
    expect(bestFit([1], [1], "line")).toBeUndefined();
    expect(bestFit([1, 1], [1, 2], "line")).toBeUndefined();
    expect(bestFit([0, 0], [1, 2], "proportional")).toBeUndefined();
  });
});

test("WB-32 100,000 points are drawn as few, and no peak is lost", () => {
  const count = 100_000;
  const ys = range(count, (i) => (i === 54_321 ? 9 : i === 77_777 ? -9 : Math.sin(i)));
  ys[10] = Number.NaN;
  const kept = thinned(count, { from: 0, to: count }, (i) => (i * 800) / count, ys);
  expect(kept.length).toBeLessThanOrEqual(4 * 801);
  expect(kept).toContain(54_321);
  expect(kept).toContain(77_777);
  expect(kept[0]).toBe(0);
  expect(kept.at(-1)).toBe(count - 1);
  expect(kept).toEqual([...new Set(kept)].sort((a, b) => a - b));
});
