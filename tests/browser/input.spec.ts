import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { openLab } from "../../packages/model/src/index.ts";
import {
  addPart,
  clickAt,
  drag,
  expect,
  onScreen,
  partsOn,
  sceneIn,
  showArea,
  test,
} from "./helpers.ts";

test.beforeEach(({ page }) => page.goto("/"));

const placesIn = async (page: Page) => (await sceneIn(page)).parts.map(({ at }) => at);

test("WB-01, WB-70: parts can be added, moved, set and removed with the keyboard alone", async ({
  page,
  isMobile,
  browserName,
}) => {
  test.skip(isMobile, "phones have no Tab key");
  // Safari on a Mac moves to buttons with Option+Tab, unless its settings say otherwise.
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const add = page.getByRole("button", { name: "Add Battery", exact: true });
  for (let i = 0; i < 40 && !(await add.evaluate((node) => node === document.activeElement)); ) {
    await page.keyboard.press(tab);
    i += 1;
  }
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  // The new part has the focus, so it can be moved at once.
  await expect(partsOn(page)).toBeFocused();
  for (const key of ["ArrowRight", "ArrowRight", "ArrowDown"]) await page.keyboard.press(key);
  expect(await placesIn(page)).toEqual([[10, 5]]);

  await partsOn(page).focus();
  await page.keyboard.press("Enter");
  const field = page.getByLabel("Voltage", { exact: true });
  await expect(page.locator(".side :focus")).toHaveCount(1);
  await field.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("7 A");
  await page.keyboard.press("Enter");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue(/^6\sV$/);

  await partsOn(page).focus();
  await page.keyboard.press("Delete");
  await expect(partsOn(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Z");
  expect(await placesIn(page)).toEqual([[10, 5]]);
  // All arrow keys in a row count as one step.
  await page.keyboard.press("ControlOrMeta+Z");
  expect(await placesIn(page)).toEqual([[0, 0]]);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  expect(await placesIn(page)).toEqual([[10, 5]]);
});

test("WB-01, WB-03: parts can be dragged onto the bench and around it", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the list covers the bench on phones");
  const from = await page.getByRole("button", { name: "Add Battery", exact: true }).boundingBox();
  if (!from) throw new Error("the page is incomplete");
  const [x, y] = await onScreen(page, [41, 19]);
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up();
  // Parts snap to 5 mm.
  expect(await placesIn(page)).toEqual([[40, 20]]);
  await drag(page, [36, 22], [-4, 2]);
  expect(await placesIn(page)).toEqual([[0, 0]]);

  // Letting go outside the bench adds nothing.
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect(partsOn(page)).toHaveCount(1);

  // A click on empty space deselects, and a click on the part selects.
  await clickAt(page, [80, 80]);
  await expect(page.getByText("Select a part to see its properties.")).toBeVisible();
  await clickAt(page, [0, 0]);
  await expect(page.getByLabel("Voltage", { exact: true })).toBeVisible();
  await page.mouse.wheel(0, -300);
  await page.keyboard.press("Delete");
  await expect(partsOn(page)).toHaveCount(0);

  // Or a click on the list and one on the bench.
  await page.getByRole("button", { name: "Add Cell", exact: true }).click();
  await expect(page.getByText("Click where the part should go")).toBeVisible();
  await clickAt(page, [-20, 10]);
  expect(await placesIn(page)).toEqual([[-20, 10]]);
  // It is also in the list of parts that were used last.
  await page.getByRole("button", { name: "Add Cell", exact: true }).first().click();
  await page.keyboard.press("Escape");
  await clickAt(page, [40, -30]);
  await expect(partsOn(page)).toHaveCount(1);
});

test("a typed value is kept when another part is clicked next", async ({ page, isMobile }) => {
  test.skip(isMobile, "the properties cover the bench on phones");
  await addPart(page);
  await addPart(page);
  // The second part is selected.
  await page.getByLabel("Resistance").fill("330");
  await clickAt(page, [0, 0]);
  await expect(page.getByLabel("Resistance")).toHaveValue(/^100\sΩ$/);
  expect((await sceneIn(page)).parts.map(({ props }) => props)).toEqual([{}, { resistance: 330 }]);
});

test("WB-80, WB-82: Vietnamese works throughout, with a decimal comma", async ({ page }) => {
  await addPart(page);
  await page.getByLabel("Language").selectOption({ label: "Tiếng Việt (bản dịch máy)" });
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  const toggle = page.locator(".drawer-buttons").getByRole("button", { name: "Thuộc tính" });
  if (await toggle.isVisible()) await toggle.click();
  const field = page.getByLabel("Điện trở", { exact: true });
  await field.fill("2,2 k");
  await field.press("Enter");
  await expect(field).toHaveValue(/^2,2\skΩ$/);
  // Files always hold plain numbers.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Trình đơn", exact: true }).click();
  await page.getByRole("button", { name: "Lưu thành tệp" }).click();
  const saved = openLab(new Uint8Array(readFileSync(await (await download).path())));
  expect(saved.lab.scenes[0]?.parts[0]?.props).toEqual({ resistance: 2200 });
  // The choice is remembered.
  await page.reload();
  await expect(page.getByRole("button", { name: "Chạy" })).toBeVisible();
});

test("WB-74: text can grow to 200% without hiding controls", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones enlarge the whole page");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await addPart(page);
  await showArea(page, "Properties");
  for (const name of ["Menu", "Run", "Share", "Undo", "Add scene"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
});
