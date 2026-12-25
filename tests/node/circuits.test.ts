import { expect, test } from "vitest";
import { loadEngines } from "../../packages/engine-client/src/node.ts";
import type { RequestName, Values } from "../../packages/engine-client/src/protocol.ts";
import { createServer } from "../../packages/engine-client/src/server.ts";
import { hashBits, replays } from "../replay.ts";

test("all reference circuits give exactly the recorded bits", async () => {
  const engines = await loadEngines();
  const answer = createServer(
    async () => engines,
    () => 0,
  );
  const actual: Record<string, string> = {};
  const recorded: Record<string, string | undefined> = {};
  for (const { circuit, requests, compared, recorded: hash } of replays()) {
    const bits: bigint[] = [];
    for (const [index, { name, input }] of requests.entries()) {
      const { values } = (await answer(name as RequestName, input as never)) as Values;
      if (compared.includes(index)) bits.push(...new BigUint64Array(values.buffer));
    }
    actual[circuit] = hashBits(bits);
    recorded[circuit] = hash;
  }
  expect(Object.keys(actual).length).toBeGreaterThanOrEqual(60);
  expect(actual).toEqual(recorded);
}, 60_000);
