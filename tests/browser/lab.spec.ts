import { addPart, expect, openFile, partsOn, saveLab, showArea, test } from "./helpers.ts";

test.beforeEach(({ page }) => page.goto("/"));

test("a lab can be built, undone, saved, opened and shared by link", async ({ page, browser }) => {
  await addPart(page);
  await expect(partsOn(page)).toHaveCount(1);
  await showArea(page, "Properties");
  await page.getByLabel("Amplitude").fill("0.05");
  await page.getByLabel("Amplitude").press("Enter");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByLabel("Amplitude")).toHaveValue("0.01");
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
  expect(saved.file.lab.scenes[0]?.parts[0]).toMatchObject({ props: { amplitude: 0.05 } });
  await expect(page.getByLabel("Unsaved changes")).toHaveCount(0);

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

test("time runs, pauses and returns exactly to the start", async ({ page }) => {
  await addPart(page);
  await showArea(page, "Properties");
  const displacement = page.getByText("Displacement").locator("xpath=following-sibling::dd");
  await expect(displacement).toHaveText("0.0100 m");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByText(/^Time: 0\.[4-9] s/)).toBeVisible();
  // While it runs, because after each whole period it is there again.
  await expect(displacement).not.toHaveText("0.0100 m");
  await page.getByRole("button", { name: "Pause" }).click();
  // A last result may still be under way.
  await page.waitForTimeout(100);
  const paused = await displacement.textContent();
  await page.waitForTimeout(100);
  expect(await displacement.textContent()).toBe(paused);
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByText("Time: 0.0 s")).toBeVisible();
  await expect(displacement).toHaveText("0.0100 m");
});

test("unsaved work is never replaced without asking", async ({ page }) => {
  await addPart(page);
  await page.getByRole("button", { name: "New" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(partsOn(page)).toHaveCount(1);
  await page.evaluate(() => {
    location.hash = "#lab=1.broken";
  });
  await expect(page.getByRole("alert").getByText("This link is incomplete.")).toBeVisible();
  await expect(partsOn(page)).toHaveCount(1);
  await page.getByRole("button", { name: "New" }).click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(partsOn(page)).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe("");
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
  await openFile(page, "new.lab.json", Buffer.from(JSON.stringify(lab)));
  await expect(page.getByRole("alert").getByText(/“x1” comes from a newer version/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Run" })).toBeDisabled();
  expect((await saveLab(page)).file.lab).toEqual(lab);
});

test("scenes can be added, switched and removed", async ({ page }) => {
  await addPart(page);
  await page.getByRole("button", { name: "Add scene" }).click();
  await expect(partsOn(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Scene 1" }).click();
  await expect(partsOn(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Remove this scene" }).click();
  await expect(partsOn(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /^Scene \d$/ })).toHaveCount(2);
});
