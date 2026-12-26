import { expect, test } from "vitest";
import { Swing } from "../src/sums.ts";

/** Whether 2 s of a function look like something that goes up and down again and again. */
function repeats(value: (t: number) => number): boolean {
  const swing = new Swing(value(0));
  for (let i = 1; i <= 2000; i += 1) swing.add(value(i / 1000));
  return swing.repeats;
}
const wave = (t: number, frequency = 5) => Math.sin(2 * Math.PI * frequency * t);

test.each<[string, (t: number) => number, boolean]>([
  ["a sine", (t) => wave(t), true],
  ["one with small ripples", (t) => wave(t, 2) + 0.1 * wave(t, 70), true],
  ["one on top of something", (t) => 100 + wave(t), true],
  ["pulses", (t) => ((3 * t) % 1 < 0.1 ? 1 : 0), true],
  ["a saw", (t) => (3 * t) % 1, true],
  ["beats", (t) => wave(t, 20) + wave(t, 21.3), true],
  ["one that grows", (t) => t * wave(t), true],
  ["one that dies out", (t) => Math.exp(-3 * t) * wave(t), false],
  ["one that dies out slowly", (t) => Math.exp(-t) * wave(t, 20), false],
  ["something that rises", (t) => 1 - Math.exp(-t), false],
  ["one that rises with ripples", (t) => t + 0.05 * wave(t, 40), false],
  ["one that rises in steps", (t) => Math.floor(4 * t), false],
  ["one push", (t) => Math.exp(-((t - 1) ** 2) / 0.01), false],
  ["nothing", () => 5, false],
])("%s", (_, value, isSo) => {
  expect(repeats(value)).toBe(isSo);
});
