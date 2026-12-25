import type { RequestName, Requests } from "./protocol.ts";
import type { EngineModule, EngineSession } from "./wasm.ts";

type Handlers = {
  [Name in RequestName]: (
    input: Requests[Name]["input"],
  ) => Requests[Name]["output"] | Promise<Requests[Name]["output"]>;
};

/**
 * Advances in slices until `total` is reached or `budget` milliseconds have
 * passed. Engines promise that the slicing does not change any result.
 */
export function advanceWithin(
  session: Pick<EngineSession, "advance">,
  total: number,
  budget: number,
  clock: () => number,
): { nanos: number; values: Float64Array<ArrayBuffer> } {
  const start = clock();
  let nanos = 0;
  let slice = 1_000_000;
  for (;;) {
    const now = Math.min(slice, total - nanos);
    const values = session.advance(now);
    nanos += now;
    const left = budget - (clock() - start);
    if (nanos >= total || left <= 0) return { nanos, values };
    // Aim for slices of about a quarter of the remaining budget.
    const perMilli = nanos / Math.max(budget - left, 0.01);
    const wanted = (perMilli * left) / 4;
    slice = Math.round(Math.min(Math.max(wanted, 1000), slice * 8));
  }
}

/** Answers requests. Runs inside the worker, and directly in tests. */
export function createServer(load: () => Promise<EngineModule>, clock: () => number) {
  let module: Promise<EngineModule> | undefined;
  let session: EngineSession | undefined;
  let time = 0;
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
      time = 0;
      return { time, values };
    },
    apply({ scene, quantities }) {
      current().apply(scene);
      return { time, values: current().select(quantities) };
    },
    advance({ nanos, budget }) {
      const result = advanceWithin(current(), nanos, budget, clock);
      time += result.nanos;
      return { ...result, time };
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
