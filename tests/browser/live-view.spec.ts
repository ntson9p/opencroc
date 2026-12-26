import AxeBuilder from "@axe-core/playwright";
import type { FrameLocator, Page } from "@playwright/test";
import { add, type ChatApp, expect, test, wires } from "./chat.ts";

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

/** All texts on the canvas. New colours have it drawn anew, without anything prepared. */
async function writtenIn(page: Page, theme: "light" | "dark"): Promise<string[]> {
  const canvas = page.frameLocator("iframe").locator("canvas");
  await canvas.evaluate(() => window.written.clear());
  await page.evaluate((theme) => window.bridge.setHostContext({ theme }), theme);
  await expect.poll(() => canvas.evaluate(() => window.written.size)).toBeGreaterThan(0);
  return canvas.evaluate(() => [...window.written].sort());
}
/** The texts in the picture that agents get. */
async function writtenFor(chat: ChatApp, lab: string): Promise<string[]> {
  const { svg } = await chat.ask("draw_lab", { lab, format: "svg" });
  const texts = [...String(svg).matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(([, text = ""]) =>
    text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))),
  );
  return [...new Set(texts)].sort();
}

/**
 * Follows the dots on the wire that leaves a switch at its right side, for some pictures.
 * Gives how far they have moved to the right, and how much there is to see of them.
 */
const dotsBeside = (view: FrameLocator, part: string) =>
  view.locator(`[data-part="${part}"]`).evaluate(async (element) => {
    const canvas = document.querySelector("canvas") as HTMLCanvasElement;
    const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
    const [box, bench] = [element.getBoundingClientRect(), canvas.getBoundingClientRect()];
    const scale = canvas.width / bench.width;
    const place = [box.right - bench.left + 4, (box.top + box.bottom) / 2 - bench.top] as const;
    const [x, y] = place.map((one) => Math.round(one * scale)) as [number, number];
    const width = Math.round(1.2 * box.width * scale);
    const line = () => {
      const { data } = pen.getImageData(x, y, width, 1);
      return Array.from({ length: width }, (_, i) => (data[4 * i] ?? 0) + (data[4 * i + 2] ?? 0));
    };
    const reach = Math.ceil(width / 12);
    /** How different two lines are if one is moved. */
    const difference = (one: number[], other: number[], by: number) => {
      let sum = 0;
      for (let i = reach; i < width - reach; i += 1) {
        sum += Math.abs((one[i] ?? 0) - (other[i + by] ?? 0));
      }
      return sum;
    };
    let moved = 0;
    let before = line();
    for (let i = 0; i < 40; i += 1) {
      await new Promise(requestAnimationFrame);
      const now = line();
      let best = 0;
      for (let by = -reach; by <= reach; by += 1) {
        if (difference(before, now, by) < difference(before, now, best)) best = by;
      }
      moved += best;
      before = now;
    }
    return { moved: moved / scale, seen: Math.max(...before) - Math.min(...before) };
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

test("the picture shows the same texts and values as that of the agent", async ({ chat, page }) => {
  const lab = await chat.build([
    ...SWITCHED.map((one) => (one.id === "sw" ? add("sw", "switch", { closed: true }) : one)),
    add("a1", "ammeter"),
    add("v1", "voltmeter"),
    ...wires("v1.a - r1.a", "v1.b - r1.b"),
    add("s1", "acSupply", { rmsVoltage: 12 }),
    add("v2", "voltmeter"),
    ...wires("s1.plus - v2.a", "v2.b - s1.minus"),
  ]);
  const { view } = await chat.draw(lab);
  await expect(button(view, "Run")).toBeVisible();
  const texts = await writtenIn(page, "dark");
  expect(texts).toEqual(await writtenFor(chat, lab));
  // The voltmeters: 6 V, and an effective value of 12 V.
  expect(texts.join("|")).toMatch(/\|6\.00\sV\|/);
  expect(texts.join("|")).toMatch(/\|~\s12\.0\sV/);

  await button(view, "Run").click();
  await expect.poll(() => clockIn(view)).toBeGreaterThan(0.5);
  await button(view, "Pause").click();
  await expect(button(view, "Run")).toBeVisible();
  expect(await writtenIn(page, "light")).toEqual(await writtenFor(chat, lab));
});

test("dots move with the current, and stay where they are in a pause", async ({ chat }) => {
  // Two circuits: one current flows to the right, the other one to the left.
  const loop = (n: number, at: number, plus: string, minus: string) => [
    { ...add(`b${n}`, "battery", { voltage: 6 }), at: [0, at] },
    { ...add(`sw${n}`, "switch", { closed: true }), at: [-40, at - 40] },
    { ...add(`r${n}`, "resistor", { resistance: 100 }), at: [40, at - 40] },
    ...wires(`b${n}.${plus} - sw${n}.a`, `sw${n}.b - r${n}.a`, `r${n}.b - b${n}.${minus}`),
  ];
  const lab = await chat.build([...loop(1, 0, "plus", "minus"), ...loop(2, 100, "minus", "plus")]);
  const { view } = await chat.draw(lab);
  await button(view, "Run").click();
  await expect(view.getByText(/^1 dot = \d+\s.?C$/)).toBeVisible();
  // At the beginning, the charge of a dot may still change.
  await expect.poll(() => clockIn(view)).toBeGreaterThan(1);
  const [first, second] = [await dotsBeside(view, "sw1"), await dotsBeside(view, "sw2")];
  expect(first.moved).toBeGreaterThan(5);
  expect(second.moved).toBeLessThan(-5);

  for (let i = 0; i < 6; i += 1) {
    await button(view, "Pause").click();
    await expect(button(view, "Run")).toBeVisible();
    const { moved, seen } = await dotsBeside(view, "sw1");
    expect(moved).toBe(0);
    expect(seen).toBeGreaterThan(50);
    await button(view, "Run").click();
    await expect(button(view, "Pause")).toBeVisible();
  }
});

test("alternating current has dots as well", async ({ chat }) => {
  const lab = await chat.build([
    add("s1", "acSupply", { rmsVoltage: 6 }),
    add("r1", "resistor", { resistance: 100 }),
    ...wires("s1.plus - r1.a", "r1.b - s1.minus"),
  ]);
  const { view } = await chat.draw(lab);
  await button(view, "Run").click();
  await expect(view.getByText(/^1 dot = /)).toBeVisible();
});

test("says what makes the numbers different from reality", async ({ chat }) => {
  const lab = await chat.build([
    ...SWITCHED,
    { command: "setScene", settings: { systematicError: 0.05, protectParts: true } },
  ]);
  const { view } = await chat.draw(lab);
  await expect(view.getByText(/^Measurement errors are on/)).toBeVisible();
  await expect(view.locator("#messages > li")).toHaveCount(2);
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

test("the agent is only told what is still so", async ({ chat }) => {
  const lab = await chat.build(SWITCHED);
  const { view, told } = await chat.draw(lab);
  const last = () => String(told.findLast(({ kind }) => kind === "context")?.data);
  await button(view, /^Switch/).click();
  await expect.poll(last).toMatch(/sw\.closed = true/);
  // The agent opens it again, and then the user starts the clock.
  const commands = [{ command: "setProp", part: "sw", name: "closed", value: false }];
  await chat.ask("edit_lab", { lab, commands });
  await button(view, "Run").click();
  await expect.poll(() => clockIn(view)).toBeGreaterThan(0.3);
  await button(view, "Pause").click();
  await expect.poll(last).toMatch(/The clock stands at 0\.[3-9]/);
  expect(last()).not.toContain("sw.closed");
  // Not where it stood before.
  await button(view, "Reset").click();
  await expect.poll(last).toMatch(/The clock stands at 0 s/);
});

test("the keyboard stays in the view if the agent removes a part", async ({ chat, page }) => {
  const lab = await chat.build(SWITCHED);
  const { view } = await chat.draw(lab);
  await button(view, /^Switch/).focus();
  await chat.ask("edit_lab", { lab, commands: [{ command: "removePart", part: "sw" }] });
  await page.mouse.move(5, 5);
  await view.locator("canvas").hover();
  await expect(button(view, /^Switch/)).toHaveCount(0);
  await expect(button(view, "Run")).toBeFocused();
});

test("people who only hear it get new values while the lab runs", async ({ chat }) => {
  const lab = await chat.build(CHARGING);
  const { view } = await chat.draw(lab);
  await button(view, "Run").click();
  const capacitor = view.locator("#parts > li").filter({ hasText: /^Capacitor/ });
  const before = await capacitor.textContent();
  await expect.poll(() => capacitor.textContent()).not.toBe(before);
  await expect(button(view, "Pause")).toBeVisible();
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

for (const instead of ["error", "cancelled"] as const) {
  test(`shows nothing if there was no picture (${instead})`, async ({ chat, page }) => {
    const lab = await chat.build(SWITCHED);
    const { view } = await chat.draw(lab, { instead });
    await page.evaluate(() => window.bridge.setHostContext({ theme: "dark" }));
    await view.locator("html").dispatchEvent("pointerenter");
    await expect(view.locator("html")).toHaveText("", { useInnerText: true });
    await expect(view.locator("canvas")).toBeHidden();
    await expect(button(view, "Run")).toBeHidden();
    expect(chat.calls).toHaveLength(0);
  });
}

test("a chat app that was disconnected for a while is no problem", async ({ chat, page }) => {
  const lab = await chat.build(SWITCHED);
  const { view, told } = await chat.draw(lab);
  await expect(button(view, "Run")).toBeVisible();
  chat.isBroken = true;
  await button(view, "Open in the app").click();
  const silent = view.getByText("The lab does not answer.");
  await expect(silent).toBeVisible();
  await button(view, "Run").click();
  await expect(button(view, "Run")).toBeVisible();
  chat.isBroken = false;
  await page.mouse.move(5, 5);
  await view.locator("canvas").hover();
  await expect(silent).toBeHidden();
  await button(view, "Run").click();
  await expect.poll(() => clockIn(view)).toBeGreaterThan(0.2);
  await button(view, "Open in the app").click();
  await expect.poll(() => told.some(({ kind }) => kind === "link")).toBe(true);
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
  // Nothing is stretched, although there was a scroll bar for a moment.
  const stretched = await view.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio, 2);
    return [width - innerWidth, canvas.width - width * ratio, canvas.height - height * ratio];
  });
  for (const one of stretched) expect(Math.abs(one)).toBeLessThanOrEqual(1);
  const heights = told.filter(({ kind }) => kind === "size").length;
  // A chat app that answers with a new size must not start an endless game.
  await page.waitForTimeout(300);
  expect(told.filter(({ kind }) => kind === "size").length).toBe(heights);
});

test("no text covers the picture on a narrow screen", async ({ chat, page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  const lab = await chat.build([
    add("s1", "acSupply", { rmsVoltage: 12 }),
    add("a1", "ammeter"),
    add("r1", "resistor", { resistance: 100 }),
    ...wires("s1.plus - a1.a", "a1.b - r1.a", "r1.b - s1.minus"),
  ]);
  const { view } = await chat.draw(lab, { context: { theme: "light", locale: "vi-VN" } });
  await button(view, "Chạy").click();
  const dot = view.getByText(/^1 chấm = /);
  await expect(dot).toBeVisible();
  const [canvas, text] = [await view.locator("canvas").boundingBox(), await dot.boundingBox()];
  expect(text?.y).toBeGreaterThanOrEqual((canvas?.y ?? 0) + (canvas?.height ?? 0));
  const wide = await view.locator("html").evaluate((html) => html.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});

test("in a fixed height, messages that come later are not hidden", async ({ chat }) => {
  const lab = await chat.build([
    add("b1", "battery", { voltage: 6 }),
    add("sw", "switch"),
    ...wires("b1.plus - sw.a", "sw.b - b1.minus"),
  ]);
  const context = { theme: "light", containerDimensions: { height: 400, width: 640 } } as const;
  const { view } = await chat.draw(lab, { context });
  const hidden = () => view.locator("html").evaluate((html) => html.scrollHeight - innerHeight);
  await expect.poll(hidden).toBe(0);
  await button(view, /^Switch/).click();
  await expect(view.getByText(/Battery 1 is short-circuited/)).toBeVisible();
  await expect.poll(hidden).toBe(0);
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
