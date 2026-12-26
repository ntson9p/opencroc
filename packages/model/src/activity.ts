import { netsOf, splitEnd } from "./parts.ts";
import type { Registry } from "./registry.ts";
import type { Check, Scene } from "./schema.ts";

/**
 * Whether a check of an activity is true now. `measure` gives the present value
 * of a quantity, if there is one.
 */
export function checkHolds(
  check: Check,
  scene: Scene,
  parts: Registry,
  measure: (quantity: string) => number | undefined,
): boolean {
  switch (check.type) {
    case "value": {
      const {
        quantity = "",
        min = Number.NEGATIVE_INFINITY,
        max = Number.POSITIVE_INFINITY,
      } = check;
      const value = measure(quantity);
      return value !== undefined && value >= min && value <= max;
    }
    case "connected": {
      const { from = "", to = "" } = check;
      const nets = netsOf(scene);
      const net = nets.get(from);
      return net !== undefined && net === nets.get(to);
    }
    case "property": {
      const [id, name] = splitEnd(check.property ?? "");
      const part = scene.parts.find((one) => one.id === id);
      const prop = part && parts.find(part.type)?.props[name];
      return part !== undefined && (part.props[name] ?? prop?.default) === check.value;
    }
    case "parts": {
      const { part = "", count = 1 } = check;
      const wanted = parts.find(part)?.type ?? part;
      const found = scene.parts.filter(({ type }) => (parts.find(type)?.type ?? type) === wanted);
      return found.length >= count;
    }
    case "loop":
      return isLoop(check.parts ?? [], scene, parts);
    case "whole":
      return scene.parts.every(({ id, type }) => {
        const canBreak = parts.find(type)?.quantities.broken !== undefined;
        // What nobody knows, because nothing could be calculated, does not count as whole.
        return !canBreak || (measure(`${id}.broken`) ?? 1) <= 0;
      });
    case "rows": {
      const { table, count = 1 } = check;
      const { rows = [] } = scene.displays.find(({ id }) => id === table) ?? {};
      const filled = rows.filter((row) => row.some((cell) => cell !== null));
      // Recording the same values again is no new measurement.
      return new Set(filled.map((row) => row.join())).size >= count;
    }
    default:
      return false;
  }
}

const SWITCH = "circuit.switch";

/** Whether these parts, and only wires or closed switches between them, form one closed loop. */
function isLoop(ids: readonly string[], scene: Scene, parts: Registry): boolean {
  const closed = scene.parts.filter(
    ({ id, type, props }) =>
      parts.find(type)?.type === SWITCH && props.closed === true && !ids.includes(id),
  );
  const joined = closed.map(({ id }) => [`${id}.a`, `${id}.b`] as const);
  const nets = netsOf({ connections: [...scene.connections, ...joined] });
  /** The two nets that each part joins. */
  const links = ids.map((id) => {
    const part = scene.parts.find((one) => one.id === id);
    const definition = part && parts.find(part.type);
    const ports = definition ? Object.keys(definition.ports) : [];
    return ports.map((port) => nets.get(`${id}.${port}`));
  });
  const whole = links.every(
    ([a, b, ...more]) => a !== undefined && b !== undefined && a !== b && more.length === 0,
  );
  if (!whole || links.length < 2) return false;
  // Go from part to part until the beginning is reached. Each part is passed once.
  const left = new Set(links.slice(1));
  const [start, first] = links[0] ?? [];
  let at = first;
  while (left.size > 0) {
    const [next, ...others] = [...left].filter((link) => link.includes(at));
    if (!next || others.length > 0) return false;
    left.delete(next);
    at = next[0] === at ? next[1] : next[0];
  }
  return at === start;
}
