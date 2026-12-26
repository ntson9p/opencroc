import AxeBuilder from "@axe-core/playwright";
import type { FrameLocator, Page } from "@playwright/test";
import { add, expect, test, wires } from "./chat.ts";

/** A battery, a switch and a resistor of 100 Ω. */
const SWITCHED = [
  add("b1", "battery", { voltage: 6 }),
  add("sw", "switch"),
  add("r1", "resistor", { resistance: 100 }),
  ...wires("b1.plus - sw.a", "sw.b - r1.a", "r1.b - b1.minus"),
];
/** A capacitor that is charged with a time constant of 10 s. */
const CHARGING = [
  add("b1", "battery", { voltage: 10, internalResistance: 0 }),
  add("r1", "resistor", { resistance: "100 kΩ" }),
  add("c1", "capacitor", { capacitance: "100 µF" }),
  ...wires("b1.plus - r1.a", "r1.b - c1.a", "c1.b - b1.minus"),
];

const button = (view: FrameLocator, name: string | RegExp) => view.getByRole("button", { name });
/** The clock in the view, in seconds. */
async function clockIn(view: FrameLocator): Promise<number> {
  const text = (await view.getByRole("timer").textContent()) ?? "";
  const [minutes = "", seconds = ""] = text.split(":");
  return 60 * Number(minutes) + Number(seconds.replace(",", "."));
}
const darkness = (page: Page) =>
  page
    .frameLocator("iframe")
    .locator("#bar")
    .evaluate((bar) => {
      const [red = 0, green = 0, blue = 0] =
        getComputedStyle(bar).color.match(/\d+/g)?.map(Number) ?? [];
      // Light letters stand on dark paper.
      return red + green + blue > 382 ? "dark" : "light";
    });

test("only chat apps with views are offered the tool for it", async ({ chat }) => {
  const { tools } = await chat.tools();
  expect(tools.find(({ name }) => name === "play_lab")?._meta).toEqual({
    ui: { visibility: ["app"] },
  });
});

test("shows the lab of the agent, paused", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  await chat.ask("run_lab", { lab, seconds: 2, quantities: ["r1.current"] });
  const { view } = await chat.draw(lab);
  await expect(button(view, "Run")).toBeVisible();
  await expect(view.getByRole("timer")).toHaveText("00:02.00");
  await expect(view.locator("canvas")).toBeVisible();
  // It stays paused, so the clock does not run away from the agent.
  await view.locator("body").evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
  await expect(view.getByRole("timer")).toHaveText("00:02.00");
});

test("the agent and the view share one clock", async ({ chat }) => {
  const lab = await chat.build(CHARGING);
  const { view, told } = await chat.draw(lab);
  await button(view, "Run").click();
  await expect.poll(() => clockIn(view)).toBeGreaterThan(0.7);
  await button(view, "Pause").click();
  await expect(button(view, "Run")).toBeVisible();
  // The agent is told as soon as the clock stands still.
  await expect.poll(() => told.filter(({ kind }) => kind === "context")).toHaveLength(1);
  const shown = await clockIn(view);
  const { time, quantities } = await chat.ask("measure", { lab, quantities: ["c1.voltage"] });
  // Pieces are calculated ahead, but the clock stands where the user has stopped it.
  expect(Math.floor(time * 100 + 1e-4) / 100).toBeCloseTo(shown, 9);
  expect(quantities["c1.voltage"].value).toBeCloseTo(10 * (1 - Math.exp(-time / 10)), 3);

  await button(view, "Reset").click();
  await expect(view.getByRole("timer")).toHaveText("00:00.00");
  await expect
    .poll(async () => (await chat.ask("measure", { lab, quantities: ["c1.voltage"] })).time)
    .toBe(0);
});

test("switches act while the lab runs, and the agent learns about it", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  const { view, told } = await chat.draw(lab);
  await button(view, "Run").click();
  await expect.poll(() => clockIn(view)).toBeGreaterThan(0.2);
  await button(view, "Switch. Closed: no").click();
  await expect(button(view, "Switch. Closed: yes")).toBeVisible();
  await button(view, "Pause").click();
  await expect
    .poll(() => told.findLast(({ kind }) => kind === "context")?.data)
    .toMatch(new RegExp(`^The user has used the live view of ${lab}.*sw\\.closed = true`));
  const { quantities } = await chat.ask("measure", { lab, quantities: ["r1.current"] });
  expect(quantities["r1.current"].value).toBeCloseTo(0.06, 4);
});

test("a push button acts as long as it is held", async ({ chat, page }) => {
  const pushed = SWITCHED.map((one) => (one.id === "sw" ? add("sw", "pushToMake") : one));
  const lab = await chat.build(pushed);
  const { view } = await chat.draw(lab);
  const current = async () =>
    (await chat.ask("measure", { lab, quantities: ["r1.current"] })).quantities["r1.current"].value;
  const push = button(view, /^Push/);
  await push.hover();
  await page.mouse.down();
  await expect.poll(current).toBeCloseTo(0.06, 4);
  // Letting go counts, wherever the pointer is.
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect.poll(current).toBe(0);

  await push.focus();
  await page.keyboard.down("Space");
  await expect.poll(current).toBeCloseTo(0.06, 4);
  await page.keyboard.up("Space");
  await expect.poll(current).toBe(0);
});

test("sliders work with the mouse and the keyboard", async ({ chat }) => {
  const lab = await chat.build([
    add("b1", "battery", { voltage: 6, internalResistance: 0 }),
    add("p1", "potentiometer", { resistance: 1000, position: 0.5 }),
    ...wires("b1.plus - p1.a", "p1.b - b1.minus"),
  ]);
  const { view } = await chat.draw(lab);
  const position = async () => {
    const { json } = await chat.ask("export_lab", { lab });
    const { scenes } = typeof json === "string" ? JSON.parse(json) : json;
    return scenes[0].parts.find(({ id }: { id: string }) => id === "p1").props.position;
  };
  const slider = view.getByRole("slider");
  await expect(slider).toHaveValue("50");
  await slider.press("ArrowRight");
  await expect.poll(position).toBeCloseTo(0.51, 6);
  const box = await slider.boundingBox();
  if (!box) throw new Error("There is no slider.");
  await slider.click({ position: { x: box.width * 0.9, y: box.height / 2 } });
  await expect.poll(position).toBeGreaterThan(0.85);
});

test("nothing can be built or removed in the view", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  const { view } = await chat.draw(lab);
  await expect(button(view, "Run")).toBeVisible();
  expect(await view.getByRole("button").count()).toBe(4);
  for (const command of ["addPart", "removePart", "connect"]) {
    const reply = await chat.call("play_lab", { lab, commands: [{ command, part: "r1" }] });
    expect(reply.isError).toBe(true);
  }
});

test("follows when the agent changes the lab", async ({ chat, page }) => {
  const lab = await chat.build(SWITCHED);
  const { view } = await chat.draw(lab);
  await expect(button(view, "Switch. Closed: no")).toBeVisible();
  await chat.ask("edit_lab", {
    lab,
    commands: [
      { command: "setProp", part: "sw", name: "closed", value: true },
      add("l1", "lamp", { ratedVoltage: 6 }),
    ],
  });
  await page.mouse.move(5, 5);
  await button(view, /^Switch/).hover();
  await expect(button(view, "Switch. Closed: yes")).toBeVisible();
  await expect(view.locator("#parts")).toContainText("Filament lamp 1");
});

test("has the colours and the language of the chat app", async ({ chat, page }) => {
  const lab = await chat.build(SWITCHED);
  const { view } = await chat.draw(lab, { context: { theme: "dark", locale: "vi-VN" } });
  await expect(button(view, "Chạy")).toBeVisible();
  expect(await darkness(page)).toBe("dark");
  await page.evaluate(() => window.bridge.setHostContext({ theme: "light", locale: "en-GB" }));
  await expect(button(view, "Run")).toBeVisible();
  expect(await darkness(page)).toBe("light");
});

test("the language that the agent has chosen counts more", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  const { view } = await chat.draw(lab, { input: { language: "vi" } });
  await expect(button(view, "Chạy")).toBeVisible();
});

test("opens the lab in the app", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  const { view, told } = await chat.draw(lab);
  await button(view, "Open in the app").click();
  const { link } = await chat.ask("export_lab", { lab });
  await expect.poll(() => told.find(({ kind }) => kind === "link")?.data).toBe(link);
  expect(link).toMatch(/^https:\/\/lab\.example\/#lab=/);
});

test("does not offer to open the app if the chat app cannot", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  const { view } = await chat.draw(lab, { capabilities: { serverTools: {} } });
  await expect(button(view, "Run")).toBeVisible();
  await expect(button(view, "Open in the app")).toBeHidden();
});

test.describe("without an address of the app", () => {
  test.use({ options: [] });
  test("does not offer to open it", async ({ chat }) => {
    const lab = await chat.build(SWITCHED);
    const { view } = await chat.draw(lab);
    await expect(button(view, "Run")).toBeVisible();
    await expect(button(view, "Open in the app")).toBeHidden();
  });
});

test("shows the last picture if the lab is not there any more", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  // For example an old chat, after the program has started again.
  const { view } = await chat.draw(lab, { gone: true });
  await expect(view.getByRole("img")).toBeVisible();
  await expect(view.getByText("The live lab is no longer available.")).toBeVisible();
  await expect(button(view, "Run")).toBeHidden();
});

test("shows the picture if the chat app does not let it calculate", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  const { view } = await chat.draw(lab, { capabilities: {} });
  await expect(view.getByRole("img")).toBeVisible();
  expect(chat.calls).toHaveLength(0);
});

test("stops when nobody can see it", async ({ chat, page }) => {
  const lab = await chat.build(CHARGING);
  const { view } = await chat.draw(lab);
  await button(view, "Run").click();
  await expect.poll(() => clockIn(view)).toBeGreaterThan(0.1);
  await page.evaluate(() => {
    document.body.style.paddingBottom = "3000px";
    scrollTo(0, 2500);
  });
  // Browsers draw nothing that cannot be seen, so only the clock can tell.
  const time = async () => (await chat.ask("measure", { lab, quantities: ["c1.voltage"] })).time;
  await expect
    .poll(async () => {
      const before = await time();
      await page.waitForTimeout(300);
      return (await time()) - before;
    })
    .toBe(0);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(button(view, "Run")).toBeVisible();
  expect(await clockIn(view)).toBeCloseTo(Math.floor((await time()) * 100 + 1e-4) / 100, 9);
});

test("the clock stands where the view was removed", async ({ chat, page }) => {
  const lab = await chat.build(CHARGING);
  const { view } = await chat.draw(lab);
  await button(view, "Run").click();
  await expect.poll(() => clockIn(view)).toBeGreaterThan(0.2);
  await page.evaluate(() => window.bridge.teardownResource({}));
  const shown = await clockIn(view);
  const { time } = await chat.ask("measure", { lab, quantities: ["c1.voltage"] });
  expect(Math.floor(time * 100 + 1e-4) / 100).toBeCloseTo(shown, 9);
});

test("says in words what is wrong", async ({ chat }) => {
  const lab = await chat.build([
    add("b1", "battery", { voltage: 6 }),
    add("sw", "switch"),
    ...wires("b1.plus - sw.a", "sw.b - b1.minus"),
  ]);
  const { view } = await chat.draw(lab);
  await button(view, /^Switch/).click();
  await expect(view.getByText(/Battery 1 is short-circuited/)).toBeVisible();
});

test("a circuit that cannot be calculated says why", async ({ chat }) => {
  const lab = await chat.build([
    add("b1", "battery", { voltage: 6, internalResistance: 0 }),
    add("b2", "battery", { voltage: 9, internalResistance: 0 }),
    ...wires("b1.plus - b2.plus", "b1.minus - b2.minus"),
  ]);
  const { view } = await chat.draw(lab);
  await expect(view.getByText(/The circuit contradicts itself at “Battery \d”/)).toBeVisible();
  await expect(button(view, "Run")).toBeDisabled();
});

test("tells the chat app how high it is, and never needs to scroll", async ({ chat, page }) => {
  const lab = await chat.build(SWITCHED);
  const { view, told } = await chat.draw(lab);
  await expect(button(view, "Run")).toBeVisible();
  await expect
    .poll(() =>
      view.locator("html").evaluate((html) => [html.scrollHeight - innerHeight, innerHeight > 200]),
    )
    .toEqual([0, true]);
  const heights = told.filter(({ kind }) => kind === "size").length;
  // A chat app that answers with a new size must not start an endless game.
  await page.waitForTimeout(300);
  expect(told.filter(({ kind }) => kind === "size").length).toBe(heights);
});

test("fills a fixed height", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  const context = { theme: "light", containerDimensions: { height: 150, width: 640 } } as const;
  const { view } = await chat.draw(lab, { context });
  await expect(button(view, "Run")).toBeVisible();
  await expect
    .poll(() => view.locator("html").evaluate((html) => html.scrollHeight - innerHeight))
    .toBe(20);
});

test("has no barriers that a program can find", async ({ chat, page }) => {
  const lab = await chat.build(SWITCHED);
  for (const theme of ["light", "dark"] as const) {
    if (theme === "light") await chat.draw(lab);
    else await page.evaluate(() => window.bridge.setHostContext({ theme: "dark" }));
    await expect(button(page.frameLocator("iframe"), "Run")).toBeVisible();
    const { violations } = await new AxeBuilder({ page })
      .include("iframe")
      // The view is a piece of a conversation, which has its own headings.
      .disableRules("page-has-heading-one")
      .analyze();
    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
  }
});
