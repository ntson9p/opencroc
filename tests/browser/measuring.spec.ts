// Graphs, tables and numbers: docs/spec/03a-workbench-details.md, "Measuring".
import type { Page } from "@playwright/test";
import {
  closeAreas,
  downloaded,
  drag,
  expect,
  labOf,
  onScreen,
  openLabIn,
  part,
  partsOn,
  sceneIn,
  showArea,
  test,
} from "./helpers.ts";

test.beforeEach(({ page }) => page.goto("/"));

/** A supply and a resistor of 100 Ω, so every current is a hundredth of the voltage. */
const ohm = (supply: string, props: Record<string, number>, scene: Record<string, unknown> = {}) =>
  labOf(
    [part(supply, [0, 40], props), part("resistor1", [0, -20])],
    [
      [`${supply}.plus`, "resistor1.a"],
      ["resistor1.b", `${supply}.minus`],
    ],
    scene,
  );
const graphOf = (...y: string[]) => [{ id: "graph1", type: "graph", x: "time", y }];
const plot = (page: Page) => page.getByRole("slider", { name: /^Cursor in the graph/ });
const readout = (page: Page) => page.locator(".readout");

async function runFor(page: Page, seconds: number) {
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect
    .poll(async () => {
      const text = (await page.locator(".clock").textContent()) ?? "";
      return Number(/[\d.]+/.exec(text)?.[0]);
    })
    .toBeGreaterThanOrEqual(seconds);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
}

test("WB-30: a reading becomes a graph with one click, or a number or bar on the bench", async ({
  page,
}) => {
  await openLabIn(page, ohm("battery1", { voltage: 6 }));
  await partsOn(page, /^Resistor/).focus();
  await showArea(page, "Properties");
  await page.getByRole("button", { name: "Show in a graph: Current" }).click();
  await expect(plot(page)).toHaveAccessibleName(
    "Cursor in the graph of Resistor 1: Current against Time",
  );
  expect((await sceneIn(page)).displays).toEqual([
    { id: "graph1", type: "graph", x: "time", y: ["resistor1.current"] },
  ]);
  // A second line goes into the same graph.
  await partsOn(page, /^Resistor/).focus();
  await showArea(page, "Properties");
  await page.getByRole("button", { name: "Show in a graph: Power" }).click();
  await expect(readout(page).getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(readout(page).getByRole("listitem")).toHaveCount(1);
});

test("WB-31, WB-32: the cursor, gradient and area of a graph", async ({ page }) => {
  await openLabIn(
    page,
    ohm("battery1", { voltage: 6 }, { displays: graphOf("resistor1.current") }),
  );
  await runFor(page, 1);
  await plot(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(plot(page)).toHaveAttribute("aria-valuetext", /Resistor 1: Current: 60\.0\smA/);
  await expect(readout(page)).toContainText(/Gradient: 0\sA\/s/);
  // The area under the current is the charge: 60 mA times the time between the marks.
  // The cursor begins at the newest value.
  await page.keyboard.press("b");
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("PageDown");
  await page.keyboard.press("a");
  const text = (await readout(page).textContent()) ?? "";
  const between = /From A to B: ([\d.]+)\s(m?)s/.exec(text);
  const area = /Area from A to B: ([\d.]+)\s(m?)A·s/.exec(text);
  const time = Number(between?.[1]) * (between?.[2] ? 1e-3 : 1);
  const charge = Number(area?.[1]) * (area?.[2] ? 1e-3 : 1);
  expect(time).toBeGreaterThan(0.1);
  expect(Math.abs(charge / time / 0.06 - 1)).toBeLessThan(0.01);
  // Zoom in and out again.
  const everything = page.getByRole("button", { name: "Show everything" }).last();
  await expect(everything).toBeDisabled();
  await page.keyboard.press("+");
  await expect(everything).toBeEnabled();
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("0");
  await expect(everything).toBeDisabled();
});

test("WB-31: up to eight lines, and each unit has its own strip", async ({ page }) => {
  const y = ["voltage", "current", "power"].flatMap((name) => [
    `resistor1.${name}`,
    `battery1.${name}`,
  ]);
  await openLabIn(page, ohm("battery1", { voltage: 6 }, { displays: graphOf(...y) }));
  await runFor(page, 0.5);
  await expect(readout(page).getByRole("listitem")).toHaveCount(6);
  await plot(page).focus();
  await page.keyboard.press("ArrowRight");
  const text = plot(page);
  await expect(text).toHaveAttribute("aria-valuetext", /Resistor 1: Voltage: 6\.00\sV/);
  await expect(text).toHaveAttribute("aria-valuetext", /Resistor 1: Power: 360\smW/);
});

test("WB-32: the wheel and the pointer zoom and read the graph", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no mouse");
  await openLabIn(
    page,
    ohm("battery1", { voltage: 6 }, { displays: graphOf("resistor1.current") }),
  );
  await runFor(page, 0.5);
  const box = await plot(page).boundingBox();
  if (!box) throw new Error("there is no graph");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(readout(page)).toContainText(/Time: \d/);
  await page.mouse.wheel(0, -400);
  await expect(page.getByRole("button", { name: "Show everything" }).last()).toBeEnabled();
});

test("WB-33: the best line through current against voltage gives the resistance", async ({
  page,
}) => {
  await openLabIn(
    page,
    ohm(
      "acSupply1",
      {},
      {
        displays: [
          { id: "graph1", type: "graph", x: "resistor1.voltage", y: ["resistor1.current"] },
        ],
      },
    ),
  );
  await page.getByLabel("Speed").selectOption("0.02");
  await runFor(page, 0.02);
  await page.getByRole("button", { name: "What the graph shows" }).click();
  await page.getByLabel("Best straight line").selectOption({ label: "y = m x" });
  const theory = page.getByLabel(/^Theory curve in A/).first();
  await theory.fill("x/");
  await theory.press("Enter");
  await expect(theory).toHaveAttribute("aria-invalid", "true");
  await theory.fill("x/100");
  await theory.press("Enter");
  await expect(theory).toHaveAttribute("aria-invalid", "false");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  // m = 1/100 Ω, for every moment of the sine.
  await expect(readout(page)).toContainText(/m = (0\.0100|10\.0\sm)\s?A\/V/);
  await expect(readout(page)).toContainText("R² = 1.0000");
  expect((await sceneIn(page)).displays[0]).toMatchObject({
    fit: "proportional",
    theory: ["x/100"],
  });
});

test("WB-33: a theory curve over time does not give anything away before the lab has run", async ({
  page,
}) => {
  const pictures: string[] = [];
  for (const theory of [["6*exp(-t)"], []]) {
    const [graph] = graphOf("resistor1.voltage");
    await openLabIn(page, ohm("battery1", { voltage: 6 }, { displays: [{ ...graph, theory }] }));
    await expect(plot(page)).toBeVisible();
    await page.waitForTimeout(300);
    pictures.push(
      await plot(page)
        .locator("canvas")
        .evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL()),
    );
  }
  expect(pictures[0]?.length).toBeGreaterThan(1000);
  expect(pictures[0] === pictures[1]).toBe(true);
});

test("WB-34: a table with measured, typed and calculated columns, saved as CSV", async ({
  page,
}) => {
  await openLabIn(
    page,
    ohm(
      "battery1",
      { voltage: 6 },
      {
        displays: [
          {
            id: "table1",
            type: "table",
            columns: [
              { id: "c1", from: "resistor1.voltage" },
              { id: "c2", from: "resistor1.current" },
            ],
            rows: [],
          },
        ],
      },
    ),
  );
  await page.getByRole("button", { name: "Record a row" }).click();
  // Another voltage.
  await partsOn(page, /^Battery/).focus();
  await showArea(page, "Properties");
  await page.getByLabel("Voltage", { exact: true }).fill("3");
  await page.getByLabel("Voltage", { exact: true }).press("Enter");
  await partsOn(page, /^Resistor/).focus();
  await expect(page.locator(".readings")).toContainText(/30\.0\smA/);
  await closeAreas(page);
  await page.getByRole("button", { name: "Record a row" }).click();
  // A calculated column.
  await page.getByRole("button", { name: "Add a column" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Its numbers are").selectOption({ label: "calculated" });
  await dialog.getByLabel(/^Formula/).fill("c1/c2");
  await dialog.getByLabel("Name").fill("Resistance");
  await dialog.getByLabel("Unit").fill("Ω");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("row").nth(1)).toContainText(/6\.00\sV.*60\.0\smA.*100\sΩ/);
  await expect(page.getByRole("row").nth(2)).toContainText(/3\.00\sV.*30\.0\smA.*100\sΩ/);
  // And one for typed numbers.
  await page.getByRole("button", { name: "Add a column" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.getByRole("textbox", { name: /row 1$/ }).fill("2.5");
  await page.getByRole("textbox", { name: /row 1$/ }).press("Enter");

  const csv = async (button: string) => {
    const { name, bytes } = await downloaded(page, () =>
      page.getByRole("button", { name: button }).click(),
    );
    return {
      name,
      lines: bytes
        .toString("utf8")
        .replace(/^\uFEFF/, "")
        .trim()
        .split(/\r?\n/),
    };
  };
  const english = await csv("Save as CSV");
  expect(english.name).toMatch(/\.csv$/);
  expect(english.lines).toHaveLength(3);
  expect(english.lines[0]).toMatch(/Resistor 1: Voltage.*,.*Current.*,.*Resistance.*,/);
  const [voltage, current, resistance, typed] = (english.lines[1] ?? "").split(",").map(Number);
  expect(voltage).toBeCloseTo(6, 2);
  expect(current).toBeCloseTo(0.06, 4);
  expect(resistance).toBeCloseTo(100, 6);
  expect(typed).toBe(2.5);
  // Where the comma is the decimal sign, columns are separated by semicolons.
  await page.getByLabel("Language").selectOption("vi");
  const vietnamese = await csv("Lưu thành CSV");
  expect(vietnamese.lines[1]).toMatch(/^[\d,]+;0,0[56]\d*;[\d,]+;2,5$/);
  // Rows can be shown in a graph and removed.
  await page.getByRole("button", { name: "Xoá hàng 1" }).click();
  await expect(page.getByRole("row")).toHaveCount(2);
});

test("WB-36: measurement errors reach the table, but not the circuit", async ({ page }) => {
  await openLabIn(
    page,
    ohm(
      "battery1",
      { voltage: 6 },
      {
        settings: { randomError: 0.05 },
        displays: [
          {
            id: "table1",
            type: "table",
            columns: [{ id: "c1", from: "resistor1.voltage" }],
            rows: [],
          },
        ],
      },
    ),
  );
  const step = page.getByRole("button", { name: "Single step" });
  for (let i = 0; i < 6; i += 1) {
    await step.click();
    await expect(page.locator(".clock")).toBeVisible();
    await page.getByRole("button", { name: "Record a row" }).click();
  }
  const rows = (await sceneIn(page)).displays[0]?.rows ?? [];
  const values = rows.map(([value]) => Number(value));
  expect(new Set(values).size).toBeGreaterThan(3);
  for (const value of values) expect(Math.abs(value / 6 - 1)).toBeLessThan(0.3);
});

test("the graph stays visible beside the bench, and can be enlarged and closed", async ({
  page,
  isMobile,
}) => {
  await openLabIn(
    page,
    ohm("battery1", { voltage: 6 }, { displays: graphOf("resistor1.current") }),
  );
  const panel = page.getByRole("region", { name: "Graphs and tables" });
  await expect(panel).toBeVisible();
  // The circuit is not hidden behind it.
  const [, y] = await onScreen(page, [0, 40]);
  expect(y).toBeLessThan((await panel.boundingBox())?.y ?? 0);
  await page.getByRole("button", { name: "Close graphs and tables" }).click();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Graphs and tables" }).click();
  await expect(panel).toBeVisible();
  if (!isMobile) await drag(page, [0, -20], [10, -20]);
});
