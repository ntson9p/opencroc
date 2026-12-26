import type { EngineScene } from "@lab/model";
import { describe, expect, test } from "vitest";
import {
  createServer,
  type EngineLink,
  EngineModule,
  explanationAt,
  Recording,
  Runner,
} from "../src/index.ts";
import { loadEngines } from "../src/node.ts";
import { advanceWithin } from "../src/server.ts";

const sceneWith = (amplitude: number): EngineScene => ({
  subject: "bench",
  seed: 1,
  settings: {},
  parts: [{ id: "a", type: "bench.placeholder", props: { amplitude, frequency: 1 } }],
  connections: [],
});
const scene = sceneWith(0.05);
const names = ["a.displacement"];
const selection = { quantities: names };
const engines = await loadEngines();

/** Engines without a worker, on a clock that the test controls. */
function directLink(): EngineLink {
  return {
    request: createServer(
      async () => engines,
      () => 0,
    ) as EngineLink["request"],
  };
}

/** Holds back replies until the test releases them. */
function slowLink(inner: EngineLink) {
  const held: (() => void)[] = [];
  const link: EngineLink = {
    async request(name, input) {
      const output = await inner.request(name, input);
      if (name === "advance") await new Promise<void>((resolve) => held.push(resolve));
      return output;
    },
  };
  return { link, release: () => held.splice(0).forEach((resolve) => void resolve()) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("running a scene", () => {
  test("simulated time follows real time and the chosen speed", async () => {
    const runner = new Runner(directLink());
    await runner.reset(scene, selection);
    runner.play();
    for (let frame = 0; frame <= 60; frame += 1) await runner.frame(5000 + frame * 16);
    expect(runner.state.time).toBe(960e6);
    expect(runner.state.values[0]).toBeCloseTo(0.05 * Math.cos(2 * Math.PI * 0.96), 9);
    runner.setSpeed(0.1);
    await runner.frame(5960 + 100);
    expect(runner.state.time).toBe(970e6);
    runner.pause();
    await runner.frame(9000);
    expect(runner.state.time).toBe(970e6);
    // The pause itself is not caught up.
    runner.play();
    await runner.frame(20_000);
    await runner.frame(20_010);
    expect(runner.state.time).toBe(971e6);
  });

  test("a hidden page does not jump ahead", async () => {
    const runner = new Runner(directLink());
    await runner.reset(scene, selection);
    runner.play();
    await runner.frame(0);
    await runner.frame(60_000);
    expect(runner.state.time).toBe(100e6);
    expect(runner.state.achieved).toBe(1);
  });

  test("a slow device runs slower and says so", async () => {
    const link: EngineLink = {
      async request(_, input) {
        const nanos = "nanos" in input ? input.nanos * 0.4 : 0;
        return { time: 0, nanos, values: new Float64Array() } as never;
      },
    };
    const runner = new Runner(link);
    await runner.reset(scene, selection);
    runner.setSpeed(2);
    runner.play();
    for (let frame = 0; frame < 300; frame += 1) await runner.frame(frame * 16);
    expect(runner.state.achieved).toBeCloseTo(0.4, 2);
  });

  test("only one request is under way at a time", async () => {
    const { link, release } = slowLink(directLink());
    const runner = new Runner(link);
    await runner.reset(scene, selection);
    runner.play();
    await runner.frame(0);
    const first = runner.frame(10);
    await runner.frame(20);
    await runner.frame(30);
    await settle();
    release();
    await first;
    expect(runner.state.time).toBe(10e6);
    const second = runner.frame(40);
    await settle();
    release();
    await second;
    expect(runner.state.time).toBe(40e6);
  });

  test("an edit while time is running keeps the engine's time", async () => {
    const { link, release } = slowLink(directLink());
    const runner = new Runner(link);
    await runner.reset(scene, selection);
    runner.play();
    await runner.frame(0);
    const late = runner.frame(50);
    await settle();
    await runner.apply(sceneWith(0.02), selection);
    release();
    await late;
    // The engine did move by 50 ms, although its answer came too late to show.
    expect(runner.state.time).toBe(50e6);
    expect(runner.state.running).toBe(true);
    const next = runner.frame(60);
    await settle();
    release();
    await next;
    expect(runner.state.time).toBe(60e6);
    expect(Math.abs(runner.state.values[0] ?? 1)).toBeLessThanOrEqual(0.02);
  });

  test("a reset ignores answers from the old scene", async () => {
    const { link, release } = slowLink(directLink());
    const runner = new Runner(link);
    await runner.reset(scene, selection);
    runner.play();
    await runner.frame(0);
    const late = runner.frame(50);
    await settle();
    await runner.reset(scene, selection);
    release();
    await late;
    expect(runner.state).toMatchObject({ time: 0, running: false });
    expect(runner.state.values[0]).toBe(0.05);
  });

  test("nothing is shown about an old scene after moving to another", async () => {
    const runner = new Runner(directLink());
    await runner.reset(scene, selection);
    const again = runner.reset(scene, selection);
    // The same scene: values stay until the new ones arrive.
    expect(runner.state.values).toHaveLength(1);
    await again;
    runner.clear();
    expect(runner.state).toMatchObject({ quantities: [], time: 0, running: false });
    expect(runner.state.values).toHaveLength(0);
    await runner.reset(sceneWith(9), selection);
    expect(runner.state.values).toHaveLength(0);
    await runner.reset(scene, selection);
    expect(runner.state).toMatchObject({ error: undefined, quantities: names });
  });

  test("an error stops the clock, and the next good edit starts again", async () => {
    const runner = new Runner(directLink());
    await runner.reset(scene, selection);
    runner.play();
    await runner.frame(0);
    await runner.frame(20);
    await runner.apply(sceneWith(9), selection);
    expect(runner.state.running).toBe(false);
    expect(runner.state.error).toMatchObject({ code: "engine.badValue", part: "a" });
    expect(runner.state.values).toHaveLength(0);
    runner.play();
    expect(runner.state.running).toBe(false);
    await runner.apply(scene, selection);
    expect(runner.state).toMatchObject({ error: undefined, time: 0 });
  });
});

test("a device that runs out of time reports only what it has done", async () => {
  let now = 0;
  // Every look at the clock finds that 5 ms have passed.
  const server = createServer(
    async () => engines,
    () => {
      now += 5;
      return now;
    },
  );
  // A clock of 1 MHz changes twice per microsecond.
  const clock = { id: "k", type: "circuit.clock", props: { frequency: 1e6 } };
  const fast = { ...scene, subject: "circuit", parts: [clock] } as unknown as EngineScene;
  await server("open", { scene: fast, selection: { quantities: ["k.out"] } });
  const first = await server("advance", { nanos: 100e6, budget: 12, window: 0 });
  expect(first.nanos).toBeGreaterThan(0);
  expect(first.nanos).toBeLessThan(1e6);
  expect(first.time).toBe(first.nanos);
  const second = await server("advance", { nanos: 100e6, budget: 12, window: 0 });
  expect(second.time).toBe(first.nanos + second.nanos);
  expect(second.values).toHaveLength(1);
});

describe("measuring", () => {
  const dc: EngineScene = {
    subject: "circuit",
    seed: 1,
    settings: {},
    parts: [
      {
        id: "s",
        type: "circuit.acSupply",
        props: { rmsVoltage: 10, frequency: 50, phase: 0, internalResistance: 0 },
      },
      { id: "r", type: "circuit.resistor", props: { resistance: 10, maxPower: 100 } },
    ],
    connections: [
      ["s.plus", "r.a"],
      ["r.b", "s.minus"],
    ],
  };

  test("graphs get every step, eyes get the mean, and one step can be made", async () => {
    const rows: number[] = [];
    const runner = new Runner(directLink(), undefined, (more) => rows.push(...more));
    await runner.reset(dc, {
      quantities: ["r.current"],
      averages: ["r.power"],
      recorded: ["r.voltage"],
      interval: 1e6,
    });
    expect(rows).toEqual([0, 0]);
    await runner.step();
    // One period of 50 Hz: 20 ms.
    expect(runner.state).toMatchObject({ time: 20e6, running: false, averaged: ["r.power"] });
    expect(runner.state.averages[0]).toBeCloseTo(10, 1);
    expect(rows.length / 2).toBeGreaterThan(15);
    expect(rows.length / 2).toBeLessThanOrEqual(21);
    const peak = Math.max(...rows.filter((_, index) => index % 2 === 1));
    expect(peak).toBeCloseTo(Math.SQRT2 * 10, 0);
    // Measuring something else needs no new scene and loses no time.
    await runner.select({ quantities: ["s.current"] });
    expect(runner.state).toMatchObject({ time: 20e6, quantities: ["s.current"], averaged: [] });
    runner.setSpeed(0.1);
    await runner.step();
    expect(runner.state.time).toBe(22e6);
    // While the lab runs, there are no single steps.
    runner.play();
    await runner.step();
    expect(runner.state.time).toBe(22e6);
  });

  test("notices arrive with the values", async () => {
    const runner = new Runner(directLink());
    const short = { ...dc, connections: [["s.plus", "s.minus"]] } as EngineScene;
    await runner.reset({ ...short, connections: [] }, { quantities: [] });
    expect(runner.state.notices.map(({ code }) => code)).toContain("circuit.incomplete");
    await runner.apply(dc, { quantities: [] });
    expect(runner.state.notices).toEqual([]);
  });

  test("explanations are given for everything that exists", async () => {
    const link = directLink();
    await link.request("open", { scene: dc, selection: { quantities: [] } });
    const answers = await link.request("explain", { quantities: ["r.current", "x.current"] });
    expect(answers.kinds).toHaveLength(1);
    expect(explanationAt(answers, 0)).toMatchObject({
      unit: "A",
      grade: "checked",
      tolerance: expect.any(Number),
    });
    expect(explanationAt(answers, 1)).toBeUndefined();
  });
});

describe("a recording", () => {
  const rows = (from: number, count: number) =>
    new Float64Array(
      Array.from({ length: count }, (_, i) => [(from + i) * 1e9, from + i, -from - i]).flat(),
    );

  test("keeps time in seconds and one column per quantity", () => {
    const recording = new Recording();
    recording.choose(["a", "b"]);
    recording.add(rows(0, 3), ["a", "b"]);
    expect(recording.times).toEqual([0, 1, 2]);
    expect(recording.values("b")).toEqual([-0, -1, -2]);
    // "a" is no longer wanted, "c" begins now.
    recording.choose(["b", "c"]);
    // An answer from before the change still counts.
    recording.add(rows(3, 1), ["b", "a"]);
    expect(recording.values("a")).toEqual([]);
    expect(recording.values("b")).toEqual([-0, -1, -2, 3]);
    expect(recording.values("c")).toEqual([Number.NaN, Number.NaN, Number.NaN, Number.NaN]);
    // Time never goes back within one recording.
    recording.add(rows(1, 1), ["b", "c"]);
    expect(recording.times).toEqual([1]);
    recording.clear();
    expect(recording.times).toEqual([]);
    expect(recording.values("c")).toEqual([]);
  });

  test("what was changed before the first run was never there", () => {
    const recording = new Recording();
    recording.choose(["a"]);
    recording.add(new Float64Array([0, 6]), ["a"]);
    recording.add(new Float64Array([0, 3]), ["a"]);
    recording.add(new Float64Array([1e9, 2]), ["a"]);
    expect(recording.times).toEqual([0, 1]);
    expect(recording.values("a")).toEqual([3, 2]);
    // Later, a jump is a jump.
    recording.add(new Float64Array([1e9, 5]), ["a"]);
    expect(recording.values("a")).toEqual([3, 2, 5]);
    // The engine tells in one answer what was there before and after the change.
    recording.clear();
    recording.add(new Float64Array([0, 6]), ["a"]);
    recording.add(new Float64Array([0, 6, 0, 3]), ["a"]);
    recording.add(new Float64Array([1e9, 2, 1e9, 4]), ["a"]);
    expect(recording.times).toEqual([0, 1, 1]);
    expect(recording.values("a")).toEqual([3, 2, 4]);
  });

  test("keeps the shape of a long course, and the newest part completely", () => {
    const recording = new Recording();
    const names = ["charge", "spike"];
    recording.choose(names);
    // A capacitor is charged during the first hundredth of the time.
    const end = 1_000_000;
    const charge = (time: number) => 9 * (1 - Math.exp(-time / 2000));
    for (let from = 0; from < end; from += 1000) {
      const part = Array.from({ length: 1000 }, (_, i) => {
        const time = from + i;
        return [time * 1e9, charge(time), time === 123_456 ? 1 : 0];
      });
      recording.add(new Float64Array(part.flat()), names);
    }
    const { times } = recording;
    expect(times.length).toBeLessThanOrEqual(100_000);
    expect(times[0]).toBe(0);
    expect(times.slice(-20_000)).toEqual(
      Array.from({ length: 20_000 }, (_, i) => end - 20_000 + i),
    );
    // A straight line between the points that are left is never far from the curve.
    const values = recording.values("charge");
    for (let i = 1; i < times.length; i += 1) {
      const [from = 0, to = 0] = [times[i - 1], times[i]];
      expect(to).toBeGreaterThan(from);
      const middle = ((values[i - 1] ?? 0) + (values[i] ?? 0)) / 2;
      expect(Math.abs(middle - charge((from + to) / 2))).toBeLessThan(0.02);
    }
    expect(Math.max(...recording.values("spike"))).toBe(1);
  });
});

describe("working in slices", () => {
  /**
   * An engine that needs `cost` milliseconds per step. A step is 10 µs long, and
   * much shorter after `quiet` nanoseconds.
   */
  function engine(cost: number, quiet = Number.POSITIVE_INFINITY) {
    let now = 0;
    const session = {
      time: 0,
      advance(nanos: number, steps = 0) {
        expect(Number.isInteger(nanos) && Number.isInteger(steps)).toBe(true);
        const until = session.time + nanos;
        for (let step = 0; step < steps && session.time < until; step++) {
          session.time = Math.min(until, session.time + (session.time < quiet ? 10_000 : 10));
          now += cost;
        }
        // The value at the end, and the mean of the time during this call.
        const mean = (session.time + (until - nanos)) / 2;
        return new Float64Array([session.time, mean]);
      },
      rows: () => new Float64Array([session.time]),
    };
    return { session, clock: () => now };
  }

  test("a fast engine finishes everything", () => {
    const { session, clock } = engine(0.001);
    expect(advanceWithin(session, 100e6, 12, clock, 1, 1, 0).nanos).toBe(100e6);
    expect(clock()).toBeLessThan(12);
  });

  test("a slow engine stops close to its budget", () => {
    for (const cost of [0.01, 0.1, 0.25, 1]) {
      // Even if something fast begins in the middle.
      for (const quiet of [undefined, 1e6]) {
        const { session, clock } = engine(cost, quiet);
        const answer = advanceWithin(session, 1000e6, 12, clock, 1, 1, 0);
        const { nanos, values, averages, rows } = answer;
        expect(nanos).toBeLessThan(1000e6);
        expect([...values]).toEqual([nanos]);
        // However it is cut, the mean of all the time is half of it.
        expect(averages).toHaveLength(1);
        expect((averages[0] ?? 0) / nanos).toBeCloseTo(0.5, 12);
        // The rows of every slice are there, in their order.
        expect(rows.at(-1)).toBe(nanos);
        expect([...rows]).toEqual([...rows].sort((a, b) => a - b));
        expect(clock()).toBeGreaterThanOrEqual(12);
        expect(clock()).toBeLessThan(16);
      }
    }
  });

  test("a clock that does not move is no problem", () => {
    expect(advanceWithin(engine(0).session, 100e6, 12, () => 0, 1, 1, 0).nanos).toBe(100e6);
  });
});

test("an engine file from another version is refused", () => {
  expect(() => new EngineModule({ lab_abi: () => 99 } as never)).toThrow(/does not match/);
});
