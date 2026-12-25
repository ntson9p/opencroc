import { EngineFailure } from "./errors.ts";
import { pack } from "./packed.ts";
import type { RequestName, Requests, Values } from "./protocol.ts";
import type { EngineModule, EngineSession, Selection } from "./wasm.ts";

type Handlers = {
  [Name in RequestName]: (
    input: Requests[Name]["input"],
  ) => Requests[Name]["output"] | Promise<Requests[Name]["output"]>;
};

/** Steps in the first slice. A hard circuit needs a quarter of a millisecond for one. */
const FIRST_STEPS = 8;
/** Time between two looks at the notices, in milliseconds. */
const NOTICE_PAUSE = 100;

type Numbers = Float64Array<ArrayBuffer>;

function joined(pieces: readonly Numbers[]): Numbers {
  if (pieces.length === 1 && pieces[0]) return pieces[0];
  const all = new Float64Array(pieces.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const piece of pieces) {
    all.set(piece, at);
    at += piece.length;
  }
  return all;
}

/**
 * Advances in slices until `total` is reached or `budget` milliseconds have
 * passed. Engines promise that the slicing does not change any result. The first
 * `count` values are those at the end. Then follow `averaged` averages, and what
 * meters show.
 */
export function advanceWithin(
  session: Pick<EngineSession, "advance" | "time" | "rows">,
  total: number,
  budget: number,
  clock: () => number,
  count: number,
  averaged: number,
  window: number,
): { nanos: number; values: Numbers; averages: Numbers; meters: Numbers; rows: Numbers } {
  const from = session.time;
  const start = clock();
  let before = start;
  let steps = FIRST_STEPS;
  const rows: Numbers[] = [];
  let sums: Numbers | undefined;
  for (;;) {
    const last = session.time;
    const values = session.advance(from + total - last, steps, window);
    rows.push(session.rows());
    const nanos = session.time - from;
    const share = session.time - last;
    const end = count + averaged;
    const means = values.subarray(count, end);
    const now = clock();
    const left = budget - (now - start);
    const done = nanos >= total || left <= 0;
    // Nearly always, one slice is enough, and nothing needs to be added up.
    const answer = (averages: Numbers) => {
      const meters = values.slice(end);
      return { nanos, values: values.slice(0, count), averages, meters, rows: joined(rows) };
    };
    if (done && !sums) return answer(means.slice());
    sums ??= new Float64Array(means.length);
    for (const [i, mean] of means.entries()) sums[i] = (sums[i] ?? 0) + mean * share;
    if (done) return answer(sums.map((sum) => sum / nanos));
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
  /** How many of the measured values are not averages. */
  let count = 0;
  /** How many averages follow them. */
  let averaged = 0;
  let lastNotices = Number.NEGATIVE_INFINITY;

  const select = (session: EngineSession, selection: Selection): Values => {
    const values = session.select(selection);
    count = selection.quantities.length;
    averaged = values.length - count;
    lastNotices = clock();
    return {
      time: session.time,
      values: values.slice(0, count),
      averages: values.slice(count),
      rows: session.rows(),
      notices: session.notices(),
    };
  };

  const handlers: Handlers = {
    async open({ scene, selection }) {
      session = undefined;
      // A fresh copy, so nothing is left over from an earlier scene or crash.
      module = load();
      const next = (await module).open(scene);
      const answer = select(next, selection);
      session = next;
      return answer;
    },
    apply({ scene, selection }) {
      current().apply(scene);
      return select(current(), selection);
    },
    select({ selection }) {
      return select(current(), selection);
    },
    advance({ nanos, budget, window }) {
      const result = advanceWithin(current(), nanos, budget, clock, count, averaged, window);
      const answer = { ...result, time: current().time };
      if (clock() - lastNotices < NOTICE_PAUSE) return answer;
      lastNotices = clock();
      return { ...answer, notices: current().notices() };
    },
    explain({ quantities }) {
      const session = current();
      const explain = (quantity: string) => {
        try {
          return session.explain(quantity);
        } catch (error) {
          // The part may have been removed a moment ago.
          if (error instanceof EngineFailure && error.code === "engine.unknownQuantity")
            return null;
          throw error;
        }
      };
      return pack(quantities.map(explain));
    },
    async selftest() {
      return (await engines()).selftest();
    },
  };
  return async <Name extends RequestName>(name: Name, input: Requests[Name]["input"]) =>
    handlers[name](input);
}
