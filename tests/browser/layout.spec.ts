// Windows of every size: docs/spec/03a-workbench-details.md, "Layout".
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { labToHash, parseLab } from "../../packages/model/src/index.ts";
import { expect, LOOP, labOf, onScreen, openLabIn, part, partsOn, test } from "./helpers.ts";

type Lesson = "light-a-lamp" | "ohms-law" | "discharging-a-capacitor";

const lessonOf = (name: Lesson) => parseLab(readFileSync(`lessons/${name}.lab.json`, "utf8"));

async function openLesson(page: Page, name: Lesson, mode = ""): Promise<void> {
  const lab = lessonOf(name);
  await page.goto(`/${mode}${labToHash({ lab, assets: new Map() })}`);
  await expect(page.getByRole("region", { name: "Activity" })).toBeVisible();
}

/** Where something is on the page, wherever that has been moved to. */
async function placeOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`${selector} is not there`);
  return { ...box, y: box.y + (await page.evaluate(() => scrollY)) };
}

/** Everything that the lesson about the capacitor needs is there and can be used. */
async function worksIn(page: Page): Promise<void> {
  // Nothing is cut off at the side.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
  const letters = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
  const [bench, panel, plot, activity] = [
    await placeOf(page, ".bench"),
    await placeOf(page, ".panel"),
    await placeOf(page, ".plot"),
    await placeOf(page, ".activity"),
  ];
  expect(bench.width).toBeGreaterThan(19 * letters);
  expect(bench.height).toBeGreaterThanOrEqual(11 * letters - 1);
  expect(plot.width).toBeGreaterThan(14 * letters);
  expect(panel.height).toBeGreaterThanOrEqual(12.5 * letters);
  expect(panel.y).toBeGreaterThanOrEqual(bench.y + bench.height);
  const isAbove = activity.y + activity.height <= bench.y + 1;
  expect(isAbove || activity.x + activity.width <= bench.x + 1).toBe(true);
  // Playwright only clicks what can be seen and is not covered.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.locator(".plot").click();
  await expect(page.locator(".readout")).toContainText(/Time: \d/);
  await expect(page.locator(".step-text")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Step 2 of 5" })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Step 1 of 5" })).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
}

// "On phones, viewing and running must work fully", says docs/spec/03-workbench.md.
for (const [width, height, mode] of [
  // Phones
  [360, 640, ""],
  [390, 664, ""],
  [320, 480, ""],
  // Phones held sideways
  [740, 360, ""],
  [915, 412, ""],
  [932, 430, ""],
  // What the app suggests for other pages
  [800, 500, "?embed=view"],
  [800, 500, "?embed=full"],
  [640, 500, "?embed=view"],
  // Low windows
  [1000, 400, ""],
  [1366, 500, ""],
  [700, 600, ""],
] as const) {
  test(`an activity with a graph works in ${width} × ${height} ${mode}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openLesson(page, "discharging-a-capacitor", mode);
    await worksIn(page);
  });
}

test("WB-74: text can grow to 200%", async ({ page, browserName, isMobile }) => {
  test.skip(isMobile, "phones enlarge the whole page");
  if (browserName === "chromium") {
    // As in the settings of the browser: only letters grow.
    const settings = await page.context().newCDPSession(page);
    await settings.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  } else {
    // For the page, this is the same as zooming in.
    await page.setViewportSize({ width: 683, height: 384 });
  }
  await openLesson(page, "discharging-a-capacitor");
  await worksIn(page);
  for (const name of ["Menu", "Share", "Undo", "Add scene", "Parts", "Properties"]) {
    const button = page.getByRole("button", { name, exact: true });
    if (await button.isEnabled()) await button.click({ trial: true });
    else await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport({ ratio: 1 });
  }
});

for (const [width, height] of [
  [1366, 768],
  [390, 664],
  [740, 360],
] as const) {
  test(`WB-41: nothing covers a slider in use in ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openLesson(page, "ohms-law");
    const slider = partsOn(page, /^Slider/);
    const bench = await placeOf(page, ".bench");
    // Only the lower half of the slider moves the knob, which can move 60 mm.
    const part = lessonOf("ohms-law").scenes[0]?.parts.find(({ id }) => id === "slider1");
    const [middle, low] = part?.at ?? [Number.NaN, Number.NaN];
    const knob = low + 4;
    for (const [from, volts] of [
      [-30, "2.5"],
      [-20, "5"],
      [0, "7.5"],
    ] as const) {
      await page.locator(".bench").scrollIntoViewIfNeeded();
      const [x, y] = await onScreen(page, [middle + from, knob]);
      expect(
        await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [x, y] as const),
      ).toBe("CANVAS");
      const [right] = await onScreen(page, [middle - 30 + 6 * Number(volts), knob]);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(right, y, { steps: 3 });
      await page.mouse.up();
      await expect(page.locator(".bench-bar")).toHaveCount(0);
      // Small screens have less than one pixel for each step of the slider, and some browsers
      // only know whole pixels.
      const shown = async () =>
        Number(/= ([\d.]+)\sV/.exec((await slider.textContent()) ?? "")?.[1]);
      await expect.poll(shown).toBeCloseTo(Number(volts), 0);
      // "Saving …" must not move what somebody is about to touch.
      expect(await placeOf(page, ".bench")).toEqual(bench);
    }
  });
}

test("values can be read however small the circuit is drawn", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  // Everything that is written on the bench.
  await page.addInitScript(() => {
    const written: string[] = [];
    Object.assign(window, { written });
    const { fillText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
      const { width, clientWidth, isConnected } = this.canvas;
      const size = Number.parseFloat(/([\d.]+)px/.exec(this.font)?.[1] ?? "");
      if (isConnected) written.push(`${text} ${(size * clientWidth) / width >= 8.9}`);
      fillText.call(this, text, ...rest);
    };
  });
  await page.goto("/");
  await openLabIn(
    page,
    labOf(
      [
        ...LOOP.parts,
        part("voltmeter1", [40, -70]),
        part("slider1", [-60, 90], { target: "battery1.voltage", min: 0, max: 10 }),
        part("button1", [20, 90], { target: "switch1.closed" }),
        part("number1", [90, 90], { quantity: "lamp1.voltage" }),
        part("stopwatch1", [300, 90]),
      ],
      [...LOOP.connections, ["voltmeter1.a", "lamp1.a"], ["voltmeter1.b", "lamp1.b"]],
    ),
  );
  await page.getByRole("button", { name: "Single step" }).click();
  const written = () =>
    page.evaluate(() => (window as unknown as { written: string[] }).written.join("\n"));
  await expect.poll(written).toMatch(/^5\.9\d\sV true$/m);
  const all = await written();
  expect(all).toMatch(/^6\sV true$/m);
  expect(all).toMatch(/^yes true$/m);
  expect(all).toMatch(/^00:00\.\d\d true$/m);
  // The slider has no room for the name of what it sets.
  expect(all).not.toContain("Battery 1: Voltage");
});
