import { describe, expect, test } from "vitest";
import { add, type Data, desk, wires } from "./helpers.ts";

const { ask, build } = desk();

/** 5 V at 100 Ω. */
const GENERATOR = (props: Data) => [
  add("g1", "signalGenerator", { amplitude: 5, internalResistance: 0, ...props }),
  add("r1", "resistor", { resistance: 100 }),
];
const LOAD = [...wires("g1.plus - r1.a", "r1.b - g1.minus")];
/** The current needs much longer to change than the generator. */
const COIL = [
  add("l1", "inductor", { inductance: 10, resistance: 0 }),
  ...wires("g1.plus - l1.a", "l1.b - r1.a", "r1.b - g1.minus"),
];
const WANTED = ["r1.voltage", "r1.current", "r1.power"];

const within = ({ value, tolerance }: Data, wanted: number) => {
  expect(tolerance).toBeLessThan(wanted / 20);
  expect(Math.abs(value - wanted), `${value} is not ${wanted}`).toBeLessThanOrEqual(tolerance);
};
/** Effective voltage at 100 Ω. */
const isRight = (quantities: Data, volts: number) => {
  within(quantities["r1.voltage"], volts);
  within(quantities["r1.current"], volts / 100);
  within(quantities["r1.power"], volts ** 2 / 100);
};

/** The effective value of a triangle is its peak by the root of three. */
const TRIANGLE = 5 / Math.sqrt(3);
/** With 10 H and 100 Ω at 1 kHz: i = (1 - k exp(-t / τ)) U / R during half a period. */
const SQUARE = (() => {
  const half = 0.5e-3 / (10 / 100);
  const k = 2 / (1 + Math.exp(-half));
  const once = (1 - Math.exp(-half)) / half;
  const twice = (1 - Math.exp(-2 * half)) / (2 * half);
  return 5 * Math.sqrt(1 - 2 * k * once + k * k * twice);
})();

describe("waves that are no sines have the right effective values and powers", () => {
  const cases: [string, Data[], number][] = [
    ["a triangle", [...GENERATOR({ waveform: "triangle", frequency: 50 }), ...LOAD], TRIANGLE],
    ["a fast one", [...GENERATOR({ waveform: "triangle", frequency: 3000 }), ...LOAD], TRIANGLE],
    ["a square", [...GENERATOR({ waveform: "square", frequency: 1000 }), ...LOAD], 5],
    ["a coil", [...GENERATOR({ waveform: "square", frequency: 1000 }), ...COIL], SQUARE],
  ];
  test.each(cases)("%s", async (_, commands, volts) => {
    const { lab, version } = await build(commands);
    const now = await ask("measure", { lab, quantities: WANTED, wait: 1.0003 });
    isRight(now.quantities, volts);
    expect(now.quantities["r1.voltage"].shows).toBe("effective");
    // Nothing changes any more.
    expect(now.warnings).toBeUndefined();

    const run = await ask("run_lab", { lab, seconds: 0.5, quantities: WANTED });
    const effective = (name: string) => {
      const { effective, tolerance } = run.quantities[name];
      return { value: effective, tolerance };
    };
    within(effective("r1.voltage"), volts);
    within(effective("r1.current"), volts / 100);
    const { average, tolerance } = run.quantities["r1.power"];
    within({ value: average, tolerance }, volts ** 2 / 100);

    const swept = await ask("sweep", {
      lab,
      property: "g1.amplitude",
      values: [5, 10],
      quantities: ["r1.voltage", "r1.power"],
    });
    for (const [i, factor] of [1, 2].entries()) {
      const [, value, tolerance, power, error] = swept.rows[i];
      within({ value, tolerance }, factor * volts);
      within({ value: power, tolerance: error }, (factor * volts) ** 2 / 100);
    }

    const { description } = await ask("draw_lab", { lab });
    const [, told, unit] = /r1 .*voltage ([\d.]+) (m?V) \(effective\)/.exec(description) ?? [];
    expect(Number(told) * (unit === "mV" ? 0.001 : 1)).toBeCloseTo(volts, 2);

    const played = await ask("play_lab", { lab, version, quantities: WANTED, seconds: 1 });
    const last = played.readings.map((course: Data) => [course].flat().at(-1));
    expect(last[0]).toBeCloseTo(volts, 2);
    expect(last[2]).toBeCloseTo(volts ** 2 / 100, 4);
  });
});

describe("the same question has the same answer", () => {
  /** An oscillator that jumps all the time: about 48,000 times per second. */
  const OSCILLATOR = [
    add("b1", "battery", { voltage: 9 }),
    add("n1", "timer555"),
    add("r1", "resistor", { resistance: "1 kΩ" }),
    add("r2", "resistor", { resistance: "1 kΩ" }),
    add("c1", "capacitor", { capacitance: "10 nF" }),
    add("g1", "ground"),
    ...wires("b1.plus - n1.vcc", "b1.plus - n1.reset", "b1.minus - n1.gnd", "b1.minus - g1.point"),
    ...wires("b1.plus - r1.a", "r1.b - n1.discharge", "n1.discharge - r2.a", "r2.b - c1.a"),
    ...wires("c1.a - n1.trigger", "c1.a - n1.threshold", "c1.b - b1.minus"),
  ];
  const FILTER = [
    ...GENERATOR({ waveform: "triangle", frequency: 20_000 }),
    add("c1", "capacitor", { capacitance: "100 nF" }),
    ...wires("g1.plus - r1.a", "r1.b - c1.a", "c1.b - g1.minus"),
  ];

  test.each([
    ["an oscillator", OSCILLATOR],
    ["a filter", FILTER],
  ])("on fast and slow computers: %s", { timeout: 60_000 }, async (_, commands) => {
    const replies = new Set<string>();
    for (const slowness of [0, 0.01, 5]) {
      let now = 0;
      const clock = () => {
        now += slowness;
        return now;
      };
      const { ask, build } = desk({ clock });
      const { lab } = await build(commands);
      const quantities = ["c1.voltage", "r1.current", "r1.power"];
      const measured = await ask("measure", { lab, wait: 0.01, quantities });
      const run = await ask("run_lab", { lab, seconds: 0.01, samples: 5, quantities });
      replies.add(JSON.stringify([measured, run]));
    }
    expect([...replies]).toHaveLength(1);
  });
});
