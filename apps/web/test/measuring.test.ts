import { createServer, type EngineLink } from "@lab/engine-client";
import { loadEngines } from "@lab/engine-client/node";
import {
  type Command,
  type Lab,
  type Part,
  type Scene,
  standardParts,
  type Value,
} from "@lab/model";
import { afterEach, describe, expect, test, vi } from "vitest";
import { pitchOf } from "../src/logic/pitch.ts";
import { SeriesSource } from "../src/logic/series.ts";
import { limitsOf, setting } from "../src/logic/setting.ts";
import { Workbench } from "../src/workbench.ts";
import { add, join, labOf } from "./helpers.ts";

let clock = 1000;
afterEach(() => void vi.restoreAllMocks());

/** A workbench whose time only goes on when the test wants it. */
async function start(lab: Lab) {
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const engines = await loadEngines();
  const server = createServer(
    async () => engines,
    () => 0,
  );
  const requests: string[] = [];
  const link: EngineLink = {
    request: (name, input) => {
      requests.push(name);
      return server(name, input);
    },
  };
  const workbench = new Workbench(lab, standardParts, link);
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  await settle();
  const { runner } = workbench;
  const run = async (seconds: number) => {
    runner.play();
    await runner.frame(clock);
    for (let frame = 0; frame < Math.round(seconds * 50); frame += 1) {
      clock += 20;
      await runner.frame(clock);
    }
  };
  const read = (name: string) => {
    const { value, alternating } = workbench.measure(name) ?? {};
    return [value, alternating];
  };
  return { workbench, runner, requests, settle, run, read };
}
const about = (value: number) => expect.closeTo(value, Math.abs(value) < 0.1 ? 5 : 3);

describe("WB-33 readings", () => {
  const supply = (type: string, props = {}) => [
    add("s", type, [0, 0], { internalResistance: 0, ...props }),
    add("r1", "resistor", [100, 0], { resistance: 10, maxPower: 1000 }),
    add("r2", "resistor", [200, 0], { resistance: 20, maxPower: 1000 }),
  ];
  // The two resistors hang on a wire between two corners, which carries both currents.
  const loop = [
    add("c1", "circuit.junction", [100, 100]),
    add("c2", "circuit.junction", [200, 100]),
    add("r3", "resistor", [0, 200], { resistance: 1e6, maxPower: 1000 }),
    join("s.plus", "c1.point"),
    join("r3.a", "c1.point"),
    join("c1.point", "c2.point"),
    join("c2.point", "r1.a"),
    join("c2.point", "r2.a"),
    join("r1.b", "s.minus"),
    join("r2.b", "s.minus"),
    join("r3.b", "s.minus"),
  ];
  const wire = "c1.point~c2.point";
  const wires = (workbench: Workbench) =>
    workbench.readings.names.filter((name) => name.includes("~"));

  test("alternating current has effective values, in wires too, and a pause changes nothing", async () => {
    const { workbench, runner, run, read } = await start(
      labOf(...supply("acSupply", { rmsVoltage: 30, frequency: 50 }), ...loop),
    );
    expect(wires(workbench)).toEqual([wire]);
    await run(0.5);
    const all = () => [
      read("r1.current"),
      read("r1.voltage"),
      // Power is never negative. Its mean is what counts.
      read("r1.power"),
      [workbench.readings.exact("s.plus:potential")],
      [workbench.readings.exact(wire)],
    ];
    const expected = [
      [about(3), true],
      [about(30), true],
      [about(90), false],
      [expect.any(Number)],
      [about(4.5)],
    ];
    expect(all()).toEqual(expected);
    const before = all();
    runner.pause();
    expect(all()).toEqual(before);
  });

  test("pulses have a mean, and in slow motion readings follow them", async () => {
    const pulses = { waveform: "pulse", amplitude: 10, offset: 0, duty: 0.25, frequency: 50 };
    const { runner, run, read, workbench } = await start(
      labOf(...supply("signalGenerator", pulses), ...loop),
    );
    await run(0.5);
    expect(read("r1.voltage")).toEqual([about(2.5), false]);
    workbench.setSpeed(0.001);
    await workbench.runner.frame(clock);
    const seen = new Set<number>();
    for (let i = 0; i < 40; i += 1) {
      await run(0.5);
      seen.add(Math.round(read("r1.voltage")[0] as number));
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([0, 10]);
    runner.pause();
  });

  test("a direct current shows the values of this moment while paused", async () => {
    const { run, read, runner, workbench } = await start(
      labOf(
        add("s", "battery", [0, 0], { voltage: 10, internalResistance: 0 }),
        add("r", "resistor", [100, 0], { resistance: 1000 }),
        add("c", "capacitor", [200, 0], { capacitance: 1e-3, maxVoltage: 100 }),
        join("s.plus", "r.a"),
        join("r.b", "c.a"),
        join("c.b", "s.minus"),
      ),
    );
    expect(read("r.current")).toEqual([about(0.01), false]);
    await run(1);
    const time = runner.state.time / 1e9;
    // The mean over the last tenth of a second is that of 0.05 s ago.
    const mean = (Math.exp(-(time - 0.1)) - Math.exp(-time)) / 0.1;
    expect(read("r.voltage")[0]).toBeCloseTo(10 * mean, 2);
    runner.pause();
    expect(read("r.voltage")[0]).toBeCloseTo(10 * Math.exp(-time), 4);
    await runner.step();
    expect(read("r.voltage")[0]).toBeCloseTo(10 * Math.exp(-time - 0.02), 4);
    workbench.reset();
    await vi.waitFor(() => expect(read("r.voltage")[0]).toBeCloseTo(10, 4));
  });

  test("an edit while running keeps old readings until there are new ones", async () => {
    const { run, read, workbench, settle } = await start(
      labOf(...supply("acSupply", { rmsVoltage: 30 }), ...loop),
    );
    await run(0.3);
    const set: Command = {
      command: "setProp",
      scene: "scene1",
      part: "r1",
      name: "resistance",
      value: 5,
    };
    workbench.run([set, { ...add("n", "resistor", [0, 300]) }]);
    await settle();
    expect(read("r1.current")).toEqual([about(3), true]);
    expect(read("n.current")).toEqual([0, false]);
    await run(0.3);
    expect(read("r1.current")).toEqual([about(6), true]);
  });

  test("the current into a transistor has the right sign at every connection", async () => {
    const { workbench, run } = await start(
      labOf(
        add("s", "battery", [0, 0], { voltage: 5 }),
        add("q", "pnp", [100, 0]),
        add("rb", "resistor", [200, 0], { resistance: 1e4 }),
        add("rc", "resistor", [300, 0], { resistance: 100 }),
        join("s.plus", "q.emitter"),
        join("q.base", "rb.a"),
        join("rb.b", "s.minus"),
        join("q.collector", "rc.a"),
        join("rc.b", "s.minus"),
      ),
    );
    await run(0.3);
    const at = (name: string) => workbench.readings.exact(name) ?? Number.NaN;
    // Current flows into the emitter and out of the base, through the resistor to minus.
    expect(at("q.base:current")).toBeLessThan(-1e-4);
    expect(at("q.base:current")).toBeCloseTo(-at("rb.current"), 6);
    expect(at("q.emitter:current")).toBeGreaterThan(1e-4);
  });

  test("accuracy is asked for again while the lab is running, and after a pause", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const { run, requests, runner } = await start(labOf(...supply("battery"), ...loop));
      const count = () => requests.filter((name) => name === "explain").length;
      vi.advanceTimersByTime(200);
      expect(count()).toBe(1);
      for (let second = 0; second < 3; second += 1) {
        await run(1.2);
        vi.advanceTimersByTime(200);
      }
      expect(count()).toBeGreaterThanOrEqual(3);
      expect(count()).toBeLessThanOrEqual(4);
      const before = count();
      runner.pause();
      vi.advanceTimersByTime(200);
      expect(count()).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

test("WB-75 a loudspeaker plays the limits of what can be heard", async () => {
  for (const frequency of [20, 5000]) {
    const { workbench, run } = await start(
      labOf(
        add("s", "signalGenerator", [0, 0], { frequency, amplitude: 5 }),
        add("l", "loudspeaker", [100, 0]),
        join("s.plus", "l.a"),
        join("l.b", "s.minus"),
      ),
    );
    await run(0.6);
    const { times, values } = workbench.recording;
    const heard = pitchOf(times, values.call(workbench.recording, "l.current"));
    expect((heard ?? 0) / frequency).toBeCloseTo(1, 2);
  }
});

describe("temperatures are in °C everywhere", () => {
  const graph = (y: string[], x = "time", more = {}) =>
    ({
      command: "addDisplay",
      scene: "scene1",
      display: { id: "g", type: "graph", x, y, ...more },
    }) as Command;
  const lab = (...more: Command[]) =>
    labOf(
      add("s", "battery", [0, 0], { voltage: 6, internalResistance: 0 }),
      add("l", "lamp", [100, 0]),
      join("s.plus", "l.a"),
      join("l.b", "s.minus"),
      ...more,
    );

  test("in graphs, so that gradients, fits and formulas fit to the picture", async () => {
    const { workbench, run } = await start(lab(graph(["l.temperature"])));
    const { scene } = workbench.getState();
    const [display] = scene.displays;
    if (!display) throw new Error("no graph");
    const source = new SeriesSource(workbench.recording, standardParts);
    expect(source.read(scene, 1, display).lines[0]).toMatchObject({
      unit: "°C",
      values: [expect.closeTo(26.85, 9)],
    });
    await run(0.5);
    const [line] = source.read(scene, 1, display).lines;
    const kelvin = workbench.recording.values("l.temperature");
    expect(line?.values).toHaveLength(kelvin.length);
    expect((kelvin.at(-1) ?? 0) - (line?.values.at(-1) ?? 0)).toBeCloseTo(273.15, 9);
  });

  test("in limits of bars and sliders", () => {
    const { scenes } = lab(
      add("n", "ntcThermistor", [200, 0]),
      add("b", "common.bar", [300, 0], { quantity: "l.temperature" }),
      add("c", "common.slider", [400, 0], { target: "n.temperature" }),
      add("d", "common.slider", [500, 0], { target: "l.ratedVoltage" }),
    );
    const scene = scenes[0] as Scene;
    const part = (id: string) => scene.parts.find((one) => one.id === id) as Part;
    const limits = (id: string) => limitsOf(scene, standardParts, part(id), "max");
    expect(limits("b")).toMatchObject({ unit: "K", name: { en: "Highest value" } });
    expect(limits("c")).toMatchObject({ unit: "K", min: 200, max: 600 });
    expect(limits("d")).toMatchObject({ unit: "V" });
    expect(limitsOf(scene, standardParts, part("n"), "max")).toBeUndefined();
    const values = (id: string, name: string, about: string, present?: number) =>
      setting(scene, standardParts, part(id), name, about, present).map((command) =>
        command.command === "setProp" ? command.value : undefined,
      );
    expect(values("b", "quantity", "l.temperature", 298.15)).toEqual([
      "l.temperature",
      273.15,
      373.15,
    ]);
    expect(values("b", "quantity", "l.temperature", 2273.15)[2]).toBeCloseTo(5273.15, 6);
    expect(values("c", "target", "n.temperature")).toEqual(["n.temperature", 273.15, 373.15]);
  });
});

describe("WB-51 what was measured before a change does not count after it", () => {
  const withChecks = (...checks: object[]) =>
    ({
      command: "setLab",
      activity: { steps: [{ text: { en: "Try" }, checks }] },
    }) as Command;
  const set = (part: string, name: string, value: Value): Command[] => [
    { command: "setProp", scene: "scene1", part, name, value },
  ];

  test("in a circuit that answers at once", async () => {
    const lab = labOf(
      add("s", "battery", [0, 0], { voltage: 6, internalResistance: 0 }),
      add("r", "resistor", [100, 0], { resistance: 6, maxPower: 1000 }),
      join("s.plus", "r.a"),
      join("r.b", "s.minus"),
      withChecks(
        { type: "property", property: "s.voltage", value: 12 },
        { type: "value", quantity: "r.current", max: 1.5 },
      ),
    );
    const { workbench, settle, run } = await start(lab);
    const isDone = () => workbench.getProgress().done[0] === true;
    await run(0.3);
    workbench.run(set("s", "voltage", 12));
    await settle();
    await run(0.3);
    expect(workbench.measure("r.current")?.value).toBeCloseTo(2, 3);
    expect(isDone()).toBe(false);
    // Also while the lab is paused
    workbench.runner.pause();
    workbench.run(set("s", "voltage", 6));
    await settle();
    workbench.run(set("s", "voltage", 12));
    await settle();
    expect(isDone()).toBe(false);
    // Nobody has to press "Run" for something that is already right.
    workbench.run(set("r", "resistance", 12));
    await settle();
    expect(isDone()).toBe(true);
  });

  test("at whatever moment the change comes, and on every screen", async () => {
    const lab = labOf(
      add("s", "acSupply", [0, 0], { rmsVoltage: 12, frequency: 50 }),
      add("r", "resistor", [100, 0], { resistance: 24, maxPower: 1000 }),
      join("s.plus", "r.a"),
      join("r.b", "s.minus"),
      withChecks(
        { type: "property", property: "r.resistance", value: 48 },
        { type: "value", quantity: "r.power", min: 5.9 },
      ),
    );
    const wrong: string[] = [];
    for (const rate of [60, 90, 120, 144]) {
      const { workbench, runner, settle } = await start(lab);
      const frames = async (count: number) => {
        for (let i = 0; i < count; i += 1) {
          clock += 1000 / rate;
          await runner.frame(clock);
        }
      };
      runner.play();
      await runner.frame(clock);
      await frames(rate / 2);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await frames(rate / 2 + attempt);
        expect(workbench.measure("r.power")?.value).toBeCloseTo(6, 1);
        workbench.run(set("r", "resistance", 48));
        await settle();
        await frames(rate / 2);
        expect(workbench.measure("r.power")?.value).toBeCloseTo(3, 1);
        if (workbench.getProgress().done[0]) wrong.push(`${rate} Hz, ${attempt}`);
        workbench.goToStep(0);
        workbench.run(set("r", "resistance", 24));
        await settle();
        if (wrong.length > 0) break;
      }
    }
    expect(wrong).toEqual([]);
  });

  test("one moment of alternating current is no measurement", async () => {
    const lab = labOf(
      add("s", "acSupply", [0, 0], { rmsVoltage: 12, frequency: 50 }),
      add("r", "resistor", [100, 0], { resistance: 24, maxPower: 1000 }),
      join("s.plus", "r.a"),
      join("r.b", "s.minus"),
      withChecks(
        { type: "property", property: "r.resistance", value: 48 },
        // The mean is 3 W, but for a moment it is up to 6 W.
        { type: "value", quantity: "r.power", min: 4 },
      ),
    );
    const { workbench, runner, settle, run } = await start(lab);
    const isDone = () => workbench.getProgress().done[0] === true;
    for (let phase = 0; phase < 10; phase += 1) {
      await run(0.3);
      clock += phase;
      await runner.frame(clock);
      runner.pause();
      workbench.run(set("r", "resistance", 48));
      await settle();
      expect(isDone(), `paused, ${phase} ms`).toBe(false);
      // Too short for a mean
      runner.play();
      await runner.frame(clock);
      clock += 40 + phase;
      await runner.frame(clock);
      runner.pause();
      expect(isDone(), `paused again, ${phase} ms`).toBe(false);
      workbench.run(set("r", "resistance", 24));
      await settle();
    }
    workbench.run([...set("r", "resistance", 48), ...set("s", "rmsVoltage", 15)]);
    await settle();
    await run(0.3);
    expect(isDone()).toBe(true);
  });

  test("whether everything is whole", async () => {
    const lab = labOf(
      add("s", "battery", [0, 0], { voltage: 6, internalResistance: 0 }),
      add("r", "resistor", [100, 0], { resistance: 60, maxPower: 1000 }),
      join("s.plus", "r.a"),
      join("r.b", "s.minus"),
      withChecks(
        { type: "property", property: "s.voltage", value: 12 },
        { type: "whole" },
        { type: "parts", part: "circuit.battery", count: 2 },
      ),
    );
    const { workbench, settle, run } = await start(lab);
    await run(0.3);
    // Two ideal batteries against each other: no current would be right.
    workbench.run([
      ...set("s", "voltage", 12),
      add("t", "battery", [0, 60], { voltage: 6, internalResistance: 0 }),
      { command: "connect", scene: "scene1", from: "s.plus", to: "t.plus" },
      { command: "connect", scene: "scene1", from: "s.minus", to: "t.minus" },
    ]);
    await settle();
    expect(workbench.runner.state.error).toBeDefined();
    expect(workbench.getProgress().done[0]).not.toBe(true);
  });

  test("in a circuit that answers after a delay", async () => {
    const lab = labOf(
      add("in", "logicInput", [0, 0], { high: true }),
      add("not", "not", [100, 0]),
      add("lamp", "logicIndicator", [200, 0]),
      join("in.out", "not.in1"),
      join("not.out", "lamp.in1"),
      withChecks(
        { type: "property", property: "in.high", value: false },
        { type: "value", quantity: "lamp.lit", max: 0.1 },
      ),
    );
    const { workbench, settle, run } = await start(lab);
    const isDone = () => workbench.getProgress().done[0] === true;
    await run(0.3);
    for (const running of [true, false]) {
      if (!running) workbench.runner.pause();
      workbench.run(set("in", "high", false));
      await settle();
      expect(isDone()).toBe(false);
      await run(0.3);
      expect(workbench.measure("lamp.lit")?.value).toBe(1);
      expect(isDone()).toBe(false);
      workbench.run(set("in", "high", true));
      await settle();
      await run(0.3);
    }
    workbench.run([
      { command: "disconnect", scene: "scene1", from: "not.out", to: "lamp.in1" },
      { command: "connect", scene: "scene1", from: "in.out", to: "lamp.in1" },
      ...set("in", "high", false),
    ]);
    await settle();
    await run(0.3);
    expect(isDone()).toBe(true);
  });
});

test("WB-51 errors of instruments do not decide whether a step is done", async () => {
  const lab = labOf(
    add("s", "battery", [0, 0], { voltage: 6, internalResistance: 0 }),
    add("r", "resistor", [100, 0], { resistance: 6 }),
    join("s.plus", "r.a"),
    join("r.b", "s.minus"),
    { command: "setScene", scene: "scene1", settings: { systematicError: 0.2 } },
    {
      command: "setLab",
      activity: {
        steps: [
          {
            text: { en: "Look" },
            checks: [{ type: "value", quantity: "r.current", min: 0.99, max: 1.01 }],
          },
        ],
      },
    } as Command,
  );
  const { workbench, run } = await start(lab);
  await run(0.3);
  expect(workbench.measure("r.current")?.value).toBeCloseTo(1.2, 3);
  expect(workbench.getProgress().done).toEqual([true]);
});
