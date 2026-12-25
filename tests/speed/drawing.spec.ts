import { expect, type Page, test } from "@playwright/test";
import {
  applyCommands,
  type Command,
  type Lab,
  packLab,
  standardParts,
} from "../../packages/model/src/index.ts";
import { openFile, partsOn } from "../browser/helpers.ts";

/**
 * How much slower the browser is made. This stands in for a cheap laptop; it is
 * not one. See docs/decisions/0001.
 */
const SLOWDOWN = Number(process.env.SLOWDOWN ?? 4);
/**
 * Test computers in data centres share their processors, which makes them up to
 * twice as slow for moments. So several short periods are measured and the best
 * one counts. If our own code gets slower, all of them get worse.
 */
const PERIODS = 4;
const SECONDS = 3;

function labWith(count: number): Lab {
  const empty: Lab = {
    format: "lab",
    version: 1,
    title: { en: "Speed" },
    level: "starter",
    seed: 1,
    scenes: [
      { id: "s1", subject: "bench", settings: {}, parts: [], connections: [], displays: [] },
    ],
  };
  const add = Array.from(
    { length: count },
    (_, i): Command => ({
      command: "addPart",
      scene: "s1",
      type: "bench.placeholder",
      at: [(i % 20) * 50, Math.floor(i / 20) * 50],
      rotation: (i % 4) * 90,
      props: { frequency: 0.5 + (i % 7) / 4 },
    }),
  );
  return applyCommands(empty, add, standardParts).lab;
}

test(`200 moving parts at 60 frames per second, ${SLOWDOWN}× slowed down`, async ({ page }) => {
  await page.goto("/");
  const file = packLab({ lab: labWith(200), assets: new Map() });
  await openFile(page, "speed.lab", Buffer.from(file));
  await expect(partsOn(page)).toHaveCount(200);

  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: SLOWDOWN });
  await devtools.send("Performance.enable");
  const busyTime = async () => {
    const { metrics } = await devtools.send("Performance.getMetrics");
    return metrics.find(({ name }) => name === "TaskDuration")?.value ?? Number.NaN;
  };
  await page.getByRole("button", { name: "Run" }).click();
  await page.waitForTimeout(1000);

  /** Simulated seconds, as shown to the user. */
  const clock = async () =>
    Number(/[\d.]+/.exec((await page.getByText(/^Time: /).textContent()) ?? "")?.[0]);

  const measure = async () => {
    const bench = page.locator(".bench > canvas");
    const pictureBefore = await bench.screenshot();
    const clockBefore = await clock();
    const busyBefore = await busyTime();
    const gaps = await frameGaps(page, SECONDS);
    const work = ((await busyTime()) - busyBefore) / gaps.length;
    const total = gaps.reduce((sum, gap) => sum + gap, 0);
    // Standing still would be easy. Time must have passed, and the picture must differ.
    expect((await clock()) - clockBefore).toBeGreaterThan(SECONDS * 0.5);
    expect((await bench.screenshot()).equals(pictureBefore)).toBe(false);
    return {
      framesPerSecond: Number(((gaps.length / total) * 1000).toFixed(1)),
      longestGap: Number(Math.max(...gaps).toFixed(1)),
      workPerFrame: Number((work * 1000).toFixed(2)),
    };
  };
  const periods = [];
  for (let i = 0; i < PERIODS; i += 1) periods.push(await measure());

  for (const period of periods) process.stdout.write(`${JSON.stringify(period)}\n`);
  // A frame has 16.7 ms. If the work takes longer, frames are missed.
  const best = Math.max(...periods.map(({ framesPerSecond }) => framesPerSecond));
  expect(best).toBeGreaterThanOrEqual(58);
});

/** Times between frames, in milliseconds. */
const frameGaps = (page: Page, seconds: number) =>
  page.evaluate(
    (length) =>
      new Promise<number[]>((resolve) => {
        const found: number[] = [];
        let last = performance.now();
        const end = last + length * 1000;
        const next = (now: number) => {
          found.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(next);
          else resolve(found.slice(1));
        };
        requestAnimationFrame(next);
      }),
    seconds,
  );
