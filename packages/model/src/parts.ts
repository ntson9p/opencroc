import type { PartDefinition } from "./registry.ts";
import type { Part, Point, Scene } from "./schema.ts";

/** The joint of wires. It can be moved like a part, but has no size and no effect. */
export const JUNCTION = "circuit.junction";

/** "l1.current" gives ["l1", "current"]. */
export function splitEnd(end: string): [part: string, name: string] {
  const dot = end.indexOf(".");
  return [end.slice(0, dot), end.slice(dot + 1)];
}

const number = (part: Part, definition: PartDefinition, name: string): number => {
  const prop = definition.props[name];
  const value = part.props[name] ?? prop?.default;
  return typeof value === "number" ? value : 0;
};

/** Gates with two inputs are drawn half as high as those with four. */
const isSmallGate = (part: Part, { props }: PartDefinition): boolean =>
  props.inputs?.kind === "choice" && (part.props.inputs ?? props.inputs.default) === "two";

/** Width and height of a part. Some parts have properties for them. */
export function sizeOf(part: Part, definition: PartDefinition): Point {
  const [width, height] = definition.size;
  if (isSmallGate(part, definition)) return [width, height / 2];
  if (!definition.resize) return definition.size;
  const [across, down] = definition.resize;
  const w = number(part, definition, across);
  // A protractor is half as high as it is wide.
  if (down?.endsWith("/2")) return [w, w / 2];
  return [w, down === null ? height : number(part, definition, down)];
}

/**
 * The connection points that a part offers now. Chips hide their supply
 * unless it is wired by hand, and gates the inputs that they do not use. Points
 * with a wire are always shown.
 */
export function portsOf(
  part: Part,
  definition: PartDefinition,
  scene: Pick<Scene, "settings" | "connections">,
): string[] {
  const names = Object.keys(definition.ports);
  const { group, props } = definition;
  const hidden = new Set<string>();
  if ((group === "logic" || group === "blocks") && scene.settings.wiredLogicSupply !== true) {
    hidden.add("vcc").add("gnd");
  }
  if (props.inputs?.kind === "choice") {
    const inputs = part.props.inputs ?? props.inputs.default;
    if (inputs !== "four") hidden.add("in4");
    if (inputs === "two") hidden.add("in3");
  }
  if (hidden.size === 0) return names;
  const wired = new Set(scene.connections.flat());
  return names.filter((name) => !hidden.has(name) || wired.has(`${part.id}.${name}`));
}

/**
 * Which connection points are joined by wires: each point with a wire gets the
 * number of its net.
 */
export function netsOf({ connections }: Pick<Scene, "connections">): Map<string, number> {
  const parents = new Map<string, string>();
  const root = (end: string): string => {
    let at = end;
    for (let next = parents.get(at); next !== undefined && next !== at; next = parents.get(at)) {
      // Halving the way keeps later searches short.
      parents.set(at, parents.get(next) ?? next);
      at = next;
    }
    return at;
  };
  for (const [from, to] of connections) {
    for (const end of [from, to]) if (!parents.has(end)) parents.set(end, end);
    parents.set(root(from), root(to));
  }
  const numbers = new Map<string, number>();
  const nets = new Map<string, number>();
  for (const end of parents.keys()) {
    const top = root(end);
    let net = numbers.get(top);
    if (net === undefined) {
      net = numbers.size;
      numbers.set(top, net);
    }
    nets.set(end, net);
  }
  return nets;
}
