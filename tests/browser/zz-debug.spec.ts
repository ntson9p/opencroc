// Temporary: finds out when Safari says that the engine cannot be loaded.
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { labToHash, parseLab } from "../../packages/model/src/index.ts";
import { LOOP, labOf, part, partsOn } from "./helpers.ts";

const linkOf = (lab: object) =>
  `/${labToHash({ lab: parseLab(JSON.stringify(lab)), assets: new Map() })}`.replace("#", "?embed=view#");
const plain = linkOf(labOf([part("text1", [0, 90])], [], {}));
const graph = { id: "graph1", type: "graph", x: "time", y: ["lamp1.current"] };
const running = linkOf(labOf(LOOP.parts, LOOP.connections, { displays: [graph] }));

function watch(context: BrowserContext, name: string) {
  const start = performance.now();
  const lines: string[] = [];
  let bad = false;
  const log = (text: string) => lines.push(`${(performance.now() - start).toFixed(0)} ${text}`);
  const short = (url: string) => url.replace(/#.*/, "#…");
  context.on("console", (message) => {
    if (message.type() !== "error") return;
    bad = true;
    log(`CONSOLE ${message.text().slice(0, 60)} | at ${message.location().url} | page ${short(message.page()?.url() ?? "none")}`);
  });
  context.on("request", (r) => log(`request ${short(r.url())}`));
  context.on("requestfinished", (r) => log(`finished ${short(r.url())}`));
  context.on("requestfailed", (r) => log(`FAILED ${short(r.url())} ${r.failure()?.errorText}`));
  context.on("page", (page) => {
    page.on("worker", (worker) => {
      log("worker begins");
      worker.on("close", () => log("worker ends"));
    });
    page.on("framenavigated", (frame) => log(`navigated ${short(frame.url())}`));
    page.on("close", () => log("page closed"));
  });
  return { log, show: () => bad && console.log(`== ${name}\n${lines.join("\n")}`) };
}

const run = async (page: Page, log: (text: string) => void) => {
  await page.goto(running);
  log("goto done");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  log("clicked");
  await expect(page.locator(".clock")).toHaveText(/[1-9]/);
  log("clock runs");
};

for (let i = 0; i < 30; i += 1) {
  test(`alone ${i}`, async ({ browser }) => {
    const context = await browser.newContext();
    const { log, show } = watch(context, `alone ${i}`);
    await run(await context.newPage(), log);
    await context.close();
    show();
  });
  test(`after a page that was closed early ${i}`, async ({ browser }) => {
    const first = await browser.newContext();
    const one = watch(first, `first ${i}`);
    const page = await first.newPage();
    await page.goto(plain);
    await expect(partsOn(page)).toHaveCount(1);
    one.log("context closes");
    await first.close();
    const second = await browser.newContext();
    const two = watch(second, `second ${i}`);
    await run(await second.newPage(), two.log);
    await second.close();
    one.show();
    two.show();
  });
}
