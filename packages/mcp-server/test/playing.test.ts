import { describe, expect, test } from "vitest";
import { add, CHARGING, desk, LOOP, wires } from "./helpers.ts";

const SECOND = 1e9;

const LAMP = [
  add("b1", "battery", { voltage: 6 }),
  add("l1", "lamp"),
  ...wires("b1.plus - l1.a", "l1.b - b1.minus"),
];

/** Nanoseconds at the end of a piece. */
const endOf = ({ time, every, frames }: { time: number; every: number; frames: number }) =>
  time + every * frames;

describe("play_lab", () => {
  test("gives the scene to a view that does not know it", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(LOOP);
    const first = await ask("play_lab", { lab });
    expect(first).toMatchObject({ version, level: "standard", scene: { id: "s1" }, images: {} });
    const again = await ask("play_lab", { lab, version });
    expect(again).not.toHaveProperty("scene");
  });

  test("shows this moment, and what only has the right trend", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(LAMP);
    const quantities = ["l1.current", "l1.brightness", "b1.voltage"];
    const sums = [
      [
        [0, 2],
        [2, 1],
      ],
    ];
    const now = await ask("play_lab", { lab, version, quantities, sums });
    expect(now).toMatchObject({ time: 0, frames: 1, alternating: [0, 0, 0, 0], trends: [1] });
    const { quantities: measured } = await ask("measure", { lab, quantities });
    expect(now.values[0]).toBe(measured["l1.current"].value);
    expect(now.values[3]).toBeCloseTo(2 * now.values[0] + now.values[2], 4);
  });

  test("plays in frames, and the clock stands at the end", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(CHARGING);
    const quantities = ["c1.voltage", "r1.broken"];
    const piece = await ask("play_lab", { lab, version, quantities, seconds: 1 });
    expect(piece).toMatchObject({ time: 0, every: 45e6, frames: 22 });
    expect(piece.values[0]).toHaveLength(22);
    expect(piece.readings[0]).toHaveLength(8);
    // What does not change is one number.
    expect(piece.values[1]).toBe(0);
    const rises = piece.values[0].every((v: number, i: number, all: number[]) =>
      i === 0 ? v > 0 : v > (all[i - 1] ?? 0),
    );
    expect(rises).toBe(true);
    const { time } = await ask("measure", { lab, quantities: ["c1.voltage"] });
    expect(time).toBeCloseTo(endOf(piece) / SECOND, 9);
  });

  test("goes back to the moment that the user sees", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(CHARGING);
    const quantities = ["c1.voltage"];
    const first = await ask("play_lab", { lab, version, quantities, seconds: 1 });
    const second = await ask("play_lab", { lab, version, quantities, seconds: 1 });
    expect(second.time).toBe(endOf(first));
    // The user pauses in the middle of the first piece.
    const now = 0.4 * SECOND;
    const paused = await ask("play_lab", { lab, version, quantities, now });
    expect(paused.time).toBe(now);
    const straight = desk();
    const { lab: other } = await straight.build(CHARGING);
    const exact = await straight.ask("measure", { lab: other, quantities, wait: 0.4 });
    expect(paused.values[0]).toBeCloseTo(exact.quantities["c1.voltage"].value, 3);
  });

  test("does not go back to before the last change", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(CHARGING);
    const quantities = ["c1.voltage"];
    await ask("play_lab", { lab, version, quantities, seconds: 1 });
    const commands = [{ command: "setProp", part: "b1", name: "voltage", value: 5 }];
    const input = { lab, version, quantities, commands, now: 0.4e9, seconds: 1 };
    const changed = await ask("play_lab", input);
    const back = { lab, version: changed.version, quantities, now: 0.3e9 };
    expect(await ask("play_lab", back)).toMatchObject({ time: 0.4e9 });
  });

  test("the clock of the agent counts, if it was used meanwhile", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(CHARGING);
    const first = await ask("play_lab", {
      lab,
      version,
      quantities: ["c1.voltage"],
      seconds: 1,
    });
    await ask("run_lab", { lab, seconds: 2, quantities: ["c1.voltage"] });
    const next = await ask("play_lab", { lab, version, quantities: ["c1.voltage"], now: 0.5e9 });
    expect(next.time).toBeCloseTo(endOf(first) + 2 * SECOND, 0);
  });

  test("a switch acts at the moment that the user sees", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build([
      add("b1", "battery", { voltage: 6 }),
      add("sw", "switch"),
      add("r1", "resistor", { resistance: 100 }),
      ...wires("b1.plus - sw.a", "sw.b - r1.a", "r1.b - b1.minus"),
    ]);
    const quantities = ["r1.current"];
    await ask("play_lab", { lab, version, quantities, seconds: 1 });
    const commands = [{ command: "setProp", part: "sw", name: "closed", value: true }];
    const input = { lab, version, quantities, commands, now: 0.25e9, seconds: 0.4 };
    const next = await ask("play_lab", input);
    expect(next).toMatchObject({ version: version + 1, time: 0.25e9 });
    expect(next.scene.parts[1].props).toEqual({ closed: true });
    expect(next.values[0]).toBeCloseTo(0.06, 4);
    // The agent measures the same lab.
    const measured = await ask("measure", { lab, quantities });
    expect(measured.time).toBeCloseTo(endOf(next) / SECOND, 9);
    expect(measured.time).toBeCloseTo(0.65, 1);
    expect(measured.quantities["r1.current"].value).toBeCloseTo(0.06, 4);
  });

  test("gives only the scene if somebody else has changed it", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(LOOP);
    await ask("edit_lab", { lab, commands: [{ command: "removePart", part: "r1" }] });
    const next = await ask("play_lab", { lab, version, quantities: ["r1.current"], seconds: 1 });
    expect(next).toMatchObject({ version: version + 1, time: 0, values: [] });
    expect(next.scene.parts).toHaveLength(1);
  });

  test("starts again at 0", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(CHARGING);
    await ask("play_lab", { lab, version, quantities: ["c1.voltage"], seconds: 2 });
    const next = await ask("play_lab", {
      lab,
      version,
      quantities: ["c1.voltage"],
      restart: true,
    });
    expect(next).toMatchObject({ time: 0, values: [0] });
  });

  test("effective values for alternating current, as in the app", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build([
      add("s1", "acSupply", { rmsVoltage: 12 }),
      add("r1", "resistor", { resistance: 1000 }),
      ...wires("s1.plus - r1.a", "r1.b - s1.minus"),
    ]);
    const quantities = ["r1.voltage", "r1.power"];
    const { readings, alternating } = await ask("play_lab", {
      lab,
      version,
      quantities,
      seconds: 1,
    });
    const last = (one: number | number[]) => (Array.isArray(one) ? one.at(-1) : one);
    expect(last(alternating[0])).toBe(1);
    expect(last(alternating[1])).toBe(0);
    expect(last(readings[0])).toBeCloseTo(12, 1);
    expect(last(readings[1])).toBeCloseTo(0.144, 3);
  });

  test("nothing can be built or removed", async () => {
    const { refused, build } = desk();
    const { lab } = await build(LOOP);
    const commands = [{ command: "removePart", part: "l1" }];
    expect(await refused("play_lab", { lab, commands })).toMatch(/setProp/);
  });

  test("a scene that cannot be calculated has a problem with a code", async () => {
    const { ask, build } = desk();
    const { lab } = await build([
      add("b1", "battery", { voltage: 6, internalResistance: 0 }),
      add("b2", "battery", { voltage: 9, internalResistance: 0 }),
      ...wires("b1.plus - b2.plus", "b1.minus - b2.minus"),
    ]);
    const shown = await ask("play_lab", { lab });
    expect(shown.problem.code).toBe("circuit.conflict");
    expect(shown.scene.parts).toHaveLength(2);
  });

  test("a user can undo what cannot be calculated", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build([
      add("b1", "battery", { voltage: 6, internalResistance: 0 }),
      add("r1", "resistor", { resistance: 100 }),
      add("b2", "battery", { voltage: 9, internalResistance: 1 }),
      ...wires("b1.plus - r1.a", "r1.b - b1.minus", "b1.plus - b2.plus"),
      ...wires("b2.minus - b1.minus"),
    ]);
    const quantities = ["r1.current"];
    const set = (value: number) => [
      { command: "setProp", part: "b2", name: "internalResistance", value },
    ];
    await ask("play_lab", { lab, version, quantities, seconds: 1 });
    const now = 0.2 * SECOND;
    const bad = await ask("play_lab", {
      lab,
      version,
      now,
      quantities,
      commands: set(0),
    });
    expect(bad).toMatchObject({ time: now, problem: { code: "circuit.conflict" } });
    const input = { lab, version: bad.version, now, quantities };
    // Looking again does not help.
    expect(await ask("play_lab", input)).toMatchObject({ time: now, problem: {} });
    const good = await ask("play_lab", { ...input, commands: set(1) });
    expect(good).not.toHaveProperty("problem");
    expect(good.time).toBe(now);
    expect(good.values[0]).toBeCloseTo(0.06, 6);
  });

  test("a slow calculation gives a shorter piece", async () => {
    let now = 0;
    let step = 0;
    const slow = desk({
      clock: () => {
        now += step;
        return now;
      },
    });
    const { lab, version } = await slow.build(CHARGING);
    const input = { lab, version, quantities: ["c1.voltage", "b1.voltage"], seconds: 1 };
    const lengths = new Set<number>();
    for (step of [15, 20, 25, 30, 40, 60, 100, 150]) {
      const { frames, values, readings, notices } = await slow.ask("play_lab", input);
      lengths.add(frames);
      expect(frames).toBeLessThan(22);
      expect(notices.length).toBeGreaterThan(0);
      // Instruments never wait for a third frame that does not come.
      expect(readings[1]).toBe(10);
      const [shown, last] = [readings[0], values[0]].map((one) => [one].flat().at(-1));
      expect(shown).toBeGreaterThan(0);
      // The voltage rises by up to 10 V/s, and they show the average of a tenth of a second.
      expect(Math.abs(shown - last)).toBeLessThan(0.5);
    }
    expect([...lengths].some((one) => one < 3)).toBe(true);
  });

  test("gives what an oscilloscope sees from the beginning of a piece on", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build([
      add("s1", "acSupply", { rmsVoltage: 10, frequency: 50 }),
      add("r1", "resistor", { resistance: 1000 }),
      ...wires("s1.plus - r1.a", "r1.b - s1.minus"),
    ]);
    const input = { lab, version, quantities: ["r1.voltage"], recorded: ["r1.voltage"] };
    const { recorded, time, every, frames } = await ask("play_lab", { ...input, seconds: 1 });
    const [voltages = []] = recorded.channels;
    expect(recorded.times.length).toBeLessThanOrEqual(1000);
    expect(voltages).toHaveLength(recorded.times.length);
    expect(recorded.times[0]).toBeLessThan(time / SECOND + 0.01);
    expect(Math.max(...voltages)).toBeCloseTo(10 * Math.SQRT2, 1);
    for (const [i, t] of recorded.times.entries()) {
      expect(voltages[i]).toBeCloseTo(10 * Math.SQRT2 * Math.sin(2 * Math.PI * 50 * t), 0);
    }
    // Looking ahead does not move the clock.
    const { time: after } = await ask("measure", { lab, quantities: ["r1.voltage"] });
    expect(after).toBeCloseTo((time + every * frames) / SECOND, 9);
  });

  test("an oscilloscope never shows a wave that is not there", async () => {
    const { ask, build } = desk();
    // 5 kHz, which 1,000 points in 0.4 s could not show.
    const fast = add("s1", "signalGenerator", { amplitude: 2, frequency: 5000 });
    for (const others of [[], [add("s2", "acSupply", { frequency: 50 })]]) {
      const { lab, version } = await build([
        fast,
        add("r1", "resistor", { resistance: 1000 }),
        ...wires("s1.plus - r1.a", "r1.b - s1.minus"),
        ...others,
      ]);
      const input = { lab, version, quantities: ["r1.voltage"], recorded: ["r1.voltage"] };
      const { recorded } = await ask("play_lab", input);
      const [voltages = []] = recorded.channels;
      const rises = voltages.flatMap((now: number, i: number) => {
        const before = voltages[i - 1] ?? now;
        const step = recorded.times[i] - recorded.times[i - 1];
        return before <= 0 && now > 0 ? [recorded.times[i] - (step * now) / (now - before)] : [];
      });
      expect(rises.length).toBeGreaterThan(5);
      const period = (rises.at(-1) - rises[0]) / (rises.length - 1);
      expect(period).toBeCloseTo(1 / 5000, 8);
    }
  });

  test("twenty oscilloscopes are not too many", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build([
      add("s1", "acSupply", { rmsVoltage: 10 }),
      ...Array.from({ length: 20 }, (_, i) => add(`o${i}`, "oscilloscope")),
    ]);
    const recorded = Array.from({ length: 20 }, (_, i) => [`o${i}.channel1`, `o${i}.channel2`]);
    const quantities = ["s1.voltage"];
    const input = { lab, version, quantities, recorded: recorded.flat(), seconds: 1 };
    const reply = await ask("play_lab", input);
    expect(reply.recorded.channels).toHaveLength(40);
    expect(reply.recorded.channels[39].length).toBeGreaterThan(100);
    expect(JSON.stringify(reply).length).toBeLessThan(500_000);
  });

  test("a short circuit with alternating current is told while it runs and while it stands", async () => {
    const { ask, build } = desk();
    for (const frequency of [50, 60, 1000, 0.5]) {
      const { lab, version } = await build([
        add("s1", "acSupply", { rmsVoltage: 12, frequency }),
        add("a1", "ammeter"),
        ...wires("s1.plus - a1.a", "a1.b - s1.minus"),
      ]);
      const quantities = ["a1.current"];
      const codes = ({ notices }: { notices: { notices: { code: string }[] }[] }) =>
        notices.at(-1)?.notices.map(({ code }) => code);
      const still = await ask("play_lab", { lab, version, quantities });
      expect(codes(still), `${frequency} Hz`).toContain("circuit.shortCircuit");
      const running = await ask("play_lab", { lab, version, quantities, seconds: 1 });
      expect(codes(running), `${frequency} Hz`).toContain("circuit.shortCircuit");
      // At 50 Hz, it does not come and go.
      if (frequency >= 50) expect(running.notices).toHaveLength(1);
    }
  });

  test("tells when something happens, not only at the end", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build([
      add("b1", "battery", { voltage: 12 }),
      add("r1", "resistor", { resistance: 10, maxPower: 10 }),
      ...wires("b1.plus - r1.a", "r1.b - b1.minus"),
    ]);
    const quantities = ["r1.broken"];
    const { values, every, notices } = await ask("play_lab", {
      lab,
      version,
      quantities,
      seconds: 5,
    });
    const at = values[0].findIndex((broken: number) => broken === 1) * every;
    const { after } = notices.find((one: { notices: { code: string }[] }) =>
      one.notices.some(({ code }) => code === "circuit.broken"),
    );
    expect(after).toBeGreaterThanOrEqual(at);
    expect(after - at).toBeLessThan(0.15 * SECOND);
  });

  test("the dots of alternating current move, at 50 and at 60 Hz", async () => {
    const { ask, build } = desk();
    for (const frequency of [50, 60]) {
      const { lab, version } = await build([
        add("s1", "acSupply", { rmsVoltage: 10, frequency }),
        add("r1", "resistor", { resistance: 10, maxPower: 100 }),
        ...wires("s1.plus - r1.a", "r1.b - s1.minus"),
      ]);
      const quantities = ["r1.current"];
      const { values } = await ask("play_lab", { lab, version, quantities, seconds: 1 });
      expect(Math.max(...values[0])).toBeGreaterThan(0.05);
      expect(Math.min(...values[0])).toBeLessThan(-0.05);
    }
  });

  test("a counter shows whole numbers, and trends are marked, also while it runs", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build([
      add("s1", "acSupply", { rmsVoltage: 6 }),
      add("l1", "lamp"),
      add("k1", "clock", { frequency: 20 }),
      add("n1", "binaryCounter"),
      ...wires("s1.plus - l1.a", "l1.b - s1.minus", "k1.out - n1.clock"),
    ]);
    const quantities = ["n1.count", "l1.brightness"];
    const input = { lab, version, quantities, seconds: 1 };
    const { readings, trends } = await ask("play_lab", input);
    expect(readings[0].every(Number.isInteger)).toBe(true);
    expect(new Set(readings[0]).size).toBeGreaterThan(4);
    expect(trends).toEqual([1]);
  });

  test("only the view that has used the clock last can set it back", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(CHARGING);
    const [one, other] = ["one", "other"].map((view) => ({
      ...{ lab, version, view },
      quantities: ["c1.voltage"],
    }));
    const first = await ask("play_lab", { ...one, seconds: 1 });
    const second = await ask("play_lab", { ...other, now: endOf(first), seconds: 1 });
    const { time } = await ask("play_lab", { ...one, now: 0.5e9 });
    expect(time).toBe(endOf(second));
    // More of what is not its own any more.
    const more = await ask("play_lab", { ...one, now: endOf(first), goesOn: true, seconds: 1 });
    expect(more).toMatchObject({ taken: true, time });
    expect(more).not.toHaveProperty("values");
    const back = await ask("play_lab", { ...other, now: 1.2e9 });
    expect(back.time).toBe(1.2e9);
  });

  test("the same question has the same answer, in case that the first one was lost", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build([
      ...CHARGING,
      add("k1", "clock", { frequency: 7 }),
      add("n1", "binaryCounter"),
      ...wires("k1.out - n1.clock"),
    ]);
    const quantities = ["c1.voltage", "n1.count"];
    const input = { lab, version, view: "one", quantities, seconds: 1 };
    const begin = await ask("play_lab", input);
    const more = { ...input, now: endOf(begin), goesOn: true };
    const first = await ask("play_lab", more);
    expect(first.time).toBe(endOf(begin));
    expect(await ask("play_lab", { ...more, again: true })).toEqual(first);
    // The same with a change in the middle of what was calculated.
    const commands = [{ command: "setProp", part: "r1", name: "resistance", value: 1000 }];
    const change = { ...input, now: endOf(begin) + 0.3e9, commands };
    const changed = await ask("play_lab", change);
    const repeated = await ask("play_lab", { ...change, again: true });
    expect(repeated.values).toEqual(changed.values);
    expect(repeated.time).toBe(change.now);
  });

  test("a change that comes late does not undo a newer one", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(LOOP);
    const set = (value: number) => [{ command: "setProp", part: "r1", name: "resistance", value }];
    const input = { lab, version, view: "one", quantities: ["r1.current"] };
    await ask("edit_lab", { lab, commands: set(300) });
    const late = await ask("play_lab", { ...input, commands: set(200), again: true });
    expect(late.scene.parts[1].props.resistance).toBe(300);
    // Two people at the same time: the last one counts.
    const now = await ask("play_lab", { ...input, commands: set(200) });
    expect(now.scene.parts[1].props.resistance).toBe(200);
  });

  test("says so if the lab is not there any more", async () => {
    const { ask } = desk();
    expect(await ask("play_lab", { lab: "lab-0000000000" })).toEqual({ gone: true });
  });

  test("leaves out what is impossible since somebody else has changed the lab", async () => {
    const { ask, build } = desk();
    const { lab, version } = await build(LOOP);
    await ask("edit_lab", { lab, commands: [{ command: "removePart", part: "r1" }] });
    const commands = [{ command: "setProp", part: "r1", name: "resistance", value: 5 }];
    const next = await ask("play_lab", { lab, version, commands, now: 0 });
    expect(next).toMatchObject({ version: version + 1, values: [] });
    expect(next.scene.parts).toHaveLength(1);
  });

  test("gives a link that opens the lab in the app", async () => {
    const { ask, build } = desk({ app: "https://example.org/" });
    const { lab } = await build(LOOP);
    expect(await ask("play_lab", { lab })).toMatchObject({ hasLink: true });
    const { link } = await ask("play_lab", { lab, link: true });
    expect(link).toBe((await ask("export_lab", { lab })).link);
    const without = desk();
    const { lab: other } = await without.build(LOOP);
    expect(await without.ask("play_lab", { lab: other })).toMatchObject({ hasLink: false });
  });

  test("is not offered to agents", () => {
    const { tools } = desk();
    const names = (views: boolean) => tools.list({ views }).map(({ name }) => name);
    expect(names(false)).not.toContain("play_lab");
    expect(names(true)).toHaveLength(names(false).length + 1);
  });
});
