import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { addPart, expect, showArea, test } from "./helpers.ts";

const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function check(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(RULES).analyze();
  const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join(" ")}`);
  expect(found).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`no known accessibility problems in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await check(page);
    await addPart(page);
    await showArea(page, "Properties");
    await page.getByLabel("Amplitude").fill("9");
    await page.getByLabel("Amplitude").press("Enter");
    await check(page);
    await page.getByRole("button", { name: "New" }).click();
    await check(page);
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Share" }).click();
    await check(page);
  });
}
