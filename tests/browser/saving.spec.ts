// Automatic saving, links, embedding and offline use:
// docs/spec/03a-workbench-details.md, "Saving and sharing".
import type { Page } from "@playwright/test";
import { openLab } from "../../packages/model/src/index.ts";
import {
  addPart,
  choose,
  downloaded,
  expect,
  LOOP,
  labOf,
  openLabIn,
  part,
  partsOn,
  sceneIn,
  showArea,
  test,
} from "./helpers.ts";

const saved = (page: Page) => expect(page.getByText("Saved in this browser")).toBeAttached();
const title = (page: Page) => page.getByLabel("Lab title");
const linkOf = async (page: Page) => {
  await page.getByRole("button", { name: "Share" }).click();
  const link = await page.getByLabel("Link", { exact: true }).inputValue();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  return link;
};
/** The names of all stored labs. */
const labsIn = async (page: Page) => {
  await choose(page, "My labs");
  const entries = page.getByRole("dialog").locator(".lab-name > span");
  await entries.first().waitFor();
  const names = await entries.allTextContents();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  return names;
};

test("work is saved by itself, and is there again after a reload", async ({ page }) => {
  await page.goto("/");
  await addPart(page, "Battery");
  await title(page).fill("My circuit");
  await title(page).press("Enter");
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveValue("My circuit");
  await expect(partsOn(page, /^Battery/)).toHaveCount(1);
  expect(await labsIn(page)).toEqual(["My circuit"]);
});

test("what was typed a moment before the page is left is saved too", async ({ page }) => {
  await page.goto("/");
  await addPart(page);
  await saved(page);
  await showArea(page, "Properties");
  await page.getByLabel("Resistance").fill("470");
  await page.reload();
  await expect(partsOn(page)).toHaveCount(1);
  expect((await sceneIn(page)).parts[0]?.props).toEqual({ resistance: 470 });
});

test("each lab has its own entry, which can be opened, deleted and downloaded", async ({
  page,
}) => {
  await page.goto("/");
  for (const name of ["One", "Two"]) {
    if (name === "Two") await choose(page, "New lab");
    await expect(partsOn(page)).toHaveCount(0);
    await addPart(page, name === "One" ? "Battery" : "Resistor");
    await title(page).fill(name);
    await title(page).press("Enter");
    await saved(page);
  }
  await expect.poll(() => labsIn(page)).toEqual(["Two", "One"]);
  await choose(page, "My labs");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Clearing the browser's data deletes them");
  const zip = await downloaded(page, () =>
    dialog.getByRole("button", { name: "Download all" }).click(),
  );
  expect(zip.name).toMatch(/\.zip$/);
  const names = zip.bytes.toString("latin1");
  expect(names).toContain("One.lab");
  expect(names).toContain("Two.lab");
  await dialog.getByRole("button", { name: /^One/ }).click();
  await expect(dialog).toBeHidden();
  await expect(title(page)).toHaveValue("One");
  await expect(partsOn(page, /^Battery/)).toHaveCount(1);
  await choose(page, "My labs");
  await dialog.getByRole("button", { name: "Delete Two" }).click();
  await expect(dialog).toContainText("Delete “Two” for good?");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog.locator(".lab-name > span")).toHaveText(["One"]);
});

test("WB-64: shared labs become entries of their own and never replace anything", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await addPart(page, "Battery");
  await title(page).fill("Mine");
  await title(page).press("Enter");
  await saved(page);
  const link = await linkOf(page);

  // The same browser opens the link: a copy, although it has the same content.
  const second = await context.newPage();
  await second.goto(link);
  await expect(title(second)).toHaveValue("Mine");
  await expect(partsOn(second)).toHaveCount(1);
  await second.getByRole("button", { name: "Menu", exact: true }).waitFor();
  expect(await labsIn(second)).toEqual(["Mine"]);
  await addPart(second, "Resistor");
  await saved(second);
  await expect.poll(() => labsIn(second)).toHaveLength(2);
  await second.close();
  await page.reload();
  await expect(partsOn(page)).toHaveCount(1);
});

test("a lab that is open in another tab is opened as a copy", async ({ page, context }) => {
  await page.goto("/");
  await addPart(page, "Battery");
  await title(page).fill("Twice");
  await title(page).press("Enter");
  await saved(page);
  const second = await context.newPage();
  await second.goto("/");
  await choose(second, "My labs");
  await second
    .getByRole("dialog")
    .getByRole("button", { name: /^Twice/ })
    .click();
  // The window closes once the lab is there.
  await expect(second.getByRole("dialog")).toBeHidden();
  await addPart(second, "Resistor");
  await saved(second);
  await second.close();
  // Nothing in the first tab was overwritten.
  await addPart(page, "Cell");
  await saved(page);
  await page.reload();
  await expect(partsOn(page)).toHaveCount(2);
  await expect(partsOn(page, /^Resistor/)).toHaveCount(0);
});

test("WB-62: a lab that is too large for a link says so and offers the file", async ({ page }) => {
  await page.goto("/");
  // Texts that cannot be made smaller.
  const parts = Array.from({ length: 60 }, (_, index) => ({
    ...part(`text${index + 1}`, [index * 5, 0]),
    text: {
      en: Array.from({ length: 400 }, (_, at) =>
        String.fromCodePoint(0x4e00 + ((index * 7919 + at * at * 104729 + at * 1299709) % 20000)),
      ).join(""),
    },
  }));
  await openLabIn(page, labOf(parts));
  await page.getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText(/file/i);
  await expect(dialog.getByLabel("Link", { exact: true })).toHaveCount(0);
  const file = await downloaded(page, () =>
    dialog.getByRole("button", { name: "Save as a file" }).click(),
  );
  expect(openLab(new Uint8Array(file.bytes)).lab.scenes[0]?.parts).toHaveLength(60);
});

test("WB-61: the lab in a link is never sent to a server", async ({ page }) => {
  await page.goto("/");
  await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
  const link = await linkOf(page);
  expect(link).toMatch(/\/#/);
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.goto("about:blank");
  await page.goto(link);
  await expect(partsOn(page)).toHaveCount(3);
  const secret = link.slice(link.indexOf("#") + 1, link.indexOf("#") + 40);
  for (const address of asked.filter((one) => !one.startsWith("blob:"))) {
    expect(new URL(address).origin).toBe(new URL(link).origin);
    expect(address.split("#")[0]).not.toContain(secret);
  }
});

test.describe("WB-63: inside another page", () => {
  /** Another page with the code that the app offers. */
  const embed = async (page: Page, label: string) => {
    await page.goto("/");
    await openLabIn(
      page,
      labOf(
        [...LOOP.parts, part("slider1", [0, 90], { target: "battery1.voltage", max: 12 })],
        LOOP.connections,
      ),
    );
    await page.getByRole("button", { name: "Share" }).click();
    const code = await page.getByRole("textbox", { name: label, exact: true }).inputValue();
    expect(code).toMatch(/^<iframe src="http[^"]*\?embed=(view|full)#[^"]+" title="From a file"/);
    // Another origin. Browsers do not let pages of the internet show one from this device.
    await page.route("http://127.0.0.1:4173/school", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><title>School</title>${code.replace('width="800"', 'width="100%"')}`,
      }),
    );
    await page.goto("http://127.0.0.1:4173/school");
    return page.frameLocator("iframe");
  };

  test("to look at: it runs and its controls work, but nothing else changes", async ({ page }) => {
    const frame = await embed(page, "To look at and to operate");
    await expect(frame.getByRole("button", { name: "Run", exact: true })).toBeVisible();
    await expect(frame.getByRole("button", { name: "Menu", exact: true })).toHaveCount(0);
    await expect(frame.locator(".library, .side")).toHaveCount(0);
    const parts = frame.getByRole("list", { name: "Bench" }).getByRole("button");
    await expect(parts).toHaveCount(4);
    await frame.getByRole("button", { name: "Run", exact: true }).click();
    await parts.first().focus();
    await page.keyboard.press("Delete");
    await page.keyboard.press("ControlOrMeta+Z");
    await expect(parts).toHaveCount(4);
    const switchPart = parts.filter({ hasText: /^Switch/ });
    await switchPart.focus();
    // Only controls that the author has added can change something.
    await page.keyboard.press("Space");
    const slider = frame.getByRole("slider", { name: "Battery 1: Voltage" });
    await slider.fill("75");
    await expect(slider).toHaveAttribute("aria-valuetext", /^9\sV$/);
    await expect(switchPart).toContainText("Closed: yes");
  });

  test("with all tools: it can be edited, and is not saved by itself", async ({ page }) => {
    const frame = await embed(page, "With all tools");
    await expect(frame.getByRole("button", { name: "Menu", exact: true })).toBeVisible();
    const parts = frame.getByRole("list", { name: "Bench" }).getByRole("button");
    await parts.filter({ hasText: /^Filament/ }).focus();
    await page.keyboard.press("Delete");
    await expect(parts).toHaveCount(3);
    await page.waitForTimeout(800);
    await expect(frame.getByText("Saved in this browser")).toHaveCount(0);
  });
});

test("WB-75: sound starts switched off in shared and embedded labs", async ({ page, context }) => {
  await page.goto("/");
  await addPart(page, "Buzzer");
  await expect(page.getByRole("button", { name: "Sound is on" })).toBeVisible();
  const link = await linkOf(page);
  for (const address of [link, link.replace("#", "?embed=view#")]) {
    // Safari calls it an error if a page is left while it still loads the engine.
    const other = await context.newPage();
    await other.goto(address);
    await expect(other.getByRole("button", { name: "Sound is off" })).toBeVisible();
  }
});

test("after the first visit the app works without a network", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only here can the test switch the network off for it");
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await addPart(page, "Battery");
  await saved(page);
  await context.setOffline(true);
  await page.reload();
  await expect(partsOn(page, /^Battery/)).toHaveCount(1);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator(".clock")).toHaveText(/Time: 0\.[3-9]/);
  // Files that are only loaded when they are needed are there as well.
  await choose(page, "Examples");
  await expect(page.getByRole("dialog").getByRole("listitem")).not.toHaveCount(0);
  await page.goto("/accuracy.vi.html");
  await expect(page.getByRole("table")).toBeVisible();
  await context.setOffline(false);
});
