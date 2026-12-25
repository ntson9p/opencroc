import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { loadEngines } from "../../packages/engine-client/src/node.ts";
import { expect, test } from "./helpers.ts";

interface Reply {
  readonly output?: unknown;
  readonly error?: { readonly code: string };
}

/** Talks to the very worker file that the app uses. */
async function ask(page: Page, ...requests: { name: string; input: object }[]): Promise<Reply[]> {
  return page.evaluate(async (list) => {
    const files = performance.getEntriesByType("resource").map(({ name }) => name);
    const file = files.find((name) => /\/worker-[^/]+\.js$/.test(name));
    if (!file) throw new Error("The worker was not found.");
    const worker = new Worker(file, { type: "module" });
    const replies: Reply[] = [];
    for (const [id, request] of list.entries()) {
      const reply = new Promise<MessageEvent>((resolve, reject) => {
        worker.onmessage = resolve;
        worker.onerror = reject;
      });
      worker.postMessage({ id, ...request });
      const { data } = await reply;
      if (data.output?.values) {
        // Bits, not decimals, so that nothing is rounded on the way.
        data.output.values = [...new BigUint64Array(data.output.values.buffer)].map(String);
      }
      replies.push(data);
    }
    worker.terminate();
    return replies;
  }, requests);
}

test("this browser gives exactly the recorded results", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
  const path = new URL("../reference/repeatability.json", import.meta.url);
  const { hashes } = JSON.parse(readFileSync(path, "utf8"));
  const [reply] = await ask(page, { name: "selftest", input: {} });
  expect(reply?.output).toEqual(hashes);
});

test("a running scene gives the same bits here and in Node.js", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Run" })).toBeEnabled();
  const parts = [0.013, 0.05, 0.0991].map((amplitude, index) => ({
    id: `p${index}`,
    type: "bench.placeholder",
    props: { amplitude, frequency: 0.7 + index * 1.9 },
  }));
  const scene = { subject: "bench", seed: 1, settings: {}, parts, connections: [] };
  const quantities = parts.flatMap(({ id }) => [`${id}.displacement`, `${id}.velocity`]);

  const session = (await loadEngines()).open(scene);
  session.select(quantities);
  const expected = [...new BigUint64Array(session.advance(98_765_432_109).buffer)].map(String);

  const [, reply, refused] = await ask(
    page,
    { name: "open", input: { scene, quantities } },
    { name: "advance", input: { nanos: 98_765_432_109, budget: 1e9 } },
    { name: "open", input: { scene: { ...scene, subject: "magic" }, quantities } },
  );
  expect(reply?.output).toMatchObject({ time: 98_765_432_109, values: expected });
  expect(refused?.error?.code).toBe("engine.unknownSubject");
});

test.describe("the security policy", () => {
  // The browser reports the refusal on the console.
  test.use({ expectTrouble: true });

  test("scripts from a page or a lab cannot run", async ({ page }) => {
    await page.goto("/");
    const ran = await page.evaluate(() => {
      const script = document.createElement("script");
      script.textContent = "window.attacked = true";
      const seen = new Promise((resolve) =>
        document.addEventListener("securitypolicyviolation", (event) =>
          resolve(event.effectiveDirective),
        ),
      );
      document.body.append(script);
      return seen.then((directive) => [directive, "attacked" in window]);
    });
    expect(ran).toEqual(["script-src-elem", false]);
  });
});
