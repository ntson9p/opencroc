// Things that go wrong in real use. Most of these were found by review.
import type { Page } from "@playwright/test";
import { labToHash } from "../../packages/model/src/index.ts";
import { addPart, expect, openFile, partsOn, saveLab, showArea, test } from "./helpers.ts";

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
const open = (page: Page, lab: object) =>
  openFile(page, "test.lab.json", Buffer.from(JSON.stringify(lab)));
const positions = async (page: Page) =>
  (await saveLab(page)).file.lab.scenes.map(({ parts }) => parts.map(({ at }) => at));
const displacement = (page: Page) =>
  page.getByText("Displacement").locator("xpath=following-sibling::dd");

async function middleOfBench(page: Page): Promise<[number, number]> {
  const box = await page.locator(".bench > canvas").boundingBox();
  if (!box) throw new Error("the page is incomplete");
  return [box.x + box.width / 2, box.y + box.height / 2];
}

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

test("closing the page warns about unsaved work", async ({ page }) => {
  await page.goto("/");
  await addPart(page);
  await expect(partsOn(page)).toHaveCount(1);
  await expect(page.getByRole("img", { name: "Unsaved changes" })).toBeVisible();
  expect(await asksBeforeClosing(page)).toBe(true);
  await saveLab(page);
  expect(await asksBeforeClosing(page)).toBe(false);
});

test("closing the page warns about a title that is still being typed", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Lab title").click();
  await page.keyboard.type("My pendulum");
  await expect(page.getByLabel("Lab title")).toHaveValue(/My pendulum/);
  expect(await asksBeforeClosing(page)).toBe(true);
});

test("a shared link never replaces unsaved work without asking", async ({ page }) => {
  await page.goto("/");
  await addPart(page);
  const hash = labToHash({ lab: labWith({}) as never, assets: new Map() });
  await page.evaluate((next) => {
    location.hash = next;
  }, hash);
  const question = page.getByRole("dialog", { name: "Discard your changes?" });
  await expect(question).toBeVisible();
  await expect(partsOn(page)).toHaveAccessibleName(/placeholder1/);
  // The link is followed again at once. Browsers report a closed window a moment
  // later, and that must not take away the new question.
  await page.getByRole("button", { name: "Cancel" }).evaluate((cancel: HTMLElement, next) => {
    cancel.click();
    location.hash = "";
    location.hash = next;
  }, hash);
  await expect(question).toBeVisible();
  await expect(partsOn(page)).toHaveAccessibleName(/placeholder1/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  await expect(partsOn(page)).toHaveAccessibleName(/placeholder1/);
  await page.evaluate((next) => {
    location.hash = "";
    location.hash = next;
  }, hash);
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByLabel("Lab title")).toHaveValue("From a file");
});

test.describe("when the engine cannot be loaded", () => {
  // The browser reports the failed download on the console.
  test.use({ expectTrouble: true });

  test("reset tries again, and the lab is still there", async ({ page }) => {
    let failures = 0;
    await page.route(/\/worker-[^/]+\.js$/, async (route) => {
      failures += 1;
      if (failures === 1) await route.abort();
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
  await expect(displacement(page)).toHaveText("0.0500 m");
  await open(page, labWith({ amplitude: 9 }));
  await expect(page.getByRole("alert").getByText(/“a” is outside the range/)).toBeVisible();
  await partsOn(page).focus();
  await expect(displacement(page)).toHaveText("–");
  // The wrong value itself is shown and marked, and can be corrected.
  const field = page.getByLabel("Amplitude");
  await expect(field).toHaveValue("9");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("0.02");
  await field.press("Enter");
  await expect(displacement(page)).toHaveText("0.0200 m");

  await open(page, labWith({ amplitude: "abc" }));
  await page.getByRole("button", { name: "Discard changes" }).click();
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
  // After one real second, cos(2π × 0.01) × 0.1 m is 0.0998 m.
  await expect(displacement(page)).toHaveText(/^0\.099\d m$/, { timeout: 4000 });
  await expect(page.getByText(/^Time: 0\.0[1-9]\d s$/)).toBeVisible();
});

test("a slow device is told its real speed", async ({ page }) => {
  // Stands in for a device that manages 80% of the work.
  const body = `let time = 0; onmessage = ({ data: { id, name, input } }) => {
    if (name === "open") time = 0;
    const nanos = name === "advance" ? Math.round(input.nanos * 0.8) : 0;
    time += nanos;
    postMessage({ id, output: { time, nanos, values: new Float64Array(2) } });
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
  const [x, y] = await middleOfBench(page);
  // Slightly unsteady, as real hands are. The part is in the middle of the first view.
  await page.mouse.move(x, y - 15);
  await page.mouse.down();
  await page.mouse.move(x + 1, y - 15);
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
  const [x, y] = await middleOfBench(page);
  await page.mouse.click(x, y);
  await page.mouse.click(x, y + 150);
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
  const field = page.getByLabel("Amplitude");
  await field.fill("0.05");
  await field.press("Enter");
  await expect(displacement(page)).toHaveText("0.0500 m");
  await field.press("ControlOrMeta+Z");
  await expect(field).toHaveValue("0.01");
  await expect(displacement(page)).toHaveText("0.0100 m");
  await field.press("ControlOrMeta+Shift+Z");
  await expect(displacement(page)).toHaveText("0.0500 m");
  await page.getByRole("button", { name: "New" }).click();
  await page.keyboard.press("ControlOrMeta+Z");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(displacement(page)).toHaveText("0.0500 m");
});
