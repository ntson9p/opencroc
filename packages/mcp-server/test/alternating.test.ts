import { describe, expect, test } from "vitest";
import { add, type Data, desk, wires } from "./helpers.ts";

const { ask, build } = desk();

/** A supply, and a resistor that stands a lot. */
const mains = (supply: Data, resistor: Data) => [
  add("s1", "acSupply", { internalResistance: 0, ...supply }),
  add("r1", "resistor", { maxPower: 1000, ...resistor }),
  ...wires("s1.plus - r1.a", "r1.b - s1.minus"),
];
const series = (...supplies: Data[]) => [
  ...supplies.map((props, i) => add(`s${i}`, "acSupply", { internalResistance: 0, ...props })),
  add("r1", "resistor", { resistance: 100 }),
  ...wires("s0.plus - r1.a", "r1.b - s1.minus", "s1.plus - s0.minus"),
];
const within = ({ value, tolerance }: Data, wanted: number) =>
  expect(Math.abs(value - wanted), `${value} is not ${wanted}`).toBeLessThanOrEqual(tolerance);

describe("whole periods", () => {
  test("two supplies have a longer period together", async () => {
    // 12 V each. After 0.5 s, both are where they were.
    const { lab } = await build(series({ frequency: 50 }, { frequency: 52 }));
    for (const wait of [0, 0.13, 2]) {
      const { quantities, warnings } = await ask("measure", {
        lab,
        wait,
        quantities: ["r1.current"],
      });
      within(quantities["r1.current"], (12 * Math.SQRT2) / 100);
      expect(warnings).toBeUndefined();
    }
    const run = await ask("run_lab", { lab, seconds: 0.7, quantities: ["r1.current"] });
    expect(run.quantities["r1.current"].effective).toBeCloseTo(0.1697056, 4);
    expect(run.notes.join()).toMatch(/500 ms/);
  });

  test("says if there is no such period", async () => {
    const { lab } = await build(series({ frequency: 50 }, { frequency: 70.710678 }));
    const { warnings } = await ask("measure", { lab, quantities: ["r1.current"] });
    expect(warnings.join()).toMatch(/depend on the moment.*run_lab/);
  });

  test("a run that is shorter than a period says so", async () => {
    const { lab } = await build(mains({ frequency: 1 }, {}));
    const run = await ask("run_lab", { lab, seconds: 0.3, quantities: ["r1.current"] });
    expect(run.notes.join()).toMatch(/shorter than one period/);
  });

  test("what adds up or is counted is that of this moment", async () => {
    const { lab } = await build([
      ...mains({ rmsVoltage: 230 }, { resistance: 100 }),
      add("k1", "clock", { frequency: 50 }),
      add("n1", "binaryCounter"),
      ...wires("k1.out - n1.clock"),
    ]);
    const { quantities } = await ask("measure", {
      lab,
      // Half a period after the counter has moved.
      wait: 1.01,
      quantities: ["s1.energy", "n1.count", "n1.q0", "r1.current"],
    });
    expect(quantities["s1.energy"].shows).toBe("now");
    within(quantities["s1.energy"], 1.01 * 529);
    expect(quantities["n1.count"].shows).toBe("now");
    expect([0, 1]).toContain(quantities["n1.q0"].value);
    expect(quantities["n1.count"].value % 2).toBe(quantities["n1.q0"].value);
    expect(quantities["n1.count"]).toMatchObject({ grade: "checked", tolerance: 0 });
    expect(quantities["r1.current"].shows).toBe("effective");
  });

  test("a run that was stopped covers what it says", async () => {
    let now = 0;
    const slow = desk({
      limits: { calculation: 20_000 },
      clock: () => {
        now += 25;
        return now;
      },
    });
    const { lab } = await slow.build([
      add("s1", "acSupply", { internalResistance: 0 }),
      add("r1", "resistor", { resistance: 100 }),
      add("c1", "capacitor", { capacitance: "10 µF" }),
      ...wires("s1.plus - r1.a", "r1.b - c1.a", "c1.b - s1.minus"),
    ]);
    const run = await slow.ask("run_lab", { lab, seconds: 1e5, quantities: ["r1.current"] });
    const { effective, tolerance } = run.quantities["r1.current"];
    const reactance = 1 / (2 * Math.PI * 50 * 10e-6);
    within({ value: effective, tolerance }, 12 / Math.hypot(100, reactance));
    expect(tolerance).toBeGreaterThan(1e-5);
    const covered = /first ([\d.]+) (ks|s|ms)/.exec(run.notes.join());
    const factor = { ks: 1000, s: 1, ms: 0.001 }[covered?.[2] ?? "s"] ?? 1;
    const periods = Number(covered?.[1]) * factor * 50;
    expect(Number(covered?.[1]) * factor).toBeLessThanOrEqual(run.stopped.time * 1.001);
    expect(periods).toBeGreaterThan(0);
  });
});

describe("what breaks", () => {
  test("before one period is over, there is no average", async () => {
    const { lab } = await build([
      ...mains({ rmsVoltage: 12 }, { resistance: 4 }).slice(0, 2),
      add("f1", "fuse"),
      ...wires("s1.plus - f1.a", "f1.b - r1.a", "r1.b - s1.minus"),
    ]);
    const { quantities, warnings } = await ask("measure", {
      lab,
      quantities: ["r1.current", "f1.broken"],
    });
    expect(quantities["r1.current"]).toMatchObject({ shows: "now", value: 0 });
    expect(quantities["f1.broken"].value).toBe(0);
    expect(warnings.join()).toMatch(/^Within the next 100 ms, f1 will blow/);
    expect(warnings.join()).toMatch(/before that/);
  });

  test("later, the average covers the periods before that", async () => {
    // 1.5 times too much power: it breaks after ln 3 seconds.
    const { lab } = await build(mains({}, { resistance: 9.6, maxPower: 10 }));
    const { quantities, warnings } = await ask("measure", { lab, quantities: ["r1.power"] });
    within(quantities["r1.power"], 15);
    expect(warnings.join()).toMatch(/^Within the next 2 s, r1 will break/);
    const { quantities: late } = await ask("measure", {
      lab,
      wait: 1.05,
      quantities: ["r1.power"],
    });
    within({ ...late["r1.power"], tolerance: 0.03 }, 15);
  });
});

describe("notices", () => {
  const SHORT = [
    add("s1", "acSupply", { rmsVoltage: 230 }),
    add("a1", "ammeter"),
    ...wires("s1.plus - a1.a", "a1.b - s1.minus"),
  ];

  test("a short circuit is reported although the voltage is 0 at times", async () => {
    const built = await build(SHORT);
    const { lab } = built;
    expect(built.warnings.join()).toMatch(/s1 is short-circuited/);
    for (const wait of [0, 0.02]) {
      const { warnings, events } = await ask("measure", { lab, wait, quantities: ["a1.current"] });
      expect(warnings.join()).toMatch(/s1 is short-circuited/);
      expect(events).toBeUndefined();
    }
    expect((await ask("draw_lab", { lab })).warnings.join()).toMatch(/s1 is short-circuited/);
  });

  test("and only once", async () => {
    const { lab } = await build(SHORT);
    const run = await ask("run_lab", { lab, seconds: 0.1, quantities: ["a1.current"] });
    expect(run.events).toBeUndefined();
    expect(run.warnings.filter((text: string) => /short/.test(text))).toHaveLength(1);
  });

  test("one that begins later is one event", async () => {
    const { lab } = await build([
      add("s1", "acSupply", { frequency: 50 }),
      add("p1", "clock", { frequency: 1 }),
      add("n1", "nmos"),
      add("a1", "ammeter"),
      add("g1", "ground"),
      add("sw1", "switch"),
      ...wires("s1.plus - sw1.a", "sw1.b - a1.a", "a1.b - s1.minus"),
    ]);
    await ask("run_lab", { lab, seconds: 0.5, quantities: ["a1.current"] });
    const shut = { command: "setProp", part: "sw1", name: "closed", value: true };
    await ask("edit_lab", { lab, commands: [shut] });
    const run = await ask("run_lab", { lab, seconds: 0.5, samples: 6, quantities: ["a1.current"] });
    expect(run.warnings.filter((text: string) => /short/.test(text))).toHaveLength(1);
    expect(run.events).toBeUndefined();
  });

  test.each([
    [2, true],
    [0.8, false],
  ])("a protected part with %s times its power", async (load, isTooMuch) => {
    // 12 V at 12 Ω are 12 W on average, and twice that at times.
    const { lab } = await build([
      ...mains({}, { resistance: 12, maxPower: 12 / load }),
      { command: "setScene", settings: { protectParts: true } },
    ]);
    const { warnings = [] } = await ask("measure", { lab, wait: 0.1, quantities: ["r1.power"] });
    expect(warnings.some((text: string) => /r1 is overloaded/.test(text))).toBe(isTooMuch);
    const run = await ask("run_lab", { lab, seconds: 0.1, quantities: ["r1.power"] });
    expect(run.events).toBeUndefined();
    expect(run.warnings?.length ?? 0).toBe(isTooMuch ? 1 : 0);
  });
});

describe("high frequencies", () => {
  const COLD = (frequency: number) => [
    add("s1", "acSupply", { rmsVoltage: 6, frequency, internalResistance: 0 }),
    add("l1", "lamp", { ratedVoltage: 6, ratedPower: 3 }),
    ...wires("s1.plus - l1.a", "l1.b - s1.minus"),
  ];

  test("a cold lamp still gets a warning", async () => {
    const { lab } = await build(COLD(10_000));
    const { warnings, notes } = await ask("measure", { lab, quantities: ["l1.current"] });
    expect(warnings.join()).toMatch(
      /l1\.current is still changing: \d+ ms later it will be 5\d\d mA/,
    );
    expect(notes.join()).toMatch(/only \d+ ms ahead/);
  });

  test("something that breaks as well", async () => {
    const { lab } = await build(mains({ frequency: 10_000 }, { resistance: 10, maxPower: 5 }));
    const { warnings } = await ask("measure", { lab, quantities: ["r1.power"] });
    expect(warnings.join()).toMatch(/r1 will break/);
  });
});

test("the kind of a value does not change while a circuit settles", async () => {
  const { lab } = await build([
    add("s1", "acSupply", { rmsVoltage: 230 }),
    add("t1", "transformer", { primaryTurns: 1000, secondaryTurns: 50, ideal: false }),
    add("r1", "resistor", { resistance: 10, maxPower: 100 }),
    ...wires("s1.plus - t1.primaryA", "t1.primaryB - s1.minus"),
    ...wires("t1.secondaryA - r1.a", "r1.b - t1.secondaryB"),
  ]);
  const { quantities } = await ask("measure", { lab, quantities: ["s1.current", "r1.current"] });
  expect(quantities["s1.current"].shows).toBe("effective");
  expect(quantities["r1.current"].shows).toBe("effective");
});
