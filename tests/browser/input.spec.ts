import { addPart, expect, partsOn, saveLab, showArea, test } from "./helpers.ts";

test.beforeEach(({ page }) => page.goto("/"));

const partsIn = async (page: Parameters<typeof saveLab>[0]) =>
  (await saveLab(page)).file.lab.scenes[0]?.parts ?? [];

test("everything works with the keyboard alone", async ({ page, isMobile, browserName }) => {
  test.skip(isMobile, "phones have no Tab key");
  // Safari on a Mac moves to buttons with Option+Tab, unless its settings say otherwise.
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const add = page.getByRole("button", { name: "Add Placeholder" });
  for (let i = 0; i < 20 && !(await add.evaluate((node) => node === document.activeElement)); ) {
    await page.keyboard.press(tab);
    i += 1;
  }
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  // The new part has the focus, so it can be moved at once.
  await expect(partsOn(page)).toBeFocused();
  for (const key of ["ArrowRight", "ArrowRight", "ArrowDown"]) await page.keyboard.press(key);
  await expect(partsOn(page)).toHaveAccessibleName(/at 10, 5 mm/);

  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Amplitude")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Enter a number from 0 to 0.1 m.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Amplitude")).toHaveValue("0.01");

  await partsOn(page).focus();
  await page.keyboard.press("Delete");
  await expect(partsOn(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(partsOn(page)).toHaveAccessibleName(/at 10, 5 mm/);
  // All arrow keys in a row count as one step.
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(partsOn(page)).toHaveAccessibleName(/at 0, 0 mm/);
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(partsOn(page)).toHaveAccessibleName(/at 10, 5 mm/);
});

test("parts can be dragged onto the bench and around it", async ({ page, isMobile }) => {
  test.skip(isMobile, "the list covers the bench on phones");
  const from = await page.getByRole("button", { name: "Add Placeholder" }).boundingBox();
  const bench = await page.locator(".bench > canvas").boundingBox();
  if (!from || !bench) throw new Error("the page is incomplete");
  const middle = [bench.x + bench.width / 2, bench.y + bench.height / 2] as const;

  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(middle[0] + 100, middle[1] + 50, { steps: 5 });
  await page.mouse.up();
  // 2.5 pixels are 1 mm, and parts snap to 5 mm.
  expect((await partsIn(page)).map(({ at }) => at)).toEqual([[40, 20]]);

  await page.mouse.move(middle[0] + 90, middle[1] + 50);
  await page.mouse.down();
  await page.mouse.move(middle[0] - 10, middle[1], { steps: 5 });
  await page.mouse.up();
  expect((await partsIn(page)).map(({ at }) => at)).toEqual([[0, 0]]);

  // Letting go outside the bench adds nothing.
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect(partsOn(page)).toHaveCount(1);

  // A click on empty space deselects, and a click on the part selects.
  await page.mouse.click(middle[0] + 200, middle[1] + 200);
  await expect(page.getByText("Select a part to see its properties.")).toBeVisible();
  await page.mouse.click(...middle);
  await expect(page.getByLabel("Amplitude")).toBeVisible();
  await page.mouse.wheel(0, -300);
  await page.keyboard.press("Delete");
  await expect(partsOn(page)).toHaveCount(0);
});

test("a typed value is kept when another part is clicked next", async ({ page, isMobile }) => {
  test.skip(isMobile, "the properties cover the bench on phones");
  await addPart(page);
  await addPart(page);
  // The second part is selected. The first is in the middle of the bench.
  await page.getByLabel("Amplitude").fill("0.03");
  const bench = await page.locator(".bench > canvas").boundingBox();
  if (!bench) throw new Error("the page is incomplete");
  await page.mouse.click(bench.x + bench.width / 2, bench.y + bench.height / 2);
  await expect(page.getByLabel("Amplitude")).toHaveValue("0.01");
  expect((await partsIn(page)).map(({ props }) => props)).toEqual([{}, { amplitude: 0.03 }]);
});

test("Vietnamese works throughout, with a decimal comma", async ({ page }) => {
  await addPart(page);
  await page.getByLabel("Language").selectOption({ label: "Tiếng Việt (bản dịch máy)" });
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  const toggle = page.getByRole("button", { name: "Thuộc tính", exact: true });
  if (await toggle.isVisible()) await toggle.click();
  const field = page.getByLabel("Biên độ");
  await expect(field).toHaveValue("0,01");
  await field.fill("0,025");
  await field.press("Enter");
  await expect(page.getByText("0,0250 m")).toBeVisible();
  // Files always hold plain numbers.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Lưu" }).click();
  await download;
  await page.reload();
  await expect(page.getByRole("button", { name: "Chạy" })).toBeVisible();
});

test("text can grow to 200% without hiding controls", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones enlarge the whole page");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await addPart(page);
  await showArea(page, "Properties");
  for (const name of ["Run", "Save", "Share", "Undo", "Add scene"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
});
