import { loadEngines } from "../../packages/engine-client/src/node.ts";
import {
  type Lab,
  type Part,
  type Scene,
  standardParts,
  toEngineScene,
  type Value,
} from "../../packages/model/src/index.ts";

/**
 * Circuits for the judge. It asks the engine itself, not the tools for agents: if these
 * gave a wrong answer, the agent and the judge would otherwise both believe it.
 */

/** A lab with one circuit. Wires look like "b1.plus - l1.a". */
export function circuit(
  title: string,
  parts: readonly (readonly [id: string, type: string, props?: Record<string, Value>])[],
  wires: readonly string[],
): Lab {
  return {
    format: "lab",
    version: 1,
    title: { en: title },
    level: "standard",
    seed: 1,
    scenes: [
      {
        id: "s1",
        subject: "circuit",
        settings: {},
        parts: parts.map(([id, type, props = {}], i) => ({
          id,
          type: `circuit.${type}`,
          at: [0, 60 * i],
          props,
        })),
        connections: wires.map((wire) => wire.split(" - ") as [string, string]),
        displays: [],
      },
    ],
  };
}

export const changed = (lab: Lab, change: (scene: Scene) => Scene): Lab => ({
  ...lab,
  scenes: lab.scenes.map((scene, i) => (i === 0 ? change(scene) : scene)),
});
export const withProps = (lab: Lab, id: string, props: Record<string, Value>): Lab =>
  changed(lab, (scene) => ({
    ...scene,
    parts: scene.parts.map((part) =>
      part.id === id ? { ...part, props: { ...part.props, ...props } } : part,
    ),
  }));
export const without = (lab: Lab, id: string): Lab =>
  changed(lab, (scene) => ({
    ...scene,
    parts: scene.parts.filter((part) => part.id !== id),
    connections: scene.connections.filter((ends) => !ends.some((end) => end.startsWith(`${id}.`))),
  }));

const TYPE = /^circuit\./;
/** Parts of the first scene, without wires, notes and such. */
export const partsOf = (lab: Lab): Part[] =>
  (lab.scenes[0]?.parts ?? []).filter(({ type }) => TYPE.test(type) && type !== "circuit.junction");
export const named = (lab: Lab, ...types: string[]): Part[] =>
  partsOf(lab).filter(({ type }) => types.includes(type.replace(TYPE, "")));
export const SUPPLIES = ["battery", "cell", "dcSupply"];

/** A property, also if it still has its default value. */
export function prop(part: Part, name: string): Value | undefined {
  return part.props[name] ?? standardParts.find(part.type)?.props[name]?.default;
}

export interface Run {
  /** Values at the end of each step, by quantity. */
  readonly rows: Readonly<Record<string, readonly number[]>>;
  readonly final: Readonly<Record<string, number>>;
  /** What is wrong at the end, such as "circuit.shortCircuit b1". */
  readonly notices: readonly string[];
}

/** Runs a lab from the beginning. */
export async function runLab(
  lab: Lab,
  quantities: readonly string[],
  seconds: number,
  steps = 1,
): Promise<Run> {
  const [scene] = lab.scenes;
  if (!scene) throw new Error("The lab is empty.");
  const session = (await loadEngines()).open(toEngineScene(lab, scene, standardParts));
  try {
    session.select({ quantities });
    const rows: Record<string, number[]> = Object.fromEntries(quantities.map((q) => [q, []]));
    for (let step = 1; step <= steps; step += 1) {
      const goal = Math.round((step * seconds * 1e9) / steps);
      let values: Float64Array | undefined;
      while (session.time < goal) values = session.advance(goal - session.time);
      quantities.forEach((name, i) => {
        rows[name]?.push(values?.[i] ?? Number.NaN);
      });
    }
    return {
      rows,
      final: Object.fromEntries(quantities.map((q) => [q, rows[q]?.at(-1) ?? Number.NaN])),
      notices: session.notices().map(({ code, part }) => `${code} ${part}`),
    };
  } finally {
    session.close();
  }
}
