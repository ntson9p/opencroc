import { readFileSync } from "node:fs";
import { test as base, expect, type Page } from "@playwright/test";
import { type LabFile, openLab } from "../../packages/model/src/index.ts";

/** Every test also checks that nothing is loaded from elsewhere and nothing goes wrong quietly. */
export const test = base.extend<{ clean: undefined; expectTrouble: boolean }>({
  /** For the few tests that cause messages on the console on purpose. */
  expectTrouble: [false, { option: true }],
  clean: [
    async ({ context, baseURL, expectTrouble }, use) => {
      const problems: string[] = [];
      context.on("request", (request) => {
        const url = new URL(request.url());
        if (/^https?:$/.test(url.protocol) && url.origin !== baseURL) problems.push(url.href);
      });
      context.on("weberror", (error) => problems.push(error.error().message));
      context.on("console", (message) => {
        if (message.type() === "error" && !expectTrouble) problems.push(message.text());
      });
      await use(undefined);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** On narrow screens the side areas have to be opened first. */
export async function showArea(page: Page, name: "Parts" | "Properties"): Promise<void> {
  const toggle = page.getByRole("button", { name, exact: true });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
}

export async function addPart(page: Page): Promise<void> {
  await showArea(page, "Parts");
  await page.getByRole("button", { name: "Add Placeholder" }).click();
}

/** The parts on the bench, as screen readers find them. */
export const partsOn = (page: Page) =>
  page.getByRole("list", { name: "Bench" }).getByRole("button", { name: /^Placeholder, / });

export async function saveLab(page: Page): Promise<{ name: string; bytes: Buffer; file: LabFile }> {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save" }).click();
  const result = await download;
  const bytes = readFileSync(await result.path());
  return { name: result.suggestedFilename(), bytes, file: openLab(new Uint8Array(bytes)) };
}

export async function openFile(page: Page, name: string, buffer: Buffer): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await (await chooser).setFiles({ name, mimeType: "application/octet-stream", buffer });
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
