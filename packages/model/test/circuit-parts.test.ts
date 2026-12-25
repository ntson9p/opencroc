import { expect, test } from "vitest";
import { circuitParts, problemWith } from "../src/index.ts";

test("the first circuit release has 79 parts, as the specification says", () => {
  expect(circuitParts.all).toHaveLength(79);
});

test("circuit parts belong together", () => {
  for (const part of circuitParts.all) {
    expect(part.type).toMatch(/^circuit\./);
    expect(part.subject).toBe("circuit");
    const [width, height] = part.size;
    const places = Object.values(part.ports);
    for (const [x, y] of places) {
      // On the grid and on or inside the edge, so wires can meet neatly.
      expect([Math.abs(x % 10), Math.abs(y % 10)], part.type).toEqual([0, 0]);
      expect(Math.abs(x) * 2 <= width && Math.abs(y) * 2 <= height, part.type).toBe(true);
    }
    expect(new Set(places.map(String)).size, part.type).toBe(places.length);
    for (const prop of Object.values(part.props)) {
      expect(problemWith(prop, prop.default), part.type).toBeUndefined();
    }
  }
});
