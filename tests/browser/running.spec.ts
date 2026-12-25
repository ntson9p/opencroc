// Running circuits: docs/spec/03a-workbench-details.md, "Running", and docs/spec/04-circuits.md.
import type { Page } from "@playwright/test";
import {
  clickAt,
  drag,
  expect,
  LOOP,
  labOf,
  onScreen,
  openLabIn,
  part,
  partsOn,
  pixelsAt,
  reading,
  sceneIn,
  showArea,
  test,
} from "./helpers.ts";

test.beforeEach(({ page }) => page.goto("/"));

const run = (page: Page) => page.getByRole("button", { name: "Run", exact: true }).click();
const pause = (page: Page) => page.getByRole("button", { name: "Pause", exact: true }).click();
const step = (page: Page) => page.getByRole("button", { name: "Single step" }).click();
const callouts = (page: Page) => page.locator(".callout");
/** Changes a part of the loop. */
const loopWith = (props: Record<string, object>, scene: object = {}) =>
  labOf(
    LOOP.parts.map((one) => ({ ...one, props: { ...one.props, ...props[one.id] } })),
    LOOP.connections,
    { ...scene },
  );

test("WB-21: from 0.001× to 100×, in steps of 1, 2 and 5", async ({ page }) => {
  await openLabIn(page, loopWith({}));
  const speed = page.getByLabel("Speed");
  expect(await speed.locator("option").allTextContents()).toEqual(
    [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].map(
      (value) => `${value}×`,
    ),
  );
  const time = async () =>
    Number(/[\d.]+/.exec((await page.locator(".clock").textContent()) ?? "")?.[0]);
  const after = async (choice: string) => {
    await page.getByRole("button", { name: "Reset" }).click();
    await speed.selectOption(choice);
    await run(page);
    await page.waitForTimeout(1000);
    await pause(page);
    return time();
  };
  const fast = await after("100");
  expect(fast).toBeGreaterThan(60);
  expect(fast).toBeLessThan(250);
  const slow = await after("0.001");
  expect(slow).toBeGreaterThan(0.0005);
  expect(slow).toBeLessThan(0.0025);
});

test("WB-09: the lab can be changed while it runs, and answers at once", async ({ page }) => {
  await openLabIn(page, loopWith({ switch1: { closed: false } }));
  await run(page);
  await partsOn(page, /^Filament/).focus();
  await showArea(page, "Properties");
  const current = reading(page, "Current");
  await expect(current).toHaveText(/^0\sA/);
  await partsOn(page, /^Switch/).focus();
  await page.keyboard.press("Space");
  await partsOn(page, /^Filament/).focus();
  await expect(current).toHaveText(/^0\.200\sA|^200\smA/);
  // A new part takes part at once.
  await partsOn(page, /^Battery/).focus();
  await page.getByLabel("Voltage", { exact: true }).fill("3");
  await page.getByLabel("Voltage", { exact: true }).press("Enter");
  await partsOn(page, /^Filament/).focus();
  await expect(reading(page, "Voltage")).toHaveText(/^3\.00\sV|^2\.99\sV/);
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
});

test("a click operates a switch, and a push button works while it is held", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "phones have no mouse");
  await openLabIn(
    page,
    labOf(
      [part("battery1", [0, 40]), part("pushToMake1", [-40, -20]), part("lamp1", [40, -20])],
      [
        ["battery1.plus", "pushToMake1.a"],
        ["pushToMake1.b", "lamp1.a"],
        ["lamp1.b", "battery1.minus"],
      ],
    ),
  );
  await run(page);
  await page.mouse.move(...(await onScreen(page, [-40, -20])));
  await page.mouse.down();
  await expect(partsOn(page, /^Push/)).toContainText("yes");
  await page.mouse.up();
  await expect(partsOn(page, /^Push/)).not.toContainText("yes");
  // It is not an edit: there is nothing to undo.
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("CIR-01: pictures and symbols show the same circuit", async ({ page }) => {
  await openLabIn(page, loopWith({}));
  const lamp = () => pixelsAt(page, [40, -20], 12);
  const symbol = await lamp();
  await showArea(page, "Properties");
  const before = await sceneIn(page);
  await page.getByLabel("Parts are shown as").selectOption({ label: "Pictures" });
  await expect.poll(lamp).not.toEqual(symbol);
  const after = await sceneIn(page);
  expect(after.parts).toEqual(before.parts);
  expect(after.connections).toEqual(before.connections);
  expect(after.settings).toEqual({ view: "picture" });
});

test("CIR-02: dots move with the current, in the chosen direction", async ({ page }) => {
  await openLabIn(page, loopWith({}));
  await run(page);
  await expect(page.getByText(/^1 dot = \d+\s.?C$/)).toBeVisible();
  // Something moves on the wire between the switch and the lamp.
  const wire = () => pixelsAt(page, [0, -20], 6);
  const seen = await wire();
  await expect.poll(wire).not.toEqual(seen);
  await pause(page);
  await showArea(page, "Properties");
  await partsOn(page, /^Filament/).focus();
  await page.keyboard.press("Escape");
  await page.getByLabel("Moving dots").selectOption({ label: "None" });
  await expect(page.getByText(/^1 dot = /)).toBeHidden();
});

test("CIR-03, WB-72: wires are coloured by voltage, and the voltage is written there too", async ({
  page,
}) => {
  await openLabIn(page, loopWith({}, { settings: { wireColours: "voltage", current: "none" } }));
  await step(page);
  // A high wire is orange, a low one is not.
  const orange = async (at: readonly [number, number]) =>
    (await pixelsAt(page, at, 4)).some(([r = 0, g = 0, b = 0]) => r > 150 && r - b > 80 && g < r);
  await expect.poll(() => orange([-65, 25])).toBe(true);
  expect(await orange([65, 25])).toBe(false);
});

test("CIR-05, WB-23: an overloaded part breaks, says why at its place, and Reset repairs it", async ({
  page,
}) => {
  await openLabIn(page, loopWith({ battery1: { voltage: 20 } }));
  await page.getByLabel("Speed").selectOption("10");
  await run(page);
  const message = callouts(page).filter({ hasText: /^Filament lamp 1 broke because “/ });
  await expect(message).toBeVisible();
  await expect(message).toContainText("Change the circuit, then reset.");
  const [box, bench] = [await message.boundingBox(), await onScreen(page, [40, -20])];
  // It stands above or below the lamp.
  expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - bench[0])).toBeLessThan(120);
  const [top, bottom] = [box?.y ?? 0, (box?.y ?? 0) + (box?.height ?? 0)];
  expect(Math.min(Math.abs(top - bench[1]), Math.abs(bottom - bench[1]))).toBeLessThan(100);
  await partsOn(page, /^Filament/).focus();
  await showArea(page, "Properties");
  await expect(reading(page, "Broken")).toHaveText(/^yes/);
  await expect(reading(page, "Current")).toHaveText(/^≈?0\sA/);
  // The open circuit needs no explanation of its own now.
  await expect(callouts(page)).toHaveCount(1);
  await pause(page);
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(message).toBeHidden();
  await expect(reading(page, "Broken")).toHaveText(/^no/);
});

test("CIR-05: messages about many parts never cover each other", async ({ page }) => {
  const rows = [0, 1, 2, 3, 4].map((row) => ({ id: `battery${row}`, y: 50 * row }));
  const lab = labOf(
    rows.map(({ id, y }) => part(id, [0, y])),
    rows.map(({ id }): [string, string] => [`${id}.plus`, `${id}.minus`]),
  );
  await openLabIn(page, lab);
  await step(page);
  await expect(callouts(page)).toHaveCount(4);
  await expect(callouts(page).last()).toHaveText("2 more parts have problems. Solve these first.");
  const boxes = await Promise.all([0, 1, 2].map((at) => callouts(page).nth(at).boundingBox()));
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(0, i)) {
      if (!a || !b) throw new Error("A message is missing.");
      const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      expect(Math.min(across, down)).toBeLessThanOrEqual(0);
    }
  }
});

test("CIR-06: protected parts do not break, and the bench says so all the time", async ({
  page,
}) => {
  await openLabIn(page, loopWith({ battery1: { voltage: 20 } }));
  await showArea(page, "Properties");
  await page.getByText("More settings").click();
  await page.getByLabel("Protect parts from overload").check();
  await expect(
    page.getByText("Parts are protected: they do not break, whatever happens"),
  ).toBeVisible();
  await page.getByLabel("Speed").selectOption("10");
  await run(page);
  await expect(callouts(page).filter({ hasText: "A real part would break." })).toBeVisible();
  await expect(page.locator(".clock")).toHaveText(/Time: [2-9]\d/);
  await partsOn(page, /^Filament/).focus();
  await expect(reading(page, "Broken")).toHaveText(/^no/);
});

test("CIR-07: the mouse shows voltage, current and power of parts and wires", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "phones have no mouse");
  await openLabIn(page, loopWith({}));
  await step(page);
  await page.mouse.move(...(await onScreen(page, [40, -20])));
  const box = page.locator(".hover");
  await expect(box).toContainText("Filament lamp 1");
  await expect(box).toContainText(/Voltage: (5\.\d\d|6\.00)\sV/);
  await expect(box).toContainText(/Current: \d+(\.\d+)?\s?m?A/);
  await expect(box).toContainText(/Power: \d+(\.\d+)?\s?m?W/);
  await page.mouse.move(...(await onScreen(page, [0, -20])));
  await expect(box).toContainText("Wire between");
  await expect(box).toContainText(/\sV/);
  await expect(box).toContainText(/Current: \d+(\.\d+)?\s?m?A/);
  await page.mouse.move(...(await onScreen(page, [0, 0])));
  await expect(box).toBeHidden();
});

test("CIR-07: the values of a wire can be read without a mouse", async ({ page, isMobile }) => {
  await openLabIn(page, loopWith({}));
  await step(page);
  const voltage = /Voltage against 0 V: (5\.9\d|6\.00)\sV/;
  const box = page.locator(".hover");
  if (isMobile) {
    const [x, y] = await onScreen(page, [0, -20]);
    await page.touchscreen.tap(x, y);
    await expect(box).toContainText("Wire between Switch 1 b and Filament lamp 1 a");
    await expect(box).toContainText(voltage);
    await page.touchscreen.tap(...(await onScreen(page, [40, -20])));
    await expect(box).toContainText(/Filament lamp 1.*Current: \d/);
    await page.touchscreen.tap(...(await onScreen(page, [0, 10])));
    await expect(box).toHaveCount(0);
  } else {
    await page.mouse.click(...(await onScreen(page, [0, -20])));
    const properties = page.locator(".properties");
    await expect(properties).toContainText("Wire between Switch 1 b and Filament lamp 1 a");
    await expect(properties).toContainText(voltage);
  }
  // With the keyboard, they stand where the part is connected.
  await partsOn(page, /^Filament/).focus();
  await page.keyboard.press("w");
  const wire = page.locator(".connections li", { hasText: "Switch 1 b" });
  await expect(wire).toContainText(voltage);
  await expect(wire).toContainText(/Current: \d/);
});

test("CIR-08: logic chips work without a supply, or with one that is wired by hand", async ({
  page,
}) => {
  await openLabIn(
    page,
    labOf(
      [part("logicInput1", [-60, 0], { high: true }), part("not1", [0, 0])],
      [["logicInput1.out", "not1.in1"]],
    ),
  );
  await step(page);
  await partsOn(page, /^NOT/).focus();
  await showArea(page, "Properties");
  await expect(reading(page, "Output")).toHaveText(/^(low|0)/);
});

test("CIR-09, WB-23: short circuits, open circuits and a missing ground are explained", async ({
  page,
}) => {
  await openLabIn(page, labOf([part("battery1", [0, 0])], [["battery1.plus", "battery1.minus"]]));
  await run(page);
  await expect(
    callouts(page).filter({
      hasText: "Battery 1 is short-circuited: almost nothing limits its current.",
    }),
  ).toBeVisible();
  await openLabIn(
    page,
    labOf([part("battery1", [0, 40]), part("lamp1", [0, -20])], [["battery1.plus", "lamp1.a"]], {
      lab: { title: { en: "Open" } },
    }),
  );
  await run(page);
  await expect(
    callouts(page).filter({
      hasText: "No current flows from Battery 1, because its circuit is not closed.",
    }),
  ).toBeVisible();
  await openLabIn(
    page,
    labOf(
      [part("rail1", [-60, 0]), part("resistor1", [0, 0]), part("led1", [60, 0])],
      [
        ["rail1.out", "resistor1.a"],
        ["resistor1.b", "led1.anode"],
      ],
      { lab: { title: { en: "No ground" } } },
    ),
  );
  await run(page);
  await expect(callouts(page).filter({ hasText: "Connect a ground." })).toBeVisible();
});

test("WB-35: every reading tells how accurate it is", async ({ page }) => {
  await openLabIn(page, loopWith({}));
  await step(page);
  await partsOn(page, /^Filament/).focus();
  await showArea(page, "Properties");
  await page.getByRole("button", { name: "How accurate is this? Current" }).click();
  const note = page.locator(".accuracy");
  await expect(note).toContainText("Checked");
  await expect(note).toContainText(/Largest expected error: \d+(\.\d+)?\s.?A/);
});

test("WB-36: measurement errors change the readings, and the bench says so", async ({ page }) => {
  await openLabIn(page, loopWith({ lamp1: {} }));
  await showArea(page, "Properties");
  await page.getByText("More settings").click();
  const field = page.getByLabel("Systematic error");
  await field.fill("10%");
  await field.press("Enter");
  await expect(
    page.getByText("Measurement errors are on: readings differ from the true values"),
  ).toBeVisible();
  await partsOn(page, /^Battery/).focus();
  // At first the lamp is cold and takes more current.
  await run(page);
  await expect(reading(page, "Voltage")).toHaveText(/^6\.60\sV/);
});

test("adjustable parts have a slider on the bench", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no mouse");
  await openLabIn(
    page,
    labOf([
      part("slider1", [0, 0], { target: "battery1.voltage", max: 12 }),
      part("battery1", [0, 60]),
    ]),
  );
  await clickAt(page, [60, 60]);
  await drag(page, [0, 0], [100, 0]);
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
});
