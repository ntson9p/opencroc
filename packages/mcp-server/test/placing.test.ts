import { type Point, type Scene, sizeOf, splitEnd, standardParts } from "@lab/model";
import { describe, expect, test } from "vitest";
import { add, desk, LOOP, wires } from "./helpers.ts";

const { ask, build } = desk();
const sceneOf = async (lab: string): Promise<Scene> =>
  (await ask("export_lab", { lab })).json.scenes[0];

/** Boxes of all parts, with some room around them. */
function overlaps(scene: Scene): string[] {
  const boxes = scene.parts.map((part) => {
    const definition = standardParts.find(part.type);
    const [width, height] = definition ? sizeOf(part, definition) : [0, 0];
    const [w, h] = (part.rotation ?? 0) % 180 === 90 ? [height, width] : [width, height];
    const [x, y] = part.at;
    return { id: part.id, left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
  });
  return boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => `${a.id} ${b.id}`),
  );
}

const placeOf = (scene: Scene, id: string): Point =>
  scene.parts.find((part) => part.id === id)?.at ?? [Number.NaN, Number.NaN];

describe("parts without a place", () => {
  test("a series circuit: the supply above, the rest in one row in the order of the wires", async () => {
    const { lab } = await build([
      add("r1", "resistor"),
      add("b1", "battery"),
      add("l1", "lamp"),
      add("sw1", "switch"),
      ...wires("b1.plus - sw1.a", "sw1.b - r1.a", "r1.b - l1.a", "l1.b - b1.minus"),
    ]);
    const scene = await sceneOf(lab);
    const [b, s, r, l] = ["b1", "sw1", "r1", "l1"].map((id) => placeOf(scene, id));
    expect(b?.[1]).toBeLessThan(r?.[1] ?? 0);
    expect(new Set([s?.[1], r?.[1], l?.[1]]).size).toBe(1);
    // From the plus, which lies on the left side of the battery.
    expect((s?.[0] ?? 0) < (r?.[0] ?? 0) && (r?.[0] ?? 0) < (l?.[0] ?? 0)).toBe(true);
    expect(overlaps(scene)).toEqual([]);
  });

  test("parallel branches are rows below each other", async () => {
    const { lab } = await build([
      add("b1", "battery"),
      add("l1", "lamp"),
      add("l2", "lamp"),
      ...wires("b1.plus - l1.a", "b1.plus - l2.a", "l1.b - b1.minus", "l2.b - b1.minus"),
    ]);
    const scene = await sceneOf(lab);
    const [one, two] = [placeOf(scene, "l1"), placeOf(scene, "l2")];
    expect(one[0]).toBe(two[0]);
    expect(one[1]).not.toBe(two[1]);
    expect(overlaps(scene)).toEqual([]);
  });

  test("a part that is wired the other way round is mirrored", async () => {
    const { lab } = await build([
      add("b1", "battery"),
      add("r1", "resistor"),
      add("d1", "diode"),
      ...wires("b1.plus - r1.a", "r1.b - d1.cathode", "d1.anode - b1.minus"),
    ]);
    const scene = await sceneOf(lab);
    const diode = scene.parts.find(({ id }) => id === "d1");
    expect(diode?.flipped === true || diode?.rotation === 180).toBe(true);
  });

  test("they are laid out again when the wires come later", async () => {
    const { lab } = await build([add("b1", "battery"), add("l1", "lamp"), add("r1", "resistor")]);
    await ask("edit_lab", {
      lab,
      commands: wires("b1.plus - r1.a", "r1.b - l1.a", "l1.b - b1.minus"),
    });
    const scene = await sceneOf(lab);
    expect(placeOf(scene, "r1")[1]).toBe(placeOf(scene, "l1")[1]);
    expect(placeOf(scene, "r1")[0]).toBeLessThan(placeOf(scene, "l1")[0]);
  });

  test("a place that somebody chose stays", async () => {
    const { lab } = await build([
      { ...add("b1", "battery"), at: [500, 300] },
      add("l1", "lamp"),
      ...wires("b1.plus - l1.a", "l1.b - b1.minus"),
    ]);
    await ask("edit_lab", { lab, commands: [{ command: "movePart", part: "l1", at: [505, 400] }] });
    await ask("edit_lab", { lab, commands: [add("r1", "resistor")] });
    const scene = await sceneOf(lab);
    expect(placeOf(scene, "b1")).toEqual([500, 300]);
    expect(placeOf(scene, "l1")).toEqual([505, 400]);
    expect(overlaps(scene)).toEqual([]);
  });

  test("parts of an opened lab are never moved", async () => {
    const { lab } = await build(LOOP);
    const { json } = await ask("export_lab", { lab });
    const opened = await ask("create_lab", { lab: json });
    await ask("edit_lab", { lab: opened.lab, commands: [add("l1", "lamp")] });
    const scene = await sceneOf(opened.lab);
    for (const part of json.scenes[0].parts) expect(placeOf(scene, part.id)).toEqual(part.at);
    expect(overlaps(scene)).toEqual([]);
  });

  test("large circuits do not overlap", async () => {
    const chips = ["timer555", "npn", "relayDpdt", "adder", "ground", "and", "shiftRegister"];
    const { lab } = await build([
      add("b1", "battery"),
      ...chips.map((type, i) => add(`u${i}`, type)),
      ...Array.from({ length: 30 }, (_, i) => add(`r${i}`, "resistor")),
      ...Array.from({ length: 29 }, (_, i) => wires(`r${i}.b - r${i + 1}.a`)).flat(),
      ...wires("b1.plus - r0.a", "r29.b - b1.minus", "u1.base - r3.b", "u0.vcc - b1.plus"),
      { command: "addPart", type: "common.text", text: "Note" },
    ]);
    const scene = await sceneOf(lab);
    expect(overlaps(scene)).toEqual([]);
    const loops = scene.connections.filter(([a, b]) => splitEnd(a)[0] === splitEnd(b)[0]);
    expect(loops).toEqual([]);
  });
});
