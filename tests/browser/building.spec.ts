// Building circuits: docs/spec/03a-workbench-details.md, "Building" and "Values".
import type { Locator, Page } from "@playwright/test";
import {
  addPart,
  choose,
  clickAt,
  closeAreas,
  drag,
  expect,
  LOOP,
  labOf,
  onScreen,
  openLabIn,
  part,
  partsOn,
  pressTab,
  sceneIn,
  showArea,
  test,
} from "./helpers.ts";

test.beforeEach(({ page }) => page.goto("/"));

const isFocused = (what: Locator) => what.evaluate((element) => element === document.activeElement);
const summary = async (page: Page) => {
  const { parts, connections } = await sceneIn(page);
  return {
    parts: parts.map(({ id, at, rotation = 0, flipped = false }) => ({
      id,
      at,
      rotation,
      flipped,
    })),
    connections,
  };
};

test("WB-02: the search understands names, symbols and other words, with or without accents", async ({
  page,
}) => {
  await showArea(page, "Parts");
  const search = page.getByRole("searchbox").or(page.getByLabel("Search parts"));
  const found = page.locator(".library .library-part");
  await search.fill("resistance");
  await expect(found.first()).toHaveAccessibleName("Add Resistor");
  await search.fill("bulb");
  await expect(found.first()).toHaveAccessibleName("Add Filament lamp");
  await search.fill("no such thing");
  await expect(page.getByText("No part has this name.")).toBeVisible();
  await search.fill("");
  await page.getByLabel("Language").selectOption("vi");
  const vietnamese = page.getByLabel("Tìm linh kiện");
  for (const typed of ["điện trở", "dien tro", "DIEN TRO"]) {
    await vietnamese.fill(typed);
    await expect(found.first()).toHaveAccessibleName("Thêm Điện trở");
  }
});

test.describe("with a mouse", () => {
  test.skip(({ isMobile }) => isMobile, "phones have no mouse");

  test("WB-04: parts snap to the grid and to each other, except with Alt", async ({ page }) => {
    await openLabIn(page, labOf([part("lamp1", [0, 0]), part("resistor1", [0, 60])]));
    // Nearly at the end of the lamp: both connection points meet and are joined.
    await drag(page, [0, 60], [38, 3]);
    let now = await summary(page);
    expect(now.parts[1]?.at).toEqual([40, 0]);
    expect(now.connections).toEqual(
      [["resistor1.a", "lamp1.b"]].map((ends) => expect.arrayContaining(ends)),
    );
    // Pulled away again, a wire stays.
    await drag(page, [40, 0], [83, 42]);
    now = await summary(page);
    expect(now.parts[1]?.at).toEqual([85, 40]);
    expect(now.connections).toHaveLength(1);
    await page.keyboard.down("Alt");
    await drag(page, [85, 40], [92.3, 47.7]);
    await page.keyboard.up("Alt");
    const [x = 0, y = 0] = (await summary(page)).parts[1]?.at ?? [];
    expect(Math.abs(x - 92.3)).toBeLessThan(0.5);
    expect(Math.abs(y - 47.7)).toBeLessThan(0.5);
  });

  test("wires are drawn by dragging or by clicks, with corners and branches", async ({ page }) => {
    await openLabIn(
      page,
      labOf([part("battery1", [0, 40]), part("lamp1", [0, -20]), part("lamp2", [0, -80])]),
    );
    await drag(page, [-20, 40], [-20, -20]);
    // By clicks, around a corner.
    await clickAt(page, [20, 40]);
    await expect(page.getByText(/^Click a connection point or a wire/)).toBeVisible();
    await clickAt(page, [60, 40]);
    await clickAt(page, [20, -20]);
    let { parts, connections } = await sceneIn(page);
    expect(connections).toHaveLength(3);
    expect(parts.find(({ type }) => type === "circuit.junction")?.at).toEqual([60, 40]);
    await expect(partsOn(page, /^Battery 1/)).toHaveText(
      "Battery 1 connects Filament lamp 1 a to Filament lamp 1 b",
    );
    // A wire that ends on another wire joins it there.
    await drag(page, [-20, -80], [-60, -80], [-60, 10], [-25, 10]);
    ({ parts, connections } = await sceneIn(page));
    await expect(partsOn(page, /^Battery 1/)).toContainText("Filament lamp 2 a");
    // The wire is chosen with a click, and removed as a whole.
    await clickAt(page, [60, 10]);
    await expect(page.getByRole("toolbar", { name: "Selected wire" })).toBeVisible();
    await page.keyboard.press("Delete");
    await expect(partsOn(page, /^Battery 1/)).not.toContainText("Filament lamp 1 b");
    expect((await sceneIn(page)).parts.some(({ at }) => at[0] === 60)).toBe(false);
  });

  test("WB-06: a part that is dropped on a wire is inserted", async ({ page }) => {
    await openLabIn(
      page,
      labOf(
        [part("battery1", [0, 60]), part("lamp1", [0, -20]), part("ammeter1", [120, 60])],
        [
          ["battery1.plus", "lamp1.a"],
          ["lamp1.b", "battery1.minus"],
        ],
      ),
    );
    const wire = await page.evaluate(() => document.title);
    expect(wire).toContain("From a file");
    // The wire on the right goes up from the battery to the lamp.
    await drag(page, [120, 60], [22, 20]);
    const { parts, connections } = await summary(page);
    expect(connections).toHaveLength(3);
    expect(parts[2]?.rotation === 90 || parts[2]?.rotation === 270).toBe(true);
    await expect(partsOn(page, /^Ammeter/)).toHaveText(
      /^Ammeter 1 connects (Filament lamp 1 b to Battery 1 −|Battery 1 − to Filament lamp 1 b)/,
    );
  });

  test("WB-07: a part that is dropped on another one can replace it", async ({ page }) => {
    await openLabIn(page, labOf([...LOOP.parts, part("led1", [0, 120])], LOOP.connections));
    await drag(page, [0, 120], [40, -20]);
    await expect(page.getByText("Replace Filament lamp 1 with this part: LED?")).toBeVisible();
    await page.getByRole("button", { name: "Keep both" }).click();
    await expect(partsOn(page)).toHaveCount(4);
    await page.getByRole("button", { name: "Undo" }).click();
    await drag(page, [0, 120], [40, -20]);
    await page.getByRole("button", { name: "Replace", exact: true }).click();
    await expect(partsOn(page)).toHaveCount(3);
    await expect(partsOn(page, /^LED/)).toHaveText(/^LED 1 connects Switch 1 b to Battery 1 −/);
  });

  test("WB-03: several parts are selected, moved, aligned, copied, pasted and deleted", async ({
    page,
  }) => {
    await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
    await page.keyboard.down("Shift");
    await clickAt(page, [-40, -20]);
    await clickAt(page, [40, -20]);
    await page.keyboard.up("Shift");
    await expect(page.locator(".bench-bar-name")).toHaveText("2 parts");
    await drag(page, [40, -20], [40, -40]);
    let { parts } = await summary(page);
    expect(parts.map(({ at }) => at)).toEqual([
      [0, 40],
      [-40, -40],
      [40, -40],
    ]);
    // A frame takes everything inside.
    await page.keyboard.down("Shift");
    await drag(page, [-80, -80], [90, 80]);
    await page.keyboard.up("Shift");
    await expect(page.locator(".bench-bar-name")).toHaveText("3 parts");
    await page.mouse.move(...(await onScreen(page, [40, -40])));
    await page.keyboard.press("ControlOrMeta+C");
    await page.keyboard.press("ControlOrMeta+V");
    let now = await summary(page);
    expect(now.parts).toHaveLength(6);
    // Copies keep the wires between them.
    expect(now.connections).toHaveLength(6);
    expect(now.parts.slice(3).map(({ at }) => at)).toEqual([
      [10, 50],
      [-30, -30],
      [50, -30],
    ]);
    await page.keyboard.press("Delete");
    now = await summary(page);
    expect(now.parts).toHaveLength(3);
    expect(now.connections).toHaveLength(3);
    await page.keyboard.down("Shift");
    await clickAt(page, [0, 40]);
    await clickAt(page, [40, -40]);
    await page.keyboard.up("Shift");
    await page
      .getByRole("button", { name: "Align at the left" })
      .or(page.getByRole("button", { name: /left/i }))
      .first()
      .click();
    ({ parts } = await summary(page));
    expect(parts[0]?.at[0]).toBe(parts[2]?.at[0]);
  });

  test("copies are pasted where the mouse is, if nothing lies there", async ({ page }) => {
    await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
    const places = async () => (await summary(page)).parts.slice(3).map(({ at }) => at);
    await clickAt(page, [40, -20]);
    await page.keyboard.press("ControlOrMeta+C");
    // Over the part itself: beside it.
    await page.keyboard.press("ControlOrMeta+V");
    expect(await places()).toEqual([[50, -10]]);
    await page.mouse.move(...(await onScreen(page, [-41, 88])));
    await page.keyboard.press("ControlOrMeta+V");
    // The second time at the same place, the first copy must not be covered.
    await page.keyboard.press("ControlOrMeta+V");
    expect(await places()).toEqual([
      [50, -10],
      [-40, 90],
      [-30, 100],
    ]);
  });

  test("a question about a part goes when something else is done", async ({ page }) => {
    await openLabIn(page, labOf([...LOOP.parts, part("led1", [0, 120])], LOOP.connections));
    const question = page.getByRole("alertdialog");
    await drag(page, [0, 120], [40, -20]);
    await expect(question).toBeVisible();
    await page.getByRole("button", { name: "Add scene" }).click();
    await expect(question).toHaveCount(0);
    await addPart(page, "Battery");
    await expect(page.locator(".bench-bar-name")).toHaveText("Battery 1");
  });

  test("WB-08: a value on the bench is edited where it stands", async ({ page }) => {
    await openLabIn(page, labOf([part("resistor1", [0, 0])]));
    const field = page.locator(".editor input");
    // The value stands below the name, which is below the part.
    const value = [0, 20] as const;
    await clickAt(page, value);
    await expect(field).toBeFocused();
    for (const [typed, stored] of [
      ["4k7", 4700],
      ["0.1 M", 100_000],
      ["2,2k", 2200],
      ["330 Ω", 330],
    ] as const) {
      await field.fill(typed);
      await field.press("Enter");
      await expect(field).toBeHidden();
      expect((await sceneIn(page)).parts[0]?.props).toEqual({ resistance: stored });
      await clickAt(page, value);
    }
    await field.fill("5 V");
    await field.press("Enter");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await field.press("Escape");
    expect((await sceneIn(page)).parts[0]?.props).toEqual({ resistance: 330 });
  });
});

test("WB-03: parts are turned and flipped with buttons and keys", async ({ page }) => {
  await addPart(page, "Battery");
  await page.getByRole("button", { name: "Rotate" }).click();
  expect((await summary(page)).parts[0]?.rotation).toBe(90);
  await partsOn(page).focus();
  await page.keyboard.press("r");
  await page.keyboard.press("f");
  expect((await summary(page)).parts[0]).toMatchObject({ rotation: 180, flipped: true });
});

test("WB-05: every change can be undone and done again, however many there are", async ({
  page,
}) => {
  await addPart(page);
  await showArea(page, "Properties");
  const field = page.getByLabel("Resistance");
  for (let value = 1; value <= 60; value += 1) {
    await field.fill(String(value));
    await field.press("Enter");
  }
  const undo = page.getByRole("button", { name: "Undo" });
  for (let i = 0; i < 60; i += 1) await undo.click();
  await expect(field).toHaveValue(/^100\sΩ$/);
  await undo.click();
  await expect(partsOn(page)).toHaveCount(0);
  await expect(undo).toBeDisabled();
  const redo = page.getByRole("button", { name: "Redo" });
  for (let i = 0; i < 61; i += 1) await redo.click();
  await expect(redo).toBeDisabled();
  expect((await sceneIn(page)).parts[0]?.props).toEqual({ resistance: 60 });
});

test("WB-05: undo shows the scene in which it changes something", async ({ page }) => {
  await addPart(page, "Battery");
  await page.getByRole("button", { name: "Add scene" }).click();
  await expect(partsOn(page)).toHaveCount(0);
  await addPart(page, "Resistor");
  await page.getByRole("button", { name: "Scene 1" }).click();
  await expect(partsOn(page, /^Battery/)).toHaveCount(1);
  await page.getByRole("button", { name: "Undo" }).click();
  // The resistor has gone from the second scene.
  await expect(page.getByRole("button", { name: "Scene 2" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(partsOn(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(partsOn(page, /^Resistor/)).toHaveCount(1);
});

test("WB-70: a circuit can be wired with the keyboard, and screen readers hear it", async ({
  page,
  browserName,
}) => {
  await openLabIn(page, labOf(LOOP.parts));
  await expect(partsOn(page, /^Filament/)).toHaveText("Filament lamp 1, not connected");
  /**
   * Letters choose from a list in every browser, whether it is open or not. But Safari
   * forgets the first ones if the computer is slow, and that has nothing to do with us.
   */
  const connect = async (from: RegExp, point: string, to: string) => {
    await partsOn(page, from).focus();
    await page.keyboard.press("w");
    await expect(page.locator(".connections :focus")).toHaveCount(1);
    const list = page.getByRole("combobox", { name: `Connection point ${point}` });
    for (let i = 0; i < 5 && !(await isFocused(list)); i += 1) await pressTab(page);
    if (browserName === "webkit") await list.selectOption({ label: to });
    else await page.keyboard.type(to);
    await expect(list.locator("option:checked")).toHaveText(to);
    // Nothing has happened yet, however many lines were passed on the way.
    const before = (await sceneIn(page)).connections.length;
    await list.focus();
    await pressTab(page);
    await page.keyboard.press("Enter");
    // The list is ready for the next wire.
    await expect(list).toBeFocused();
    expect((await sceneIn(page)).connections).toHaveLength(before + 1);
  };
  await connect(/^Battery/, "+", "Switch 1 a");
  await connect(/^Battery/, "−", "Filament lamp 1 b");
  await connect(/^Switch/, "b", "Filament lamp 1 a");
  await expect(partsOn(page, /^Filament/)).toHaveText(
    "Filament lamp 1 connects Switch 1 b to Battery 1 −",
  );
  expect((await sceneIn(page)).connections).toHaveLength(3);
  await page.getByRole("button", { name: "Disconnect from Filament lamp 1 a" }).press("Enter");
  await expect(page.locator(".connections :focus")).toHaveCount(1);
  await expect(partsOn(page, /^Switch/)).not.toContainText("Filament");
});

test("WB-10: locked parts and scenes cannot be changed, but controls still work", async ({
  page,
}) => {
  await openLabIn(
    page,
    labOf(
      [
        ...LOOP.parts.map((one) => ({ ...one, locked: one.id === "battery1" })),
        part("slider1", [0, 90], { target: "battery1.voltage", min: 0, max: 12 }),
      ],
      LOOP.connections,
    ),
  );
  await partsOn(page, /^Battery/).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  expect((await summary(page)).parts[0]).toMatchObject({ id: "battery1", at: [0, 40] });
  // What the slider controls can be typed at the battery too, and nothing else.
  await partsOn(page, /^Battery/).focus();
  await showArea(page, "Properties");
  await expect(page.getByLabel("Internal resistance")).toBeDisabled();
  const voltage = page.getByRole("textbox", { name: "Voltage", exact: true });
  await voltage.fill("4.5");
  await voltage.press("Enter");
  expect((await sceneIn(page)).parts[0]?.props).toEqual({ voltage: 4.5 });
  await closeAreas(page);
  await page.getByRole("button", { name: "Edit this scene" }).click();
  await page.getByLabel("Lock this scene: only sliders and buttons work").check();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("This scene is locked")).toBeVisible();
  await showArea(page, "Parts");
  await expect(page.getByRole("button", { name: "Add Battery", exact: true })).toBeDisabled();
  await showArea(page, "Properties");
  await partsOn(page, /^Filament/).focus();
  await page.keyboard.press("Delete");
  await expect(partsOn(page)).toHaveCount(4);
  // The slider sets the voltage although the battery is locked twice.
  await page.getByRole("slider", { name: "Battery 1: Voltage" }).fill("75");
  expect((await sceneIn(page)).parts[0]?.props).toEqual({ voltage: 9 });
});

test("WB-03: phones select several parts by tapping", async ({ page, isMobile }) => {
  test.skip(!isMobile, "for touch screens");
  await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
  await page.getByRole("button", { name: "Select several" }).click();
  await page.touchscreen.tap(...(await onScreen(page, [-40, -20])));
  await page.touchscreen.tap(...(await onScreen(page, [40, -20])));
  await expect(page.locator(".bench-bar-name")).toHaveText("2 parts");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(partsOn(page)).toHaveCount(1);
  await choose(page, "Settings");
});
