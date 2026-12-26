import { readdirSync, readFileSync } from "node:fs";
import { labToHash, parseLab } from "../../packages/model/src/index.ts";
import { choose, expect, test } from "./helpers.ts";

const read = (name: string) =>
  readFileSync(new URL(`../../lessons/${name}`, import.meta.url), "utf8");
const order: Record<string, readonly string[]> = JSON.parse(read("order.json"));

test("WB-54: the examples are grouped by level, in their order, with sections of syllabuses", async ({
  page,
}) => {
  await page.goto("/");
  await choose(page, "Examples");
  const dialog = page.getByRole("dialog");
  // Whoever has no mouse begins at the top of the list, not at the button below it.
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  const levels = { starter: /^Starter/, standard: /^Standard/, advanced: /^Advanced/ };
  for (const [level, name] of Object.entries(levels)) {
    const labs = (order[level] ?? []).map((file) => parseLab(read(`${file}.lab.json`)));
    const list = dialog.getByRole("region", { name }).getByRole("listitem");
    await expect(list.locator("span")).toHaveText(labs.map(({ title }) => title.en ?? ""));
    await expect(list.locator("small")).toHaveText(labs.map(() => /\d/));
  }
  await expect(dialog).toContainText("Cambridge IGCSE 0625: 4.3.1, 4.3.2");
});

test("a lab opens with its first table or graph, and a new one comes to the front", async ({
  page,
}) => {
  const lab = parseLab(read("internal-resistance.lab.json"));
  await page.goto(`/${labToHash({ lab, assets: new Map() })}`);
  const panel = page.getByRole("region", { name: "Graphs and tables" });
  await expect(panel.locator("[aria-current=true]")).toHaveText("Table 1");
  await panel.getByRole("button", { name: "Add a graph" }).click();
  await expect(panel.locator("[aria-current=true]")).toHaveText("Graph 3");
});

// A student should see the whole step at once, and "Next".
for (const [locale, language] of [
  ["en-GB", "en"],
  ["vi-VN", "vi"],
] as const) {
  test.describe(language, () => {
    test.use({ locale });
    for (const file of readdirSync(new URL("../../lessons/", import.meta.url))) {
      if (!file.endsWith(".lab.json")) continue;
      test(`WB-50: every step of ${file.replace(".lab.json", "")} fits beside the bench`, async ({
        page,
        browserName,
        isMobile,
      }) => {
        test.skip(isMobile || browserName !== "chromium", "for the reference laptop");
        const lab = parseLab(read(file));
        await page.goto(`/${labToHash({ lab, assets: new Map() })}`);
        const text = page.locator(".activity .step");
        for (const [i, step] of (lab.activity?.steps ?? []).entries()) {
          await page.locator(".activity .steps button").nth(i).click();
          await expect(text).toContainText(step.text[language]?.split("\n")[0] ?? "");
          // The app uses the letters of the device. Those of DejaVu Sans are among the widest.
          const hidden = await text.evaluate((all) =>
            ["", "DejaVu Sans"].map((font) => {
              document.documentElement.style.fontFamily = font;
              return all.scrollHeight - all.clientHeight;
            }),
          );
          expect(Math.max(...hidden), `step ${i + 1}: ${hidden}`).toBeLessThanOrEqual(0);
        }
      });
    }
  });
}
