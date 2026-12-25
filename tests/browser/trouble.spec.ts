// Things that go wrong in real use. Most of these were found by review.
import type { Page } from "@playwright/test";
import { labToHash } from "../../packages/model/src/index.ts";
import {
  addPart,
  choose,
  clickAt,
  expect,
  onScreen,
  openFile,
  openLabIn,
  partsOn,
  reading,
  saveLab,
  showArea,
  test,
} from "./helpers.ts";

const labWith = (props: object, more: object[] = []) => ({
  format: "lab",
  version: 1,
  title: { en: "From a file" },
  level: "starter",
  seed: 1,
  scenes: [
    {
      id: "s1",
      subject: "bench",
      settings: {},
      parts: [{ id: "a", type: "bench.placeholder", at: [0, 0], props }, ...more],
      connections: [],
      displays: [],
    },
  ],
});
let opened = 0;
/** Each lab gets its own title, so the test goes on when it has really been opened. */
const open = (page: Page, lab: object) => {
  opened += 1;
  return openLabIn(page, { ...lab, title: { en: `Lab ${opened}` } });
};
const positions = async (page: Page) =>
  (await saveLab(page)).file.lab.scenes.map(({ parts }) => parts.map(({ at }) => at));
const displacement = (page: Page) => reading(page, "Displacement");
/** A browser that lets no page store anything, as in some private windows. */
const withoutStorage = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
  });

/**
 * Tries to close the page. Returns whether the browser asked first. Safari's
 * engine never asks if the page is still busy, so wait for a result before this.
 * See "Storage and offline use" in docs/spec/02-architecture.md.
 */
async function asksBeforeClosing(page: Page): Promise<boolean> {
  const asked = page.waitForEvent("dialog").then(async (dialog) => {
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    return true;
  });
  const closed = page.waitForEvent("close").then(() => false);
  await page.close({ runBeforeUnload: true });
  return Promise.race([asked, closed]);
}

test("without storage, closing the page warns about unsaved work", async ({ page }) => {
  await withoutStorage(page);
  await page.goto("/");
  await addPart(page);
  await expect(partsOn(page)).toHaveCount(1);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  expect(await asksBeforeClosing(page)).toBe(true);
  await saveLab(page);
  expect(await asksBeforeClosing(page)).toBe(false);
});

test("without storage, closing the page warns about a title that is still being typed", async ({
  page,
}) => {
  await withoutStorage(page);
  await page.goto("/");
  await page.getByLabel("Lab title").click();
  await page.keyboard.type("My pendulum");
  await expect(page.getByLabel("Lab title")).toHaveValue(/My pendulum/);
  expect(await asksBeforeClosing(page)).toBe(true);
});

test("WB-64: without storage, a shared link never replaces work without asking", async ({
  page,
}) => {
  await withoutStorage(page);
  await page.goto("/");
  await addPart(page);
  const hash = labToHash({ lab: labWith({}) as never, assets: new Map() });
  await page.evaluate((next) => {
    location.hash = next;
  }, hash);
  const question = page.getByRole("dialog", { name: "Replace the open lab?" });
  await expect(question).toBeVisible();
  await expect(partsOn(page)).toHaveAccessibleName(/^Resistor 1/);
  // The link is followed again at once. Browsers report a closed window a moment
  // later, and that must not take away the new question.
  await page.getByRole("button", { name: "Cancel" }).evaluate((cancel: HTMLElement, next) => {
    cancel.click();
    location.hash = "";
    location.hash = next;
  }, hash);
  await expect(question).toBeVisible();
  await expect(partsOn(page)).toHaveAccessibleName(/^Resistor 1/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  await expect(partsOn(page)).toHaveAccessibleName(/^Resistor 1/);
  await page.evaluate((next) => {
    location.hash = "";
    location.hash = next;
  }, hash);
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(page.getByLabel("Lab title")).toHaveValue("From a file");
});

test.describe("when the engine cannot be loaded", () => {
  // The browser reports the failed download on the console.
  test.use({ expectTrouble: true });

  test("reset tries again, and the lab is still there", async ({ page }) => {
    let failures = 0;
    await page.route(/\/worker-[^/]+\.js$/, async (route) => {
      failures += 1;
      // As after an update of the app, when the old file is gone.
      if (failures === 1) await route.fulfill({ status: 404, body: "" });
      else await route.continue();
    });
    await page.goto("/");
    await expect(page.getByRole("alert").getByText(/stopped unexpectedly/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(page.getByRole("alert").getByText(/stopped unexpectedly/)).toBeHidden();
    await addPart(page);
    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.getByText(/^Time: 0\.[3-9] s/)).toBeVisible();
  });
});

test("a scene that cannot run shows no values from the scene before", async ({ page }) => {
  await page.goto("/");
  await open(page, labWith({ amplitude: 0.05 }));
  await partsOn(page).focus();
  await showArea(page, "Properties");
  await expect(displacement(page)).toHaveText(/^50\smm/);
  await open(page, labWith({ amplitude: 9 }));
  // With the name that people see, above the bench and at the part itself.
  const message = /A value of “Placeholder.*” is outside the range/;
  await expect(page.getByRole("alert").getByText(message)).toBeVisible();
  await expect(page.locator(".callout[data-part=a]")).toHaveText(message);
  await partsOn(page).focus();
  await expect(displacement(page)).toHaveText(/^–/);
  // The wrong value itself is shown and marked, and can be corrected.
  const field = page.getByLabel("Amplitude");
  await expect(field).toHaveValue(/^9\sm$/);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("0.02");
  await field.press("Enter");
  await expect(displacement(page)).toHaveText(/^20\smm/);

  await open(page, labWith({ amplitude: "abc" }));
  await partsOn(page).focus();
  await expect(page.getByLabel("Amplitude")).toHaveValue("abc");
});

test("in slow motion the values keep moving", async ({ page }) => {
  await page.goto("/");
  await open(page, labWith({ amplitude: 0.1 }));
  await partsOn(page).focus();
  await showArea(page, "Properties");
  await page.getByLabel("Speed").selectOption("0.01");
  await page.getByRole("button", { name: "Run" }).click();
  // After 2.3 real seconds, cos(2π × 0.023) × 0.1 m is 0.0990 m.
  await expect(displacement(page)).toHaveText(/^99\smm/, { timeout: 4000 });
  await expect(page.getByText(/^Time: 0\.0[1-9]\d s$/)).toBeVisible();
});

test("a slow device is told its real speed", async ({ page }) => {
  // Stands in for a device that manages 80% of the work.
  const body = `let time = 0; let count = 0; onmessage = ({ data: { id, name, input } }) => {
    if (name === "open") time = 0;
    const nanos = name === "advance" ? Math.round(input.nanos * 0.8) : 0;
    time += nanos;
    const { quantities = [], averages = [] } = input.selection ?? {};
    count = input.selection ? averages.length : count;
    const output = {
      time, nanos, notices: [], rows: new Float64Array(),
      values: new Float64Array(quantities.length), averages: new Float64Array(count),
    };
    const unknown = { kinds: [], places: new Int32Array(), tolerances: new Float64Array() };
    postMessage({ id, output: name === "explain" ? unknown : output });
  }`;
  await page.route(/\/worker-[^/]+\.js$/, (route) =>
    route.fulfill({ body, contentType: "text/javascript" }),
  );
  await page.goto("/");
  await page.getByLabel("Speed").selectOption("2");
  await page.getByRole("button", { name: "Run" }).click();
  const message = "Running at 1.6×: this device is too slow for 2×";
  await expect(page.getByRole("status").getByText(message)).toBeVisible();
});

test("an error stays until it is read, and never moves a part", async ({ page }) => {
  await page.goto("/");
  // The second part is selected, so the click below selects another one.
  await addPart(page);
  await addPart(page);
  await openFile(page, "photo.lab", Buffer.from("not a lab"));
  const error = page.getByRole("alert").getByText("This file is damaged or is not a lab.");
  await expect(error).toBeVisible();
  // Slightly unsteady, as real hands are. The first part is in the middle of the bench.
  const [x, y] = await onScreen(page, [0, 0]);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 1, y);
  await page.mouse.up();
  await expect(partsOn(page).first()).toHaveAttribute("aria-pressed", "true");
  await expect(error).toBeVisible();
  expect(await positions(page)).toEqual([
    [
      [0, 0],
      [50, 0],
    ],
  ]);
});

test("the keyboard does nothing to a part that is no longer selected", async ({ page }) => {
  await page.goto("/");
  await addPart(page);
  await clickAt(page, [0, 0]);
  await clickAt(page, [0, 50]);
  await expect(page.getByText("Select a part to see its properties.")).toBeAttached();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Backspace");
  expect(await positions(page)).toEqual([[[0, 0]]]);
});

test("one undo takes back one thing", async ({ page }) => {
  await page.goto("/");
  await addPart(page);
  await partsOn(page).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Add scene" }).click();
  await addPart(page);
  await partsOn(page).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ControlOrMeta+Z");
  expect(await positions(page)).toEqual([[[5, 0]], [[0, 0]]]);
  // Saving in between also starts a new step.
  await partsOn(page).focus();
  await page.keyboard.press("ArrowUp");
  await saveLab(page);
  await partsOn(page).focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ControlOrMeta+Z");
  expect(await positions(page)).toEqual([[[5, 0]], [[0, -5]]]);
});

test("undo works right after a value was entered, and not behind a window", async ({ page }) => {
  await page.goto("/");
  await addPart(page);
  await showArea(page, "Properties");
  const field = page.getByLabel("Resistance");
  await field.fill("470");
  await field.press("Enter");
  await expect(field).toHaveValue(/^470\sΩ$/);
  await field.press("ControlOrMeta+Z");
  await expect(field).toHaveValue(/^100\sΩ$/);
  await field.press("ControlOrMeta+Shift+Z");
  await expect(field).toHaveValue(/^470\sΩ$/);
  await choose(page, "Settings");
  await page.keyboard.press("ControlOrMeta+Z");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(field).toHaveValue(/^470\sΩ$/);
});
