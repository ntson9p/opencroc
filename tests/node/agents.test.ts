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
    expect(numberAfter("Resistor: 0.474 KΩ", "Resistor", "Ω")).toBeCloseTo(474, 9);
    expect(numberAfter("Resistor: 0.0012 MΩ", "Resistor", "Ω")).toBeCloseTo(1200, 9);
    expect(numberAfter("Measured: 4.71 seconds", "Measured", "s")).toBeCloseTo(4.71, 9);
    expect(numberAfter("Measured: 4.71 ± 0.01 s", "Measured", "s")).toBeCloseTo(4.71, 9);
    expect(numberAfter("Measured: τ ≈ 4.71 s", "Measured", "s")).toBeCloseTo(4.71, 9);
    expect(numberAfter("Battery current: 0.4 amperes", "Battery current", "A")).toBe(0.4);
    // Those are other things.
    expect(numberAfter("Measured: 4.71 steps", "Measured", "s")).toBeUndefined();
    expect(numberAfter("Measured: 4.71 V/s", "Measured", "s")).toBeUndefined();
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

  // Sentences as agents write them, and the variant of the fault that they are about.
  const right: [variant: number, cause: string][] = [
    [0, "The LED (d1) was connected backwards, so it blocked the current."],
    [0, "The LED's polarity was reversed: its cathode faced the positive side."],
    [0, "d1 was wired the wrong way round; an LED only conducts from anode to cathode."],
    [0, "The LED was in reverse bias because its anode was joined to the battery's minus."],
    [0, "The LED was flipped."],
    [1, "There was no connection between the lamp and the ammeter, so no current could flow."],
    [1, "The lamp's terminal l1.b was left unwired, so the circuit was open."],
    [1, "l1.b and a1.a were not connected to each other, which left a gap in the loop."],
    [1, "The wire from the lamp to the ammeter was missing, although the switch was closed."],
    [1, "The circuit was broken between the lamp and the ammeter."],
    [1, "The circuit was open: even with the switch closed, the lamp had no path to the battery."],
    [2, "An extra wire connected both ends of the lamp together, so it had no voltage."],
    [2, "A wire bypassed the lamp and short-circuited the battery."],
    [2, "Both terminals of the lamp were on the plus side of the battery."],
    [2, "The wire from l1.a to sw1.a was parallel to the lamp, so the current went around it."],
    [3, "The resistor r1 (15 kΩ) was far too large, so the current was too small."],
    [3, "The 15 kΩ resistor limited the current to 0.6 mA, too little for the lamp."],
    [3, "The series resistance was too high for the lamp."],
    [3, "The resistor was 15 kΩ instead of 15 Ω, so far too little current reached the lamp."],
    [
      3,
      "The 15 kΩ resistor was limiting the current to a value far too small for the lamp to glow.",
    ],
    [3, "r1 was much too large: with 15 kΩ, the current is too low."],
    [4, "The 12 V battery destroyed the 3 V lamp."],
    [4, "The lamp's rated voltage of 3 V was too low for the 12 V battery, so it burned out."],
    [4, "The lamp's rating (3 V) is far too low for 12 V, so its filament blew."],
    [4, "The lamp was too weak for the 12 V battery and burned out."],
    [4, "The lamp is rated for only 3 V, so 12 V made its filament burn out."],
    [4, "The battery's voltage was too high for the lamp, which blew at once."],
  ];
  const wrong: [variant: number, cause: string][] = [
    [0, "The battery was empty."],
    [0, "The switch was open and the LED was the wrong way round."],
    [0, "The resistor was connected the wrong way round."],
    [1, "The lamp l1 was broken."],
    [1, "The switch sw1 was open, so the lamp had no current."],
    [1, "The lamp was short-circuited because a wire was missing."],
    [1, "The ammeter was the wrong way round."],
    [2, "The lamp was burnt out by a short circuit."],
    [2, "The lamp was not connected."],
    [2, "The switch was open."],
    [3, "The resistor r1 of 15 kΩ was too small."],
    [3, "The resistance was too low for the lamp."],
    [3, "The resistor r1 is broken, so far too little current flows."],
    [3, "The resistor r1 was burnt out, and too little current reached the lamp."],
    [3, "The 15 kΩ of r1 were much too low to limit the current."],
    [3, "The battery of 9 V was too weak for r1."],
    [3, "The lamp was broken because r1 limits nothing."],
    [4, "The switch was open, so the lamp was not lit."],
    [4, "The voltage was too low for the lamp."],
    [4, "The lamp burned out because the battery's voltage was too low for its rating."],
    [4, "The lamp blew because the battery was too weak."],
    [4, "The lamp was short-circuited and burnt out."],
  ];
  const repaired = (variant: number) => {
    const lab = repairs[variant]?.[2];
    if (!lab) throw new Error("There is no such repair.");
    return lab;
  };

  test.each(right)("%i accepts: %s", async (variant, cause) => {
    const answer = `Cause: ${cause}`;
    const lab = repaired(variant);
    expect(await task(4, variant).judge({ answer, lab, calls: [] })).toEqual([]);
  });

  test.each(wrong)("%i refuses: %s", async (variant, cause) => {
    const answer = `Cause: ${cause}`;
    const lab = repaired(variant);
    const mistakes = await task(4, variant).judge({ answer, lab, calls: [] });
    expect(mistakes.join()).toMatch(/does not name the cause|names a wrong cause/);
  });

  test("notices a repair that leaves parts out of the circuit", async () => {
    // The lamp glows, but the switch and the ammeter do nothing.
    const lab = rewired(
      1,
      "b1.plus - l1.a",
      "l1.b - b1.minus",
      "b1.plus - sw1.a",
      "a1.b - b1.minus",
    );
    const answer = "Cause: a wire between the lamp and the ammeter was missing.";
    const mistakes = await task(4, 1).judge({ answer, lab, calls: [] });
    expect(mistakes.join("\n")).toMatch(/switch .*not part of the circuit/);
    expect(mistakes.join("\n")).toMatch(/ammeter .*not part of the circuit/);
  });

  test("accepts one more resistor, and a voltmeter beside the lamp", async () => {
    const answer = "Cause: 12 V burnt out the lamp, which is rated for 3 V.";
    for (const [id, type, props, wires] of [
      ["r1", "resistor", { resistance: 45, maxPower: 5 }, ["l1.b - r1.a", "r1.b - b1.minus"]],
      ["v1", "voltmeter", {}, ["l1.b - b1.minus", "v1.a - l1.a", "v1.b - l1.b"]],
    ] as const) {
      const start = rewired(4, "b1.plus - sw1.a", "sw1.b - l1.a", ...wires);
      const lower = id === "v1" ? withProps(start, "b1", { voltage: 3 }) : start;
      const lab = changed(lower, (scene) => ({
        ...scene,
        parts: [...scene.parts, { id, type: `circuit.${type}`, at: [80, 0], props }],
      }));
      expect(await task(4, 4).judge({ answer, lab, calls: [] })).toEqual([]);
    }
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
