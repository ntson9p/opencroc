// Accessibility and languages: docs/spec/03-workbench.md, WB-70 to WB-85.
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  choose,
  expect,
  LOOP,
  labOf,
  openLabIn,
  part,
  partsOn,
  pixelsAt,
  pressTab,
  sceneIn,
  showArea,
  test,
} from "./helpers.ts";

const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Of the whole page, or of what lies above it: that may cover half a button. */
async function check(page: Page, above?: string): Promise<void> {
  // Otherwise axe opens a second page to put its results together, and Firefox once never
  // answered there. This mode only leaves out frames from other websites, so there must be none.
  expect(page.frames()).toHaveLength(1);
  const builder = new AxeBuilder({ page }).withTags(RULES).setLegacyMode();
  const { violations } = await (above ? builder.include(above) : builder).analyze();
  const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join(" ")}`);
  expect(found).toEqual([]);
}

const close = (page: Page) =>
  page
    .getByRole("dialog")
    .getByRole("button", { name: /^(Close|Done|Cancel)$/ })
    .last()
    .click();

/** A lab in which nearly everything is on the screen. */
const full = labOf(
  [
    ...LOOP.parts,
    part("text1", [0, 80]),
    part("slider1", [80, 80], { target: "battery1.voltage", max: 12 }),
    part("number1", [-80, 80], { quantity: "lamp1.current" }),
  ],
  LOOP.connections,
  {
    displays: [
      { id: "graph1", type: "graph", x: "time", y: ["lamp1.current", "lamp1.voltage"] },
      { id: "table1", type: "table", columns: [{ id: "c1", unit: "V" }], rows: [[1], [2]] },
    ],
    settings: { randomError: 0.01, protectParts: true },
    lab: {
      activity: {
        steps: [
          {
            text: { en: "First" },
            hint: { en: "Hint" },
            checks: [{ type: "parts", part: "circuit.lamp", count: 1 }],
          },
          { text: { en: "Second" } },
        ],
      },
    },
  },
);

for (const colorScheme of ["light", "dark"] as const) {
  test(`no known accessibility problems on the bench in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await check(page);
    await openLabIn(page, full);
    await page.getByRole("button", { name: "Single step" }).click();
    await check(page);
    await page.getByRole("button", { name: "Table 1" }).click();
    await partsOn(page, /^Filament/).focus();
    await showArea(page, "Properties");
    await page.getByLabel("Rated power").fill("9000");
    await page.getByLabel("Rated power").press("Enter");
    await page.getByRole("button", { name: "How accurate is this? Current" }).click();
    await check(page);
    await page.getByRole("button", { name: "Full screen" }).click();
    await check(page);
  });

  test(`no known accessibility problems in windows in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await openLabIn(page, full);
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await check(page, ".menu-list");
    await page.keyboard.press("Escape");
    for (const name of ["My labs", "Examples", "Guided activity", "Settings"]) {
      await choose(page, name);
      await expect(page.getByRole("dialog")).toBeVisible();
      await check(page, "dialog");
      await close(page);
    }
    await page.getByRole("button", { name: "Share" }).click();
    await check(page, "dialog");
    await close(page);
    await page.getByRole("button", { name: "Edit this scene" }).click();
    await check(page, "dialog");
  });
}

test("WB-71: screen readers get a description of the circuit, with its values and problems", async ({
  page,
}) => {
  await page.goto("/");
  const more = [
    part("resistor1", [0, 120]),
    part("number1", [-80, 90], { quantity: "lamp1.current" }),
    part("stopwatch1", [80, 90]),
    part("slider1", [0, 90], { target: "battery1.voltage", min: 0, max: 12 }),
    part("button1", [0, 150], { target: "switch1.closed" }),
  ];
  await openLabIn(page, labOf([...LOOP.parts, ...more], LOOP.connections));
  await expect(partsOn(page)).toHaveText([
    "Battery 1 connects Switch 1 a to Filament lamp 1 b",
    "Switch 1 connects Battery 1 + to Filament lamp 1 a. Closed: yes",
    "Filament lamp 1 connects Switch 1 b to Battery 1 −",
    "Resistor 1, not connected",
    "Number display 1. Filament lamp 1: Current",
    "Stopwatch 1",
    /^Slider 1\. Battery 1: Voltage = 6\sV$/,
    "Button 1. Switch 1: Closed = yes",
  ]);
  // Every part tells its own values, whichever has the focus. The lamp has not lit up yet.
  await page.getByRole("button", { name: "Single step" }).click();
  const own = async () => {
    await expect(partsOn(page, /^Battery/)).toHaveAccessibleDescription(
      /^Voltage: 6\.00\sV\. Curr/,
    );
    await expect(partsOn(page, /^Switch/)).toHaveAccessibleDescription(/^Voltage: \d{3}\sµV\. C/);
    await expect(partsOn(page, /^Resistor/)).toHaveAccessibleDescription(/^Voltage: 0\sV\. Curr/);
    await expect(partsOn(page, /^Number/)).toHaveAccessibleDescription(/^\d{3}\smA$/);
    await expect(partsOn(page, /^Stopwatch/)).toHaveAccessibleDescription(/^00:00\.\d[1-9]$/);
  };
  await own();
  const lamp = partsOn(page, /^Filament/);
  await lamp.focus();
  await own();
  await expect(lamp).toHaveAccessibleDescription(
    /^Voltage: (5\.9\d|6\.00)\sV\. Current: \d{3}\smA\. Power/,
  );
  // A problem belongs to the description of its part, and is announced.
  await openLabIn(
    page,
    labOf([part("battery1", [0, 0])], [["battery1.plus", "battery1.minus"]], {
      lab: { title: { en: "Short" } },
    }),
  );
  await page.getByRole("button", { name: "Single step" }).click();
  await partsOn(page).focus();
  await expect(partsOn(page)).toHaveAccessibleDescription(/Battery 1 is short-circuited/);
  await expect(page.getByRole("status").filter({ hasText: "short-circuited" })).toBeAttached();
});

const focused = (page: Page) => page.locator(":focus");

test("WB-70: the bench can be reached at once, and left again", async ({ page }) => {
  await page.goto("/");
  await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const way = page.getByRole("button", { name: "Go to the bench" });
  await way.focus();
  expect((await way.boundingBox())?.height).toBeGreaterThan(30);
  await page.keyboard.press("Enter");
  await pressTab(page);
  await expect(partsOn(page, /^Battery/)).toBeFocused();
  // To the properties of a part and back.
  await page.keyboard.press("Enter");
  await expect(page.locator(".side :focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(partsOn(page, /^Battery/)).toBeFocused();
});

test("WB-70: whoever wires with the keyboard hears that it has worked", async ({ page }) => {
  await page.goto("/");
  await openLabIn(page, labOf(LOOP.parts, LOOP.connections.slice(1)));
  await partsOn(page, /^Battery/).press("w");
  const news = page.locator(".connections").getByRole("status");
  await expect(news).toBeEmpty();
  const points = page.getByLabel("Connection point +");
  await points.selectOption({ label: "Switch 1 a" });
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(points).toBeFocused();
  await expect(news).toHaveText("Connected to Switch 1 a");
  await page.getByRole("button", { name: "Disconnect from Switch 1 a" }).press("Enter");
  await expect(news).toHaveText("Disconnected from Switch 1 a");
  // Old news say nothing about another part.
  await partsOn(page, /^Switch/).press("w");
  await expect(news).toBeEmpty();
});

test("WB-70: the focus never gets lost", async ({ page }) => {
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  for (const name of ["Settings", "My labs", "Examples", "Guided activity"]) {
    await menu.press("Enter");
    await page.locator(".menu-list").getByRole("button", { name, exact: true }).press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(menu).toBeFocused();
  }
  await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
  await expect(menu).toBeFocused();

  await page.getByRole("button", { name: "Full screen" }).press("Enter");
  await expect(page.getByRole("button", { name: "Leave full screen" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Full screen", exact: true })).toBeFocused();

  await page.getByRole("button", { name: "Add scene" }).press("Enter");
  await page.getByRole("button", { name: "Edit this scene" }).press("Enter");
  await page.getByRole("button", { name: "Remove this scene" }).press("Enter");
  await expect(page.getByRole("button", { name: "Edit this scene" })).toBeFocused();

  // What disappears gives the focus to its neighbour.
  await page.getByRole("button", { name: "Graphs and tables" }).press("Enter");
  const panel = page.getByRole("region", { name: "Graphs and tables" });
  await panel.getByRole("button", { name: "Add a graph" }).press("Enter");
  await panel.getByRole("button", { name: "What the graph shows" }).press("Enter");
  await page.getByRole("button", { name: "Delete graph" }).press("Enter");
  await expect(panel.locator(":focus")).toHaveCount(1);
  await panel.getByRole("button", { name: "Close graphs and tables" }).press("Enter");
  await expect(panel).toHaveCount(0);
  await expect(focused(page)).toHaveCount(1);
  await expect(page.locator(".middle :focus")).toHaveCount(1);
});

test("WB-70: a window gives the focus back, but never takes it away later", async ({ page }) => {
  await page.goto("/");
  await openLabIn(page, full);
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await choose(page, "Settings");
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  // Choosing a lab closes the window without anybody closing it.
  const title = page.getByLabel("Lab title");
  const before = await title.inputValue();
  await choose(page, "Examples");
  await page.getByRole("dialog").getByRole("listitem").first().getByRole("button").click();
  await expect(title).not.toHaveValue(before);
  await expect(menu).toBeFocused();

  // Somebody is faster than the window.
  await choose(page, "Settings");
  await title.evaluate((field) => {
    const buttons = document.querySelectorAll<HTMLElement>("dialog button");
    [...buttons].find(({ textContent }) => textContent?.includes("Close"))?.click();
    if (field instanceof HTMLElement) field.focus();
  });
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.waitForTimeout(200);
  await expect(title).toBeFocused();
});

test("a menu in a window stays open while one of its buttons is pressed", async ({ page }) => {
  await page.goto("/");
  await choose(page, "Guided activity");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Write an activity" }).click();
  await dialog.getByRole("button", { name: "Add a check" }).click();
  // In Safari, a button that is pressed gives the focus to the window around it.
  await dialog.evaluate((element: HTMLElement) => element.focus());
  await expect(dialog).toBeFocused();
  await expect(dialog.locator(".menu-list")).toBeVisible();
  // Anything else that gets the focus closes the menu.
  await dialog.getByLabel("What to do").focus();
  await expect(dialog.locator(".menu-list")).toHaveCount(0);
});

test("WB-74: main buttons can be read in forced colours", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Safari has no such mode");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    await page.goto("/");
    const run = page.getByRole("button", { name: "Run", exact: true });
    const picture = await run.locator(".icon").screenshot();
    const colours = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const { width, height } = image;
      const pen = Object.assign(document.createElement("canvas"), { width, height }).getContext(
        "2d",
      );
      pen?.drawImage(image, 0, 0);
      const pixels = pen?.getImageData(0, 0, width, height).data ?? [];
      const light: number[] = [];
      for (let i = 0; i < pixels.length; i += 4) {
        light.push(((pixels[i] ?? 0) + (pixels[i + 1] ?? 0) + (pixels[i + 2] ?? 0)) / 3);
      }
      return Math.max(...light) - Math.min(...light);
    }, picture.toString("base64"));
    expect(colours, colorScheme).toBeGreaterThan(60);
  }
});

test("WB-73: everything can be hit with a finger", async ({ page, isMobile }) => {
  test.skip(!isMobile, "for touch screens");
  await page.goto("/");
  await openLabIn(page, full);
  const small = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button, select, summary, input")]
        .filter((element) => {
          // The way to the bench is only there for keyboards.
          if (element.closest(".visually-hidden, .skip")) return false;
          const target = element.closest("label") ?? element;
          const { width, height } = target.getBoundingClientRect();
          return width > 0 && (width < 43.5 || height < 43.5);
        })
        .map((element) => {
          const { width, height } = element.getBoundingClientRect();
          const name = element.getAttribute("aria-label") ?? element.textContent ?? element.id;
          return `${element.tagName} ${name} ${Math.round(width)} × ${Math.round(height)}`;
        }),
    );
  expect(await small()).toEqual([]);
  await showArea(page, "Parts");
  expect(await small()).toEqual([]);
  await partsOn(page, /^Filament/).focus();
  await showArea(page, "Properties");
  expect(await small()).toEqual([]);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  expect(await small()).toEqual([]);
  await page.keyboard.press("Escape");
  await choose(page, "Settings");
  expect(await small()).toEqual([]);
});

test("WB-72, WB-74: with less motion, arrows show the current instead of moving dots", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const wire = () => pixelsAt(page, [0, -20], 12);
  const empty = await wire();
  // Time goes on, but once the current is steady, nothing moves there.
  const isStillArrow = async () => {
    const arrow = JSON.stringify(await wire());
    for (const pause of [90, 130, 170]) {
      await page.waitForTimeout(pause);
      if (JSON.stringify(await wire()) !== arrow) return false;
    }
    return arrow !== JSON.stringify(empty);
  };
  await expect.poll(isStillArrow).toBe(true);
});

test("WB-74: the colours that the user has forced are respected", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Safari has no such mode");
  await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
  await page.goto("/");
  await openLabIn(page, labOf([part("resistor1", [0, 0])]));
  await expect(partsOn(page)).toHaveCount(1);
  // The canvas uses the same colours as the page around it.
  const colours = await page.evaluate(() => {
    const probe = document.createElement("canvas").getContext("2d");
    return ["CanvasText", "Canvas"].map((name) => {
      if (!probe) return "";
      probe.fillStyle = name;
      probe.fillRect(0, 0, 1, 1);
      return [...probe.getImageData(0, 0, 1, 1).data].join();
    });
  });
  expect(new Set(colours).size).toBe(2);
  const painted = (await pixelsAt(page, [0, 0], 30)).map((pixel) => pixel.join());
  for (const colour of colours) {
    expect(painted.filter((one) => one === colour).length, colour).toBeGreaterThan(30);
  }
});

test("WB-81: parts, errors and activities appear in the chosen language", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Language").selectOption("vi");
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  await page.getByRole("button", { name: "Trình đơn" }).click();
  await page.locator(".menu-list").getByRole("button", { name: "Ví dụ" }).click();
  await page.getByRole("dialog").getByRole("listitem").first().getByRole("button").click();
  const activity = page.locator(".activity");
  await expect(activity.getByRole("heading")).toHaveText(/^Bước 1/);
  // No English word is left on the page. These are names and units.
  const words = await page.evaluate(() => document.body.textContent);
  for (const english of [
    "Run",
    "Battery",
    "Lamp",
    "Properties",
    "Speed",
    "Scene",
    "Step",
    "Press",
  ]) {
    expect((words ?? "").split(/[^\p{L}]+/u)).not.toContain(english);
  }
});

test("WB-83: the layout can be mirrored for languages that run from right to left", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "phones show one area at a time");
  await page.goto("/");
  await openLabIn(page, labOf(LOOP.parts, LOOP.connections));
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  const box = async (selector: string) => {
    const found = await page.locator(selector).boundingBox();
    if (!found) throw new Error(`${selector} is missing`);
    return found;
  };
  const [library, bench, side] = [await box(".library"), await box(".bench"), await box(".side")];
  expect(library.x).toBeGreaterThan(bench.x);
  expect(side.x).toBeLessThan(bench.x);
  const tooWide = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });
  expect(tooWide).toBeLessThanOrEqual(0);
  // Circuits themselves are never mirrored: plus stays where it was.
  expect((await sceneIn(page)).parts[0]?.at).toEqual([0, 40]);
});

test("WB-85: the style of the symbols can be chosen, and is remembered", async ({ page }) => {
  await page.goto("/");
  await openLabIn(page, labOf([part("resistor1", [0, 0])]));
  const symbol = () => pixelsAt(page, [0, 0], 14);
  const box = await symbol();
  await choose(page, "Settings");
  await page.getByLabel("Circuit symbols").selectOption({ label: "American (ANSI)" });
  await close(page);
  await expect.poll(symbol).not.toEqual(box);
  const zigzag = await symbol();
  await page.reload();
  await openLabIn(
    page,
    labOf([part("resistor1", [0, 0])], [], { lab: { title: { en: "Again" } } }),
  );
  await expect.poll(symbol).toEqual(zigzag);
  // It is a choice of the user, not of the lab.
  expect((await sceneIn(page)).settings).toEqual({});
});

test("the app starts with the language of the browser", async ({ browser }) => {
  const context = await browser.newContext({ locale: "vi-VN" });
  const page = await context.newPage();
  await page.goto("http://localhost:4173/");
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  await context.close();
});

test("the results of all tests and the licences can be read, in each language", async ({
  page,
}) => {
  for (const address of ["/accuracy.en.html", "/accuracy.vi.html", "/licences.html"]) {
    await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await check(page);
    // Only the table may be wider than the screen.
    await page.setViewportSize({ width: 320, height: 640 });
    const tooWide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(tooWide, address).toBe(0);
    await page.setViewportSize({ width: 1366, height: 768 });
  }
});

test("the settings and each reading lead to the results of all tests", async ({ page }) => {
  await page.goto("/");
  await openLabIn(page, labOf([part("resistor1", [0, 0])]));
  await choose(page, "Settings");
  const links = page.getByRole("dialog").getByRole("link");
  const [licences] = await Promise.all([
    page.waitForEvent("popup"),
    links.filter({ hasText: "Licences" }).click(),
  ]);
  await expect(licences.getByText("react-dom")).toBeVisible();
  await expect(links.filter({ hasText: "Results of all tests" })).toHaveAttribute(
    "href",
    "./accuracy.en.html",
  );
  await close(page);

  await partsOn(page, /^Resistor/).focus();
  await page.keyboard.press("Enter");
  await showArea(page, "Properties");
  await page.getByRole("button", { name: "How accurate is this? Current" }).click();
  const [results] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: "Results of all tests" }).click(),
  ]);
  await expect(results.getByRole("heading", { level: 1 })).toHaveText(/^How accurate is/);
  await expect(results.getByRole("rowheader")).toHaveCount(232);
});
