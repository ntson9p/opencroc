import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { workerFile } from "../browser/helpers.ts";
import { hardCircuit, ordinaryCircuit } from "./circuits.ts";

/**
 * Computers in data centres are up to a quarter slower for minutes, because others share
 * them. So an unchanging copy of the engine takes turns with the present one: what slows
 * the computer down slows both. See yardstick/README.md.
 */
const YARDSTICK = new URL("./yardstick/", import.meta.url);
/** What the yardstick needs of one core of the reference laptop, as an estimate. */
const YARDSTICK_SHARE = 0.48;
/** Measures without the yardstick: how many times slower the reference laptop is. */
const { LAPTOP_SLOWDOWN } = process.env;

const TURNS = 100;
/** At first the browser still makes the code faster. */
const WARM_UP = 5;
const SECONDS = 0.1;

const cases = [
  { name: "an ordinary circuit", make: ordinaryCircuit, quantity: "voltmeter.voltage", most: 0.5 },
  // Eight rectifiers and seven transistors. No budget, but still real time.
  { name: "a hard circuit", make: hardCircuit, quantity: "q3.voltage", most: 1 },
];

/** The offline copy of the app would answer before the test can. */
test.use({ serviceWorkers: "block" });

for (const { name, make, quantity, most } of cases) {
  test(`${name} needs at most ${most * 100}% of a slow processor`, async ({ page }) => {
    await page.route("**/yardstick/worker.js", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: readFileSync(new URL("worker.js", YARDSTICK)),
      }),
    );
    await page.route("**/yardstick/engine.wasm", (route) =>
      route.fulfill({
        contentType: "application/wasm",
        body: gunzipSync(readFileSync(new URL("engine.wasm.gz", YARDSTICK))),
      }),
    );
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
    const { scene, nodes } = make();
    const present = {
      file: await workerFile(page),
      requests: [
        { name: "open", input: { scene, selection: { quantities: [quantity] } } },
        { name: "advance", input: { nanos: SECONDS * 1e9, budget: 1e9 } },
      ],
    };
    const yardstick = {
      file: new URL("/yardstick/worker.js", page.url()).href,
      requests: JSON.parse(readFileSync(new URL("requests.json", YARDSTICK), "utf8")),
    };
    const [mine = [], other = []] = await page.evaluate(
      async ({ engines, turns }) => {
        const running = engines.map(({ file, requests: [open, advance] }) => {
          const worker = new Worker(file, { type: "module" });
          const ask = (request: object | undefined) =>
            new Promise<{ time: number; value: number }>((resolve, reject) => {
              const start = performance.now();
              worker.onerror = () => reject(new Error(`${file} does not work.`));
              worker.onmessage = ({ data }) => {
                if (data.error) reject(new Error(data.error.message));
                resolve({ time: performance.now() - start, value: data.output?.values?.[0] });
              };
              worker.postMessage({ id: 0, ...request });
            });
          return { open: () => ask(open), advance: () => ask(advance), results: [] as object[] };
        });
        for (const { open } of running) await open();
        for (let turn = 0; turn < turns; turn += 1) {
          for (const { advance, results } of running) results.push(await advance());
          // Neither is always the first.
          running.reverse();
        }
        if (turns % 2 === 1) running.reverse();
        return running.map(({ results }) => results as { time: number; value: number }[]);
      },
      { engines: [present, yardstick], turns: WARM_UP + TURNS },
    );
    // Both work: their voltages are there.
    for (const results of [mine, other]) {
      expect(Math.abs(results.at(-1)?.value ?? 0)).toBeGreaterThan(1);
    }
    const shares = mine
      .map(({ time }, turn) =>
        LAPTOP_SLOWDOWN
          ? (time / 1000 / SECONDS) * Number(LAPTOP_SLOWDOWN)
          : (time / (other[turn]?.time ?? 0)) * YARDSTICK_SHARE,
      )
      .slice(WARM_UP)
      .sort((a, b) => a - b);
    const share = shares[TURNS / 2] ?? Number.NaN;
    const typical = other.map(({ time }) => time).sort((a, b) => a - b)[TURNS / 2] ?? 0;
    process.stdout.write(
      `${name}, ${nodes} nodes, ${scene.parts.length} parts: ${(share * 100).toFixed(1)}% of a ` +
        `core of the laptop. Here the yardstick needs ${(typical / SECONDS / 10).toFixed(1)}%.\n`,
    );
    expect(share).toBeLessThanOrEqual(most);
  });
}
