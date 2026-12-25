import {
  applyCommands,
  type Command,
  checkLab,
  JUNCTION,
  type Lab,
  netsOf,
  type Part,
  type Point,
  type Scene,
  splitEnd,
  standardParts,
} from "@lab/model";
import { prepare, Router, type Words } from "@lab/render";
import { emptyLab } from "../src/labs.ts";

export const plainWords: Words = {
  title: (part) => part.id,
  text: (part) => part.text?.en ?? "",
  setting: (_, name) => name,
  reading: (value, unit) => `${value} ${unit}`,
  quantity: (name) => name,
  time: String,
  width: (text, size) => text.length * size * 0.5,
};

/** Runs commands and checks that the lab can still be saved and opened. */
export function run(lab: Lab, ...commands: readonly Command[]): Lab {
  const next = applyCommands(lab, commands, standardParts).lab;
  checkLab(JSON.parse(JSON.stringify(next)));
  return next;
}

const in1 = { scene: "scene1" } as const;
export const add = (id: string, type: string, at: Point, props = {}): Command => ({
  command: "addPart",
  ...in1,
  id,
  type: type.includes(".") ? type : `circuit.${type}`,
  at,
  props,
});
export const join = (from: string, to: string): Command => ({
  command: "connect",
  ...in1,
  from,
  to,
});
export const labOf = (...commands: Command[]): Lab => run(emptyLab({ en: "Test" }), ...commands);
export const sceneOf = (lab: Lab): Scene => lab.scenes[0] as Scene;
export const partOf = (lab: Lab, id: string): Part =>
  sceneOf(lab).parts.find((part) => part.id === id) as Part;
export const drawingOf = (scene: Scene) =>
  prepare(scene, standardParts, { style: "iec", words: plainWords, router: new Router() });

/** Which connection points of parts are joined, however the wires run: groups of names. */
export function netlist(scene: Scene): string[] {
  const corners = new Set(scene.parts.filter(({ type }) => type === JUNCTION).map(({ id }) => id));
  const groups = new Map<number, string[]>();
  for (const [end, net] of netsOf(scene)) {
    if (corners.has(splitEnd(end)[0])) continue;
    groups.set(net, [...(groups.get(net) ?? []), end]);
  }
  return [...groups.values()]
    .filter((ends) => ends.length > 1)
    .map((ends) => ends.sort().join(" "))
    .sort();
}
