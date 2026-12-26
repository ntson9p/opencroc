import type { RunnerState } from "@lab/engine-client";
import { type Scene, standardParts } from "@lab/model";
import { describe, expect, test } from "vitest";
import { Readings } from "../src/readings.ts";
import { Translator } from "../src/translator.ts";
import { SceneWords } from "../src/words.ts";

const scene: Scene = {
  id: "s1",
  subject: "circuit",
  settings: {},
  parts: [
    { id: "n1", type: "circuit.binaryCounter", at: [0, 0], rotation: 0, props: {} },
    { id: "j1", type: "circuit.joulemeter", at: [80, 0], rotation: 0, props: {} },
  ],
  connections: [],
  displays: [],
};

/** What the engine tells: present values, then means and effective values of its meters. */
function state(names: readonly string[], values: Record<string, [now: number, mean: number]>) {
  const all = (place: 0 | 1) => names.map((name) => values[name]?.[place] ?? 0);
  return {
    averaged: names,
    averages: Float64Array.from(all(1)),
    meters: Float64Array.from([...all(0), 1, ...all(1), ...names.map(() => Number.NaN)]),
    time: 1e9,
    running: true,
  } as unknown as RunnerState;
}

describe("readings while the lab is running", () => {
  test("only what has an average shows one", () => {
    const readings = new Readings();
    const { names } = readings.plan(scene, standardParts);
    readings.take(
      state(names, {
        "n1.count": [5, 4.6],
        "n1.q0": [1, 0.6],
        "j1.energy": [9, 8.5],
        "j1.power": [3, 2],
      }),
      0,
    );
    expect(readings.exact("n1.count")).toBe(5);
    expect(readings.exact("n1.q0")).toBe(1);
    expect(readings.exact("j1.energy")).toBe(9);
    expect(readings.exact("j1.power")).toBe(2);
  });
});

test("an ohmmeter says that it cannot measure more", () => {
  const parts = ["ohmmeter", "resistor"].map((type) => ({
    id: type,
    type: `circuit.${type}`,
    at: [0, 0] as const,
    rotation: 0 as const,
    props: {},
  }));
  const words = new SceneWords(new Translator("en"), standardParts, "standard", {
    ...scene,
    parts,
  });
  expect(words.reading(1e9, "Ω", "ohmmeter", "resistance")).toBe(">\u00a01.00\u00a0GΩ");
  expect(words.reading(0.99e9, "Ω", "ohmmeter", "resistance")).toBe("990\u00a0MΩ");
});
