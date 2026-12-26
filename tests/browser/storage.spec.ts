// Storage that exists but fails, and labs with images:
// docs/spec/03a-workbench-details.md, "Saving and sharing".
import type { Page } from "@playwright/test";
import { type LabFile, packLab } from "../../packages/model/src/index.ts";
import {
  addPart,
  choose,
  downloaded,
  expect,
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

const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
/** A picture whose file is as large as we like. Programs ignore what comes after its end. */
const pictureOf = (bytes: number) => {
  const noise = Buffer.alloc(bytes);
  for (let at = 0, state = 1; at < bytes; at += 4) {
    state = (state * 48_271) % 2_147_483_647;
    noise.writeUInt32LE(state, at & ~3);
  }
  return new Uint8Array(Buffer.concat([PIXEL, noise]));
};
const withPicture = (bytes = 0) => {
  const lab = labOf([
    part("image1", [0, 0], { image: "assets/image1.png" }),
    part("lamp1", [90, 0]),
  ]);
  const assets = new Map([["assets/image1.png", pictureOf(bytes)]]);
  return Buffer.from(packLab({ lab, assets } as LabFile));
};

/** Opens that lab. What is done before it is on the screen would belong to the lab before it. */
const openPhoto = async (page: Page, bytes?: number) => {
  await openFile(page, "photo.lab", withPicture(bytes));
  await expect(partsOn(page)).toHaveCount(2);
};

const state = (page: Page) => page.locator(".saved");
const saved = (page: Page) => expect(state(page)).toHaveText("Saved in this browser");
const failed = (page: Page) => expect(state(page)).toContainText("Could not be saved");
const title = (page: Page) => page.getByLabel("Lab title");
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
const entries = (page: Page) => dialog(page, "My labs").locator(".lab-name > span");
const rename = async (page: Page, name: string) => {
  await title(page).fill(name);
  await title(page).press("Enter");
};
/** Two labs, each stored. The second one, "Work", is open. */
const twoLabs = async (page: Page) => {
  await page.goto("/");
  await addPart(page, "Battery");
  await rename(page, "Old");
  await saved(page);
  await choose(page, "New lab");
  await expect(partsOn(page)).toHaveCount(0);
  await addPart(page, "Resistor");
  await rename(page, "Work");
  await saved(page);
};
/** From now on, or until it is told otherwise, the browser refuses to store more. */
const fill = (page: Page, full = true) =>
  page.evaluate((full) => Object.assign(window, { full }), full);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...values) {
      if ("full" in window && window.full) throw new DOMException("full", "QuotaExceededError");
      return put.apply(this, values);
    };
  });
});

test("if nothing more can be stored, no lab is replaced unasked", async ({ page }) => {
  await twoLabs(page);
  await fill(page);
  await addPart(page, "Buzzer");
  await failed(page);
  // Everything that was stored before is still there.
  await choose(page, "My labs");
  await expect(entries(page)).toHaveText(["Work", "Old"]);
  await entries(page).last().click();
  const question = dialog(page, "Replace the open lab?");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(partsOn(page, /^Buzzer/)).toHaveCount(1);

  await choose(page, "New lab");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(title(page)).toHaveValue("Work");

  await choose(page, "My labs");
  await entries(page).last().click();
  await question.getByRole("button", { name: "Replace" }).click();
  await expect(title(page)).toHaveValue("Old");
  await expect(partsOn(page, /^Battery/)).toHaveCount(1);
  await saved(page);
});

test("after a failure, everything goes on as soon as there is room again", async ({ page }) => {
  await twoLabs(page);
  await fill(page);
  await addPart(page, "Buzzer");
  await failed(page);
  // Nothing is lost if the change is taken back.
  await page.getByRole("button", { name: "Undo" }).click();
  await saved(page);
  await choose(page, "New lab");
  await expect(partsOn(page)).toHaveCount(0);
  await addPart(page, "Filament lamp");
  await failed(page);
  await page.getByRole("button", { name: "Undo" }).click();
  // This one was never stored.
  await expect(state(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Redo" }).click();
  await failed(page);
  await fill(page, false);
  await rename(page, "Third");
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveValue("Third");
  await expect(partsOn(page)).toHaveCount(1);
});

test("the app asks before it is closed if the last change could not be stored", async ({
  page,
}) => {
  await twoLabs(page);
  await fill(page);
  await addPart(page, "Buzzer");
  await failed(page);
  // Still being typed.
  await title(page).fill("Typed");
  const asked = page.waitForEvent("dialog");
  const closing = page.close({ runBeforeUnload: true });
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  await question.dismiss();
  await closing;
  await expect(title(page)).toHaveValue("Typed");
});

test("images are stored again if they could not be stored at first", async ({ page }) => {
  await page.goto("/");
  await fill(page);
  await openPhoto(page);
  await addPart(page);
  await failed(page);
  await fill(page, false);
  await addPart(page);
  await saved(page);
  await page.reload();
  await expect(partsOn(page)).toHaveCount(4);
  expect([...(await saveLab(page)).file.assets.keys()]).toEqual(["assets/image1.png"]);
});

test("a really full storage is noticed too", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "only here can the test set the size of the storage");
  await page.goto("/");
  await openPhoto(page, 3_000_000);
  const { usage = 0 } = await page.evaluate(() => navigator.storage.estimate());
  const devtools = await context.newCDPSession(page);
  const { origin } = new URL(page.url());
  await devtools.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: usage + 1_000_000 });
  await addPart(page);
  await failed(page);
  await devtools.send("Storage.overrideQuotaForOrigin", { origin });
  await addPart(page);
  await saved(page);
  await page.reload();
  expect([...(await saveLab(page)).file.assets.keys()]).toEqual(["assets/image1.png"]);
});

test("a closed database is opened again, and nothing is missing in it", async ({ page }) => {
  await page.goto("/");
  await openPhoto(page);
  await addPart(page);
  await saved(page);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        indexedDB.deleteDatabase("virtual-lab labs").onsuccess = resolve;
      }),
  );
  await addPart(page);
  await saved(page);
  await page.reload();
  await expect(partsOn(page)).toHaveCount(4);
  expect([...(await saveLab(page)).file.assets.keys()]).toEqual(["assets/image1.png"]);
});

test("what is changed while a file is still being read is not lost", async ({ page }) => {
  await page.addInitScript(() => {
    const { arrayBuffer } = Blob.prototype;
    Blob.prototype.arrayBuffer = async function () {
      if (this instanceof File) await new Promise((go) => Object.assign(window, { go }));
      return arrayBuffer.call(this);
    };
  });
  await page.goto("/");
  await addPart(page, "Battery");
  await rename(page, "Old");
  await saved(page);
  await openFile(page, "photo.lab", withPicture());
  await page.waitForFunction(() => "go" in window);
  await addPart(page, "Resistor");
  await expect(partsOn(page)).toHaveCount(2);
  // At once, so the change has not been stored yet.
  await page.evaluate(() => (window as unknown as { go: () => void }).go());
  await expect(title(page)).toHaveValue("From a file");
  await choose(page, "My labs");
  await dialog(page, "My labs").getByRole("button", { name: "Old" }).first().click();
  await expect(title(page)).toHaveValue("Old");
  await expect(partsOn(page, /^Resistor/)).toHaveCount(1);
});

test("a lab stays on the screen when the browser's data is deleted", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only here can the test delete the data of a page");
  await page.goto("/");
  await openPhoto(page);
  await addPart(page);
  await saved(page);
  const devtools = await context.newCDPSession(page);
  const { origin } = new URL(page.url());
  await devtools.send("Storage.clearDataForOrigin", { origin, storageTypes: "indexeddb" });
  // Nothing says that it is saved when it is not.
  await expect(state(page)).toHaveCount(0);
  await expect(partsOn(page)).toHaveCount(3);
  await addPart(page);
  await saved(page);
  await page.reload();
  await expect(partsOn(page)).toHaveCount(4);
  expect([...(await saveLab(page)).file.assets.keys()]).toEqual(["assets/image1.png"]);
});

test("a lab that is deleted in another tab stays on the screen, with its images", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await openPhoto(page);
  await addPart(page);
  await saved(page);
  const second = await context.newPage();
  await second.goto("/");
  await choose(second, "My labs");
  await second.getByRole("button", { name: "Delete From a file" }).click();
  await second.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(entries(second)).toHaveCount(0);
  await expect(state(page)).toHaveCount(0);
  await expect(partsOn(page)).toHaveCount(3);
  await addPart(page);
  await saved(page);
  await page.reload();
  await expect(partsOn(page)).toHaveCount(4);
  expect([...(await saveLab(page)).file.assets.keys()]).toEqual(["assets/image1.png"]);
});

test("labs are saved without https too", async ({ page }) => {
  // Browsers leave these out where a page does not come over https.
  await page.addInitScript(() => {
    Object.defineProperty(crypto, "randomUUID", { value: undefined });
    Object.defineProperty(navigator, "locks", { value: undefined });
  });
  await page.goto("/");
  await addPart(page, "Battery");
  await saved(page);
  await page.reload();
  await expect(partsOn(page, /^Battery/)).toHaveCount(1);
});

test("a removed image is not sent along", async ({ page }) => {
  await page.goto("/");
  await openPhoto(page);
  await partsOn(page, /^Image/).focus();
  await page.keyboard.press("Delete");
  await expect(partsOn(page)).toHaveCount(1);
  await saved(page);
  expect((await saveLab(page)).file.assets.size).toBe(0);
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByLabel("Link", { exact: true })).toHaveValue(/#lab=/);
  await dialog(page, "Share this lab").getByRole("button", { name: "Close" }).click();
  // Until then it can be brought back.
  await page.getByRole("button", { name: "Undo" }).click();
  await saved(page);
  await page.reload();
  await expect(partsOn(page)).toHaveCount(2);
  expect((await saveLab(page)).file.assets.size).toBe(1);
});

test("one lab that is too large does not keep the others from being downloaded", async ({
  page,
}) => {
  await twoLabs(page);
  // Such a lab can only come from an earlier version of the app.
  await page.evaluate(async () => {
    const open = indexedDB.open("virtual-lab labs");
    await new Promise((resolve) => {
      open.onsuccess = resolve;
    });
    const labs = open.result.transaction(["entries", "labs"], "readwrite");
    labs.objectStore("entries").put({ id: "x", title: { en: "Broken" }, changed: 1 }, "x");
    labs.objectStore("labs").put({ format: "lab" }, "x");
    await new Promise((resolve) => {
      labs.oncomplete = resolve;
    });
    open.result.close();
  });
  await choose(page, "My labs");
  const window = dialog(page, "My labs");
  const zip = await downloaded(page, () =>
    window.getByRole("button", { name: "Download all" }).click(),
  );
  const content = zip.bytes.toString("latin1");
  expect(content).toContain("Old.lab");
  expect(content).toContain("Work.lab");
  await expect(window.getByRole("alert")).toHaveText(/damaged or too large: “Broken”$/);
});

test("two quick clicks open a lab once, and not as a copy", async ({ page }) => {
  await twoLabs(page);
  await choose(page, "My labs");
  await entries(page)
    .last()
    .evaluate((name) => {
      name.closest("button")?.click();
      name.closest("button")?.click();
    });
  await expect(title(page)).toHaveValue("Old");
  await saved(page);
  await addPart(page, "Buzzer");
  await saved(page);
  await choose(page, "My labs");
  await expect(entries(page)).toHaveText(["Old", "Work"]);
});

for (const slow of ["storage", "lock"] as const) {
  test(`whoever begins to work before a lab is restored keeps that work (slow ${slow})`, async ({
    page,
    context,
  }) => {
    await page.goto("/");
    await addPart(page, "Battery");
    await saved(page);
    const copied = await page.evaluate(() => ({ ...sessionStorage }));
    // A tab that was duplicated: the lab is still open in the first one.
    const second = await context.newPage();
    await second.addInitScript(
      ({ copied, slow }) => {
        Object.assign(sessionStorage, copied);
        // Restoring waits for this, here until the work has begun, however slow that is. The
        // prototypes are changed, because Safari may forget what was done to a single object.
        const begun = new Promise((resolve) => addEventListener("begun", resolve, { once: true }));
        if (slow === "lock") {
          const { request } = LockManager.prototype;
          LockManager.prototype.request = async function (...all: unknown[]) {
            await begun;
            return Reflect.apply(request, this, all);
          };
        } else {
          const { open } = IDBFactory.prototype;
          IDBFactory.prototype.open = function (...all) {
            const real = Reflect.apply(open, this, all) as IDBOpenDBRequest;
            const late = new EventTarget() as IDBOpenDBRequest;
            Object.defineProperty(late, "result", { get: () => real.result });
            real.onupgradeneeded = (event) => late.onupgradeneeded?.(event);
            real.onsuccess = (event) => void begun.then(() => late.onsuccess?.(event));
            return late;
          };
        }
      },
      { copied, slow },
    );
    await second.goto("/");
    await addPart(second, "Buzzer");
    await second.evaluate(() => dispatchEvent(new Event("begun")));
    // Nothing is saved before the lab has been restored, or not.
    await saved(second);
    await expect(partsOn(second)).toHaveCount(1);
    await expect(partsOn(second, /^Buzzer/)).toHaveCount(1);
  });
}

test("what is being typed is stored when the page is hidden", async ({ page, context }) => {
  await page.goto("/");
  await openLabIn(page, labOf([part("resistor1", [0, 0])]));
  await partsOn(page).focus();
  await showArea(page, "Properties");
  await page.getByLabel("Resistance").fill("470");
  // As if another app came to the front of a phone.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await saved(page);
  const second = await context.newPage();
  await second.goto("/");
  await choose(second, "My labs");
  await entries(second).click();
  expect((await sceneIn(second)).parts[0]?.props).toEqual({ resistance: 470 });
});
