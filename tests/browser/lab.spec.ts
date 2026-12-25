import {
  addPart,
  expect,
  labOf,
  openFile,
  openLabIn,
  part,
  partsOn,
  reading,
  saveLab,
  showArea,
  test,
} from "./helpers.ts";

test.beforeEach(({ page }) => page.goto("/"));

test("WB-60, WB-61: a lab can be built, undone, saved, opened and shared by link", async ({
  page,
  browser,
}) => {
  await addPart(page);
  await expect(partsOn(page)).toHaveCount(1);
  await showArea(page, "Properties");
  await page.getByLabel("Resistance").fill("4k7");
  await page.getByLabel("Resistance").press("Enter");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByLabel("Resistance")).toHaveValue(/^100\sΩ$/);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(partsOn(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await page.getByRole("button", { name: "Redo" }).click();
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(partsOn(page)).toHaveCount(1);

  await page.getByLabel("Lab title").fill("Con lắc: số 1/2");
  await page.getByLabel("Lab title").press("Enter");
  const saved = await saveLab(page);
  // Macs store "ắ" as three characters. It is the same name.
  expect(saved.name.normalize("NFC")).toBe("Con lắc số 1 2.lab");
  expect(saved.file.lab.scenes[0]?.parts[0]).toMatchObject({ props: { resistance: 4700 } });

  // Opening the file and saving it again gives the same bytes.
  await page.reload();
  await openFile(page, saved.name, saved.bytes);
  await expect(partsOn(page)).toHaveCount(1);
  expect((await saveLab(page)).bytes.equals(saved.bytes)).toBe(true);

  // Someone else opens the link.
  await page.getByRole("button", { name: "Share" }).click();
  const link = await page.getByLabel("Link", { exact: true }).inputValue();
  const other = await (await browser.newContext()).newPage();
  await other.goto(link);
  await expect(partsOn(other)).toHaveCount(1);
  await expect(other.getByLabel("Lab title")).toHaveValue("Con lắc: số 1/2");
  expect((await saveLab(other)).bytes.equals(saved.bytes)).toBe(true);
  await other.context().close();
});

test("WB-20, WB-22: time runs, pauses, steps and returns exactly to the start", async ({
  page,
}) => {
  // The capacitor charges with a time constant of 1 s.
  await openLabIn(
    page,
    labOf(
      [
        part("battery1", [0, 40]),
        part("resistor1", [-40, -20], { resistance: 1000 }),
        part("capacitor1", [40, -20], { capacitance: 0.001 }),
      ],
      [
        ["battery1.plus", "resistor1.a"],
        ["resistor1.b", "capacitor1.a"],
        ["capacitor1.b", "battery1.minus"],
      ],
    ),
  );
  await partsOn(page, /^Capacitor/).focus();
  await showArea(page, "Properties");
  const voltage = reading(page, "Voltage");
  await expect(voltage).toHaveText(/^0\sV/);
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByText(/^Time: 0\.[4-9] s/)).toBeVisible();
  await expect(voltage).not.toHaveText(/^0\sV/);
  await page.getByRole("button", { name: "Pause" }).click();
  // Last results may still be under way, but then it stands still.
  let paused = await voltage.textContent();
  const isStill = async () => {
    const before = paused;
    await page.waitForTimeout(150);
    paused = await voltage.textContent();
    return paused === before;
  };
  await expect.poll(isStill).toBe(true);
  await page.getByRole("button", { name: "Single step" }).click();
  await expect(voltage).not.toHaveText(paused ?? "");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByText("Time: 0.0 s")).toBeVisible();
  await expect(voltage).toHaveText(/^0\sV/);
});

test("a damaged file is explained and changes nothing", async ({ page }) => {
  await addPart(page);
  await openFile(page, "photo.lab", Buffer.from("not a lab"));
  const alert = page.getByRole("alert").getByText("This file is damaged or is not a lab.");
  await expect(alert).toBeVisible();
  await expect(partsOn(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toBeHidden();
});

test("a lab with a part from a newer app opens, explains itself and keeps the part", async ({
  page,
}) => {
  const lab = {
    format: "lab",
    version: 1,
    title: { en: "From the future" },
    level: "starter",
    seed: 1,
    scenes: [
      {
        id: "s1",
        subject: "bench",
        settings: {},
        parts: [{ id: "x1", type: "bench.unheardOf", at: [0, 0], props: { colour: "red" } }],
        connections: [],
        displays: [],
      },
    ],
  };
  await openLabIn(page, lab);
  await expect(page.getByRole("alert").getByText(/“x1” comes from a newer version/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();
  expect((await saveLab(page)).file.lab).toEqual(lab);
});

test("WB-43: scenes can be added, named, moved, switched and removed", async ({ page }) => {
  await addPart(page);
  await page.getByRole("button", { name: "Add scene" }).click();
  await expect(partsOn(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Edit this scene" }).click();
  await page.getByLabel("Name of the scene").fill("Second circuit");
  await page.getByLabel("Name of the scene").press("Enter");
  await page.getByRole("button", { name: "Move to the left" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const tabs = page.getByRole("navigation", { name: "Scenes" }).locator(".tab");
  await expect(tabs).toHaveText(["Second circuit", "Scene 2"]);
  await tabs.last().click();
  await expect(partsOn(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Edit this scene" }).click();
  await page.getByRole("button", { name: "Remove this scene" }).click();
  await expect(tabs).toHaveText(["Second circuit"]);
  await expect(partsOn(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(tabs).toHaveText(["Second circuit", "Scene 2"]);
});
