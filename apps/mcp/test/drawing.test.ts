import { engineLoader } from "@lab/engine-client/node";
import { createTools, type Reply } from "@lab/mcp-server";
import { standardParts } from "@lab/model";
import { describe, expect, test } from "vitest";
import { createDrawing } from "../src/drawing.ts";
import { Painter } from "../src/painter.ts";

const painter = Painter.load(
  new URL("../dist/picture.wasm", import.meta.url),
  new URL("../fonts/", import.meta.url),
);
const tools = createTools({
  engines: engineLoader(),
  parts: standardParts,
  drawing: createDrawing(standardParts, () => painter),
});

type Input = Record<string, unknown>;

async function call(name: string, input: Input = {}): Promise<Reply> {
  const reply = await tools.call(name, input);
  expect(reply.isError, reply.text).toBe(false);
  return reply;
}

const add = (id: string, type: string, props: Input = {}) => ({
  command: "addPart",
  id,
  type: `circuit.${type}`,
  props,
});
const wire = (from: string, to: string) => ({ command: "connect", from, to });

async function lab(...commands: Input[]): Promise<string> {
  const id = String((await call("create_lab")).data?.lab);
  await call("edit_lab", { lab: id, commands });
  return id;
}
async function svgOf(id: string, input: Input = {}): Promise<string> {
  const { data } = await call("draw_lab", { lab: id, format: "svg", ...input });
  return String(data?.svg);
}
const sizeOf = (png: Uint8Array | undefined) => {
  if (!png) throw new Error("There is no picture.");
  expect(Buffer.from(png.subarray(0, 4)).toString("latin1")).toBe("\x89PNG");
  const about = new DataView(png.buffer, png.byteOffset);
  return [about.getUint32(16), about.getUint32(20)] as const;
};

const LAMP = [
  add("b1", "battery", { voltage: 6 }),
  add("l1", "lamp"),
  wire("b1.plus", "l1.a"),
  wire("l1.b", "b1.minus"),
];

describe("draw_lab with the drawing of the app", () => {
  test("gives a picture that is large enough to read, and not larger than allowed", async () => {
    const small = sizeOf((await call("draw_lab", { lab: await lab(...LAMP) })).picture);
    expect(Math.min(...small)).toBeGreaterThan(200);

    const many = Array.from({ length: 60 }, (_, i) => add(`r${i}`, "resistor"));
    const chain = many.slice(1).map((_, i) => wire(`r${i}.b`, `r${i + 1}.a`));
    const large = sizeOf((await call("draw_lab", { lab: await lab(...many, ...chain) })).picture);
    expect(Math.max(...large)).toBeLessThanOrEqual(1600);
    expect(Math.max(...large)).toBeGreaterThan(1000);
  });

  test("draws an empty lab", async () => {
    const id = String((await call("create_lab")).data?.lab);
    const [width, height] = sizeOf((await call("draw_lab", { lab: id })).picture);
    expect(width * height).toBeGreaterThan(0);
  });

  test("an SVG stands alone", async () => {
    const svg = await svgOf(await lab(...LAMP));
    expect(svg).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).not.toMatch(/var\(--|href="(?!data:|#)|<script|NaN|undefined/);
    // Paper, lines and letters.
    expect(new Set(svg.match(/#[0-9a-f]{6}/gi)).size).toBeGreaterThan(2);
  });

  test("shows values in the words of each language", async () => {
    const id = await lab(...LAMP, add("a1", "ammeter"));
    await call("edit_lab", {
      lab: id,
      commands: [
        { command: "disconnect", from: "l1.b", to: "b1.minus" },
        wire("l1.b", "a1.a"),
        wire("a1.b", "b1.minus"),
        { command: "setProp", part: "b1", name: "voltage", value: 1.5 },
      ],
    });
    expect(await svgOf(id)).toMatch(/1\.5\sV/);
    expect(await svgOf(id, { language: "vi" })).toMatch(/1,5\sV/);
  });

  test("shows arrows only where a current flows", async () => {
    const closed = await svgOf(await lab(...LAMP));
    const open = await svgOf(await lab(...LAMP.slice(0, 3)));
    // An arrow is a triangle on a wire. Without a current, nothing else is different.
    const shapes = (svg: string) => svg.match(/<(path|polygon|g|use)\b/g)?.length ?? 0;
    expect(shapes(closed)).toBeGreaterThan(shapes(open));
  });

  test("draws every type of part", async () => {
    for (const { type, subject } of standardParts.all) {
      if (subject !== "circuit" && subject !== "common") continue;
      const id = await lab({ command: "addPart", id: "p1", type });
      const svg = await svgOf(id);
      expect(svg, type).not.toMatch(/NaN|undefined/);
      expect(svg.length, type).toBeGreaterThan(200);
    }
  });

  test("two calls give the same picture", async () => {
    const id = await lab(...LAMP);
    const [first, second] = [
      await call("draw_lab", { lab: id }),
      await call("draw_lab", { lab: id }),
    ];
    expect(first.picture).toEqual(second.picture);
  });
});
