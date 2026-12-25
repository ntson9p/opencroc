import { readFileSync } from "node:fs";
import { test as base, expect, type Page } from "@playwright/test";
import { type Lab, type LabFile, openLab } from "../../packages/model/src/index.ts";

/** Every test also checks that nothing is loaded from elsewhere and nothing goes wrong quietly. */
export const test = base.extend<{ clean: undefined; expectTrouble: boolean }>({
  /** For the few tests that cause messages on the console on purpose. */
  expectTrouble: [false, { option: true }],
  clean: [
    // This needs `page` so that it ends before the page is closed. What was still loading then
    // is cancelled, and Safari calls that an error.
    async ({ context, page: _page, baseURL, expectTrouble }, use) => {
      const problems: string[] = [];
      const start = performance.now();
      const lines: string[] = [];
      const short = (url: string) => url.replace(/#.*/, "#…").replace("http://localhost:4173", "");
      const log = (text: string) => lines.push(`${(performance.now() - start).toFixed(0)} ${text}`);
      const pages = new Map<unknown, number>();
      const number = (page: unknown) => {
        if (!pages.has(page)) pages.set(page, pages.size);
        return pages.get(page);
      };
      const look = (page: Page) => {
        log(`page ${number(page)}`);
        page.on("worker", (worker) => {
          log(`worker begins ${short(worker.url())}`);
          worker.on("close", () => log("worker ends"));
        });
        page.on("framenavigated", (frame) => log(`navigated ${short(frame.url())}`));
      };
      for (const page of context.pages()) look(page);
      context.on("page", look);
      context.on("console", (m) => {
        if (m.type() === "error")
          log(`CONSOLE ${m.text().slice(0, 140)} | ${JSON.stringify(m.location())} | page ${number(m.page())}`);
      });
      for (const name of ["request", "requestfinished", "requestfailed"] as const) {
        context.on(name as "request", (r) => {
          const where = r.serviceWorker() ? "service worker" : "page";
          log(`${name} ${short(r.url())} ${where} ${r.failure()?.errorText ?? ""}`);
        });
      }
      context.on("request", (request) => {
        const url = new URL(request.url());
        // Both names stand for this computer. The second one plays the part of another site.
        const own = url.origin.replace("127.0.0.1", "localhost") === baseURL;
        if (/^https?:$/.test(url.protocol) && !own) problems.push(url.href);
      });
      context.on("weberror", (error) => problems.push(error.error().message));
      context.on("console", (message) => {
        if (message.type() === "error" && !expectTrouble) problems.push(message.text());
      });
      await use(undefined);
      log("test ends");
      if (problems.length > 0) console.log(`== problems\n${lines.join("\n")}`);
      // Playwright itself runs inside Firefox, and complains if a page is closed early.
      expect(problems.filter((text) => !text.includes("chrome://juggler/"))).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** On narrow screens the side areas have to be opened first. */
export async function showArea(page: Page, name: "Parts" | "Properties"): Promise<void> {
  const toggle = page.locator(".drawer-buttons").getByRole("button", { name, exact: true });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
}

/** On narrow screens the side areas cover the bench, so they have to be closed again. */
export async function closeAreas(page: Page): Promise<void> {
  const open = page.locator('.drawer-buttons button[aria-expanded="true"]');
  if (await open.isVisible()) await open.click();
}

/** Adds a part in the middle of the bench, as the keyboard does. */
export async function addPart(page: Page, name = "Resistor"): Promise<void> {
  await showArea(page, "Parts");
  const button = page.getByRole("button", { name: `Add ${name}`, exact: true });
  await expect(button.first()).toBeEnabled();
  await button.first().press("Enter");
}

/** The parts on the bench, as screen readers find them. */
export const partsOn = (page: Page, name: string | RegExp = /./) =>
  page.getByRole("list", { name: "Bench" }).getByRole("button", { name });

/** A measured value of the selected part. */
export const reading = (page: Page, name: string) =>
  page
    .locator(".readings dt", { hasText: new RegExp(`^${name}$`) })
    .locator("xpath=following-sibling::dd[1]");

/** On a Mac, Safari only stops at buttons if somebody also holds this key. */
export async function pressTab(page: Page): Promise<void> {
  const isSafari = page.context().browser()?.browserType().name() === "webkit";
  await page.keyboard.press(isSafari && process.platform === "darwin" ? "Alt+Tab" : "Tab");
}

/** Chooses something from the menu of the app. */
export async function choose(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.locator(".menu-list").getByRole("button", { name, exact: true }).click();
}

export async function saveLab(page: Page): Promise<{ name: string; bytes: Buffer; file: LabFile }> {
  const result = await downloaded(page, () => choose(page, "Save as a file"));
  return { ...result, file: openLab(new Uint8Array(result.bytes)) };
}

/** What the app gives to the user as a file. */
export async function downloaded(
  page: Page,
  action: () => Promise<void>,
): Promise<{ name: string; bytes: Buffer }> {
  const download = page.waitForEvent("download");
  await action();
  const result = await download;
  return { name: result.suggestedFilename(), bytes: readFileSync(await result.path()) };
}

export async function openFile(page: Page, name: string, buffer: Buffer): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await choose(page, "Open a file");
  await (await chooser).setFiles({ name, mimeType: "application/octet-stream", buffer });
}

// ---- Labs for tests ----

type Props = Record<string, string | number | boolean>;
interface TestPart {
  readonly id: string;
  readonly type: string;
  readonly at: readonly [number, number];
  readonly props: Props;
}

/** For example `part("lamp1", [50, 0])`, which is a "circuit.lamp". */
export function part(
  id: string,
  at: readonly [number, number],
  props: Props = {},
  more: object = {},
): TestPart {
  const kind = id.replace(/\d+$/, "");
  const type =
    /^(text|image|arrow|line|rectangle|ellipse|ruler|protractor|stopwatch|number|bar|slider|button)$/.test(
      kind,
    )
      ? `common.${kind}`
      : `circuit.${kind}`;
  return { id, type, at, props, ...more };
}

export function labOf(
  parts: readonly TestPart[],
  connections: readonly (readonly [string, string])[] = [],
  { lab = {}, ...scene }: { readonly lab?: object; readonly [key: string]: unknown } = {},
): object {
  return {
    format: "lab",
    version: 1,
    title: { en: "From a file" },
    level: "standard",
    seed: 1,
    scenes: [
      {
        id: "scene1",
        subject: "circuit",
        settings: {},
        parts,
        connections,
        displays: [],
        ...scene,
      },
    ],
    ...lab,
  };
}

/** A battery, a switch and a lamp in one loop. */
export const LOOP = {
  parts: [
    part("battery1", [0, 40]),
    part("switch1", [-40, -20], { closed: true }),
    part("lamp1", [40, -20]),
  ],
  connections: [
    ["battery1.plus", "switch1.a"],
    ["switch1.b", "lamp1.a"],
    ["lamp1.b", "battery1.minus"],
  ],
} as const;

export async function openLabIn(page: Page, lab: object): Promise<void> {
  await openFile(page, "test.lab.json", Buffer.from(JSON.stringify(lab)));
  const { title } = lab as { title: Record<string, string> };
  await expect(page.getByLabel("Lab title")).toHaveValue(title.en ?? title.vi ?? "");
}

/** The first scene as it would be saved. */
export async function sceneIn(page: Page): Promise<Lab["scenes"][number]> {
  const [scene] = (await saveLab(page)).file.lab.scenes;
  if (!scene) throw new Error("the lab is empty");
  return scene;
}

// ---- The bench ----

type Point = readonly [number, number];

/** Where a place on the bench, in millimetres, is on the screen. */
export async function onScreen(page: Page, [x, y]: Point): Promise<[number, number]> {
  const canvas = page.locator(".bench > canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("the page is incomplete");
  // The dots of the grid tell what is shown.
  const [step = 10, size = 0, left = 0, top = 0] = await canvas.evaluate((element: HTMLElement) => {
    const { backgroundSize, backgroundPosition } = element.style;
    return [element.dataset.grid, backgroundSize, ...backgroundPosition.split(" ")].map((text) =>
      Number.parseFloat(text ?? ""),
    );
  });
  const scale = size / step;
  return [box.x + (x + step / 2) * scale + left, box.y + (y + step / 2) * scale + top];
}

export async function clickAt(
  page: Page,
  place: Point,
  options?: Parameters<Page["mouse"]["click"]>[2],
): Promise<void> {
  await page.mouse.click(...(await onScreen(page, place)), options);
}

/** Drags with the mouse, by way of any number of places. */
export async function drag(page: Page, ...places: readonly Point[]): Promise<void> {
  const [first, ...others] = await Promise.all(places.map((place) => onScreen(page, place)));
  if (!first) return;
  await page.mouse.move(...first);
  await page.mouse.down();
  for (const place of others) await page.mouse.move(...place, { steps: 6 });
  await page.mouse.up();
}

/** Address of the worker file that the app uses. */
export async function workerFile(page: Page): Promise<string> {
  // Firefox lists a file only some time after the worker has started.
  const found = await page.waitForFunction(() =>
    performance
      .getEntriesByType("resource")
      .map(({ name }) => name)
      .find((name) => /\/worker-[^/]+\.js$/.test(name)),
  );
  return (await found.jsonValue()) ?? "";
}

/** The colours around a place on the bench, as the user sees them. */
export async function pixelsAt(page: Page, place: Point, radius = 3): Promise<number[][]> {
  const [x, y] = await onScreen(page, place);
  return page.locator(".bench > canvas").evaluate(
    (canvas: HTMLCanvasElement, [x, y, radius]) => {
      const box = canvas.getBoundingClientRect();
      const scale = canvas.width / box.width;
      const size = Math.max(Math.round(2 * radius * scale), 1);
      const [left, top] = [(x - box.left - radius) * scale, (y - box.top - radius) * scale];
      const data = canvas.getContext("2d")?.getImageData(left, top, size, size).data ?? [];
      const pixels: number[][] = [];
      for (let i = 0; i < data.length; i += 4) pixels.push([...data.slice(i, i + 4)]);
      return pixels;
    },
    [x, y, radius] as const,
  );
}
