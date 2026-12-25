import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { pitchOf } from "../src/logic/pitch.ts";

/** Moments that are 1/12,000 s apart, as on the screen. */
function recorded(seconds: number, current: (time: number) => number) {
  const times = Array.from({ length: Math.round(seconds * 12_000) }, (_, i) => i / 12_000);
  return pitchOf(times, times.map(current));
}

const sine =
  (frequency: number, phase = 0, offset = 0) =>
  (time: number) =>
    offset + 0.1 * Math.sin(2 * Math.PI * frequency * time + phase);

describe("WB-75: a loudspeaker plays the frequency of its current", () => {
  test("from 20 Hz to 5 kHz, within half a percent", async () => {
    await fc.assert(
      fc.property(
        fc.oneof(fc.double({ min: 20, max: 5000, noNaN: true }), fc.constantFrom(20, 5000)),
        fc.double({ min: 0, max: 6, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (frequency, phase, offset) => {
          const heard = recorded(0.6, sine(frequency, phase, offset));
          expect(heard).toBeDefined();
          expect(Math.abs((heard ?? 0) / frequency - 1)).toBeLessThan(0.005);
        },
      ),
    );
  });

  test("a square wave", () => {
    expect(recorded(0.5, (time) => ((time * 440) % 1 < 0.5 ? 0.1 : 0))).toBeCloseTo(440, 0);
  });

  test("the present one, not an earlier one", () => {
    const heard = recorded(1, (time) => (time < 0.7 ? sine(100)(time) : sine(900)(time)));
    expect(heard).toBeCloseTo(900, 0);
  });

  test("nothing if the current does not change, has stopped, or cannot be heard", () => {
    expect(recorded(0.5, () => 0.3)).toBeUndefined();
    expect(recorded(1, (time) => (time < 0.5 ? sine(100)(time) : 0))).toBeUndefined();
    expect(recorded(1, sine(10))).toBeUndefined();
    expect(pitchOf([], [])).toBeUndefined();
    expect(pitchOf([0], [Number.NaN])).toBeUndefined();
  });
});
