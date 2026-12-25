import { cpus } from "node:os";
import { expect, test } from "@playwright/test";
import { workerFile } from "../browser/helpers.ts";
import { hardCircuit, ordinaryCircuit } from "./circuits.ts";

/** PassMark's rating of one core of the reference laptop, a Celeron N4020 (spec 02). */
const REFERENCE = 1122;
/** The same for test computers in data centres. */
const RATINGS: [RegExp, number][] = [
  [/EPYC 7763/, 2369],
  [/EPYC 9V74/, 2881],
  [/EPYC 9V45/, 3538],
  [/Xeon.* 8370C/, 2404],
  [/Xeon.* 8573C/, 2478],
  [/Xeon.* 697\dP/, 3398],
];
/** Assumed for processors that are not in the list. */
const USUAL = 2478;

const processor = cpus()[0]?.model ?? "";
const known = RATINGS.find(([name]) => name.test(processor));
const slowdown = Number(process.env.CIRCUIT_SLOWDOWN ?? (known?.[1] ?? USUAL) / REFERENCE);
/** Other programs share the processor, so the best of several periods counts. */
const PERIODS = 20;
const SECONDS = 0.1;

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
    const best = shares[0] ?? Number.POSITIVE_INFINITY;
    const middle = shares[Math.floor(shares.length / 2)] ?? Number.POSITIVE_INFINITY;
    const percent = (share: number) => `${(share * 100).toFixed(0)}%`;
    process.stdout.write(
      `${name}, ${nodes} nodes, ${scene.parts.length} parts, ${slowdown.toFixed(2)}× slower ` +
        `than ${processor}${known ? "" : " (not in the list)"}: ` +
        `best ${percent(best)}, usually ${percent(middle)} of a core\n`,
    );
    expect(best).toBeLessThanOrEqual(most);
  });
}
