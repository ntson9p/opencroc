import { describe, expect, test } from "vitest";
import { add, CHARGING, type Data, desk, LOOP, wires } from "./helpers.ts";

const { ask, refused, build, call } = desk();

const LAMP = [
  add("b1", "battery", { voltage: 6 }),
  add("l1", "lamp", { ratedVoltage: 6, ratedPower: 1.2 }),
  ...wires("b1.plus - l1.a", "l1.b - b1.minus"),
];
const MAINS = [
  add("s1", "acSupply", { rmsVoltage: 12, frequency: 50, internalResistance: 0 }),
  add("r1", "resistor", { resistance: 100 }),
  ...wires("s1.plus - r1.a", "r1.b - s1.minus"),
];

describe("measure", () => {
  test("every value has a unit, a grade and a tolerance", async () => {
    const { lab } = await build(LOOP);
    const { time, quantities } = await ask("measure", {
      lab,
      quantities: ["r1.current", "r1.voltage"],
    });
    expect(time).toBe(0);
    const { value, unit, grade, tolerance, shows } = quantities["r1.current"];
    expect({ unit, grade, shows }).toEqual({ unit: "A", grade: "checked", shows: "now" });
    expect(Math.abs(value - 6 / 100.01)).toBeLessThan(tolerance);
    expect(tolerance).toBeGreaterThan(0);
    expect(tolerance).toBeLessThan(0.002 * value);
    expect(quantities["r1.voltage"].unit).toBe("V");
  });

  test("a guess has no tolerance", async () => {
    const { lab } = await build(LAMP);
    const { quantities } = await ask("measure", { lab, wait: 3, quantities: ["l1.brightness"] });
    expect(quantities["l1.brightness"]).toMatchObject({ grade: "trendOnly", tolerance: null });
  });

  test("warns if a value is still changing, and says where it goes", async () => {
    const { lab } = await build(LAMP);
    const cold = await ask("measure", { lab, quantities: ["l1.current"] });
    expect(cold.quantities["l1.current"].value).toBeGreaterThan(1);
    expect(cold.warnings.join()).toMatch(/l1\.current is still changing.*"wait"/);
    const warm = await ask("measure", { lab, wait: 3, quantities: ["l1.current"] });
    expect(warm.time).toBe(3);
    expect(warm.quantities["l1.current"].value).toBeCloseTo(0.2, 2);
    expect(warm.warnings).toBeUndefined();
  });

  test("looking ahead does not move the clock or change anything", async () => {
    const { lab } = await build(CHARGING);
    const one = await ask("measure", { lab, wait: 0.5, quantities: ["c1.voltage"] });
    const two = await ask("measure", { lab, quantities: ["c1.voltage"] });
    expect(two).toEqual(one);
    expect(one.quantities["c1.voltage"].value).toBeCloseTo(10 * (1 - Math.exp(-0.5)), 3);
  });

  test("alternating voltages and currents are effective values", async () => {
    const { lab } = await build(MAINS);
    const { quantities, warnings } = await ask("measure", {
      lab,
      quantities: ["r1.current", "r1.power"],
    });
    expect(quantities["r1.current"]).toMatchObject({ shows: "effective", now: 0 });
    expect(quantities["r1.current"].value).toBeCloseTo(0.12, 4);
    expect(quantities["r1.power"].shows).toBe("average");
    expect(quantities["r1.power"].value).toBeCloseTo(1.44, 3);
    expect(warnings).toBeUndefined();
  });

  test("slow alternating supplies are covered as well", async () => {
    const slow = [{ ...MAINS[0], props: { ...(MAINS[0]?.props as Data), frequency: 0.25 } }];
    const { lab } = await build([...slow, ...MAINS.slice(1)]);
    const { quantities } = await ask("measure", { lab, quantities: ["r1.current"] });
    expect(quantities["r1.current"].value).toBeCloseTo(0.12, 4);
  });

  test("values that are only rounding are 0", async () => {
    const { lab } = await build([...LOOP, add("r2", "resistor"), ...wires("r2.a - r1.a")]);
    const { quantities } = await ask("measure", { lab, quantities: ["r2.current"] });
    expect(quantities["r2.current"].value).toBe(0);
  });

  test("every connection point has a potential and a current", async () => {
    const { lab } = await build(LOOP);
    const { quantities } = await ask("measure", {
      lab,
      quantities: ["r1.aPotential", "r1.aCurrent", "b1.plusCurrent"],
    });
    expect(quantities["r1.aPotential"].value).toBeCloseTo(5.9994, 3);
    expect(quantities["r1.aCurrent"].value).toBeGreaterThan(0);
    expect(quantities["b1.plusCurrent"].value).toBeLessThan(0);
  });

  test("a quantity that does not exist is an error that lists the others", async () => {
    const { lab } = await build(LOOP);
    const message = await refused("measure", { lab, quantities: ["r1.colour"] });
    expect(message).toMatch(/voltage, current, power/);
    expect(await refused("measure", { lab, quantities: ["r7.current"] })).toMatch(/b1, r1/);
    expect(await refused("measure", { lab, quantities: ["current"] })).toMatch(/r1\.current/);
  });

  test("errors of instruments are included and announced", async () => {
    const { lab } = await build([
      ...LOOP,
      { command: "setScene", settings: { systematicError: 0.1 } },
    ]);
    const { quantities, notes } = await ask("measure", { lab, quantities: ["r1.current"] });
    expect(quantities["r1.current"].value).toBeCloseTo(1.1 * (6 / 100.01), 5);
    expect(notes.join()).toMatch(/instruments/);
  });

  test("temperatures are in kelvin", async () => {
    const { lab } = await build(LAMP);
    const { quantities } = await ask("measure", { lab, quantities: ["l1.temperature"] });
    expect(quantities["l1.temperature"].unit).toBe("K");
    expect(quantities["l1.temperature"].value).toBeGreaterThan(290);
  });
});

describe("run_lab", () => {
  test("exact values at equal distances", async () => {
    const { lab } = await build(CHARGING);
    const run = await ask("run_lab", { lab, seconds: 5, samples: 11, quantities: ["c1.voltage"] });
    expect(run.time.unit).toBe("s");
    expect(run.time.values).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);
    const { values, min, max, average, final, unit, tolerance, grade } =
      run.quantities["c1.voltage"];
    expect({ unit, grade }).toEqual({ unit: "V", grade: "checked" });
    for (const [i, value] of values.entries()) {
      expect(Math.abs(value - 10 * (1 - Math.exp(-i / 2)))).toBeLessThanOrEqual(tolerance);
    }
    expect(min).toBe(0);
    expect(max).toBe(final);
    expect(final).toBe(values.at(-1));
    const mean = 10 * (1 - (1 - Math.exp(-5)) / 5);
    expect(Math.abs(average - mean)).toBeLessThan(tolerance);
  });

  test("time goes on from call to call, and edits do not reset it", async () => {
    const { lab } = await build(CHARGING);
    await ask("run_lab", { lab, seconds: 1, quantities: ["c1.voltage"] });
    await ask("edit_lab", {
      lab,
      commands: [{ command: "setProp", part: "b1", name: "voltage", value: 0 }],
    });
    const run = await ask("run_lab", { lab, seconds: 1, samples: 2, quantities: ["c1.voltage"] });
    expect(run.time.values).toEqual([1, 2]);
    const start = 10 * (1 - Math.exp(-1));
    expect(run.quantities["c1.voltage"].values[0]).toBeCloseTo(start, 3);
    expect(run.quantities["c1.voltage"].final).toBeCloseTo(start * Math.exp(-1), 3);
    const again = await ask("run_lab", {
      lab,
      seconds: 1,
      samples: 2,
      restart: true,
      quantities: ["c1.voltage"],
    });
    expect(again.time.values).toEqual([0, 1]);
    expect(again.quantities["c1.voltage"].values).toEqual([0, 0]);
  });

  test("the number of samples does not change any result", async () => {
    const finals = await Promise.all(
      [2, 7, 200].map(async (samples) => {
        const { lab } = await build(CHARGING);
        const run = await ask("run_lab", {
          lab,
          seconds: 0.7,
          samples,
          quantities: ["c1.voltage"],
        });
        return run.quantities["c1.voltage"].final;
      }),
    );
    expect(new Set(finals).size).toBe(1);
  });

  test("average and effective value cover whole periods", async () => {
    const { lab } = await build(MAINS);
    const run = await ask("run_lab", {
      lab,
      seconds: 0.093,
      samples: 5,
      quantities: ["r1.current", "r1.power"],
    });
    const current = run.quantities["r1.current"];
    expect(current.average).toBe(0);
    expect(current.effective).toBeCloseTo(0.12, 4);
    expect(current.max).toBeCloseTo(0.12 * Math.SQRT2, 4);
    expect(current.min).toBeCloseTo(-0.12 * Math.SQRT2, 4);
    expect(run.quantities["r1.power"].average).toBeCloseTo(1.44, 3);
    expect(run.quantities["r1.power"].effective).toBeUndefined();
    expect(run.notes.join()).toMatch(/between the samples/);
  });

  test("says when something broke, and why", async () => {
    const { lab } = await build([
      add("b1", "battery", { voltage: 9 }),
      add("led1", "led"),
      ...wires("b1.plus - led1.anode", "led1.cathode - b1.minus"),
    ]);
    const run = await ask("run_lab", { lab, seconds: 2, quantities: ["led1.current"] });
    const [event] = run.events;
    expect(event).toMatchObject({ part: "led1" });
    expect(event.time).toBeGreaterThan(0);
    expect(event.time).toBeLessThanOrEqual(2);
    expect(event.message).toMatch(/broke/);
    expect(event.message).toMatch(/maxCurrent/);
    expect(event.message).toMatch(/replace|restart/);
    expect(run.quantities["led1.current"].final).toBe(0);
  });

  test("a run that takes too long returns what it has", async () => {
    let now = 0;
    let step = 100;
    const slow = desk({
      limits: { calculation: 1000 },
      clock: () => {
        now += step;
        return now;
      },
    });
    const { lab } = await slow.build(MAINS);
    const run = await slow.ask("run_lab", { lab, seconds: 1000, quantities: ["r1.current"] });
    expect(run.stopped.reason).toMatch(/too long|time/);
    expect(run.stopped.time).toBeGreaterThanOrEqual(0);
    expect(run.time.values.at(-1)).toBeLessThanOrEqual(run.stopped.time);
    expect(run.quantities["r1.current"].values).toHaveLength(run.time.values.length);
    step = 0;
    const after = await slow.ask("measure", { lab, quantities: ["r1.power"] });
    expect(after.time).toBe(run.stopped.time);
  });

  test("can be cancelled, and the lab can still be used", async () => {
    const { lab } = await build(MAINS);
    const stop = new AbortController();
    const long = call(
      "run_lab",
      { lab, seconds: 1_000_000, quantities: ["r1.current"] },
      stop.signal,
    );
    const other = await build(LOOP);
    // The other lab answers while the first one is still being calculated.
    await ask("measure", { lab: other.lab, quantities: ["r1.current"] });
    stop.abort();
    expect((await long).isError).toBe(true);
    await ask("measure", { lab, quantities: ["r1.power"] });
  });

  test("wrong numbers are refused with the limit", async () => {
    const { lab } = await build(LOOP);
    const run = { lab, seconds: 1, quantities: ["r1.current"] };
    expect(await refused("run_lab", { ...run, samples: 1000 })).toMatch(/200/);
    expect(await refused("run_lab", { ...run, seconds: -1 })).toMatch(/seconds/);
    expect(await refused("run_lab", { ...run, seconds: "2 A" })).toMatch(/s\b/);
    expect(await refused("run_lab", { lab, seconds: 1 })).toMatch(/quantities/);
  });

  test("times can have units", async () => {
    const { lab } = await build(CHARGING);
    const run = await ask("run_lab", {
      lab,
      seconds: "20 ms",
      samples: 2,
      quantities: ["c1.voltage"],
    });
    expect(run.time.values).toEqual([0, 0.02]);
  });

  test("a circuit without a solution says why and what to do", async () => {
    const { lab } = await build([
      add("b1", "battery", { internalResistance: 0 }),
      ...wires("b1.plus - b1.minus"),
    ]);
    const message = await refused("run_lab", { lab, seconds: 1, quantities: ["b1.current"] });
    expect(message).toMatch(/b1/);
    expect(message).toMatch(/resist/i);
  });
});

describe("sweep", () => {
  test("one row for each value, each from the start", async () => {
    const { lab } = await build(LOOP);
    const sweep = await ask("sweep", {
      lab,
      property: "r1.resistance",
      values: [100, "1 kΩ", "4k7"],
      quantities: ["r1.current", "r1.voltage"],
    });
    expect(sweep.columns).toEqual([
      "r1.resistance (Ω)",
      "r1.current (A)",
      "± r1.current (A)",
      "r1.voltage (V)",
      "± r1.voltage (V)",
    ]);
    expect(sweep.rows.map(([resistance]: number[]) => resistance)).toEqual([100, 1000, 4700]);
    for (const [resistance, current, tolerance] of sweep.rows) {
      expect(Math.abs(current - 6 / (resistance + 0.01))).toBeLessThan(tolerance);
    }
    const { json } = await ask("export_lab", { lab });
    expect(json.scenes[0].parts[1].props.resistance).toBe(100);
  });

  test("does not move the clock of the lab", async () => {
    const { lab } = await build(CHARGING);
    await ask("measure", { lab, wait: 1, quantities: ["c1.voltage"] });
    const sweep = await ask("sweep", {
      lab,
      property: "c1.capacitance",
      values: ["100 µF", "50 µF"],
      wait: 1,
      quantities: ["c1.voltage"],
    });
    expect(sweep.rows[0][1]).toBeCloseTo(10 * (1 - Math.exp(-1)), 3);
    expect(sweep.rows[1][1]).toBeCloseTo(10 * (1 - Math.exp(-2)), 3);
    expect(sweep.warnings.join()).toMatch(/still changing/);
    expect((await ask("measure", { lab, quantities: ["c1.voltage"] })).time).toBe(1);
  });

  test("choices and switches can be swept too", async () => {
    const { lab } = await build([
      add("b1", "battery"),
      add("sw1", "switch"),
      add("r1", "resistor"),
      ...wires("b1.plus - sw1.a", "sw1.b - r1.a", "r1.b - b1.minus"),
    ]);
    const { rows } = await ask("sweep", {
      lab,
      property: "sw1.closed",
      values: [false, true],
      quantities: ["r1.current"],
    });
    expect(rows[0].slice(0, 2)).toEqual([false, 0]);
    expect(rows[1][1]).toBeCloseTo(0.06, 4);
  });

  test("tells at which value something broke", async () => {
    const { lab } = await build([
      add("b1", "battery", { voltage: 9 }),
      add("r1", "resistor", { resistance: 470 }),
      add("led1", "led"),
      ...wires("b1.plus - r1.a", "r1.b - led1.anode", "led1.cathode - b1.minus"),
    ]);
    const sweep = await ask("sweep", {
      lab,
      property: "r1.resistance",
      values: [10, 470],
      wait: 2,
      quantities: ["led1.current"],
    });
    expect(sweep.events).toHaveLength(1);
    expect(sweep.events[0]).toMatch(/^At r1\.resistance = 10 Ω: led1 broke/);
    expect(sweep.rows[0][1]).toBe(0);
    expect(sweep.rows[1][1]).toBeGreaterThan(0.01);
  });

  test("a row that cannot be calculated has no numbers", async () => {
    const { lab } = await build([
      add("b1", "battery", { voltage: 6, internalResistance: 0 }),
      add("b2", "battery", { voltage: 9, internalResistance: 1 }),
      ...wires("b1.plus - b2.plus", "b1.minus - b2.minus"),
    ]);
    const { rows, problems } = await ask("sweep", {
      lab,
      property: "b2.internalResistance",
      values: [0, 1],
      quantities: ["b1.current"],
    });
    expect(rows[0]).toEqual([0, null, null]);
    expect(rows[1][1]).toBeCloseTo(-3, 2);
    expect(problems.join()).toMatch(/b2\.internalResistance = 0 Ω/);
  });

  test("an impossible value is refused before anything is calculated", async () => {
    const { lab } = await build(LOOP);
    const sweep = { lab, property: "r1.resistance", quantities: ["r1.current"] };
    expect(await refused("sweep", { ...sweep, values: [100, -5] })).toMatch(/-5|0\.001/);
    expect(await refused("sweep", { ...sweep, property: "r1.ohms", values: [1] })).toMatch(
      /resistance/,
    );
    const many = Array.from({ length: 101 }, (_, i) => i + 1);
    expect(await refused("sweep", { ...sweep, values: many })).toMatch(/100/);
  });
});

test("the same calls give the same numbers", async () => {
  const answers = await Promise.all(
    [desk(), desk()].map(async ({ ask, build }) => {
      const { lab } = await build(CHARGING);
      const input = { lab, seconds: 0.3, quantities: ["c1.voltage", "r1.current"] };
      return [
        await ask("run_lab", input),
        await ask("measure", { lab, quantities: ["c1.energy"] }),
      ];
    }),
  );
  expect(answers[0]).toEqual(answers[1]);
});
