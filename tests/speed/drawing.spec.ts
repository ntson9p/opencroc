import { expect, test } from "@playwright/test";
import {
  applyCommands,
  type Command,
  type Lab,
  packLab,
  standardParts,
} from "../../packages/model/src/index.ts";
import { openFile, partsOn } from "../browser/helpers.ts";

/** How much slower the browser is made. This stands in for a cheap laptop; it is not one. */
const SLOWDOWN = Number(process.env.SLOWDOWN ?? 4);
const SECONDS = 8;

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

  const busyBefore = await busyTime();
  const gaps = await page.evaluate(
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
    SECONDS,
  );
  const busy = (await busyTime()) - busyBefore;

  const total = gaps.reduce((sum, gap) => sum + gap, 0);
  const result = {
    framesPerSecond: Number(((gaps.length / total) * 1000).toFixed(1)),
    longestGap: Number(Math.max(...gaps).toFixed(1)),
    slowFrames: gaps.filter((gap) => gap > 25).length,
    workPerFrame: Number(((busy / gaps.length) * 1000).toFixed(2)),
  };
  process.stdout.write(
    `${JSON.stringify({ slowdown: SLOWDOWN, frames: gaps.length, ...result })}\n`,
  );
  expect(result.framesPerSecond).toBeGreaterThanOrEqual(58);
  // A frame has 16.7 ms. The rest is a reserve for real devices.
  expect(result.workPerFrame).toBeLessThan(12);
});
