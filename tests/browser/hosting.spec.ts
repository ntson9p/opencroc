// The app on a host like GitHub Pages: docs/spec/02-architecture.md, "Where the site lives".
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize } from "node:path";
import { addPart, test as base, choose, expect, partsOn } from "./helpers.ts";

const BUILT = "apps/web/dist";
const FOLDER = "/some-lab";
const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

/** One site for everything that somebody publishes. The app gets a folder of it. */
const test = base.extend<{ missing: string[] }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright wants it like this.
  missing: async ({}, use) => use([]),
  baseURL: async ({ missing }, use) => {
    const server = createServer(async (request, response) => {
      const { pathname } = new URL(request.url ?? "/", "http://localhost");
      const answer = (status: number, type: string, body: string | Buffer = "", more = {}) => {
        const cache = { "Cache-Control": "max-age=600" };
        response.writeHead(status, { "Content-Type": type, ...cache, ...more }).end(body);
      };
      if (pathname === "/") return answer(200, "text/html", "<title>Another project</title>");
      if (pathname === FOLDER) return answer(301, "text/html", "", { Location: `${FOLDER}/` });
      const inside = pathname.startsWith(`${FOLDER}/`) && normalize(pathname.slice(FOLDER.length));
      const name = inside === "/" ? "/index.html" : inside;
      const body = name ? await readFile(join(BUILT, name)).catch(() => undefined) : undefined;
      if (name && body) return answer(200, TYPES[extname(name)] ?? "text/plain", body);
      // Browsers ask for this by themselves.
      if (pathname !== "/favicon.ico") missing.push(pathname);
      return answer(404, "text/html", "Not found");
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    await use(`http://localhost:${(server.address() as AddressInfo).port}`);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  },
});

test("the app works in a folder, beside other sites that store something", async ({
  page,
  context,
  browserName,
  missing,
}) => {
  // Another site at the same address has its own things in the storage that both share.
  await page.goto("/");
  await page.evaluate(async () => {
    for (const key of ["preferences", "language", "lab"]) localStorage.setItem(key, "theirs");
    sessionStorage.setItem("lab", "theirs");
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("labs", 7);
      request.onupgradeneeded = () => request.result.createObjectStore("theirs").put(1, "one");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
  });

  await page.goto(FOLDER);
  await addPart(page, "Battery");
  await expect(page.getByText("Saved in this browser")).toBeAttached();
  await page.getByLabel("Language").selectOption("vi");
  await page.reload();
  await expect(page.getByRole("button", { name: /^Bộ pin/ })).toHaveCount(1);
  await page.getByLabel("Ngôn ngữ").selectOption("en");
  await page.getByRole("button", { name: "Sound is on" }).click();

  // The other site finds everything as it was.
  const theirs = await page.evaluate(async () => {
    const { version = 0 } = (await indexedDB.databases()).find(({ name }) => name === "labs") ?? {};
    const local = ["preferences", "language", "lab"].map((key) => localStorage.getItem(key));
    return [version, sessionStorage.getItem("lab"), ...local];
  });
  expect(theirs).toEqual([7, "theirs", "theirs", "theirs", "theirs"]);

  // A link leads to the same folder.
  await page.getByRole("button", { name: "Share" }).click();
  const link = await page.getByLabel("Link", { exact: true }).inputValue();
  expect(link).toContain(`${FOLDER}/#`);
  const other = await context.newPage();
  await other.goto(link);
  await expect(partsOn(other, /^Battery/)).toHaveCount(1);
  await other.close();
  await page.keyboard.press("Escape");

  for (const name of ["accuracy.en.html", "accuracy.vi.html", "licences.html"]) {
    expect((await page.request.get(`${FOLDER}/${name}`)).status(), name).toBe(200);
  }
  expect(missing).toEqual([]);

  if (browserName !== "chromium") return;
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();
  await expect(partsOn(page, /^Battery/)).toHaveCount(1);
  await choose(page, "Examples");
  await expect(page.getByRole("dialog").getByRole("listitem")).not.toHaveCount(0);
  await context.setOffline(false);
});
