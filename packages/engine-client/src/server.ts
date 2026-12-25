import type { RequestName, Requests } from "./protocol.ts";
import type { EngineModule, EngineSession } from "./wasm.ts";

type Handlers = {
  [Name in RequestName]: (
    input: Requests[Name]["input"],
  ) => Requests[Name]["output"] | Promise<Requests[Name]["output"]>;
};

/** Steps in the first slice. A hard circuit needs a quarter of a millisecond for one. */
const FIRST_STEPS = 8;

/**
 * Advances in slices until `total` is reached or `budget` milliseconds have
 * passed. Engines promise that the slicing does not change any result.
 */
export function advanceWithin(
  session: Pick<EngineSession, "advance" | "time">,
  total: number,
  budget: number,
  clock: () => number,
): { nanos: number; values: Float64Array<ArrayBuffer> } {
  const from = session.time;
  const start = clock();
  let before = start;
  let steps = FIRST_STEPS;
  for (;;) {
    const values = session.advance(from + total - session.time, steps);
    const nanos = session.time - from;
    const now = clock();
    const left = budget - (now - start);
    if (nanos >= total || left <= 0) return { nanos, values };
    // Aim for slices of about a quarter of the remaining budget.
    const wanted = (steps * left) / 4 / Math.max(now - before, 0.01);
    steps = Math.ceil(Math.min(wanted, steps * 8));
    before = now;
  }
}

/** Answers requests. Runs inside the worker, and directly in tests. */
export function createServer(load: () => Promise<EngineModule>, clock: () => number) {
  let module: Promise<EngineModule> | undefined;
  let session: EngineSession | undefined;
  const engines = () => {
    module ??= load();
    return module;
  };
  const current = () => {
    if (!session) throw new Error("No scene is open.");
    return session;
  };

  const handlers: Handlers = {
    async open({ scene, quantities }) {
      session = undefined;
      // A fresh copy, so nothing is left over from an earlier scene or crash.
      module = load();
      const next = (await module).open(scene);
      const values = next.select(quantities);
      session = next;
      return { time: next.time, values };
    },
    apply({ scene, quantities }) {
      current().apply(scene);
      const values = current().select(quantities);
      return { time: current().time, values };
    },
    advance({ nanos, budget }) {
      const result = advanceWithin(current(), nanos, budget, clock);
      return { ...result, time: current().time };
    },
    explain({ quantity }) {
      return current().explain(quantity);
    },
    async selftest() {
      return (await engines()).selftest();
    },
  };
  return async <Name extends RequestName>(name: Name, input: Requests[Name]["input"]) =>
    handlers[name](input);
}
