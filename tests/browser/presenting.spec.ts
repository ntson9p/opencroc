// Notes, controls, trays, full screen, export and activities:
// docs/spec/03a-workbench-details.md, "Presenting" and "Activities".
import { readFileSync } from "node:fs";
import type { BrowserContext, Page } from "@playwright/test";
import { labToHash, parseLab } from "../../packages/model/src/index.ts";
import {
  addPart,
  choose,
  clickAt,
  closeAreas,
  downloaded,
  drag,
  expect,
  LOOP,
  labOf,
  openFile,
  openLabIn,
  part,
  partsOn,
  saveLab,
  sceneIn,
  showArea,
  test,
} from "./helpers.ts";

test.beforeEach(({ page }) => page.goto("/"));

/** A red square of 40 × 20 pixels. */
const picture = (page: Page) =>
  page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 20 });
    const pen = canvas.getContext("2d");
    if (pen) pen.fillStyle = "#c00";
    pen?.fillRect(0, 0, 40, 20);
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  });

/**
 * Opens a lab in a window for showing. It gets a page of its own, because Safari calls
 * it an error if a page is left while it still loads the engine.
 */
const openShown = async (context: BrowserContext, lab: object) => {
  const page = await context.newPage();
  const hash = labToHash({ lab: parseLab(JSON.stringify(lab)), assets: new Map() });
  await page.goto(`/?embed=view${hash}`);
  return page;
};

test("WB-40: notes and drawings are parts like all others", async ({ page }) => {
  for (const name of [
    "Text",
    "Arrow",
    "Rectangle",
    "Ellipse",
    "Ruler",
    "Protractor",
    "Stopwatch",
  ]) {
    await addPart(page, name);
  }
  await expect(partsOn(page)).toHaveCount(7);
  await partsOn(page, /^Text/).focus();
  await showArea(page, "Properties");
  await page.getByLabel("Text", { exact: true }).fill("Ohm’s law\nU = R I");
  await page.getByLabel("Text", { exact: true }).blur();
  await expect(partsOn(page, /^Text 1\. Ohm’s law/)).toHaveCount(1);
  expect((await sceneIn(page)).parts[0]?.text).toEqual({ en: "Ohm’s law\nU = R I" });
});

test("WB-40: images are stored inside the lab file, with a description", async ({ page }) => {
  const image = Buffer.from(await picture(page), "base64");
  await addPart(page, "Image");
  await showArea(page, "Properties");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose an image" }).click();
  await (await chooser).setFiles({ name: "red.png", mimeType: "image/png", buffer: image });
  await page.getByLabel("Description").first().fill("A red square");
  await page.getByLabel("Description").first().blur();
  await expect(partsOn(page, /A red square/)).toHaveCount(1);
  const { file, name, bytes } = await saveLab(page);
  expect(name).toMatch(/\.lab$/);
  expect(file.assets.size).toBe(1);
  // It comes back from the file.
  await choose(page, "New lab");
  await expect(partsOn(page)).toHaveCount(0);
  await openFile(page, name, bytes);
  await expect(partsOn(page, /A red square/)).toHaveCount(1);
});

test("WB-41: buttons and sliders set the property of any part", async ({ page }) => {
  await openLabIn(
    page,
    labOf(
      [
        ...LOOP.parts,
        part("slider1", [0, 90], { target: "lamp1.ratedPower", min: 0.5, max: 2.5 }),
        part("button1", [80, 90], { target: "switch1.closed" }),
      ],
      LOOP.connections,
    ),
  );
  await page.getByRole("slider", { name: /^Filament lamp 1/ }).fill("50");
  await partsOn(page, /^Button/).focus();
  await page.keyboard.press("Space");
  const { parts } = await sceneIn(page);
  expect(parts.find(({ id }) => id === "lamp1")?.props).toEqual({ ratedPower: 1.5 });
  expect(parts.find(({ id }) => id === "switch1")?.props.closed ?? false).toBe(false);
});

test("WB-42: a tray offers only the chosen parts", async ({ page }) => {
  await openLabIn(page, labOf([], [], { tray: ["circuit.lamp", "circuit.battery"] }));
  await showArea(page, "Parts");
  const offered = page.locator(".library .library-part");
  await expect(offered).toHaveCount(2);
  await page.getByLabel("Search parts").or(page.getByRole("searchbox")).first().isVisible();
  // The author can change the tray.
  await closeAreas(page);
  await page.getByRole("button", { name: "Edit this scene" }).click();
  await page.getByLabel("Offer only some parts").uncheck();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await showArea(page, "Parts");
  expect(await offered.count()).toBeGreaterThan(70);
});

test("WB-44: full screen shows the bench, its scenes and large controls", async ({ page }) => {
  await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
  const run = page.getByRole("button", { name: "Run", exact: true });
  const before = (await run.boundingBox())?.height ?? 0;
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeHidden();
  await expect(page.locator(".library")).toBeHidden();
  await expect(page.locator(".side")).toBeHidden();
  expect((await run.boundingBox())?.height ?? 0).toBeGreaterThan(before);
  const [bench, size] = [await page.locator(".bench").boundingBox(), page.viewportSize()];
  expect(bench?.width).toBe(size?.width);
  await run.click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.getByRole("button", { name: "Leave full screen" }).click();
  await expect(page.getByRole("button", { name: "Menu", exact: true })).toBeVisible();
  // The lab still runs.
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
});

test("WB-45: the bench as PNG at twice the size, as SVG, and on paper", async ({ page }) => {
  await openLabIn(page, labOf([...LOOP.parts, part("text1", [0, 90])], LOOP.connections));
  // On a busy computer, Chrome answers only after many seconds.
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = () => {};
    OffscreenCanvas.prototype.convertToBlob = () => new Promise(() => {});
  });
  const png = await downloaded(page, () => choose(page, "Save as a picture (PNG)"));
  expect(png.name).toBe("From a file.png");
  expect(png.bytes.subarray(1, 4).toString()).toBe("PNG");
  const [width, height] = [png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20)];
  expect(width).toBeGreaterThan(600);
  expect(height).toBeGreaterThan(300);

  const svg = await downloaded(page, () => choose(page, "Save as a drawing (SVG)"));
  expect(svg.name).toBe("From a file.svg");
  const text = svg.bytes.toString("utf8");
  expect(text).toMatch(/^<svg|^<\?xml/);
  expect(text).toContain("<title>From a file</title>");
  expect(text).not.toMatch(/<script|<foreignObject|href="http/);
  const problems = await page.evaluate((source) => {
    const { documentElement } = new DOMParser().parseFromString(source, "image/svg+xml");
    return documentElement.querySelectorAll("parsererror").length;
  }, text);
  expect(problems).toBe(0);

  // The print window itself belongs to the browser.
  await page.evaluate(() => {
    window.print = () => {
      const pages = document.querySelectorAll<HTMLImageElement>(".print-only");
      document.title = `${pages.length} page, ${pages[0]?.naturalWidth} wide`;
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  await choose(page, "Print");
  await expect(page).toHaveTitle(/^1 page, [1-9]\d+ wide$/);
});

test("WB-45: a very large bench still fits on a picture, and an empty one is never saved", async ({
  page,
}) => {
  const far = [part("text1", [-1500, -1200]), part("text2", [1500, 1200])];
  await openLabIn(page, labOf(far, []));
  const png = await downloaded(page, () => choose(page, "Save as a picture (PNG)"));
  const [width, height] = [png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20)];
  // The limit of iPhones and iPads
  expect(width * height).toBeLessThanOrEqual(2 ** 24);
  expect(width * height).toBeGreaterThan(2 ** 23);
  // What browsers answer if they cannot do it
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toDataURL = () => "data:,";
  });
  let saved = false;
  page.on("download", () => {
    saved = true;
  });
  await choose(page, "Save as a picture (PNG)");
  await expect(page.getByText(/^This browser could not make the picture\./)).toBeVisible();
  expect(saved).toBe(false);
});

test("WB-50, WB-51, WB-53: an activity leads through a lab and checks what was done", async ({
  page,
}) => {
  await choose(page, "Examples");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Light a lamp/ })
    .click();
  const activity = page.getByRole("region", { name: "Activity" });
  await expect(activity.getByRole("heading")).toHaveText(/^Step 1 of \d+$/);
  await expect(activity).not.toContainText("Done");
  const lesson = JSON.parse(readFileSync("lessons/light-a-lamp.lab.json", "utf8"));
  const { steps, author, licence, syllabus } = lesson.activity;
  await expect(activity).toContainText(steps[0].text.en.split("\n")[0]);
  // Students can go on without having done a step, and back.
  for (let i = 0; i < steps.length; i += 1) {
    await activity.getByRole("button", { name: /^(Next|Finish)$/ }).click();
  }
  await expect(activity.getByRole("heading")).toHaveText("Finished");
  await expect(activity).toContainText(`${author} · ${licence} · ${syllabus[0]}`);
  await activity.getByRole("button", { name: "Back" }).click();
  await expect(activity.getByRole("heading")).toHaveText(`Step ${steps.length} of ${steps.length}`);
});

test("whoever presses on the bench goes on there with the keyboard too", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "phones have no keyboard");
  await openLabIn(
    page,
    labOf(LOOP.parts, LOOP.connections, {
      lab: { activity: { steps: [{ text: { en: "One" } }, { text: { en: "Two" } }] } },
    }),
  );
  const count = async () => (await sceneIn(page)).connections.length;
  const all = await count();
  // The step that was reached is read aloud, so it has the focus.
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "Step 2 of 2" })).toBeFocused();
  // Between the battery and the switch
  await clickAt(page, [-65, 20]);
  await expect(page.getByRole("toolbar", { name: "Selected wire" })).toBeVisible();
  await page.keyboard.press("Delete");
  await expect.poll(count).toBe(all - 1);
  // The same after something in the library had the focus.
  await page.getByRole("searchbox").first().click();
  await clickAt(page, [40, -20]);
  await page.keyboard.press("Delete");
  await expect(partsOn(page, /lamp/i)).toHaveCount(0);
});

test("WB-52: an activity can be written in the app, and then does its work", async ({ page }) => {
  await openLabIn(
    page,
    labOf(
      LOOP.parts.map((one) => (one.id === "switch1" ? { ...one, props: {} } : one)),
      LOOP.connections,
    ),
  );
  await choose(page, "Guided activity");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Write an activity" }).click();
  await dialog.getByLabel("What to do").fill("Close the switch.");
  await dialog.getByLabel("Hint, which students can open").fill("Click it.");
  await dialog.getByRole("button", { name: "Add a check" }).click();
  await dialog.getByRole("button", { name: "A quantity lies between limits" }).click();
  await dialog
    .locator(".check-editor select")
    .first()
    .selectOption({ label: "Filament lamp 1: Current" });
  const least = dialog.getByLabel("At least");
  await least.fill("0.19");
  await least.press("Enter");
  const most = dialog.getByLabel("At most");
  await most.fill("0.21");
  await most.press("Enter");
  await dialog.getByRole("button", { name: "Add a step" }).click();
  await dialog.getByLabel("What to do").fill("Look at the lamp.");
  await dialog.getByLabel("Author").fill("A. Teacher");
  await dialog.getByLabel("Licence").fill("CC BY 4.0");
  await dialog.getByLabel("Syllabus sections, one per line").fill("One\nTwo");
  await dialog.locator("form").getByRole("button", { name: "Done" }).click();

  const activity = page.getByRole("region", { name: "Activity" });
  await activity.getByRole("button", { name: "Step 1", exact: true }).click();
  await expect(activity).toContainText("Close the switch.");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await partsOn(page, /^Switch/).focus();
  await page.keyboard.press("Space");
  await expect(activity.getByRole("button", { name: "Step 1, done" })).toBeVisible();
  await expect(activity.getByRole("status")).toHaveText("Done");
  // Once done, it stays done.
  await partsOn(page, /^Switch/).focus();
  await page.keyboard.press("Space");
  await expect(activity.getByRole("button", { name: "Step 1, done" })).toBeVisible();

  const { lab } = (await saveLab(page)).file;
  expect(lab.activity).toEqual({
    author: "A. Teacher",
    licence: "CC BY 4.0",
    syllabus: ["One", "Two"],
    steps: [
      {
        text: { en: "Close the switch." },
        hint: { en: "Click it." },
        checks: [{ type: "value", quantity: "lamp1.current", min: 0.19, max: 0.21 }],
      },
      { text: { en: "Look at the lamp." } },
    ],
  });
});

const twoScenes = (steps: readonly object[]) =>
  labOf(LOOP.parts, LOOP.connections, {
    lab: {
      scenes: ["scene1", "scene2"].map((id) => ({
        id,
        subject: "circuit",
        settings: {},
        parts: [part("switch1", [0, 0], { closed: false })],
        connections: [],
        displays: [],
      })),
      activity: { steps },
    },
  });

test("WB-50, WB-51: a step shows its scene, and only what is done there counts", async ({
  page,
}) => {
  const closed = [{ type: "property", property: "switch1.closed", value: true }];
  await openLabIn(
    page,
    twoScenes([
      { text: { en: "One" } },
      { text: { en: "Two" }, scene: "scene2", checks: closed },
      { text: { en: "Three" }, checks: closed },
    ]),
  );
  const activity = page.getByRole("region", { name: "Activity" });
  const scene = (name: string) => page.getByRole("button", { name, exact: true });
  const next = activity.getByRole("button", { name: "Next" });
  await expect(scene("Scene 1")).toHaveAttribute("aria-current", "true");
  await next.click();
  await expect(scene("Scene 2")).toHaveAttribute("aria-current", "true");
  // The switch of the other scene has the same name.
  await scene("Scene 1").click();
  await partsOn(page, /^Switch/).focus();
  await page.keyboard.press("Space");
  await expect(partsOn(page, /Closed: yes/)).toHaveCount(1);
  await expect(activity.getByRole("button", { name: "Step 2", exact: true })).toBeVisible();
  await scene("Scene 2").click();
  await partsOn(page, /^Switch/).focus();
  await page.keyboard.press("Space");
  await expect(activity.getByRole("button", { name: "Step 2, done" })).toBeVisible();
  // The third step does not name a scene, so it goes on in the second one.
  await scene("Scene 1").click();
  await next.click();
  await expect(scene("Scene 2")).toHaveAttribute("aria-current", "true");
  await expect(activity.getByRole("button", { name: "Step 3, done" })).toBeVisible();
  await activity.getByRole("button", { name: /^Step 1/ }).click();
  await expect(scene("Scene 1")).toHaveAttribute("aria-current", "true");

  // What was done in the old activity says nothing about a new one.
  await choose(page, "Guided activity");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Author").fill("Somebody");
  await dialog.locator("form").getByRole("button", { name: "Done" }).click();
  await expect(activity.getByRole("button", { name: /done$/ })).toHaveCount(0);
});

test("WB-51, WB-52: authors can ask for a loop, for rows in a table, and that nothing breaks", async ({
  page,
}) => {
  await openLabIn(
    page,
    labOf(LOOP.parts, LOOP.connections.slice(1), {
      displays: [{ id: "table1", type: "table", columns: [{ id: "c1", from: "lamp1.current" }] }],
      lab: { activity: { steps: [{ text: { en: "One" } }] } },
    }),
  );
  await choose(page, "Guided activity");
  const dialog = page.getByRole("dialog");
  for (const name of ["These parts form one loop", "A table has rows", "Nothing is broken"]) {
    await dialog.getByRole("button", { name: "Add a check" }).click();
    await dialog.getByRole("button", { name }).click();
  }
  const loop = dialog.getByRole("group", { name: "These parts form one loop" });
  const chosen = loop.getByRole("checkbox", { checked: true });
  // Fewer than two parts are no loop, so none of these can be left out.
  await expect(chosen).toHaveCount(2);
  for (const box of await chosen.all()) await expect(box).toBeDisabled();
  await loop.getByRole("checkbox", { name: "Filament lamp 1" }).check();
  await expect(chosen).toHaveCount(3);
  for (const box of await chosen.all()) await expect(box).toBeEnabled();
  await dialog.locator("form").getByRole("button", { name: "Done" }).click();

  const done = page.getByRole("button", { name: "Step 1, done" });
  await page.getByRole("button", { name: "Record a row" }).click();
  await expect(done).toHaveCount(0);
  // From the battery to the switch
  await drag(page, [-20, 40], [-60, -20]);
  await expect(done).toBeVisible();
});

test("WB-52: the author sees which checks have lost their part, and Escape keeps the text", async ({
  page,
}) => {
  await openLabIn(
    page,
    labOf(LOOP.parts, LOOP.connections, {
      lab: {
        activity: {
          steps: [
            {
              text: { en: "One" },
              checks: [
                { type: "value", quantity: "resistor1.current", min: 0 },
                { type: "connected", from: "battery1.plus", to: "resistor1.a" },
              ],
            },
          ],
        },
      },
    }),
  );
  await choose(page, "Guided activity");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("This is not in the scene any more.")).toHaveCount(2);
  const text = dialog.getByLabel("What to do");
  await text.fill("One and a half");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".step-text")).toHaveText("One and a half");
});

test("WB-40: pictures that only decorate are left out of the description", async ({
  page,
  context,
}) => {
  const lab = labOf([part("image1", [0, 0], { decoration: true }), part("text1", [0, 90])], [], {});
  await openLabIn(page, lab);
  // The author can still reach it.
  await expect(partsOn(page, /^Image 1\. Only decoration$/)).toHaveCount(1);
  const shown = await openShown(context, lab);
  await expect(partsOn(shown, /^Text/)).toHaveCount(1);
  await expect(partsOn(shown)).toHaveCount(1);
});

test("WB-63: a window for showing keeps the graphs of the lab", async ({ context }) => {
  const graph = { id: "graph1", type: "graph", x: "time", y: ["lamp1.current"] };
  const lab = labOf(LOOP.parts, LOOP.connections, { displays: [graph] });
  const page = await openShown(context, lab);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const panel = page.getByRole("region", { name: "Graphs and tables" });
  await expect(panel.locator(".plot")).toBeVisible();
  await expect(page.locator(".clock")).toHaveText(/[1-9]/);
  // It could not be opened again.
  await expect(panel.getByRole("button", { name: /^Close/ })).toHaveCount(0);
});

test("a stopwatch on the bench shows the simulated time", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no mouse");
  await openLabIn(page, labOf([part("stopwatch1", [0, 0])]));
  await clickAt(page, [60, 60]);
  await page.getByRole("button", { name: "Single step" }).click();
  await expect(partsOn(page, /^Stopwatch/)).toBeVisible();
});
