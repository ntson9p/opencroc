import { applyCommands, type Command, type Point, parseLab, standardParts } from "@lab/model";
import * as fc from "fast-check";
import { beforeAll, describe, expect, test } from "vitest";
import {
  boundsOf,
  fit,
  Painter,
  pan,
  parseArt,
  partAt,
  prepare,
  standardArt,
  type Theme,
  toBench,
  toCanvas,
  zoom,
} from "../src/index.ts";

const theme: Theme = { ink: "INK", soft: "SOFT", paper: "PAPER", accent: "ACCENT" };
const wrap = (inner: string) => `<svg viewBox="-1 -1 2 2">${inner}</svg>`;

beforeAll(() => {
  // Node.js has no canvas. The tests only need to know which path was drawn.
  Object.assign(globalThis, {
    Path2D: class {},
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => fakeContext() }) },
  });
});

/** Accepts everything and writes down what is copied where. */
function fakeContext(calls: string[] = []): CanvasRenderingContext2D {
  const handler: ProxyHandler<Record<string, unknown>> = {
    get:
      (_, name) =>
      (...input: unknown[]) => {
        if (name === "drawImage") calls.push(`at ${input[1]}, ${input[2]}`);
        if (name === "translate" && input[0] !== 0) calls.push(`by ${input[0]}`);
      },
    set: () => true,
  };
  return new Proxy({}, handler) as unknown as CanvasRenderingContext2D;
}

function sceneWith(...commands: Omit<Extract<Command, { command: "addPart" }>, "command">[]) {
  const empty = parseLab(`{ "format": "lab", "version": 1, "title": { "en": "T" },
    "level": "starter", "seed": 1, "scenes": [{ "id": "s", "subject": "bench",
    "settings": {}, "parts": [], "connections": [], "displays": [] }] }`);
  const add = commands.map((command) => ({ command: "addPart", ...command }) as const);
  const [scene] = applyCommands(empty, add, standardParts).lab.scenes;
  if (!scene) throw new Error("no scene");
  return scene;
}
const part = (at: Point, more: object = {}) => ({
  scene: "s",
  type: "bench.placeholder",
  at,
  ...more,
});

describe("artwork", () => {
  test("every part has artwork that uses real quantities", () => {
    for (const { type, quantities, size } of standardParts.all) {
      const art = standardArt.get(type);
      expect(art, type).toBeDefined();
      expect(art?.size, "the drawing must fill the part").toEqual(size);
      for (const { shift } of art?.layers ?? []) {
        if (shift) expect(Object.keys(quantities)).toContain(shift.quantity);
      }
    }
    expect(standardArt.size).toBe(standardParts.all.length);
  });

  test("anything outside the supported part of SVG is refused", () => {
    const line = '<path d="M0 0H1" stroke="var(--ink, #000000)" stroke-width="1"/>';
    expect(parseArt(wrap(line))).toMatchObject({ size: [2, 2], layers: [{ shift: undefined }] });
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
      wrap(`text${line}`),
      wrap(line).replace("-1 -1", "0 0"),
      wrap(line) + wrap(line),
    ]) {
      expect(() => parseArt(bad), bad).toThrow(/Artwork/);
    }
  });
});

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

  test("converts to the screen and back", () => {
    fc.assert(fc.property(view, point, (v, p) => close(toBench(v, toCanvas(v, p)), p)));
  });

  test("zooming keeps the point under the pointer still", () => {
    const factor = fc.double({ min: 0.1, max: 10, noNaN: true });
    fc.assert(
      fc.property(view, point, factor, (v, p, f) =>
        close(toBench(zoom(v, f, p), p), toBench(v, p)),
      ),
    );
  });

  test("panning follows the pointer", () => {
    fc.assert(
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
  test("a click finds the topmost part, also when it is turned", () => {
    const scene = sceneWith(part([0, 0]), part([10, 0]), part([200, 0], { rotation: 45 }));
    const drawing = prepare(scene, standardParts, standardArt);
    expect(partAt(drawing, [5, 0])).toBe("placeholder2");
    expect(partAt(drawing, [-15, 0])).toBe("placeholder1");
    expect(partAt(drawing, [-22, 0])).toBeUndefined();
    expect(partAt(drawing, [-22, 0], 3)).toBe("placeholder1");
    // The corner of a turned square reaches 28 mm sideways, but not diagonally.
    expect(partAt(drawing, [227, 0])).toBe("placeholder3");
    expect(partAt(drawing, [218, 18])).toBeUndefined();
    const bounds = boundsOf(drawing);
    expect(bounds?.left).toBe(-20);
    expect(bounds?.right).toBeCloseTo(200 + 20 * Math.SQRT2, 9);
  });

  test("a moving shape is drawn where its quantity says", () => {
    const scene = sceneWith(part([0, 0]), part([100, 0], { rotation: 90 }));
    const drawing = prepare(scene, standardParts, standardArt);
    expect(drawing.quantities).toEqual([
      "placeholder1.displacement",
      "placeholder1.velocity",
      "placeholder2.displacement",
      "placeholder2.velocity",
    ]);
    // 10 mm, and a little more than -20 mm.
    const values = Float64Array.of(0.01, 0, -0.0201, 0);
    const look = { size: { width: 9, height: 9 }, pixelRatio: 2, theme, selection: undefined };

    const calls: string[] = [];
    const painter = new Painter(fakeContext(calls));
    painter.paint(drawing, values, { ...look, view: { x: 0, y: 0, scale: 1 } });
    // 40 mm are 80 pixels plus a margin, so an unmoved copy starts at -41.
    // The second part is turned: it moves up by 40.2 pixels, always in whole ones.
    expect(calls).toEqual(["at -41, -41", "at -21, -41", "at 159, -41", "at 159, -82"]);

    // Close up, the outlines themselves are drawn, in millimetres.
    calls.length = 0;
    painter.paint(drawing, values, { ...look, view: { x: 0, y: 0, scale: 10 } });
    expect(calls).toEqual(["by 10", "by -10", "by -20.1", "by 20.1"]);
  });

  test("wires end at the ports of turned and mirrored parts", () => {
    const scene = {
      ...sceneWith(part([0, 0], { rotation: 90 }), part([100, 0], { flipped: true })),
      connections: [["placeholder1.b", "placeholder2.b"]] as [string, string][],
    };
    const [wire] = prepare(scene, standardParts, standardArt).wires;
    expect(wire?.[0][0]).toBeCloseTo(0, 9);
    expect(wire?.[0][1]).toBeCloseTo(20, 9);
    expect(wire?.[1][0]).toBeCloseTo(80, 9);
  });

  test("parts from a newer app are still shown", () => {
    const [known] = sceneWith(part([0, 0])).parts;
    if (!known) throw new Error("no part");
    const scene = { ...sceneWith(), parts: [{ ...known, type: "bench.unheardOf" }] };
    const drawing = prepare(scene, standardParts, standardArt);
    expect(partAt(drawing, [0, 0])).toBe("placeholder1");
    expect(drawing.quantities).toEqual([]);
  });
});
