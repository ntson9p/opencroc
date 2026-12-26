import { reachedFrom } from "@lab/bench";
// Written from docs/spec/03a-workbench-details.md, "Building".
import { type Command, JUNCTION, type Lab, type Part, type Point, standardParts } from "@lab/model";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  align,
  copy,
  flip,
  freePlace,
  paste,
  planDrop,
  snap,
  turn,
} from "../src/logic/building.ts";
import {
  addWire,
  cornersBetween,
  removeParts,
  removeWire,
  wholeWire,
} from "../src/logic/wiring.ts";
import { add, drawingOf, join, labOf, netlist, partOf, run, sceneOf } from "./helpers.ts";

/** Drags a new part from the library, or one of the bench, to a place. */
function drop(lab: Lab, what: string, at: Point, options: Partial<Part> & { free?: boolean } = {}) {
  const scene = sceneOf(lab);
  const { free = false, ...more } = options;
  const old = scene.parts.find(({ id }) => id === what);
  const part: Part = old
    ? { ...old, ...more, at }
    : { id: "new", type: `circuit.${what}`, props: {}, ...more, at };
  const bench = { scene, parts: standardParts, drawing: drawingOf(scene) };
  const plan = planDrop(bench, [part], { isNew: !old, free });
  return { plan, lab: run(lab, ...plan.commands), id: part.id };
}

describe("WB-04 snapping", () => {
  const lamp = labOf(add("l", "lamp", [0, 0]));

  test("places are multiples of 5 mm, unless a key is held", () => {
    expect(snap([12.4, -7.6], false)).toEqual([10, -10]);
    expect(snap([-1, 0.13], false).map((value) => Object.is(value, -0))).toEqual([false, false]);
    expect(snap([12.44, -7.66], true)).toEqual([12.4, -7.7]);
    expect(drop(lamp, "l", [103, 48]).lab.scenes[0]?.parts[0]?.at).toEqual([105, 50]);
    expect(drop(lamp, "l", [103, 48], { free: true }).lab.scenes[0]?.parts[0]?.at).toEqual([
      103, 48,
    ]);
  });

  test("connection points within 6 mm jump together and are connected on release", () => {
    // The left end of the resistor comes to 24, 4. The right end of the lamp is at 20, 0.
    const { lab, id } = drop(lamp, "resistor", [44, 4]);
    expect(partOf(lab, id).at).toEqual([40, 0]);
    expect(sceneOf(lab).connections).toEqual([["new.a", "l.b"]]);
    // 7 mm away, nothing happens except for the grid.
    const far = drop(lamp, "resistor", [47, 0]);
    expect(partOf(far.lab, far.id).at).toEqual([45, 0]);
    expect(sceneOf(far.lab).connections).toEqual([]);
    // With the key held, neither.
    expect(sceneOf(drop(lamp, "resistor", [41, 0], { free: true }).lab).connections).toEqual([]);
  });

  test("a part can join two others at once", () => {
    const gap = labOf(add("l", "lamp", [0, 0]), add("m", "lamp", [80, 0]));
    const { lab } = drop(gap, "resistor", [42, 3]);
    expect(netlist(sceneOf(lab))).toEqual(["l.b new.a", "m.a new.b"]);
  });

  test("points that have a wire already do not jump", () => {
    const wired = labOf(
      add("l", "lamp", [0, 0]),
      add("r", "resistor", [0, 60]),
      add("m", "lamp", [80, 0]),
      join("r.a", "l.a"),
    );
    // r.a is wired, r.b is free. Now r.a comes near m.b and r.b near nothing.
    const { lab } = drop(wired, "r", [122, 0]);
    expect(partOf(lab, "r").at).toEqual([120, 0]);
    expect(sceneOf(lab).connections).toHaveLength(1);
  });
});

describe("WB-06 dropping a part on a wire", () => {
  const loop = labOf(add("l", "lamp", [0, 0]), add("m", "lamp", [200, 100]), join("l.b", "m.a"));
  // The wire goes from 20, 0 to 180, 100 with an upright piece in the middle.
  const upright = drawingOf(sceneOf(loop)).wires[0]?.points[1]?.[0] ?? 0;

  test("puts it into the wire and turns it into the direction of the wire", () => {
    const level = drop(loop, "resistor", [55, 5]);
    expect(partOf(level.lab, level.id)).toMatchObject({ at: [55, 0] });
    expect(partOf(level.lab, level.id).rotation ?? 0).toBe(0);
    expect(netlist(sceneOf(level.lab))).toEqual(["l.b new.a", "m.a new.b"]);

    const turned = drop(loop, "resistor", [upright - 4, 52]);
    expect(partOf(turned.lab, turned.id)).toMatchObject({ at: [upright, 50], rotation: 90 });
    expect(netlist(sceneOf(turned.lab))).toEqual(["l.b new.a", "m.a new.b"]);
  });

  test("keeps the way round that the user has chosen", () => {
    const { lab, id } = drop(loop, "diode", [55, 2], { rotation: 180 });
    expect(partOf(lab, id).rotation).toBe(180);
    expect(netlist(sceneOf(lab))).toEqual(["l.b new.cathode", "m.a new.anode"]);
  });

  test("does nothing 7 mm away, or if the part is connected already", () => {
    expect(netlist(sceneOf(drop(loop, "resistor", [60, 8]).lab))).toEqual(["l.b m.a"]);
    const wired = run(loop, add("r", "resistor", [0, 200]), join("r.a", "l.a"));
    expect(netlist(sceneOf(drop(wired, "r", [55, 0]).lab))).toEqual(["l.a r.a", "l.b m.a"]);
  });

  test("a part with more points goes in only if exactly two of them lie on the wire", () => {
    // The two ends of a potentiometer are 40 mm apart on one line, the slider is beside them.
    const { lab } = drop(loop, "potentiometer", [55, 0]);
    expect(netlist(sceneOf(lab))).toEqual(["l.b new.a", "m.a new.b"]);
    const across = drop(loop, "potentiometer", [55, 0], { rotation: 90 });
    expect(netlist(sceneOf(across.lab))).toEqual(["l.b m.a"]);
  });

  test("goes into all wires that lie on top of each other there and begin at the same point", () => {
    // From + of the battery, both wires go to the left and up. People see one wire.
    const lab = labOf(
      add("b", "battery", [0, 70]),
      add("s", "switch", [-50, 0]),
      add("t", "switch", [-50, -80]),
      join("b.plus", "s.a"),
      join("t.a", "b.plus"),
    );
    for (const { points } of drawingOf(sceneOf(lab)).wires) {
      expect(points).toContainEqual([-75, 70]);
    }
    const both = drop(lab, "switch", [-75, 40]);
    expect(netlist(sceneOf(both.lab))).toEqual(["b.plus new.b", "new.a s.a t.a"]);
    const level = drop(lab, "switch", [-45, 72]);
    expect(netlist(sceneOf(level.lab))).toEqual(["b.plus new.b", "new.a s.a t.a"]);
    // Farther on, there is only one.
    const alone = drop(lab, "switch", [-75, -40]);
    expect(netlist(sceneOf(alone.lab))).toEqual(["b.plus new.b s.a", "new.a t.a"]);
  });

  test("also if one of its ends jumps to the point where the wire begins", () => {
    const lab = labOf(add("c", "cell", [0, 0]), add("l", "lamp", [150, 0]), join("c.minus", "l.a"));
    // It lies on the wire, so it must not only touch the cell.
    for (const at of [
      [40, 0],
      [43, 3],
    ] as const) {
      const { lab: next, id } = drop(lab, "cell", at);
      expect(partOf(next, id).at).toEqual([40, 0]);
      expect(netlist(sceneOf(next))).toEqual(["c.minus new.plus", "l.a new.minus"]);
    }
    // Not into its own wire
    const own = labOf(
      add("c", "cell", [0, 0]),
      add("p", "potentiometer", [100, 100]),
      join("c.minus", "p.wiper"),
    );
    const joined = drop(own, "p", [40, 0]);
    expect(netlist(sceneOf(joined.lab))).toEqual(["c.minus p.a p.wiper"]);
    // Beside the wire, it only joins.
    const beside = drop(lab, "cell", [20, 20], { rotation: 90 });
    expect(netlist(sceneOf(beside.lab))).toEqual(["c.minus l.a new.plus"]);
  });

  test("wherever it is dropped on a wire with corners, and with other wires around", () => {
    const lab = labOf(
      add("b", "battery", [0, 70]),
      add("l", "lamp", [0, -40]),
      add("s", "switch", [-90, -100]),
      join("b.plus", "l.a"),
      join("l.b", "b.minus"),
      join("b.plus", "s.a"),
    );
    const before = netlist(sceneOf(lab));
    const { wires } = drawingOf(sceneOf(lab));
    const free = sceneOf(lab).parts.flatMap(({ at }) => [at]);
    const missed: string[] = [];
    let places = 0;
    for (const { points } of wires) {
      for (const [i, to] of points.entries()) {
        const from = points[i - 1];
        if (!from) continue;
        const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
        for (let way = 0; way <= long; way += 2.5) {
          const share = way / long;
          const at: Point = [
            from[0] + (to[0] - from[0]) * share,
            from[1] + (to[1] - from[1]) * share,
          ];
          // On a part, it would replace that.
          if (free.some(([x, y]) => Math.hypot(x - at[0], y - at[1]) < 10)) continue;
          const { lab: next } = drop(lab, "resistor", at);
          const nets = netlist(sceneOf(next));
          places += 1;
          // The wire is cut, and each side leads to one end of the new part.
          const ends = ["new.a", "new.b"].map((end) => nets.find((net) => net.includes(end)));
          const isIn = ends.every((net) => net?.includes(" "));
          const isWhole = before.every((old) =>
            nets.some((net) => old.split(" ").every((end) => net.split(" ").includes(end))),
          );
          if (!isIn || ends[0] === ends[1] || isWhole) missed.push(`${at}: ${nets.join(", ")}`);
        }
      }
    }
    expect(places).toBeGreaterThan(200);
    expect(missed).toEqual([]);
  });

  test("is one edit that changes nothing else", () => {
    const { lab } = drop(loop, "resistor", [55, 5]);
    expect(partOf(lab, "l")).toBe(partOf(loop, "l"));
    expect(sceneOf(lab).parts).toHaveLength(3);
  });
});

describe("WB-07 dropping a part on another", () => {
  const circuit = labOf(
    add("l", "lamp", [0, 0]),
    add("b", "battery", [0, 60]),
    join("l.a", "b.plus"),
    join("l.b", "b.minus"),
  );

  test("offers to replace it and keeps the wires", () => {
    const { plan, lab } = drop(circuit, "motor", [5, 5]);
    expect(plan.replaces).toBe("l");
    expect(plan.parts[0]?.at).toEqual([0, 0]);
    expect(netlist(sceneOf(lab))).toEqual(["b.minus new.minus", "b.plus new.plus"]);
    expect(sceneOf(lab).parts).toHaveLength(2);
    // Or both are kept.
    const both = run(circuit, ...(plan.otherwise ?? []));
    expect(sceneOf(both).parts).toHaveLength(3);
    expect(partOf(both, "new").at).toEqual([5, 5]);
  });

  test("does not offer it 9 mm away, or if a wire would be lost", () => {
    expect(drop(circuit, "motor", [9, 0]).plan.replaces).toBeUndefined();
    const transistor = labOf(
      add("q", "npn", [0, 0]),
      add("b", "battery", [0, 60]),
      join("q.base", "b.plus"),
    );
    expect(drop(transistor, "motor", [0, 0]).plan.replaces).toBeUndefined();
    expect(drop(transistor, "pnp", [0, 0]).plan.replaces).toBe("q");
  });

  test("a loose part of the bench brings its names and values along", () => {
    const loose = run(circuit, add("m", "resistor", [200, 0], { resistance: 47 }), {
      command: "setPart",
      scene: "scene1",
      part: "m",
      text: { en: "Mine" },
    });
    const { plan, lab } = drop(loose, "m", [3, 0]);
    expect(partOf(lab, "m")).toMatchObject({ at: [0, 0], text: { en: "Mine" } });
    expect(plan.replaces).toBe("l");
    expect(sceneOf(lab).parts.map(({ type }) => type)).toEqual([
      "circuit.resistor",
      "circuit.battery",
    ]);
    expect(sceneOf(lab).parts[0]?.props).toEqual({ resistance: 47 });
  });

  test("a loose part also keeps what shows and controls it, and gets that of the old part", () => {
    const graph = (id: string, ...y: string[]): Command => ({
      command: "addDisplay",
      scene: "scene1",
      display: { id, type: "graph", x: "time", y },
    });
    const loose = run(
      circuit,
      add("m", "resistor", [200, 0]),
      add("s", "common.slider", [300, 0], { target: "m.resistance" }),
      add("n", "common.number", [300, 50], { quantity: "l.current" }),
      add("t", "common.number", [300, 90], { quantity: "l.brightness" }),
      graph("g", "m.current"),
      graph("h", "l.current", "m.current"),
    );
    const scene = sceneOf(drop(loose, "m", [3, 0]).lab);
    expect(partOf({ ...loose, scenes: [scene] }, "s").props).toEqual({ target: "m.resistance" });
    expect(partOf({ ...loose, scenes: [scene] }, "n").props).toEqual({ quantity: "m.current" });
    // A resistor has no brightness.
    expect(scene.parts.map(({ id }) => id)).toEqual(["m", "b", "s", "n"]);
    expect(scene.displays.map(({ id, y }) => [id, y])).toEqual([
      ["g", ["m.current"]],
      ["h", ["m.current"]],
    ]);
  });

  test("notes never replace anything", () => {
    expect(drop(circuit, "l", [0, 60], {}).plan.replaces).toBeUndefined();
    const scene = sceneOf(circuit);
    const text: Part = { id: "t", type: "common.text", at: [0, 0], props: {} };
    const bench = { scene, parts: standardParts, drawing: drawingOf(scene) };
    const plan = planDrop(bench, [text], { isNew: true, free: false });
    expect(plan.replaces).toBeUndefined();
    expect(plan.commands).toHaveLength(1);
  });
});

describe("wires", () => {
  const two = labOf(add("l", "lamp", [0, 0]), add("m", "lamp", [200, 0]), join("l.b", "m.a"));
  const port = (end: string) => ({ kind: "port", end }) as const;
  const wire = (from: string, to: string, at: Point) =>
    ({ kind: "wire", wire: [from, to], at }) as const;

  test("join parts, with corners where the user wants them", () => {
    const scene = sceneOf(two);
    const commands = addWire(
      scene,
      standardParts,
      port("l.a"),
      [
        [-20, 50],
        [220, 50],
      ],
      port("m.b"),
    );
    const lab = run(two, ...commands);
    expect(netlist(sceneOf(lab))).toEqual(["l.a m.b", "l.b m.a"]);
    const corners = sceneOf(lab).parts.filter(({ type }) => type === JUNCTION);
    expect(corners.map(({ at }) => at)).toEqual([
      [-20, 50],
      [220, 50],
    ]);
  });

  test("starting or ending on another wire makes a corner that joins both", () => {
    const three = run(two, add("r", "resistor", [100, 60]));
    const commands = addWire(
      sceneOf(three),
      standardParts,
      wire("l.b", "m.a", [70, 0]),
      [],
      port("r.a"),
    );
    const lab = run(three, ...commands);
    expect(netlist(sceneOf(lab))).toEqual(["l.b m.a r.a"]);
    const back = run(
      lab,
      ...addWire(
        sceneOf(lab),
        standardParts,
        port("r.b"),
        [],
        wire("junction1.point", "m.a", [130, 0]),
      ),
    );
    expect(netlist(sceneOf(back))).toEqual(["l.b m.a r.a r.b"]);
  });

  test("both ends on the same wire work too", () => {
    const from = wire("l.b", "m.a", [50, 0]);
    const to = wire("l.b", "m.a", [150, 0]);
    const lab = run(two, ...addWire(sceneOf(two), standardParts, from, [[100, 50]], to));
    expect(netlist(sceneOf(lab))).toEqual(["l.b m.a"]);
  });

  test("are removed as a whole, up to the next part or branch", () => {
    const bent = run(
      two,
      add("r", "resistor", [100, 60]),
      add("c1", "junction", [60, 0]),
      add("c2", "junction", [60, 60]),
      join("l.a", "c1.point"),
      join("c1.point", "c2.point"),
      join("c2.point", "r.a"),
    );
    const scene = sceneOf(bent);
    expect(wholeWire(scene, ["c2.point", "c1.point"])).toHaveLength(3);
    const lab = run(bent, ...removeWire(scene, ["c1.point", "c2.point"]));
    expect(netlist(sceneOf(lab))).toEqual(["l.b m.a"]);
    // The corners are gone too.
    expect(sceneOf(lab).parts.map(({ id }) => id)).toEqual(["l", "m", "r"]);

    // With a branch, only one arm is removed.
    const branched = run(bent, join("c1.point", "r.b"));
    const arm = run(branched, ...removeWire(sceneOf(branched), ["c2.point", "r.a"]));
    expect(netlist(sceneOf(arm))).toEqual(["l.a r.b", "l.b m.a"]);
  });

  test("go when their part goes, and lead through a corner that is removed", () => {
    const bent = run(
      two,
      add("r", "resistor", [100, 60]),
      add("c1", "junction", [60, 60]),
      join("l.a", "c1.point"),
      join("c1.point", "r.a"),
    );
    const without = run(bent, ...removeParts(sceneOf(bent), ["r"]));
    expect(sceneOf(without).parts.map(({ id }) => id)).toEqual(["l", "m"]);
    expect(sceneOf(without).connections).toEqual([["l.b", "m.a"]]);
    const straight = run(bent, ...removeParts(sceneOf(bent), ["c1"]));
    expect(netlist(sceneOf(straight))).toEqual(["l.a r.a", "l.b m.a"]);
    expect(sceneOf(straight).parts.map(({ id }) => id)).toEqual(["l", "m", "r"]);
    const all = run(bent, ...removeParts(sceneOf(bent), ["l", "m", "r", "c1"]));
    expect(sceneOf(all)).toMatchObject({ parts: [], connections: [] });
  });

  test("a corner can be removed wherever it is", () => {
    const point = (id: string) => `${id}.point`;
    const bent = run(
      two,
      add("r", "resistor", [100, 60]),
      add("c1", "junction", [60, 0]),
      add("c2", "junction", [60, 60]),
      join("l.a", point("c1")),
      join(point("c1"), point("c2")),
      join(point("c2"), "r.a"),
    );
    const without = (lab: Lab, ...ids: string[]) => {
      const scene = sceneOf(run(lab, ...removeParts(sceneOf(lab), ids)));
      return [netlist(scene), scene.parts.map(({ id }) => id)];
    };
    // Two corners of one wire: it stays, and is straight.
    const straight = [
      ["l.a r.a", "l.b m.a"],
      ["l", "m", "r"],
    ];
    expect(without(bent, "c1", "c2")).toEqual(straight);
    expect(without(bent, "c2", "c1")).toEqual(straight);

    // A branch goes with its wires, up to the next part or branch. No stub is left.
    const branched = run(bent, add("c3", "junction", [80, 0]), join(point("c1"), point("c3")));
    const arms = run(branched, join(point("c3"), "m.b"));
    expect(without(arms, "c1")).toEqual([["l.b m.a"], ["l", "m", "r"]]);
    expect(without(arms, "c1", "c2", "c3")).toEqual([["l.b m.a"], ["l", "m", "r"]]);
    // Only one of its arms is bent.
    expect(without(arms, "c3")[0]).toEqual(["l.a m.b r.a", "l.b m.a"]);

    // The loose end of a wire, and a corner without any wire.
    const loose = run(two, add("c1", "junction", [60, 60]), join("l.a", point("c1")));
    expect(without(loose, "c1")).toEqual([["l.b m.a"], ["l", "m"]]);
    const alone = run(two, add("c1", "junction", [60, 60]));
    expect(without(alone, "c1")).toEqual([["l.b m.a"], ["l", "m"]]);
  });

  test("connections are told past all corners", () => {
    const bent = run(
      two,
      add("r", "resistor", [100, 60]),
      add("c1", "junction", [60, 60]),
      join("l.b", "c1.point"),
      join("c1.point", "r.a"),
    );
    expect(reachedFrom(sceneOf(bent), "l.b").sort()).toEqual(["m.a", "r.a"]);
    // m.a and r.a are joined through l.b, which has its own two wires.
    expect(reachedFrom(sceneOf(bent), "r.a")).toEqual(["l.b"]);
  });
});

describe("WB-03 several parts", () => {
  const circuit = labOf(
    add("b", "battery", [0, 0]),
    add("r", "resistor", [100, 40], { resistance: 47 }),
    add("l", "lamp", [200, 100]),
    add("c", "junction", [60, 0]),
    add("n", "common.number", [0, 200], { quantity: "r.current" }),
    join("b.plus", "c.point"),
    join("c.point", "r.a"),
    join("r.b", "l.a"),
  );
  const scene = sceneOf(circuit);

  test("corners between them belong to them", () => {
    expect(cornersBetween(scene, new Set(["b", "r"]))).toEqual(new Set(["c"]));
    expect(cornersBetween(scene, new Set(["b", "l"]))).toEqual(new Set());
    expect(cornersBetween(scene, new Set())).toEqual(new Set());
  });

  test("are lined up on each of six lines", () => {
    const places = (side: Parameters<typeof align>[3]) => {
      const commands = align(scene, drawingOf(scene), new Set(["b", "r", "l"]), side);
      const lab = run(circuit, ...commands);
      return ["b", "r", "l"].map((id) => partOf(lab, id).at);
    };
    // All are 40 mm wide. The battery is 30 mm high, the resistor 20 and the lamp 40.
    expect(places("left").map(([x]) => x)).toEqual([0, 0, 0]);
    expect(places("right").map(([x]) => x)).toEqual([200, 200, 200]);
    expect(places("centre").map(([x]) => x)).toEqual([100, 100, 100]);
    const tops = places("top").map(([, y]) => y);
    expect(tops[2]).toBe((tops[1] ?? 0) + 10);
    const bottoms = places("bottom").map(([, y]) => y);
    expect(bottoms[2]).toBe((bottoms[1] ?? 0) - 10);
    const middles = places("middle").map(([, y]) => y);
    expect(new Set(middles).size).toBe(1);
  });

  test("copies keep their values, their wires to each other and what they show", () => {
    const clip = copy(scene, new Set(["b", "r", "n"]));
    if (!clip) throw new Error("nothing was copied");
    const { commands, ids } = paste(scene, standardParts, clip, [10, 10]);
    const lab = run(circuit, ...commands);
    expect(ids).toEqual(["battery1", "resistor1", "number1"]);
    expect(partOf(lab, "resistor1")).toMatchObject({ at: [110, 50], props: { resistance: 47 } });
    expect(partOf(lab, "number1").props).toEqual({ quantity: "resistor1.current" });
    expect(netlist(sceneOf(lab))).toEqual(["b.plus r.a", "battery1.plus resistor1.a", "l.a r.b"]);
    // In another scene, a display without its part shows nothing.
    const alone = copy(scene, new Set(["n"]));
    const other = labOf();
    if (!alone) throw new Error("nothing was copied");
    const pasted = run(other, ...paste(sceneOf(other), standardParts, alone, [0, 0]).commands);
    expect(partOf(pasted, "number1").props).toEqual({});
    // Bends alone are nothing that could be copied.
    expect(copy(scene, new Set(["c"]))).toBeUndefined();
  });

  test("a corner is only copied together with a wire", () => {
    const lab = run(circuit, add("c9", "junction", [300, 300]), join("c9.point", "l.a"));
    const names = [...sceneOf(lab).parts.map(({ id }) => id)].filter((id) => id !== "l");
    const clip = copy(sceneOf(lab), new Set(names));
    expect(clip?.parts.map(({ id }) => id)).not.toContain("c9");
    expect(copy(sceneOf(lab), new Set(["c9"]))).toBeUndefined();
  });

  test("copies forget what does not exist in another scene", () => {
    const clip = {
      subject: "circuit",
      connections: [],
      parts: [
        { id: "n", type: "common.number", at: [0, 0], props: { quantity: "x.brightness" } },
        { id: "o", type: "common.number", at: [0, 0], props: { quantity: "x.current" } },
        { id: "p", type: "common.number", at: [0, 0], props: { quantity: "gone.current" } },
      ],
    } as const;
    const lab = labOf(add("x", "resistor", [0, 0]));
    const { commands, ids } = paste(sceneOf(lab), standardParts, clip, [10, 10]);
    const pasted = run(lab, ...commands);
    expect(ids.map((id) => partOf(pasted, id).props)).toEqual([{}, { quantity: "x.current" }, {}]);
  });

  test("are turned and mirrored as a group, and keep their connections", () => {
    const ids = new Set(["b", "r", "l"]);
    let lab = circuit;
    for (let i = 0; i < 4; i += 1) lab = run(lab, ...turn(sceneOf(lab), ids));
    expect(sceneOf(lab).parts.map(({ at }) => at)).toEqual(scene.parts.map(({ at }) => at));
    const once = run(circuit, ...turn(scene, ids));
    expect(partOf(once, "b").rotation).toBe(90);
    let mirrored = run(circuit, ...flip(scene, ids));
    expect(partOf(mirrored, "b")).toMatchObject({ at: [200, 0], flipped: true });
    mirrored = run(mirrored, ...flip(sceneOf(mirrored), ids));
    expect(partOf(mirrored, "b")).toMatchObject({ at: [0, 0], flipped: false });
    // One part alone stays where it is.
    expect(turn(scene, new Set(["r"]))).toEqual([
      { command: "movePart", scene: "scene1", part: "r", at: [100, 40], rotation: 90 },
    ]);
  });

  test("flipping changes left and right as people see them", () => {
    for (const rotation of [0, 30, 90, 180, 270]) {
      const lab = labOf({ ...add("q", "npn", [0, 0]), rotation } as Command);
      const ports = (one: Lab) => drawingOf(sceneOf(one)).parts[0]?.ports ?? [];
      const before = ports(lab);
      const after = ports(run(lab, ...flip(sceneOf(lab), new Set(["q"]))));
      for (const { name, at } of before) {
        const now = after.find((one) => one.name === name)?.at ?? [Number.NaN, Number.NaN];
        expect(now[0]).toBeCloseTo(-at[0], 9);
        expect(now[1]).toBeCloseTo(at[1], 9);
      }
    }
  });
});

test("WB-01 a new part finds a free place near the middle", () => {
  let lab = labOf();
  for (let i = 0; i < 12; i += 1) {
    const scene = sceneOf(lab);
    const at = freePlace(drawingOf(scene), [3, 2], [40, 40]);
    lab = run(lab, { command: "addPart", scene: "scene1", type: "circuit.lamp", at });
  }
  const places = sceneOf(lab).parts.map(({ at }) => at);
  expect(places[0]).toEqual([5, 0]);
  for (const [i, a] of places.entries()) {
    for (const b of places.slice(i + 1)) {
      expect(Math.abs(a[0] - b[0]) >= 40 || Math.abs(a[1] - b[1]) >= 40).toBe(true);
    }
    expect(Math.hypot(...a)).toBeLessThan(200);
  }
});

test("WB-01 a new part does not cover a wire", () => {
  // A wide loop: the middle of the upper wire is where the new part would go.
  const lab = labOf(
    add("b", "battery", [0, 80]),
    add("l", "lamp", [120, 0]),
    join("b.minus", "l.a"),
    join("b.plus", "l.b"),
  );
  const drawing = drawingOf(sceneOf(lab));
  const lines = drawing.wires.flatMap(({ points }) =>
    points.slice(1).map((to, i) => [points[i] ?? to, to] as const),
  );
  expect(lines.length).toBeGreaterThan(4);
  for (const [from, to] of lines) {
    const middle: Point = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    const at = freePlace(drawing, middle, [40, 20]);
    for (const [a, b] of lines) {
      const beside =
        Math.max(a[0], b[0]) <= at[0] - 20 ||
        Math.min(a[0], b[0]) >= at[0] + 20 ||
        Math.max(a[1], b[1]) <= at[1] - 10 ||
        Math.min(a[1], b[1]) >= at[1] + 10;
      expect(beside, `${at} lies on ${a} to ${b}`).toBe(true);
    }
  }
});

test("wherever parts are dropped, connections of others stay as they were", async () => {
  const base = labOf(
    add("b", "battery", [0, 0]),
    add("r", "resistor", [100, 40]),
    add("l", "lamp", [200, 100]),
    add("q", "npn", [60, 160]),
    join("b.plus", "r.a"),
    join("r.b", "l.a"),
    join("l.b", "q.collector"),
    join("q.emitter", "b.minus"),
  );
  const joined = (lab: Lab, a: string, b: string) =>
    netlist(sceneOf(lab)).some((net) => net.split(" ").includes(a) && net.split(" ").includes(b));
  const type = fc.constantFrom("resistor", "npn", "potentiometer", "junction", "ground", "and");
  const place = fc.tuple(
    fc.double({ min: -60, max: 260, noNaN: true }),
    fc.double({ min: -60, max: 220, noNaN: true }),
  );
  await fc.assert(
    fc.property(type, place, fc.constantFrom(0, 90, 180, 270), (kind, at, rotation) => {
      const { lab, plan, id } = drop(base, kind, at, { rotation });
      if (plan.replaces) return;
      // The new part may stand between two points, but nobody is cut off.
      for (const [a, b] of sceneOf(base).connections) {
        const through = sceneOf(lab)
          .parts.filter((part) => part.id === id)
          .flatMap((part) => Object.keys(standardParts.find(part.type)?.ports ?? {}))
          .map((name) => `${id}.${name}`);
        const direct = joined(lab, a, b);
        const over =
          through.some((end) => joined(lab, a, end)) && through.some((end) => joined(lab, b, end));
        expect(direct || over).toBe(true);
      }
      // What can be dropped can also be saved. `run` has checked that.
      expect(sceneOf(lab).parts).toHaveLength(5);
    }),
    { numRuns: 300 },
  );
});
