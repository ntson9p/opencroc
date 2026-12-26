import {
  applyCommands,
  type Command,
  JUNCTION,
  type Point,
  parseLab,
  type Scene,
  standardParts,
} from "@lab/model";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  artFor,
  artNames,
  boundsOf,
  boxOf,
  COLOUR_NAMES,
  currentIn,
  type End,
  fit,
  type Look,
  labelAt,
  type Moment,
  Motion,
  mix,
  type Options,
  OWN_COLOURS,
  paint,
  pan,
  parseArt,
  partAt,
  portAt,
  prepare,
  Router,
  roundUp,
  route,
  SvgPen,
  shares,
  sliderScale,
  type Theme,
  toBench,
  toCanvas,
  type Words,
  wireAt,
  wiringOf,
  zoom,
} from "../src/index.ts";
import { paintAbove, paintBelow, splitOf } from "../src/painter.ts";

const theme = Object.fromEntries(
  COLOUR_NAMES.map((name, index) => [name, `#0000${index.toString(16).padStart(2, "0")}`]),
) as Theme;
const words: Words = {
  title: (part) => part.text?.en ?? part.id,
  text: (part) => part.text?.en ?? "",
  setting: (part, name) => `${name} ${part.props[name] ?? "usual"}`,
  reading: (value, unit) => `${Math.round(value * 1000) / 1000} ${unit}`,
  quantity: (name) => name,
  time: (seconds) => `${seconds} s`,
  width: (text, size) => text.length * size * 0.5,
};
const options = (more: Partial<Options> = {}): Options => ({
  style: "iec",
  words,
  router: new Router(),
  ...more,
});
const wrap = (inner: string) => `<svg viewBox="-1 -1 2 2">${inner}</svg>`;

/** A scene from commands, as an app would make it. */
function sceneOf(...commands: Record<string, unknown>[]): Scene {
  const isBench = commands.some(({ type }) => String(type).startsWith("bench."));
  const empty = parseLab(
    JSON.stringify({
      format: "lab",
      version: 1,
      title: { en: "Test" },
      level: "starter",
      seed: 1,
      scenes: [
        {
          id: "s1",
          subject: isBench ? "bench" : "circuit",
          settings: {},
          parts: [],
          connections: [],
          displays: [],
        },
      ],
    }),
  );
  const list = commands.map((command) => ({ scene: "s1", ...command })) as Command[];
  const [scene] = applyCommands(empty, list, standardParts).lab.scenes;
  if (!scene) throw new Error("no scene");
  return scene;
}
const add = (id: string, type: string, at: Point, props = {}, more = {}) => ({
  command: "addPart",
  id,
  type: type.includes(".") ? type : `circuit.${type}`,
  at,
  props,
  ...more,
});
const join = (from: string, to: string) => ({ command: "connect", from, to });

/** Every letter is 0.6 times as wide as high. */
const letterWidth = (text: string, size: number) => 0.6 * size * text.length;

/** Draws a scene as SVG with values given by name. */
function draw(
  scene: Scene,
  values: Record<string, number> = {},
  look: Partial<Look> = {},
  more: Partial<Options> = {},
  effective: readonly string[] = [],
) {
  const drawing = prepare(scene, standardParts, options(more));
  const numbers = Float64Array.from(drawing.quantities, (name) => values[name] ?? 0);
  const alternating = drawing.quantities.map((name) => effective.includes(name));
  const moment: Moment = { values: numbers, readings: numbers, alternating, time: 1.5 };
  const pen = new SvgPen(letterWidth);
  const all: Look = {
    theme,
    words,
    motion: new Motion(),
    current: "none",
    still: false,
    voltages: false,
    selection: new Set(),
    focus: undefined,
    editable: false,
    pixel: 0.4,
    image: () => undefined,
    trace: () => ({ lines: [], captions: [] }),
    marks: {},
    ...look,
  };
  paint(pen, drawing, moment, all);
  const svg = pen.finish({ left: 0, top: 0, right: 10, bottom: 10 }, "#ffffff", "A <test>");
  return { drawing, svg, moment, look: all };
}
const has = (svg: string, colour: keyof Theme) => svg.includes(`"${theme[colour]}"`);

describe("artwork", () => {
  const definitions = standardParts.all.filter(
    ({ type, subject }) => type !== JUNCTION && subject !== "common",
  );

  test("CIR-01 every part has a symbol, and only real values change it", () => {
    for (const { type, group, quantities, props, size } of definitions) {
      for (const style of ["picture", "iec", "school", "ansi"] as const) {
        const art = artFor(type, group, style);
        expect(art, type).toBeDefined();
        expect(art?.size, `${type}: the drawing must fill the part`).toEqual(size);
        for (const { effects, texts } of art?.layers ?? []) {
          for (const { name, ...effect } of effects) {
            const known = [...Object.keys(quantities), ...Object.keys(props)];
            expect([...known, "wiredLogicSupply", "bands"], type).toContain(name);
            const prop = props[name];
            if (effect.kind !== "if" || effect.choice === undefined) continue;
            expect(prop?.kind === "choice" && Object.keys(prop.choices), type).toContain(
              effect.choice,
            );
          }
          for (const { value } of texts) {
            if (value) expect(Object.keys(quantities), type).toContain(value);
          }
        }
        for (const name of art?.screen?.quantities ?? []) {
          expect(Object.keys(quantities), type).toContain(name);
        }
      }
    }
    // No drawing is forgotten.
    const types = new Set(definitions.map(({ type }) => type));
    for (const name of artNames) expect(types).toContain(name.replace(/\.(ansi|picture)$/, ""));
  });

  test("CIR-01 wires meet the drawings where the connection points are", () => {
    // Every connection point lies on an outline: at least one path starts or ends there.
    for (const { type, group, ports, props } of definitions) {
      for (const style of ["picture", "iec", "ansi"] as const) {
        const art = artFor(type, group, style);
        const outlines = (art?.layers ?? []).flatMap(({ shapes }) => shapes.map(({ d }) => d));
        const ends = new Set(outlines.flatMap(cornersOf).map(String));
        for (const [name, at] of Object.entries(ports)) {
          expect(ends.has(String(at)), `${type} ${style} ${name}`).toBe(true);
        }
        expect(props).toBeDefined();
      }
    }
  });

  test("beginners see pictures, others symbols of their own country", () => {
    const art = (type: string, style: "picture" | "iec" | "school" | "ansi") =>
      artFor(`circuit.${type}`, standardParts.find(`circuit.${type}`)?.group, style);
    expect(art("resistor", "picture")).not.toBe(art("resistor", "iec"));
    expect(art("resistor", "ansi")).not.toBe(art("resistor", "iec"));
    // School books combine rectangular resistors with shaped gates.
    expect(art("resistor", "school")).toBe(art("resistor", "iec"));
    expect(art("and", "school")).toBe(art("and", "ansi"));
    expect(art("and", "school")).not.toBe(art("and", "iec"));
    expect(art("and", "picture")).toBe(art("and", "ansi"));
    expect(art("dFlipFlop", "picture")).toBe(art("dFlipFlop", "iec"));
  });

  test("anything outside the supported part of SVG is refused", () => {
    const line = '<path d="M0 0H1" stroke="var(--ink, #000000)" stroke-width="1"/>';
    const text = '<text x="0" y="0" font-size="1" fill="var(--ink, #000000)">≥1 &amp; on</text>';
    expect(parseArt(wrap(line + text))).toMatchObject({
      size: [2, 2],
      layers: [{ effects: [], texts: [{ text: "≥1 & on" }] }],
    });
    const group = (attributes: string) => wrap(`<g ${attributes}>${line}</g>`);
    expect(parseArt(group('data-if="!position=a"')).layers[0]?.effects).toEqual([
      { kind: "if", name: "position", choice: "a", not: true },
    ]);
    const inside = wrap(`<g data-if="lit"><g data-spin="speed">${line}</g>${line}</g>${line}`);
    expect(parseArt(inside).layers.map(({ effects }) => effects.length)).toEqual([2, 1, 0]);
    for (const bad of [
      "",
      line,
      wrap(""),
      wrap(line).slice(0, -3),
      wrap(`${line}</g>`),
      wrap(line.replace("path", "script")),
      wrap(line.replace("d=", "onclick=")),
      wrap(line.replace("var(--ink, #000000)", "red")),
      wrap(line.replace("var(--ink, #000000)", "none")),
      wrap(line.replace('"1"', '"1px"')),
      wrap(`<g>${line}</g>`),
      group('data-if="lit" data-spin="speed"'),
      group('data-if="lit" data-scale="2"'),
      group('data-if="not a name"'),
      group('data-shift-x="speed"'),
      group('data-turn="speed" data-scale="1" data-pivot="3"'),
      wrap(`text${line}`),
      wrap(text.replace("≥1 &amp; on", "")),
      wrap(text.replace("&amp;", "&copy;")),
      wrap(line).replace("-1 -1", "0 0"),
      wrap(line) + wrap(line),
    ]) {
      expect(() => parseArt(bad), bad).toThrow(/Artwork/);
    }
  });
});

/** The corners of an outline in SVG's language, as far as our artwork uses it. */
function cornersOf(outline: string): Point[] {
  const corners: Point[] = [];
  let [x, y] = [0, 0];
  for (const [, letter = "", list = ""] of outline.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (list.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const own = letter === letter.toLowerCase();
    const [bx, by] = own ? [x, y] : [0, 0];
    if (/h/i.test(letter)) x = bx + (n.at(-1) ?? 0);
    else if (/v/i.test(letter)) y = by + (n.at(-1) ?? 0);
    else if (!/z/i.test(letter)) [x, y] = [bx + (n.at(-2) ?? 0), by + (n.at(-1) ?? 0)];
    corners.push([Math.round(x * 1e3) / 1e3 + 0, Math.round(y * 1e3) / 1e3 + 0]);
  }
  return corners;
}

describe("the view", () => {
  const size = { width: 800, height: 600 };
  const coordinate = fc.double({ min: -1000, max: 1000, noNaN: true });
  const point = fc.tuple(coordinate, coordinate);
  const view = fc.record({
    x: coordinate,
    y: coordinate,
    scale: fc.double({ min: 0.25, max: 16, noNaN: true }),
  });
  const close = (a: Point, b: Point) => {
    expect(a[0]).toBeCloseTo(b[0], 6);
    expect(a[1]).toBeCloseTo(b[1], 6);
  };

  test("converts to the screen and back", async () => {
    await fc.assert(fc.property(view, point, (v, p) => close(toBench(v, toCanvas(v, p)), p)));
  });

  test("zooming keeps the point under the pointer still", async () => {
    const factor = fc.double({ min: 0.1, max: 10, noNaN: true });
    await fc.assert(
      fc.property(view, point, factor, (v, p, f) =>
        close(toBench(zoom(v, f, p), p), toBench(v, p)),
      ),
    );
  });

  test("panning follows the pointer", async () => {
    await fc.assert(
      fc.property(view, point, (v, [dx, dy]) =>
        close(toBench(pan(v, dx, dy), [dx, dy]), [v.x, v.y]),
      ),
    );
  });

  test("fitting shows everything, and an empty bench is centred", () => {
    const box = { left: -500, top: -100, right: 700, bottom: 300 };
    const fitted = fit(box, size);
    const [left, top] = toCanvas(fitted, [box.left, box.top]);
    const [right, bottom] = toCanvas(fitted, [box.right, box.bottom]);
    expect(Math.min(left, top)).toBeGreaterThan(0);
    expect(right).toBeLessThan(size.width);
    expect(bottom).toBeLessThan(size.height);
    close(toCanvas(fit(undefined, size), [0, 0]), [400, 300]);
  });
});

describe("the scene", () => {
  const bench = (at: Point, more = {}) => add(`p${at[0]}`, "bench.placeholder", at, {}, more);

  test("a click finds the topmost part, also when it is turned", () => {
    const scene = sceneOf(bench([0, 0]), bench([10, 0]), bench([200, 0], { rotation: 45 }));
    const drawing = prepare(scene, standardParts, options());
    expect(partAt(drawing, [5, 0])).toBe("p10");
    expect(partAt(drawing, [-15, 0])).toBe("p0");
    expect(partAt(drawing, [-22, 0])).toBeUndefined();
    expect(partAt(drawing, [-22, 0], 3)).toBe("p0");
    // The corner of a turned square reaches 28 mm sideways, but not diagonally.
    expect(partAt(drawing, [227, 0])).toBe("p200");
    expect(partAt(drawing, [218, 18])).toBeUndefined();
    expect(boundsOf(drawing, new Set(["p0"]))?.left).toBe(-20);
    expect(boundsOf(drawing, new Set(["p200"]))?.right).toBeCloseTo(200 + 20 * Math.SQRT2, 9);
  });

  test("one can reach through a frame, but not through a filled one", () => {
    const frame = { width: 200, height: 200 };
    const parts = [add("l", "lamp", [0, 0]), add("f", "common.rectangle", [0, 0], frame)];
    const open = prepare(sceneOf(...parts), standardParts, options());
    expect(partAt(open, [0, 0])).toBe("l");
    expect(partAt(open, [50, 50])).toBeUndefined();
    expect(partAt(open, [99, 50])).toBe("f");
    const fill = { command: "setProp", part: "f", name: "filled", value: true };
    const filled = prepare(sceneOf(...parts, fill), standardParts, options());
    expect(partAt(filled, [0, 0])).toBe("l");
    expect(partAt(filled, [50, 50])).toBe("f");
  });

  test("connection points of turned and mirrored parts are found", () => {
    const scene = sceneOf(
      add("r1", "resistor", [0, 0], {}, { rotation: 90 }),
      add("q", "npn", [100, 0], {}, { flipped: true }),
    );
    const drawing = prepare(scene, standardParts, options());
    expect(portAt(drawing, [1, 19], 3)).toBe("r1.b");
    expect(portAt(drawing, [1, 19], 1)).toBeUndefined();
    expect(portAt(drawing, [120, 0], 1)).toBe("q.base");
  });

  test("CIR-08 gates show only the connection points in use", () => {
    const gate = add("g", "and", [0, 0]);
    const names = (scene: Scene) =>
      prepare(scene, standardParts, options()).parts[0]?.ports.map(({ name }) => name);
    expect(names(sceneOf(gate))).toEqual(["in1", "in2", "out"]);
    const wired = { command: "setScene", settings: { wiredLogicSupply: true } };
    expect(names(sceneOf(gate, wired))).toContain("vcc");
  });

  test("WB-08 values stand beside the part and can be found there", () => {
    for (const rotation of [0, 90, 180, 270]) {
      const scene = sceneOf(add("r1", "resistor", [0, 0], { resistance: 47 }, { rotation }));
      const drawing = prepare(scene, standardParts, options());
      const label = drawing.parts[0]?.labels.find(({ prop }) => prop === "resistance");
      if (!label) throw new Error("no label");
      expect(label.text).toBe("resistance 47");
      const [x, y] = label.at;
      expect(labelAt(drawing, [x + 1, y])).toMatchObject({
        part: "r1",
        label: { prop: label.prop },
      });
      // Neither on the part nor on its wires.
      expect(partAt(drawing, [x + 1, y])).toBeUndefined();
      expect(Math.abs(rotation % 180 === 0 ? y : x)).toBeGreaterThan(10);
    }
  });

  test("parts from a newer app are still shown", () => {
    const scene = sceneOf(bench([0, 0]));
    const parts = scene.parts.map((part) => ({ ...part, type: "bench.unheardOf" }));
    const { drawing, svg } = draw({ ...scene, parts });
    expect(partAt(drawing, [0, 0])).toBe("p0");
    expect(drawing.quantities).toEqual([]);
    expect(svg).toContain("bench.unheardOf");
  });
});

describe("wires", () => {
  const end = (at: Point, out?: Point) => ({ at, out });
  const length = (points: readonly Point[]) =>
    points
      .slice(1)
      .reduce(
        (sum, [x, y], i) =>
          sum + Math.abs(x - (points[i]?.[0] ?? 0)) + Math.abs(y - (points[i]?.[1] ?? 0)),
        0,
      );

  test("go straight where they can", () => {
    expect(route(end([0, 0], [1, 0]), end([50, 0], [-1, 0]))).toEqual([
      [0, 0],
      [50, 0],
    ]);
    // Around one corner.
    expect(route(end([0, 0], [1, 0]), end([50, 30], [0, -1]))).toEqual([
      [0, 0],
      [50, 0],
      [50, 30],
    ]);
  });

  test("leave a part in the direction of the connection point", () => {
    const points = route(end([0, 0], [-1, 0]), end([50, 0], [-1, 0]));
    expect(points[1]?.[0]).toBeLessThan(0);
    expect(points.at(-2)?.[0]).toBeLessThan(50);
  });

  test("go around parts", () => {
    const box = { left: 30, right: 70, top: -20, bottom: 20 };
    const points = route(end([0, 0], [1, 0]), end([100, 0], [-1, 0]), [box]);
    for (const [i, [x, y]] of points.slice(1).entries()) {
      const [x0, y0] = points[i] ?? [0, 0];
      const passes =
        Math.min(x, x0) < box.right &&
        Math.max(x, x0) > box.left &&
        Math.min(y, y0) < box.bottom &&
        Math.max(y, y0) > box.top;
      expect(passes).toBe(false);
    }
    expect(length(points)).toBeLessThanOrEqual(150);
  });

  test("always are horizontal or vertical and join both ends", async () => {
    const place = fc.tuple(fc.integer({ min: -30, max: 30 }), fc.integer({ min: -30, max: 30 }));
    const out = fc.constantFrom<Point | undefined>([1, 0], [-1, 0], [0, 1], [0, -1], undefined);
    const ending = fc.record({
      at: place.map(([x, y]): Point => [x * 5, y * 5]),
      out,
    });
    const boxes = fc.array(
      place.map(([x, y]) => ({ left: x * 5, right: x * 5 + 40, top: y * 5, bottom: y * 5 + 20 })),
      { maxLength: 6 },
    );
    await fc.assert(
      fc.property(ending, ending, boxes, (from, to, parts) => {
        const points = route(from, to, parts);
        expect(points[0]).toEqual(from.at);
        expect(points.at(-1)).toEqual(to.at);
        for (const [i, [x, y]] of points.slice(1).entries()) {
          const [x0, y0] = points[i] ?? [NaN, NaN];
          expect(x === x0 || y === y0).toBe(true);
        }
      }),
    );
  });

  test("of different nets never lie on top of each other", () => {
    // Two wires with the same shortest way.
    const scene = sceneOf(
      add("a", "switchDpst", [0, 0]),
      add("b", "switchDpst", [120, 0], {}, { flipped: true }),
      join("a.a1", "b.a2"),
      join("a.a2", "b.a1"),
    );
    const { wires } = prepare(scene, standardParts, options());
    const pieces = wires.map(({ points }) => points.slice(1).map((to, i) => [points[i], to]));
    for (const [[x1 = 0, y1 = 0] = [], [x2 = 0, y2 = 0] = []] of pieces[0] ?? []) {
      for (const [[x3 = 0, y3 = 0] = [], [x4 = 0, y4 = 0] = []] of pieces[1] ?? []) {
        const level = y1 === y2 && y3 === y4 && y1 === y3;
        const upright = x1 === x2 && x3 === x4 && x1 === x3;
        const shared = (a: number, b: number, c: number, d: number) =>
          Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d));
        if (level) expect(shared(x1, x2, x3, x4)).toBeLessThanOrEqual(0.5);
        if (upright) expect(shared(y1, y2, y3, y4)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  test("stay where they are while something else is dragged", () => {
    const end = (x: number, y: number, right: 1 | -1): End => ({ at: [x, y], out: [right, 0] });
    const box = (x: number, y: number) => ({
      left: x - 20,
      right: x + 20,
      top: y - 10,
      bottom: y + 10,
    });
    const wire = (y: number, net: number) => ({ from: end(20, y, 1), to: end(180, y, -1), net });
    const [upper, lower] = [wire(0, 1), wire(100, 2)];
    const standing = [box(0, 0), box(200, 0), box(0, 100), box(200, 100)];
    const router = new Router();
    const before = router.all([upper, lower], [...standing, box(100, 300)]);
    expect(before.map(({ length }) => length)).toEqual([2, 2]);

    // Dropped here, it would only be in the way of the upper wire.
    const over = router.follow([upper, lower], [...standing, box(100, 0)]);
    expect(over[0]?.length).toBeGreaterThan(2);
    expect(over[1]).toBe(before[1]);
    // What went around it comes back once it has left.
    expect(router.follow([upper, lower], [...standing, box(100, 200)])).toEqual(before);
    // A wire of the dragged part goes along.
    const away = { ...lower, to: end(180, 140, -1) };
    const [first, second] = router.follow([upper, away], [...standing.slice(0, 3), box(200, 140)]);
    expect(first).toBe(before[0]);
    expect(second?.at(-1)).toEqual([180, 140]);
    // After it was dropped, all wires look for the best way again.
    const dropped = [...standing, box(100, 0)];
    expect(router.all([upper, lower], dropped)).toEqual(new Router().all([upper, lower], dropped));
  });

  test("can be found, and are marked where three meet", () => {
    const scene = sceneOf(
      add("j", "junction", [50, 0]),
      ...[
        ["r1", 0, 0],
        ["r2", 100, 0],
        ["r3", 50, 50],
      ].map(([id, x, y]) => add(String(id), "resistor", [Number(x), Number(y)])),
      join("r1.b", "j.point"),
      join("j.point", "r2.a"),
      join("j.point", "r3.a"),
    );
    const { drawing, svg } = draw(scene);
    expect(wireAt(drawing, [30, 1], 2)).toMatchObject({
      wire: { from: "r1.b" },
      at: [30, 0],
      level: true,
    });
    expect(wireAt(drawing, [30, 8], 2)).toBeUndefined();
    expect(drawing.joints).toContainEqual({ at: [50, 0], wires: 3 });
    // A dot with a radius of 1.7 mm.
    expect(svg).toContain("M48.3 0a1.7");
  });
});

describe("CIR-02 moving dots", () => {
  test("currents add up at every branch", async () => {
    const graph = fc.integer({ min: 2, max: 9 }).chain((ends) =>
      fc.record({
        ends: fc.constant(ends),
        // A tree that joins all ends, and some wires more.
        tree: fc.tuple(...Array.from({ length: ends - 1 }, (_, i) => fc.nat(i))),
        more: fc.array(fc.tuple(fc.nat(ends - 1), fc.nat(ends - 1)), { maxLength: 6 }),
        currents: fc.array(fc.double({ min: -5, max: 5, noNaN: true }), {
          minLength: ends - 1,
          maxLength: ends - 1,
        }),
      }),
    );
    await fc.assert(
      fc.property(graph, ({ ends, tree, more, currents }) => {
        const edges = [
          ...tree.map((to, i): [number, number] => [i + 1, to]),
          ...more.filter(([a, b]) => a !== b),
        ];
        const entering = [...currents, -currents.reduce((sum, one) => sum + one, 0)];
        const rows = shares(ends, edges);
        const flows = rows.map((row) => row.reduce((sum, x, i) => sum + x * (entering[i] ?? 0), 0));
        for (let end = 0; end < ends; end += 1) {
          const leaving = edges.reduce((sum, [from, to], i) => {
            const flow = flows[i] ?? 0;
            return sum + (from === end ? flow : 0) - (to === end ? flow : 0);
          }, 0);
          expect(leaving).toBeCloseTo(entering[end] ?? 0, 9);
        }
      }),
    );
  });

  test("equal wires side by side share the current equally", () => {
    const rows = shares(2, [
      [0, 1],
      [0, 1],
    ]);
    expect(rows.map((row) => row[0])).toEqual([0.5, 0.5]);
  });

  const loop = sceneOf(
    add("b", "battery", [0, 0]),
    add("r1", "resistor", [0, 60]),
    add("r2", "resistor", [0, 100]),
    join("b.plus", "r1.a"),
    join("r1.b", "b.minus"),
    join("r1.a", "r2.a"),
    join("r2.b", "r1.b"),
  );
  /** 0.1 A through r1 and 0.3 A through r2. */
  const values: Record<string, number> = {
    "b.plus:current": -0.4,
    "b.minus:current": 0.4,
    "r1.a:current": 0.1,
    "r1.b:current": -0.1,
    "r2.a:current": 0.3,
    "r2.b:current": -0.3,
  };

  test("carry the same charge in every wire", () => {
    const drawing = prepare(loop, standardParts, options());
    const numbers = Float64Array.from(drawing.quantities, (name) => values[name] ?? 0);
    const flows = drawing.wires.map((wire) => currentIn(wire, numbers));
    expect(flows.map((flow) => Math.round(flow * 1e9) / 1e9)).toEqual([0.4, 0.4, 0.3, 0.3]);

    const motion = new Motion();
    motion.step(drawing, numbers, 0.01, 0.01);
    // 0.4 A must not move faster than 62.5 mm/s: 0.064 C per 10 mm, rounded up to 0.1.
    expect(motion.charge).toBe(0.1);
    const [first, , third] = drawing.wires;
    if (!first || !third) throw new Error("no wires");
    expect(motion.phase(first)).toBeCloseTo((0.4 * 0.01) / 0.1, 12);
    expect(motion.phase(third)).toBeCloseTo((0.3 * 0.01) / 0.1, 12);

    // Ten times as fast, seen by the user: the charge grows. Slower again: it stays.
    motion.step(drawing, numbers, 0.1, 0.01);
    expect(motion.charge).toBe(1);
    motion.step(drawing, numbers, 0.001, 0.01);
    expect(motion.charge).toBe(1);
    // The user has changed the speed, perhaps during a pause. The dots stay visible.
    motion.rescale(1);
    expect(motion.charge).toBe(0.1);
    motion.rescale(0.01);
    expect(motion.charge).toBe(1e-3);
    motion.rescale();
    motion.step(drawing, numbers, 0.01, 0.01);
    expect(motion.charge).toBe(0.1);
  });

  test("are not slowed down for ever by an inrush current", () => {
    const drawing = prepare(loop, standardParts, options());
    const at = (share: number) =>
      Float64Array.from(drawing.quantities, (name) => (values[name] ?? 0) * share);
    const motion = new Motion();
    // The first moment of a cold lamp says nothing yet.
    motion.step(drawing, at(1000), 0, 0);
    expect(motion.charge).toBe(0);
    for (let frame = 0; frame < 60; frame += 1) {
      motion.step(drawing, at(frame < 4 ? 10 : 1), 0.016, 0.016);
      expect(motion.charge).toBe(frame < 31 ? 1 : 0.1);
    }
  });

  test("need no more than what flows into parts, and sums of it", async () => {
    // A chain of corners. At each one, some parts are joined, whose other ends are free.
    const chain = fc.array(fc.nat(3), { minLength: 2, maxLength: 6 });
    await fc.assert(
      fc.property(
        chain,
        fc.array(fc.integer({ min: -9, max: 9 }), { minLength: 18, maxLength: 18 }),
        (counts, random) => {
          const commands: Record<string, unknown>[] = [];
          const flows = new Map<string, number>();
          for (const [k, count] of counts.entries()) {
            commands.push(add(`c${k}`, "circuit.junction", [100 * k, 0]));
            if (k > 0) commands.push(join(`c${k - 1}.point`, `c${k}.point`));
            for (let i = 0; i < count; i += 1) {
              commands.push(add(`r${k}x${i}`, "resistor", [100 * k, 50 + 30 * i]));
              commands.push(join(`c${k}.point`, `r${k}x${i}.a`));
              flows.set(`r${k}x${i}.a:current`, random.pop() ?? 0);
            }
          }
          const [first] = flows.keys();
          if (first === undefined) return;
          const total = [...flows.values()].reduce((sum, one) => sum + one, 0);
          flows.set(first, (flows.get(first) ?? 0) - total);

          const scene = sceneOf(...commands);
          const { wires, quantities, sums } = wiringOf(scene);
          for (const name of quantities) {
            if (name.endsWith(":current")) expect(flows.has(name)).toBe(true);
          }
          const read = (name: string): number =>
            sums.get(name)?.reduce((sum, one) => sum + read(one.quantity) * one.factor, 0) ??
            flows.get(name) ??
            Number.NaN;
          for (const { from, to, flow } of wires) {
            // Everything beyond this wire flows through it.
            const beyond = Number(/^c(\d+)/.exec(to)?.[1] ?? 0);
            const expected = to.startsWith("c")
              ? [...flows].reduce(
                  (sum, [name, one]) =>
                    sum + (Number(/^r(\d+)/.exec(name)?.[1]) >= beyond ? one : 0),
                  0,
                )
              : (flows.get(`${to}:current`) ?? 0);
            expect(flow ? read(flow.quantity) * flow.factor : 0, `${from} ${to}`).toBeCloseTo(
              expected,
              9,
            );
            // The wire of a part has its current, and effective values need no sums there.
            if (!to.startsWith("c") && flows.size > 2) expect(flow?.quantity).toBe(`${to}:current`);
          }
        },
      ),
    );
  });

  test("move again after a short circuit was removed, but keep their charge otherwise", () => {
    const drawing = prepare(loop, standardParts, options());
    const at = (share: number) =>
      Float64Array.from(drawing.quantities, (name) => (values[name] ?? 0) * share);
    const motion = new Motion();
    motion.step(drawing, at(1000), 0.01, 0.01);
    expect(motion.charge).toBe(100);
    // Without an edit it stays, so that currents can be compared.
    motion.step(drawing, at(1), 0.01, 0.01);
    expect(motion.charge).toBe(100);
    motion.edited();
    motion.step(drawing, at(1), 0.01, 0.01);
    expect(motion.charge).toBe(0.1);
    // Half the current is still easy to see.
    motion.edited();
    motion.step(drawing, at(0.5), 0.01, 0.01);
    expect(motion.charge).toBe(0.1);
    // Nothing flows but errors of the calculation. They must not look like a current.
    motion.reset();
    motion.step(drawing, at(1e-9), 0.01, 0.01);
    expect(motion.charge).toBe(0);
  });

  test("move at 25 to 62.5 mm per second in the wire with the largest current", async () => {
    const drawing = prepare(loop, standardParts, options());
    const size = fc.double({ min: -8.9, max: 5, noNaN: true }).map((power) => 10 ** power);
    await fc.assert(
      fc.property(size, fc.constantFrom(0.001, 0.05, 1, 100), (scale, speed) => {
        const numbers = Float64Array.from(
          drawing.quantities,
          (name) => ((values[name] ?? 0) * scale) / 0.4,
        );
        const motion = new Motion();
        motion.step(drawing, numbers, 0.016 * speed, 0.016);
        const pace = ((scale * speed) / motion.charge) * 10;
        expect(pace).toBeGreaterThanOrEqual(24.9);
        expect(pace).toBeLessThanOrEqual(62.6);
      }),
    );
    expect(roundUp(0)).toBe(0);
    expect([0.1, 0.11, 0.2, 0.21, 0.5, 0.51, 1e-3].map(roundUp)).toEqual([
      0.1, 0.2, 0.2, 0.5, 0.5, 1, 1e-3,
    ]);
  });

  test("electrons move the other way, and arrows replace dots for less motion", () => {
    const motion = new Motion();
    const drawing = prepare(loop, standardParts, options());
    const numbers = Float64Array.from(drawing.quantities, (name) => values[name] ?? 0);
    motion.step(drawing, numbers, 0.05, 0.05);
    const look = { motion, current: "conventional" } as const;
    const dots = draw(loop, values, look).svg;
    const electrons = draw(loop, values, { ...look, current: "electrons" }).svg;
    expect(has(dots, "yellow")).toBe(true);
    expect(has(electrons, "blue")).toBe(true);
    expect(electrons).not.toBe(dots);
    const arrows = draw(loop, values, { ...look, still: true }).svg;
    expect(arrows.match(/<path transform[^>]*L-/g)?.length).toBeGreaterThanOrEqual(4);
    // Without current, nothing is drawn.
    expect(
      has(draw(loop, {}, { motion: new Motion(), current: "conventional" }).svg, "yellow"),
    ).toBe(false);
  });

  test("CIR-03 wires show their voltage as a colour and as a number", () => {
    const motion = new Motion();
    const potentials = { "b.plus:potential": 6, "b.minus:potential": 0 };
    const drawing = prepare(loop, standardParts, options());
    const numbers = Float64Array.from(
      drawing.quantities,
      (name) => (potentials as Record<string, number>)[name] ?? 0,
    );
    motion.step(drawing, numbers, 0, 0);
    expect(motion.highest).toBe(6);
    const { svg } = draw(loop, potentials, { motion, voltages: true });
    expect(svg).toContain(">6 V<");
    expect(svg).toContain(">0 V<");
    expect(has(svg, "orange")).toBe(true);
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    // High contrast has only a few colours. The numbers remain.
    expect(mix("CanvasText", "Highlight", 0.5)).toBe("CanvasText");
  });
});

describe("parts at work", () => {
  test("CIR-04 lamps glow, heaters warm, motors turn and buzzers show waves", () => {
    const shows = (type: string, colour: keyof Theme, quantity: string, value: number) => {
      for (const style of ["picture", "iec"] as const) {
        const scene = sceneOf(add("p", type, [0, 0]));
        const on = draw(scene, { [`p.${quantity}`]: value }, {}, { style }).svg;
        const off = draw(scene, { [`p.${quantity}`]: 0 }, {}, { style }).svg;
        expect(has(on, colour), type).toBe(true);
        expect(on.length, `${type} ${style}`).toBeGreaterThan(off.length);
      }
    };
    shows("lamp", "glow", "brightness", 0.5);
    shows("heater", "hot", "temperature", 600);
    shows("buzzer", "accent", "loudness", 1);
    shows("bell", "accent", "loudness", 1);
    shows("led", "red", "brightness", 1);

    const motor = sceneOf(add("m", "motor", [0, 0]));
    const drawing = prepare(motor, standardParts, options());
    const motion = new Motion();
    const at = drawing.quantities.indexOf("m.speed");
    const turn = (speed: number) => {
      const before = motion.angle("m");
      const numbers = new Float64Array(drawing.quantities.length);
      numbers[at] = speed;
      motion.step(drawing, numbers, 0.01, 0.01);
      return motion.angle("m") - before;
    };
    expect(turn(1)).toBeCloseTo(0.01, 4);
    expect(turn(-1)).toBeCloseTo(-0.01, 4);
    // The fastest speed so far turns 1.5 times per second, and others in proportion to it.
    const most = 3 * Math.PI * 0.01;
    expect(turn(600)).toBeCloseTo(most, 12);
    expect(turn(300)).toBeCloseTo(most / 2, 12);
    expect(turn(-300)).toBeCloseTo(-most / 2, 12);
    expect(turn(1200)).toBeCloseTo(most, 12);
    expect(turn(300)).toBeCloseTo(most / 4, 12);
    motion.reset();
    expect(turn(300)).toBeCloseTo(most, 12);
  });

  test("marks for building are drawn in the colour of the selection", () => {
    const scene = sceneOf(add("r", "resistor", [0, 0]));
    const line: readonly [number, number][] = [
      [0, 0],
      [50, 0],
    ];
    const all = [
      { chosen: [line] },
      { target: line[0] },
      { grip: line[1] },
      { frame: { left: 0, top: 0, right: 10, bottom: 10 } },
    ];
    expect(has(draw(scene).svg, "accent")).toBe(false);
    for (const marks of all) expect(has(draw(scene, {}, { marks }).svg, "accent")).toBe(true);
  });

  test("CIR-05 a broken part has a crack", () => {
    const scene = sceneOf(add("r", "resistor", [0, 0]));
    expect(has(draw(scene).svg, "warn-ink")).toBe(false);
    expect(has(draw(scene, { "r.broken": 1 }).svg, "warn-ink")).toBe(true);
  });

  test("switches show their position", () => {
    const at = (closed: boolean) => draw(sceneOf(add("s", "switch", [0, 0], { closed }))).svg;
    expect(at(true)).toContain('d="M-9 0H9"');
    expect(at(false)).toContain('d="M-9 0L8 -8"');
  });

  test("meters show their reading, and effective values of alternating current", () => {
    const scene = sceneOf(add("a", "ammeter", [0, 0]));
    const text = (style: "picture" | "iec", effective: string[] = []) =>
      draw(scene, { "a.current": 0.2 }, {}, { style }, effective).svg;
    expect(text("iec")).toContain(">0.2 A<");
    expect(text("iec", ["a.current"])).toContain(">~ 0.2 A<");
    // The picture has a display, so the value is not written twice.
    expect(text("picture").match(/>0\.2 A</g)).toHaveLength(1);
  });

  test("resistors have the rings of the colour code", () => {
    const rings = (resistance: number) => {
      const scene = sceneOf(add("r", "resistor", [0, 0], { resistance }));
      const { colours } = prepare(scene, standardParts, options()).parts[0] ?? {};
      return [colours?.band1, colours?.band2, colours?.band3];
    };
    const [black, brown, red, , yellow, , , violet] = [0, 1, 2, 3, 4, 5, 6, 7].map(
      (digit) => rings(1000 * 10 + digit * 1000)[1],
    );
    // 4.7 kΩ: yellow, violet, red. 10 Ω: brown, black, black.
    expect(rings(4700)).toEqual([yellow, violet, red]);
    expect(rings(10)).toEqual([brown, black, black]);
    expect(rings(1)[2]).toBe("#c79a2e");
    // Three digits need another ring, so none are drawn.
    expect(rings(123)).toEqual([undefined, undefined, undefined]);
    expect(OWN_COLOURS).toContain("band1");
  });

  test("an oscilloscope draws both channels, the second one with gaps", () => {
    const scene = sceneOf(add("o", "oscilloscope", [0, 0]));
    const lines = [
      [0, 0.5, 1, 0.5],
      [0, 0, 1, 1],
    ];
    const trace = () => ({ lines, captions: ["5 V, 5 V", "10 ms"] });
    const { svg } = draw(scene, {}, { trace });
    expect(svg).toContain('d="M-20 -4L22 -4"');
    expect(svg).toMatch(/d="M-20 14L22 -22"[^>]*stroke-dasharray/);
    expect(svg).toContain(">10 ms<");
  });
});

describe("the frame of the keyboard focus", () => {
  test.each([0, 90, 180, 270])("goes around the part and its value, turned by %i°", (rotation) => {
    const scene = sceneOf(add("b1", "battery", [10, 20], {}, { rotation }));
    const { drawing, svg } = draw(scene, {}, { focus: "b1" });
    const [part] = drawing.parts;
    const [label] = part?.labels ?? [];
    if (!part || !label) throw new Error("no label");
    const found = /d="M(\S+) (\S+)H(\S+)V(\S+)H\S+Z"[^>]*stroke-dasharray/.exec(svg);
    const [left = 0, top = 0, right = 0, bottom = 0] = (found ?? []).slice(1).map(Number);
    const box = boxOf(part);
    const start = label.align === "middle" ? label.at[0] - label.width / 2 : label.at[0];
    expect(left).toBeLessThan(Math.min(box.left, start));
    expect(right).toBeGreaterThan(Math.max(box.right, start + label.width));
    expect(top).toBeLessThan(Math.min(box.top, label.at[1] - 3));
    expect(bottom).toBeGreaterThan(Math.max(box.bottom, label.at[1] + 3));
  });
});

describe("WB-40 notes, instruments, displays and controls", () => {
  const show = (type: string, props = {}, values = {}, more = {}) =>
    draw(
      sceneOf(add("b1", "battery", [0, 0]), add("n", `common.${type}`, [0, 100], props, more)),
      values,
    );

  test("texts are broken into lines and give the part its height", () => {
    const text = { en: "one two three four five six seven eight nine ten" };
    const { drawing, svg } = show("text", { width: 40 }, {}, { text });
    expect(svg).toContain(">one two three<");
    expect(drawing.parts[1]?.size[1]).toBeCloseTo(4 * 5 * 1.3);
    // Letters of a file never become part of the drawing's code.
    expect(show("text", {}, {}, { text: { en: "<b>&" } }).svg).toContain("&#60;b&#62;&#38;");
  });

  test("all others can be drawn", () => {
    for (const type of ["arrow", "line", "rectangle", "ellipse", "image", "ruler", "protractor"]) {
      expect(show(type).svg.length, type).toBeGreaterThan(show("text").svg.length);
    }
    expect(show("ruler").svg).toContain(">20<");
    expect(show("protractor").svg).toContain(">90<");
    expect(show("stopwatch").svg).toContain(">1.5 s<");
  });

  test("WB-30 numbers and bars show a quantity", () => {
    const values = { "b1.voltage": 5 };
    const quantity = "b1.voltage";
    expect(show("number", { quantity }, values).svg).toContain(">5 V<");
    expect(show("number").svg).toContain(">–<");
    const height = (max: number) =>
      Number(
        /M-6 20h12V(-?[\d.]+)h-12Z" fill="#000003"/.exec(
          show("bar", { quantity, max }, values).svg,
        )?.[1],
      );
    // The scale goes from 20 up to −19.
    expect(height(10)).toBeCloseTo(0.5);
    expect(height(5)).toBeCloseTo(-19);
  });

  test("WB-41 sliders and buttons show what they control", () => {
    const slider = show("slider", { target: "b1.voltage", min: 0, max: 24 });
    expect(slider.svg).toContain(">b1.voltage = voltage usual<");
    const button = (target: string) => show("button", { target }).drawing.parts[1]?.note;
    expect(button("b1.limitedCharge")).toMatchObject({ kind: "button", pressed: false });

    const { toFraction, fromFraction } = sliderScale(0, 24);
    expect(toFraction(6)).toBe(0.25);
    expect(fromFraction(0.25)).toBe(6);
    expect([fromFraction(-1), fromFraction(2)]).toEqual([0, 24]);
    // A button says what it does, or how it stands.
    expect(show("button", { target: "b1.limitedCharge" }).svg).toMatch(
      />b1\.limitedCharge = limitedCharge \S+</,
    );
    expect(
      show("button", { target: "b1.limitedCharge" }, {}, { text: { en: "Press me" } }).svg,
    ).toContain(">Press me<");

    // Limits far apart: every piece of the way is the same factor.
    const wide = sliderScale(1, 1e6);
    expect(wide.toFraction(1000)).toBeCloseTo(0.5, 12);
    expect(wide.fromFraction(0.5)).toBe(1000);
  });
});

test("WB-45 the SVG file is complete and stands alone", () => {
  const { svg } = draw(sceneOf(add("l", "lamp", [0, 0])));
  expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 10 10"/);
  expect(svg).toContain("<title>A &#60;test&#62;</title>");
  expect(svg).not.toMatch(/var\(|undefined|NaN/);
});

test("WB-45 in the SVG file, texts and pictures have the same size as on the bench", () => {
  const pen = new SvgPen((text, size) => text.length * size);
  const letters = { size: 4, colour: "#000", room: 30 };
  pen.text("1234567", [0, 0], letters);
  pen.text("12345678", [0, 0], letters);
  pen.text("a  b", [0, 0], letters);
  pen.image({ address: "data:image/png;base64,AA==" } as never, [1, 0, 0, 1, 0, 0], [40, 10]);
  const [short, long, spaced, image] = pen
    .finish({ left: 0, top: 0, right: 10, bottom: 10 }, "#fff", "")
    .split("\n")
    .slice(3);
  expect(short).not.toContain("textLength");
  expect(long).toContain('textLength="30" lengthAdjust="spacingAndGlyphs"');
  expect(short).not.toContain("xml:space");
  expect(spaced).toContain('xml:space="preserve"');
  expect(image).toContain('width="40" height="10" preserveAspectRatio="none"');
});

test("WB-45 an SVG file can be opened whatever a text contains", () => {
  const pen = new SvgPen((text, size) => text.length * size);
  const letters = { size: 4, colour: "#000" };
  // A bell, half of an emoji, and something that is no character at all.
  pen.text("a\u0007b\ud83dc\uffff", [0, 0], letters);
  pen.text("Đèn 💡\tΩ", [0, 0], letters);
  const box = { left: 0, top: 0, right: 10, bottom: 10 };
  const svg = pen.finish(box, "#fff", "A\u0000 title");
  const [, title, , odd, usual] = svg.split("\n");
  expect(title).toBe("<title>A\ufffd title</title>");
  expect(odd).toContain(">a\ufffdb\ufffdc\ufffd</text>");
  expect(usual).toContain(">Đèn 💡\tΩ</text>");
});

describe("what stands still is painted once", () => {
  /** The same picture in two rounds: what never changes, then what does. */
  function inPieces({ drawing, moment, look }: ReturnType<typeof draw>) {
    const split = splitOf(drawing);
    const lines = (which: "still" | "moving") => {
      const pen = new SvgPen(letterWidth);
      paintBelow(pen, drawing, moment, look, which);
      paintAbove(pen, drawing, moment, look, which, split);
      const svg = pen.finish({ left: 0, top: 0, right: 10, bottom: 10 }, "#ffffff", "A <test>");
      return svg.split("\n").slice(3, -2);
    };
    return { still: lines("still"), moving: lines("moving") };
  }
  const linesOf = (svg: string) => svg.split("\n").slice(3, -2);

  test("both rounds together paint exactly what one round paints", async () => {
    const types = ["lamp", "ammeter", "resistor", "switch", "motor", "oscilloscope", "cell", "led"];
    const notes = ["common.text", "common.number", "common.slider", "common.rectangle"];
    const parts = fc.array(
      fc.record({
        type: fc.constantFrom(...types, ...notes),
        x: fc.integer({ min: -20, max: 20 }),
        y: fc.integer({ min: -20, max: 20 }),
      }),
      { minLength: 1, maxLength: 12 },
    );
    const looks = fc.record({
      voltages: fc.boolean(),
      current: fc.constantFrom("none" as const, "conventional" as const),
      still: fc.boolean(),
      editable: fc.boolean(),
    });
    await fc.assert(
      fc.property(parts, looks, fc.integer({ min: 0, max: 12 }), (list, look, chosen) => {
        const scene = sceneOf(
          ...list.map(({ type, x, y }, i) => add(`p${i}`, type, [10 * x, 10 * y])),
        );
        const values = Object.fromEntries(
          list.flatMap((_, i) => [
            [`p${i}.current`, 0.2],
            [`p${i}.voltage`, 5],
            [`p${i}.brightness`, 0.5],
            [`p${i}.broken`, i % 3 === 0 ? 1 : 0],
          ]),
        );
        const whole = draw(scene, values, { ...look, selection: new Set([`p${chosen}`]) });
        const { still, moving } = inPieces(whole);
        expect([...still, ...moving].sort()).toEqual(linesOf(whole.svg).sort());
        // With other values, only the second round may change.
        const numbers = whole.moment.values.map((value, i) => value + i + 1);
        const later = { ...whole.moment, values: numbers, readings: numbers, time: 9 };
        expect(inPieces({ ...whole, moment: later }).still).toEqual(still);
      }),
      { numRuns: 100 },
    );
  });

  test("something that lies on a part that changes is painted after it", () => {
    const text = (id: string, at: Point, en: string) =>
      add(id, "common.text", at, {}, { text: { en } });
    const scene = sceneOf(
      add("lamp", "lamp", [0, 0]),
      text("a", [5, 0], "on top"),
      text("b", [300, 0], "far away"),
    );
    const { still, moving } = inPieces(draw(scene, { "lamp.brightness": 1 }));
    expect(still.some((line) => line.includes("far away"))).toBe(true);
    expect(moving.findLastIndex((line) => line.includes("on top"))).toBeGreaterThan(0);
    expect(moving[0]).not.toContain("on top");
  });

  test("a circuit without anything that changes needs no second round", () => {
    const scene = sceneOf(add("a", "resistor", [0, 0]), add("b", "cell", [0, 60]));
    expect(inPieces(draw(scene)).moving).toEqual([]);
  });
});
