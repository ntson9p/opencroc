import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  applyCommands,
  type Command,
  type Lab,
  packLab,
  standardParts,
} from "../../packages/model/src/index.ts";
import { drag, openFile, partsOn } from "../browser/helpers.ts";
import { slowdown } from "./processor.ts";

/**
 * How much slower the browser is made for the scene that decided how we draw.
 * This stands in for a cheap laptop; it is not one. See docs/decisions/0001.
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

/**
 * A circuit of 100 parts, joined by about 150 wires: twenty lamps, each with a
 * switch, a fuse and an ammeter, in parallel on supplies. A graph shows four lines.
 */
function circuit(): Lab {
  const add: Command[] = [];
  const place = (id: string, type: string, x: number, y: number, props = {}) =>
    add.push({ command: "addPart", scene: "s1", id, type: `circuit.${type}`, at: [x, y], props });
  const join = (from: string, to: string) =>
    add.push({ command: "connect", scene: "s1", from, to });
  for (let block = 0; block < 4; block += 1) {
    const [left, top] = [(block % 2) * 420, Math.floor(block / 2) * 300];
    place(`supply${block}`, block % 2 === 0 ? "battery" : "acSupply", left - 60, top + 120);
    for (let row = 0; row < 5; row += 1) {
      const [y, name] = [top + row * 60, `${block}${row}`];
      place(`switch${name}`, "switch", left + 40, y, { closed: true });
      place(`ammeter${name}`, "ammeter", left + 100, y);
      place(`lamp${name}`, "lamp", left + 160, y);
      place(`resistor${name}`, "resistor", left + 220, y, { resistance: 5 + row });
      join(`switch${name}.b`, `ammeter${name}.a`);
      join(`ammeter${name}.b`, `lamp${name}.a`);
      join(`lamp${name}.b`, `resistor${name}.a`);
      join(`supply${block}.plus`, `switch${name}.a`);
      join(`supply${block}.minus`, `resistor${name}.b`);
    }
  }
  for (let k = 0; k < 16; k += 1) place(`loose${k}`, "resistor", 300, 40 * k);
  const y = ["lamp00", "lamp12", "lamp21", "lamp34"].map((id) => `${id}.current`);
  add.push({ command: "addDisplay", scene: "s1", display: { type: "graph", x: "time", y } });
  const settings = { wireColours: "voltage" };
  add.push({ command: "setScene", scene: "s1", settings });
  const empty = labWith(0);
  const scenes = empty.scenes.map((scene) => ({ ...scene, subject: "circuit" }));
  return applyCommands({ ...empty, scenes }, add, standardParts).lab;
}

/** Opens and runs a lab in a browser that is slowed down. */
async function start(page: Page, lab: Lab, parts: number, rate: number) {
  await page.goto("/");
  await openFile(page, "speed.lab", Buffer.from(packLab({ lab, assets: new Map() })));
  await expect(partsOn(page)).toHaveCount(parts);
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Emulation.setCPUThrottlingRate", { rate });
  await devtools.send("Performance.enable");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.waitForTimeout(1000);
  const metric = async (wanted: string) => {
    const { metrics } = await devtools.send("Performance.getMetrics");
    return metrics.find(({ name }) => name === wanted)?.value ?? Number.NaN;
  };
  return { metric };
}

/** The best number of frames per second in some short periods, while the picture changes. */
async function framesPerSecond(
  page: Page,
  metric: (name: string) => Promise<number>,
): Promise<number> {
  /** Simulated seconds, as shown to the user. */
  const clock = async () =>
    Number(/[\d.]+/.exec((await page.getByText(/^Time: /).textContent()) ?? "")?.[0]);
  let best = 0;
  for (let i = 0; i < PERIODS; i += 1) {
    const bench = page.locator(".bench > canvas");
    const pictureBefore = await bench.screenshot();
    const clockBefore = await clock();
    const busyBefore = await metric("TaskDuration");
    const gaps = await frameGaps(page, SECONDS);
    const work = ((await metric("TaskDuration")) - busyBefore) / gaps.length;
    const total = gaps.reduce((sum, gap) => sum + gap, 0);
    // Standing still would be easy. Time must have passed, and the picture must differ.
    expect((await clock()) - clockBefore).toBeGreaterThan(SECONDS * 0.5);
    expect((await bench.screenshot()).equals(pictureBefore)).toBe(false);
    const period = {
      framesPerSecond: Number(((gaps.length / total) * 1000).toFixed(1)),
      longestGap: Number(Math.max(...gaps).toFixed(1)),
      workPerFrame: Number((work * 1000).toFixed(2)),
    };
    process.stdout.write(`${JSON.stringify(period)}\n`);
    best = Math.max(best, period.framesPerSecond);
  }
  return best;
}

test(`200 moving parts at 60 frames per second, ${SLOWDOWN}× slowed down`, async ({ page }) => {
  const { metric } = await start(page, labWith(200), 200, SLOWDOWN);
  // A frame has 16.7 ms. If the work takes longer, frames are missed.
  expect(await framesPerSecond(page, metric)).toBeGreaterThanOrEqual(58);
});

test(`a running circuit of 100 parts, ${slowdown.toFixed(1)}× slowed down`, async ({ page }) => {
  const { metric } = await start(page, circuit(), 100, slowdown);
  expect(await framesPerSecond(page, metric)).toBeGreaterThanOrEqual(30);

  // Dragging a part and a wire: from the movement of the mouse to the next picture.
  await page.evaluate(() => {
    const found: number[] = [];
    Object.assign(window, { answers: found });
    addEventListener(
      "pointermove",
      (event) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => found.push(performance.now() - event.timeStamp);
        requestAnimationFrame(() => port2.postMessage(0));
      },
      true,
    );
  });
  await drag(page, [300, 240], [300, 260], [310, 265]);
  // This one takes its wires along.
  await drag(page, [160, 300], [170, 310], [160, 325]);
  const answers = await page.evaluate(() => (window as unknown as { answers: number[] }).answers);
  answers.sort((a, b) => a - b);
  const typical = answers[Math.floor(answers.length / 2)] ?? Number.NaN;
  process.stdout.write(`${answers.length} movements, typical answer ${typical.toFixed(1)} ms\n`);
  expect(answers.length).toBeGreaterThan(20);
  expect(typical).toBeLessThanOrEqual(50);

  // The memory of the whole tab, as the system counts it, without what is waiting to be freed.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("HeapProfiler.collectGarbage");
  const inspector = await page.context().browser()?.newBrowserCDPSession();
  const { processInfo = [] } = (await inspector?.send("SystemInfo.getProcessInfo")) ?? {};
  for (const { type, id } of processInfo) {
    if (type !== "renderer") continue;
    const kilobytes = /^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${id}/smaps_rollup`, "utf8"))?.[1];
    const megabytes = Number(kilobytes) / 1000;
    process.stdout.write(`${megabytes.toFixed(0)} MB of memory\n`);
    expect(megabytes).toBeLessThan(300);
  }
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
