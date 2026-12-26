import { describe, expect, test } from "vitest";
import { add, CHARGING, type Data, desk, LOOP, wires } from "./helpers.ts";

const { ask, refused, build } = desk();

const LED = (resistance: number) => [
  add("b1", "battery", { voltage: 9 }),
  add("r1", "resistor", { resistance }),
  add("led1", "led"),
  ...wires("b1.plus - r1.a", "r1.b - led1.anode", "led1.cathode - b1.minus"),
];
const LAMP = [
  add("b1", "battery", { voltage: 6, internalResistance: 0 }),
  add("l1", "lamp", { ratedVoltage: 6, ratedPower: 3 }),
  ...wires("b1.plus - l1.a", "l1.b - b1.minus"),
];

describe("breaking soon", () => {
  test("is told as soon as the circuit is built", async () => {
    // Only a little too much current, so that it takes nearly 3 s.
    const { lab, warnings } = await build(LED(220));
    expect(warnings.join()).toMatch(/^Within the next 3 s, led1 will break.*maxCurrent \(30 mA\)/);
    const measured = await ask("measure", { lab, quantities: ["led1.current"] });
    expect(measured.warnings).toEqual(warnings.map((text: string) => text));
    expect((await ask("draw_lab", { lab })).warnings).toEqual(warnings);
  });

  test("nothing is said about an LED that is all right", async () => {
    const { lab, warnings } = await build(LED(330));
    expect(warnings).toBeUndefined();
    const measured = await ask("measure", { lab, quantities: ["led1.current"] });
    expect(measured.warnings).toBeUndefined();
  });

  test("a sweep tells at which values", async () => {
    const { lab } = await build(LED(330));
    const { warnings, events, rows } = await ask("sweep", {
      lab,
      property: "r1.resistance",
      values: [200, 220, 330],
      quantities: ["led1.current"],
    });
    expect(events).toBeUndefined();
    const text = warnings.join("\n");
    expect(text).toMatch(/At r1\.resistance = 200 Ω: Within the next .* led1 will break/);
    expect(text).toMatch(/At r1\.resistance = 220 Ω: Within the next 2 s, led1 will break/);
    expect(text).not.toMatch(/330|still changing/);
    expect(rows[1][1]).toBeGreaterThan(0.03);
  });
});

describe("still changing", () => {
  test("gives the later values", async () => {
    const { lab } = await build([
      ...CHARGING,
      { command: "setProp", part: "c1", name: "capacitance", value: "1 mF" },
    ]);
    const { warnings } = await ask("measure", { lab, quantities: ["c1.voltage"] });
    const later = (seconds: number) => (10 * (1 - Math.exp(-seconds / 10))).toPrecision(4);
    const [one, ten] = [`${Number(later(1)) * 1000} mV`, `${later(10)} V`];
    expect(warnings.join()).toContain(
      `c1.voltage is still changing: 1 s later it will be ${one}, and 10 s later ${ten}.`,
    );
  });

  test("a heater that warms up slowly", async () => {
    const { lab } = await build([
      add("b1", "battery", { voltage: 12 }),
      add("h1", "heater"),
      ...wires("b1.plus - h1.a", "h1.b - b1.minus"),
    ]);
    const { warnings } = await ask("measure", { lab, quantities: ["h1.temperature"] });
    // 14.4 W heat 100 J/K.
    expect(warnings.join()).toMatch(
      /h1\.temperature is still changing: 10 s later it will be 294\.\d+ K/,
    );
    const late = await ask("measure", { lab, wait: 5000, quantities: ["h1.temperature"] });
    expect(late.quantities["h1.temperature"].value).toBeCloseTo(293.15 + 28.8, 0);
    expect(late.warnings).toBeUndefined();
  });

  test("a description tells it too", async () => {
    const { lab } = await build(LAMP);
    const { description } = await ask("draw_lab", { lab });
    expect(description).toMatch(/l1 .*current 6\.\d+ A \(1 s later 5\d\d(\.\d)? mA\)/);
    expect(description).not.toMatch(/voltage [^,|]*later/);
    const { json } = await ask("export_lab", { lab });
    expect((await ask("create_lab", { lab: json })).contents).toBe(description);
  });
});

describe("going up and down", () => {
  test("an oscillator", async () => {
    // Charges through 2 kΩ, discharges through 1 kΩ: about 480 times per second.
    const { lab } = await build([
      add("b1", "battery", { voltage: 9 }),
      add("n1", "timer555"),
      add("r1", "resistor", { resistance: "1 kΩ" }),
      add("r2", "resistor", { resistance: "1 kΩ" }),
      add("c1", "capacitor", { capacitance: "1 µF" }),
      add("g1", "ground"),
      ...wires(
        "b1.plus - n1.vcc",
        "b1.plus - n1.reset",
        "b1.minus - n1.gnd",
        "b1.minus - g1.point",
      ),
      ...wires("b1.plus - r1.a", "r1.b - n1.discharge", "n1.discharge - r2.a", "r2.b - c1.a"),
      ...wires("c1.a - n1.trigger", "c1.a - n1.threshold", "c1.b - b1.minus"),
    ]);
    const { warnings } = await ask("measure", { lab, quantities: ["c1.voltage"] });
    // Between a third and two thirds of the supply, without the beginning at 0 V.
    expect(warnings.join()).toMatch(
      /c1\.voltage goes up and down between (3|2\.99\d|3\.0\d*) V and (6|5\.99\d|6\.0\d*) V/,
    );
    expect(warnings.join()).not.toMatch(/still changing/);
  });

  test("a slow one", async () => {
    const { lab } = await build([
      add("k1", "clock", { frequency: 0.7 }),
      add("i1", "logicIndicator"),
      ...wires("k1.out - i1.in1"),
    ]);
    const { warnings } = await ask("measure", { lab, quantities: ["i1.lit"] });
    expect(warnings.join()).toMatch(/i1\.lit goes up and down between 0 and 1/);
  });
});

describe("what does not go up and down again and again", () => {
  test("something that swings and dies out", async () => {
    // About 16 times per second, and each time a little less.
    const { lab } = await build([
      add("b1", "battery", { voltage: 10, internalResistance: 0 }),
      add("l1", "inductor", { inductance: 1, resistance: 2 }),
      add("c1", "capacitor", { capacitance: "100 µF" }),
      ...wires("b1.plus - l1.a", "l1.b - c1.a", "c1.b - b1.minus"),
    ]);
    const { warnings } = await ask("measure", { lab, quantities: ["c1.voltage"] });
    expect(warnings.join()).toMatch(
      /c1\.voltage is still changing: 1 s later it will be .* and 10 s later 10 V/,
    );
    expect(warnings.join()).not.toMatch(/up and down/);
    expect((await ask("draw_lab", { lab })).description).not.toMatch(/up and down/);
  });

  test("something that settles with a small ripple", async () => {
    // A fast square wave charges a large capacitor from 0 V.
    const { lab } = await build([
      add("k1", "clock", { frequency: 200 }),
      add("r1", "resistor", { resistance: "10 kΩ" }),
      add("c1", "capacitor", { capacitance: "300 µF" }),
      add("g1", "ground"),
      ...wires("k1.out - r1.a", "r1.b - c1.a", "c1.b - g1.point"),
    ]);
    const { warnings } = await ask("measure", { lab, quantities: ["c1.voltage"] });
    expect(warnings.join()).toMatch(/c1\.voltage is still changing: 1 s later/);
    expect(warnings.join()).not.toMatch(/c1\.voltage goes up and down/);
  });
});

describe("instruments with errors", () => {
  const WITH_ERROR = { command: "setScene", settings: { systematicError: 0.1 } };

  test("a warning tells what they will show", async () => {
    const { lab } = await build([...CHARGING, WITH_ERROR]);
    const quantities = ["c1.voltage"];
    const { warnings } = await ask("measure", { lab, quantities, wait: 1 });
    const [, ten] = /10 s later ([\d.]+) V/.exec(warnings.join()) ?? [];
    const later = await ask("measure", { lab, quantities, wait: 10 });
    expect(Number(ten)).toBeCloseTo(later.quantities["c1.voltage"].value, 3);
    expect(Number(ten)).toBeCloseTo(11, 1);
  });

  test("and how it goes up and down", async () => {
    const { lab } = await build([
      add("k1", "clock", { frequency: 3 }),
      add("r1", "resistor", { resistance: "1 kΩ" }),
      add("g1", "ground"),
      ...wires("k1.out - r1.a", "r1.b - g1.point"),
      WITH_ERROR,
    ]);
    const quantities = ["r1.voltage"];
    const { warnings } = await ask("measure", { lab, quantities });
    const [, most] = /between 0 V and ([\d.]+) V/.exec(warnings.join()) ?? [];
    const run = await ask("run_lab", { lab, seconds: 1, quantities });
    expect(Number(most)).toBeCloseTo(run.quantities["r1.voltage"].max, 3);
    expect(Math.abs(Number(most) - 5)).toBeGreaterThan(0.01);
  });

  test("nothing is more exact than it can be", async () => {
    // The voltage of the coil dies out. What is left is less than its tolerance.
    const { lab } = await build([
      add("b1", "battery", { voltage: 10, internalResistance: 0 }),
      add("r1", "resistor", { resistance: 20 }),
      add("l1", "inductor", { inductance: 1, resistance: 0 }),
      ...wires("b1.plus - r1.a", "r1.b - l1.a", "l1.b - b1.minus"),
    ]);
    const { warnings } = await ask("measure", { lab, quantities: ["l1.voltage"] });
    expect(warnings.join()).toMatch(/l1\.voltage is still changing: 1 s later it will be 0 V\./);
  });
});

describe("messages", () => {
  test("temperatures are in kelvin there too", async () => {
    const { lab } = await build(LAMP);
    const { warnings } = await ask("measure", { lab, quantities: ["l1.temperature"] });
    expect(warnings.join()).toMatch(/\d K/);
    expect(warnings.join()).not.toMatch(/°C/);
  });

  test("a number that has two meanings is refused", async () => {
    const { lab } = await build(LOOP);
    const set = (value: string) => ({
      lab,
      commands: [{ command: "setProp", part: "r1", name: "resistance", value }],
    });
    for (const value of ["10,000 Ω", "4,700", "1,500 kΩ"]) {
      expect(await refused("edit_lab", set(value))).toMatch(/comma/);
    }
    await ask("edit_lab", set("4,7 kΩ"));
    const { quantities } = await ask("measure", { lab, quantities: ["r1.current"] });
    expect(quantities["r1.current"].value).toBeCloseTo(6 / 4700, 5);
    await ask("edit_lab", set("0,125 Ω"));
  });

  test("states have no error of an instrument", async () => {
    const { lab } = await build([
      ...LOOP,
      add("sw1", "switch", { closed: true }),
      { command: "setScene", settings: { systematicError: 0.05 } },
    ]);
    const { quantities } = await ask("measure", { lab, quantities: ["sw1.closed"] });
    expect(quantities["sw1.closed"].value).toBe(1);
  });

  test("a wait that takes too long says where the clock stands", async () => {
    let now = 0;
    let step = 25;
    const slow = desk({
      limits: { calculation: 20_000 },
      clock: () => {
        now += step;
        return now;
      },
    });
    const { lab } = await slow.build([
      add("s1", "acSupply"),
      add("r1", "resistor"),
      ...wires("s1.plus - r1.a", "r1.b - s1.minus"),
    ]);
    const input = { lab, quantities: ["r1.current"] };
    const message = await slow.refused("measure", { ...input, wait: 1e6 });
    const [, time] = /clock stands at ([\d.]+ m?s)/.exec(message) ?? [];
    expect(time).toBeDefined();
    step = 0;
    const { time: after } = await slow.ask("measure", input);
    const seconds = Number.parseFloat(time ?? "") * (time?.endsWith("ms") ? 0.001 : 1);
    expect(Math.abs(after - seconds)).toBeLessThan(0.001 * seconds);
  });
});

describe("points that a part does not use", () => {
  const AND = (props: Data = {}) => [
    add("a1", "and", props),
    ...[1, 2, 3].map((i) => add(`x${i}`, "logicInput", { high: i < 3 })),
    ...wires("x1.out - a1.in1", "x2.out - a1.in2", "x3.out - a1.in3"),
  ];

  test("an input more than the gate has", async () => {
    const { warnings } = await build(AND());
    expect(warnings.join()).toMatch(/a1 does not use a1\.in3.*"inputs".*"three"/);
    const { lab, warnings: none } = await build(AND({ inputs: "three" }));
    expect(none).toBeUndefined();
    const { quantities } = await ask("measure", { lab, quantities: ["a1.out"] });
    expect(quantities["a1.out"].value).toBe(0);
  });

  test("a supply that logic does not need", async () => {
    const { warnings } = await build([
      ...AND({ inputs: "three" }),
      add("b1", "battery", { voltage: 9 }),
      ...wires("b1.plus - a1.vcc", "b1.minus - a1.gnd"),
    ]);
    expect(warnings.join()).toMatch(/a1 does not use a1\.vcc and a1\.gnd.*wiredLogicSupply/);
  });
});

test("a circuit breaker that has tripped", async () => {
  const { lab } = await build([
    add("b1", "battery", { voltage: 12 }),
    add("cb1", "circuitBreaker"),
    add("r1", "resistor", { resistance: 0.5, maxPower: 1000 }),
    ...wires("b1.plus - cb1.a", "cb1.b - r1.a", "r1.b - b1.minus"),
  ]);
  const { warnings } = await ask("measure", { lab, quantities: ["r1.current"] });
  expect(warnings.join()).toMatch(/cb1 has tripped.*tripCurrent \(2 A\)/);
  expect(warnings.join()).not.toMatch(/missing wire/);
  await ask("edit_lab", {
    lab,
    commands: [
      { command: "setProp", part: "r1", name: "resistance", value: 100 },
      { command: "setProp", part: "cb1", name: "closed", value: false },
    ],
  });
  await ask("measure", { lab, wait: 1, quantities: ["r1.current"] });
  const { warnings: none } = await ask("edit_lab", {
    lab,
    commands: [{ command: "setProp", part: "cb1", name: "closed", value: true }],
  });
  expect(none).toBeUndefined();
  await ask("edit_lab", {
    lab,
    commands: [{ command: "setProp", part: "r1", name: "resistance", value: 0.5 }],
  });
  const run = await ask("run_lab", { lab, seconds: 1, quantities: ["r1.current"] });
  expect(
    [...(run.events ?? []).map(({ message }: Data) => message), ...(run.warnings ?? [])].join(),
  ).toMatch(/cb1 has tripped/);
});
