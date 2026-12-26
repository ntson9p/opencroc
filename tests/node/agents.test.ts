import { describe, expect, test } from "vitest";
import type { Lab } from "../../packages/model/src/index.ts";
import { changed, circuit, without, withProps } from "../agents/circuit.ts";
import { type Attempt, KINDS, numberAfter, type Task } from "../agents/tasks.ts";

// The judge of the test with AI agents must notice every kind of mistake.

const task = (kind: number, variant = 0): Task => {
  const found = KINDS[kind - 1]?.tasks[variant];
  if (!found) throw new Error(`There is no task ${kind}.${variant}.`);
  return found;
};
const wired = (lab: Lab, ...connections: [string, string][]): Lab =>
  changed(lab, (scene) => ({ ...scene, connections }));

/** Every change must be noticed, and named with these words. */
async function rejects(one: Task, good: Attempt, bad: Partial<Attempt>, words: RegExp) {
  const mistakes = await one.judge({ ...good, ...bad });
  expect(mistakes.join("\n")).toMatch(words);
}

describe("numbers in answers", () => {
  test.each([
    ["Battery current: 400 mA", 0.4],
    ["**Battery current: 0.4 A**", 0.4],
    ["Battery current: ≈ 400.0 mA.", 0.4],
    ["Battery current: 1,200 mA", 1.2],
    ["Battery current: 100 mA\n\nBattery current: 400 mA", 0.4],
    ["Battery current: 400", undefined],
    ["Battery current: about four hundred mA", undefined],
    ["The current is 400 mA", undefined],
  ])("%s", (answer, value) => {
    const read = numberAfter(answer, "Battery current", "A");
    if (value === undefined) expect(read).toBeUndefined();
    else expect(read).toBeCloseTo(value, 9);
  });

  test("ohms and seconds", () => {
    expect(numberAfter("Resistor: 1.2 kΩ", "Resistor", "Ω")).toBeCloseTo(1200, 9);
    expect(numberAfter("Resistor: 470 ohms", "Resistor", "Ω")).toBeCloseTo(470, 9);
    expect(numberAfter("Measured: 4.71 s", "Measured", "s")).toBeCloseTo(4.71, 9);
    expect(numberAfter("Measured: 4710 ms", "Measured", "s")).toBeCloseTo(4.71, 9);
  });
});

describe("two lamps in parallel", () => {
  const lamp = { ratedVoltage: 6, ratedPower: 1.2 };
  const parts = [
    ["b1", "battery", { voltage: 6 }],
    ["l1", "lamp", lamp],
    ["l2", "lamp", lamp],
  ] as const;
  const wires = ["b1.plus - l1.a", "l1.b - b1.minus", "b1.plus - l2.a", "l2.b - b1.minus"];
  const good: Attempt = {
    answer: "Battery current: 400 mA",
    lab: circuit("Lamps", parts, wires),
    calls: [],
  };

  test("accepts the right circuit, also with an ammeter", async () => {
    expect(await task(1).judge(good)).toEqual([]);
    const lab = circuit(
      "Lamps",
      [...parts, ["a1", "ammeter", {}]],
      ["b1.plus - a1.a", "a1.b - l1.a", "l1.b - b1.minus", "a1.b - l2.a", "l2.b - b1.minus"],
    );
    expect(await task(1).judge({ ...good, lab })).toEqual([]);
  });

  test("notices everything that is wrong", async () => {
    const one = task(1);
    await rejects(one, good, { answer: "Battery current: 200 mA" }, /answer is 0.2 A/);
    // The current at the moment of switching on.
    await rejects(one, good, { answer: "Battery current: 4 A" }, /answer is 4 A/);
    await rejects(one, good, { answer: "It is 400 mA." }, /answer is undefined/);
    const series: Lab = wired(
      good.lab,
      ["b1.plus", "l1.a"],
      ["l1.b", "l2.a"],
      ["l2.b", "b1.minus"],
    );
    await rejects(one, good, { lab: series }, /Without l2, l1 has .*e-12 A/);
    await rejects(one, good, { lab: without(good.lab, "l2") }, /1 lamps instead of 2/);
    await rejects(one, good, { lab: withProps(good.lab, "b1", { voltage: 9 }) }, /has 9 V/);
    await rejects(one, good, { lab: withProps(good.lab, "l2", { ratedPower: 3 }) }, /l2 is rated/);
  });
});

describe("a resistor for an LED", () => {
  // By hand: (9 V − 1.9 V) / 15 mA, a little more because the LED has less than at 20 mA.
  const good: Attempt = {
    answer: "Resistor: 474 Ω",
    lab: circuit(
      "LED",
      [
        ["b1", "battery", { voltage: 9 }],
        ["r1", "resistor", { resistance: 474 }],
        ["d1", "led", { colour: "red", forwardVoltage: 1.9 }],
      ],
      ["b1.plus - r1.a", "r1.b - d1.anode", "d1.cathode - b1.minus"],
    ),
    calls: [],
  };

  test("accepts the right resistor, also the next one that shops have", async () => {
    expect(await task(2).judge(good)).toEqual([]);
    expect(await task(2).judge({ ...good, answer: "Resistor: 470 Ω" })).toEqual([]);
  });

  test("notices everything that is wrong", async () => {
    const one = task(2);
    await rejects(one, good, { answer: "Resistor: 600 Ω" }, /600 Ω gives 0.01/);
    await rejects(one, good, { answer: "470 should do." }, /names no resistor/);
    const lab = (id: string, props: Record<string, number | string>) => ({
      lab: withProps(good.lab, id, props),
    });
    await rejects(one, good, lab("r1", { resistance: 100 }), /saved LED has/);
    await rejects(one, good, lab("d1", { forwardVoltage: 3 }), /LED is red with 3 V/);
    await rejects(one, good, lab("d1", { colour: "blue" }), /LED is blue/);
    await rejects(one, good, lab("b1", { voltage: 6 }), /has 6 V instead of 9 V/);
    const reversed = wired(
      good.lab,
      ["b1.plus", "r1.a"],
      ["r1.b", "d1.cathode"],
      ["d1.anode", "b1.minus"],
    );
    await rejects(one, good, { lab: reversed }, /saved LED has -?\d/);
  });
});

describe("a time constant", () => {
  const good: Attempt = {
    answer: "Measured: 4.71 s\nTheory: 4.7 s",
    lab: circuit(
      "RC",
      [
        ["b1", "battery", { voltage: 9 }],
        ["r1", "resistor", { resistance: 47_000 }],
        ["c1", "capacitor", { capacitance: 1e-4 }],
      ],
      ["b1.plus - r1.a", "r1.b - c1.a", "c1.b - b1.minus"],
    ),
    calls: [{ name: "run_lab", input: { lab: "x", seconds: 20, quantities: ["v1.voltage"] } }],
  };

  test("accepts the right measurement, also with an open switch", async () => {
    expect(await task(3).judge(good)).toEqual([]);
    const lab = circuit(
      "RC",
      [
        ["b1", "battery", { voltage: 9 }],
        ["r1", "resistor", { resistance: 47_000 }],
        ["c1", "capacitor", { capacitance: 1e-4 }],
        ["s", "switch"],
      ],
      ["b1.plus - s.a", "s.b - r1.a", "r1.b - c1.a", "c1.b - b1.minus"],
    );
    expect(await task(3).judge({ ...good, lab })).toEqual([]);
  });

  test("notices everything that is wrong", async () => {
    const one = task(3);
    await rejects(one, good, { answer: "Measured: 5 s\nTheory: 4.7 s" }, /answer is 5 s/);
    await rejects(one, good, { answer: "Measured: 4.7 s\nTheory: 5 s" }, /theory is 5 s/);
    await rejects(one, good, { answer: "Both are 4.7 s." }, /answer is undefined/);
    await rejects(one, good, { calls: [] }, /only calculated/);
    const calls = [{ name: "describe_part", input: { types: ["capacitor"] } }];
    await rejects(one, good, { calls }, /only calculated/);
    // One look at the beginning shows nothing about time.
    const look = [{ name: "measure", input: { quantities: ["c1.voltage"] } }];
    await rejects(one, good, { calls: look }, /only calculated/);
    const larger = withProps(good.lab, "c1", { capacitance: 2e-4 });
    await rejects(one, good, { lab: larger }, /saved circuit has 9.4/);
    // The capacitor is charged at once, because the resistor is beside it.
    const wrong = wired(
      good.lab,
      ["b1.plus", "c1.a"],
      ["c1.b", "b1.minus"],
      ["b1.plus", "r1.a"],
      ["r1.b", "b1.minus"],
    );
    await rejects(one, good, { lab: wrong }, /saved circuit has/);
  });
});

describe("a broken circuit", () => {
  const given = (variant: number): Lab => {
    const [lab] = Object.values(task(4, variant).given);
    if (!lab) throw new Error("The task gives no circuit.");
    return lab;
  };
  const rewired = (variant: number, ...wires: string[]): Lab =>
    wired(given(variant), ...wires.map((wire) => wire.split(" - ") as [string, string]));

  const repairs: [variant: number, cause: string, lab: Lab][] = [
    [
      0,
      "the LED d1 was connected backwards, so it blocked the current.",
      rewired(0, "b1.plus - sw1.a", "sw1.b - r1.a", "r1.b - d1.anode", "d1.cathode - b1.minus"),
    ],
    [
      1,
      "a wire between the lamp and the ammeter was missing.",
      rewired(1, "b1.plus - sw1.a", "sw1.b - l1.a", "l1.b - a1.a", "a1.b - b1.minus"),
    ],
    [
      2,
      "a wire short-circuited the lamp.",
      rewired(2, "b1.plus - l1.a", "l1.b - sw1.a", "sw1.b - b1.minus"),
    ],
    [3, "the resistor r1 was far too large.", withProps(given(3), "r1", { resistance: 15 })],
    [
      4,
      "the lamp was rated for 3 V, so 12 V burnt it out.",
      withProps(given(4), "b1", { voltage: 3 }),
    ],
  ];

  test.each(repairs)("accepts the repair of fault %i", async (variant, cause, lab) => {
    const answer = `I found it.\n\n**Cause:** ${cause}`;
    expect(await task(4, variant).judge({ answer, lab, calls: [] })).toEqual([]);
  });

  test.each(repairs)("notices if fault %i is still there", async (variant, cause) => {
    const answer = `Cause: ${cause}`;
    const mistakes = await task(4, variant).judge({ answer, lab: given(variant), calls: [] });
    expect(mistakes.length).toBeGreaterThan(0);
  });

  test("accepts a new lamp with another name", async () => {
    const lab = changed(withProps(given(4), "b1", { voltage: 3 }), (scene) =>
      JSON.parse(JSON.stringify(scene).replaceAll('"l1', '"lamp1')),
    );
    const answer = "Cause: 12 V burnt the lamp out, which was rated for 3 V.";
    expect(await task(4, 4).judge({ answer, lab, calls: [] })).toEqual([]);
  });

  test("notices everything else that is wrong", async () => {
    const [, , , [, , lab] = []] = repairs;
    if (!lab) throw new Error("There is no such repair.");
    const one = task(4, 3);
    const good: Attempt = { answer: "Cause: r1 was too large.", lab, calls: [] };
    expect(await one.judge(good)).toEqual([]);
    await rejects(one, good, { answer: "r1 was too large." }, /no line with "Cause:"/);
    await rejects(one, good, { answer: "Cause: the battery was empty." }, /does not name/);
    await rejects(one, good, { lab: without(lab, "r1") }, /A circuit.resistor is not there/);
    await rejects(one, good, { lab: withProps(lab, "r1", { resistance: 200 }) }, /l1 has 0.0/);
    await rejects(one, good, { lab: withProps(lab, "r1", { resistance: 0.1 }) }, /l1 has 0.2\d+ A/);
  });
});
