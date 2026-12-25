import { expect, test } from "@playwright/test";
import { workerFile } from "../browser/helpers.ts";
import { hardCircuit, ordinaryCircuit } from "./circuits.ts";
import { known, processor, calculationSlowdown as slowdown } from "./processor.ts";

/**
 * Other programs share the processor, so the best of many periods counts. In a data
 * centre they can disturb for seconds. So there are more rounds, some time apart, until
 * one shows that the circuit needs no more than allowed.
 */
const PERIODS = 20;
const SECONDS = 0.1;
const ROUNDS = 5;
const PAUSE = 2000;

const cases = [
  { name: "an ordinary circuit", make: ordinaryCircuit, quantity: "voltmeter.voltage", most: 0.5 },
  // Eight rectifiers and seven transistors. No budget, but still real time.
  { name: "a hard circuit", make: hardCircuit, quantity: "q3.voltage", most: 1 },
];

for (const { name, make, quantity, most } of cases) {
  test(`${name} needs at most ${most * 100}% of a slow processor`, async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
    const { scene, nodes } = make();
    const advance = { nanos: SECONDS * 1e9, budget: 1e9 };
    const requests = [
      { name: "open", input: { scene, selection: { quantities: [quantity] } } },
      ...Array.from({ length: PERIODS + 2 }, () => ({ name: "advance", input: advance })),
    ];
    const file = await workerFile(page);
    let best = Number.POSITIVE_INFINITY;
    let middle = best;
    let round = 0;
    while (best > most && round < ROUNDS) {
      if (round > 0) await page.waitForTimeout(PAUSE);
      round += 1;
      const { times, values, errors } = await page.evaluate(
        async ([file, list]) => {
          const worker = new Worker(file, { type: "module" });
          const times: number[] = [];
          const values: number[] = [];
          const errors: unknown[] = [];
          for (const [id, request] of list.entries()) {
            const reply = new Promise<MessageEvent>((resolve, reject) => {
              worker.onmessage = resolve;
              worker.onerror = reject;
            });
            const start = performance.now();
            worker.postMessage({ id, ...request });
            const { data } = await reply;
            times.push(performance.now() - start);
            values.push(data.output?.values?.[0]);
            if (data.error) errors.push(data.error);
          }
          worker.terminate();
          return { times, values, errors };
        },
        [file, requests] as const,
      );
      expect(errors).toEqual([]);
      // The circuit works: its voltage is there, and it moves with the mains.
      expect(Math.abs(values.at(-1) ?? 0)).toBeGreaterThan(1);

      // The start is left out: opening the scene, and until the machine is warm.
      const shares = times
        .slice(3)
        .map((milliseconds) => (milliseconds / 1000 / SECONDS) * slowdown)
        .sort((a, b) => a - b);
      best = Math.min(best, shares[0] ?? best);
      middle = Math.min(middle, shares[Math.floor(shares.length / 2)] ?? middle);
    }
    const percent = (share: number) => `${(share * 100).toFixed(0)}%`;
    process.stdout.write(
      `${name}, ${nodes} nodes, ${scene.parts.length} parts, ${slowdown.toFixed(2)}× slower ` +
        `than ${processor}${known ? "" : " (not in the list)"}: ` +
        `best ${percent(best)}, usually ${percent(middle)} of a core, rounds: ${round}\n`,
    );
    expect(best).toBeLessThanOrEqual(most);
  });
}
