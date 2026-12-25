import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { placeCallouts } from "../src/logic/callouts.ts";

const bench = { width: 900, height: 500 };
const partAt = (left: number, top: number) => ({
  left,
  right: left + 80,
  top,
  bottom: top + 40,
});
const size = { width: 240, height: 60 };

describe("CIR-05, CIR-09 messages next to parts", () => {
  test("stand above their part, or below it at the upper edge", () => {
    expect(placeCallouts([{ part: partAt(400, 200), size }], bench)).toEqual([[320, 132]]);
    expect(placeCallouts([{ part: partAt(400, 20), size }], bench)).toEqual([[320, 82]]);
  });

  test("stay on the bench, even if the part is outside", () => {
    expect(placeCallouts([{ part: partAt(-300, 900), size }], bench)).toEqual([[4, 436]]);
  });

  test("three of them never cover each other, and are always visible", async () => {
    const parts = fc.array(
      fc.record({ x: fc.integer({ min: -50, max: 900 }), y: fc.integer({ min: -50, max: 500 }) }),
      { minLength: 2, maxLength: 3 },
    );
    await fc.assert(
      fc.property(parts, (places) => {
        const callouts = places.map(({ x, y }) => ({ part: partAt(x, y), size }));
        const found = placeCallouts(callouts, bench);
        for (const [i, [x, y]] of found.entries()) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x + size.width).toBeLessThanOrEqual(bench.width);
          expect(y + size.height).toBeLessThanOrEqual(bench.height);
          for (const [otherX, otherY] of found.slice(0, i)) {
            const apart = Math.abs(x - otherX) >= size.width || Math.abs(y - otherY) >= size.height;
            expect(apart).toBe(true);
          }
        }
      }),
      { numRuns: 500 },
    );
  });
});
