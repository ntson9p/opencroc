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
    default:
      return false;
  }
}
