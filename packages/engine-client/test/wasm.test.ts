import { readFileSync } from "node:fs";
import type { EngineScene } from "@lab/model";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { ENGINE_ERROR_CODES, EngineFailure, EngineModule } from "../src/index.ts";
import { loadEngines } from "../src/node.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url));
const engines = await loadEngines();

const swing = (props: object, id = "a") => ({ id, type: "bench.placeholder", props }) as const;
const sceneOf = (...parts: ReturnType<typeof swing>[]) =>
  ({ subject: "bench", seed: 1, settings: {}, parts, connections: [] }) as unknown as EngineScene;
const scene = sceneOf(swing({ amplitude: 0.05, frequency: 1.5 }));

function expectFailure(code: string, action: () => unknown): EngineFailure {
  expect(ENGINE_ERROR_CODES).toContain(code);
  try {
    action();
  } catch (error) {
    if (!(error instanceof EngineFailure)) throw error;
    expect(error.code).toBe(code);
    return error;
  }
  throw new Error(`Expected "${code}", but nothing was refused.`);
}

describe("the engines in WebAssembly", () => {
  test("give exactly the recorded results", () => {
    const { hashes } = JSON.parse(read("../../../tests/reference/repeatability.json").toString());
    expect(engines.selftest()).toEqual(hashes);
  });

  test("follow the exact formula for an hour", () => {
    const session = engines.open(scene);
    session.select({ quantities: ["a.displacement", "a.velocity"] });
    const omega = 2 * Math.PI * 1.5;
    // 0.123 s past the hour, so that the formula is not simply zero.
    const [x = Number.NaN, v = Number.NaN] = session.advance(3_600_123_000_000);
    expect(Math.abs(x - 0.05 * Math.cos(omega * 0.123))).toBeLessThan(0.05 * 1e-9);
    expect(Math.abs(v + 0.05 * omega * Math.sin(omega * 0.123))).toBeLessThan(0.05 * omega * 1e-9);
    session.close();
  });

  test("give the same bits however time is divided", async () => {
    const whole = engines.open(scene);
    whole.select({ quantities: ["a.displacement", "a.velocity"] });
    const nanos = fc.integer({ min: 0, max: 50_000_000 });
    await fc.assert(
      fc.property(fc.array(nanos, { minLength: 1, maxLength: 20 }), (steps) => {
        const start = whole.snapshot();
        const expected = whole.advance(steps.reduce((sum, step) => sum + step, 0));
        const pieces = engines.open(scene);
        pieces.select({ quantities: ["a.displacement", "a.velocity"] });
        pieces.restore(start);
        let actual = new Float64Array();
        for (const step of steps) actual = pieces.advance(step);
        pieces.close();
        expect(actual).toEqual(expected);
      }),
      { numRuns: 200 },
    );
    whole.close();
  });

  test("keep separate scenes apart", () => {
    const one = engines.open(scene);
    const two = engines.open(sceneOf(swing({ amplitude: 0.01, frequency: 0 })));
    one.select({ quantities: ["a.velocity"] });
    two.select({ quantities: ["a.velocity"] });
    one.advance(1e9);
    expect(two.advance(1e9)[0]).toBeCloseTo(0, 15);
    two.close();
    expect(Math.abs(one.advance(1e8)[0] ?? 0)).toBeGreaterThan(0.01);
    one.close();
    expectFailure("engine.badInput", () => one.advance(1));
  });

  test("explain their numbers", () => {
    const session = engines.open(scene);
    const { grade, unit, tolerance, method } = session.explain("a.velocity");
    expect({ grade, unit }).toEqual({ grade: "checked", unit: "m/s" });
    expect(tolerance).toBeGreaterThan(0);
    expect(method).not.toBe("");
    session.close();
  });

  test("refuse what they cannot do, and carry on", () => {
    const odd = { ...scene, subject: "magic" };
    expectFailure("engine.unknownSubject", () => engines.open(odd));
    expectFailure("engine.badInput", () => engines.open({} as EngineScene));
    const wrong = expectFailure("engine.badValue", () =>
      engines.open(sceneOf(swing({ amplitude: 9, frequency: 1 }, "big"))),
    );
    expect(wrong.part).toBe("big");

    const session = engines.open(scene);
    expectFailure("engine.unknownQuantity", () => session.select({ quantities: ["a.colour"] }));
    expectFailure("engine.badSnapshot", () => session.restore(Uint8Array.of(1, 2, 3)));
    for (const nanos of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expectFailure("engine.badInput", () => session.advance(nanos));
    }
    session.select({ quantities: ["a.velocity"] });
    expect(session.advance(1e6)).toHaveLength(1);
    session.close();
  });
});

test("after a crash the engine is not used again", async () => {
  const { instance } = await WebAssembly.instantiate(read("../dist/lab.wasm"), {});
  let calls = 0;
  const broken = new EngineModule({
    ...instance.exports,
    lab_advance: () => {
      calls += 1;
      throw new WebAssembly.RuntimeError("unreachable");
    },
  });
  const session = broken.open(scene);
  expectFailure("engine.crashed", () => session.advance(1));
  expectFailure("engine.crashed", () => session.advance(1));
  expectFailure("engine.crashed", () => broken.open(scene));
  expect(calls).toBe(1);
});
