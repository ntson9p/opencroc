import type { EngineScene } from "@lab/model";
import { describe, expect, test } from "vitest";
import { createServer, type EngineLink, EngineModule, Runner } from "../src/index.ts";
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
    await runner.reset(scene, names);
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
    await runner.reset(scene, names);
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
    await runner.reset(scene, names);
    runner.setSpeed(2);
    runner.play();
    for (let frame = 0; frame < 300; frame += 1) await runner.frame(frame * 16);
    expect(runner.state.achieved).toBeCloseTo(0.4, 2);
  });

  test("only one request is under way at a time", async () => {
    const { link, release } = slowLink(directLink());
    const runner = new Runner(link);
    await runner.reset(scene, names);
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
    await runner.reset(scene, names);
    runner.play();
    await runner.frame(0);
    const late = runner.frame(50);
    await settle();
    await runner.apply(sceneWith(0.02), names);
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
    await runner.reset(scene, names);
    runner.play();
    await runner.frame(0);
    const late = runner.frame(50);
    await settle();
    await runner.reset(scene, names);
    release();
    await late;
    expect(runner.state).toMatchObject({ time: 0, running: false });
    expect(runner.state.values[0]).toBe(0.05);
  });

  test("nothing is shown about an old scene after moving to another", async () => {
    const runner = new Runner(directLink());
    await runner.reset(scene, names);
    const again = runner.reset(scene, names);
    // The same scene: values stay until the new ones arrive.
    expect(runner.state.values).toHaveLength(1);
    await again;
    runner.clear();
    expect(runner.state).toMatchObject({ quantities: [], time: 0, running: false });
    expect(runner.state.values).toHaveLength(0);
    await runner.reset(sceneWith(9), names);
    expect(runner.state.values).toHaveLength(0);
    await runner.reset(scene, names);
    expect(runner.state).toMatchObject({ error: undefined, quantities: names });
  });

  test("an error stops the clock, and the next good edit starts again", async () => {
    const runner = new Runner(directLink());
    await runner.reset(scene, names);
    runner.play();
    await runner.frame(0);
    await runner.frame(20);
    await runner.apply(sceneWith(9), names);
    expect(runner.state.running).toBe(false);
    expect(runner.state.error).toMatchObject({ code: "engine.badValue", part: "a" });
    expect(runner.state.values).toHaveLength(0);
    runner.play();
    expect(runner.state.running).toBe(false);
    await runner.apply(scene, names);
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
  await server("open", { scene, quantities: names });
  const first = await server("advance", { nanos: 100e6, budget: 12 });
  expect(first.nanos).toBeLessThan(100e6);
  expect(first.time).toBe(first.nanos);
  expect(first.values[0]).toBeCloseTo(0.05 * Math.cos((2 * Math.PI * first.time) / 1e9), 9);
  const second = await server("advance", { nanos: 100e6, budget: 12 });
  expect(second.time).toBe(first.nanos + second.nanos);
});

describe("working in slices", () => {
  /** An engine that needs `cost` milliseconds per simulated millisecond. */
  function engine(cost: number) {
    let now = 0;
    let slices = 0;
    const session = {
      advance(nanos: number) {
        expect(Number.isInteger(nanos)).toBe(true);
        now += (nanos / 1e6) * cost;
        slices += 1;
        return new Float64Array([slices]);
      },
    };
    return { session, clock: () => now };
  }

  test("a fast engine finishes everything", () => {
    const { session, clock } = engine(0.01);
    expect(advanceWithin(session, 100e6, 12, clock).nanos).toBe(100e6);
    expect(clock()).toBeLessThan(12);
  });

  test("a slow engine stops close to its budget", () => {
    for (const cost of [0.5, 1, 3, 10]) {
      const { session, clock } = engine(cost);
      const { nanos } = advanceWithin(session, 100e6, 12, clock);
      expect(nanos).toBeLessThan(100e6);
      expect(clock()).toBeGreaterThanOrEqual(10);
      expect(clock()).toBeLessThan(16);
    }
  });

  test("a clock that does not move is no problem", () => {
    expect(advanceWithin(engine(0).session, 100e6, 12, () => 0).nanos).toBe(100e6);
  });
});

test("an engine file from another version is refused", () => {
  expect(() => new EngineModule({ lab_abi: () => 99 } as never)).toThrow(/does not match/);
});
