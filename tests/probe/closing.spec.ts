// Temporary: measures when Safari's engine closes a page without asking.
import { expect, type Page, test } from "@playwright/test";
import { addPart, partsOn } from "../browser/helpers.ts";

const REPEAT = 25;
const unsaved = (page: Page) => page.getByRole("img", { name: "Unsaved changes" });

const cases: Record<string, (page: Page) => Promise<void>> = {
  "at once": async () => {},
  "after the part is there": async (page) => {
    await expect(partsOn(page)).toHaveCount(1);
    await expect(unsaved(page)).toBeVisible();
  },
  "after a second of rest": async (page) => {
    await expect(unsaved(page)).toBeVisible();
    await page.waitForTimeout(1000);
  },
};
for (const busy of [20, 100, 300, 1000]) {
  cases[`after a second of rest, then busy for ${busy} ms`] = async (page) => {
    await expect(unsaved(page)).toBeVisible();
    await page.waitForTimeout(1000);
    await page.evaluate((length) => {
      setTimeout(() => {
        const end = performance.now() + length;
        while (performance.now() < end);
      }, 0);
    }, busy);
  };
}

for (const [name, prepare] of Object.entries(cases)) {
  test(name, async ({ browser, baseURL }) => {
    test.setTimeout(170_000);
    const results: { asked: boolean; after: number }[] = [];
    for (let i = 0; i < REPEAT; i += 1) {
      // Not browser.newPage: such pages never ask.
      const context = await browser.newContext({ baseURL: baseURL ?? "" });
      const page = await context.newPage();
      await page.goto("/");
      await addPart(page);
      await prepare(page);
      const start = performance.now();
      const asked = page.waitForEvent("dialog").then((dialog) => {
        const after = performance.now() - start;
        void dialog.dismiss();
        return { asked: true, after };
      });
      const closed = page
        .waitForEvent("close")
        .then(() => ({ asked: false, after: performance.now() - start }));
      void page.close({ runBeforeUnload: true });
      results.push(await Promise.race([asked, closed]));
      asked.catch(() => {});
      closed.catch(() => {});
      await context.close();
    }
    const times = (wanted: boolean) =>
      results
        .filter(({ asked }) => asked === wanted)
        .map(({ after }) => Math.round(after))
        .sort((a, b) => a - b);
    const line = { asked: times(true).length, askedAfter: times(true), silentAfter: times(false) };
    process.stdout.write(`PROBE ${name}: ${JSON.stringify(line)}\n`);
  });
}
