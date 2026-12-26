import { JUNCTION, type Scene, splitEnd } from "@lab/model";

/** The names of all corners and branches of wires. */
export const cornersOf = (scene: Scene): Set<string> =>
  new Set(scene.parts.filter(({ type }) => type === JUNCTION).map(({ id }) => id));

/** The ends that wires from one connection point lead to, past all corners. */
export function reachedFrom(scene: Scene, end: string): string[] {
  const corners = cornersOf(scene);
  const seen = new Set([end]);
  const found: string[] = [];
  const queue = [end];
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    for (const [from, to] of scene.connections) {
      const next = from === at ? to : to === at ? from : undefined;
      if (next === undefined || seen.has(next)) continue;
      seen.add(next);
      if (corners.has(splitEnd(next)[0])) queue.push(next);
      else found.push(next);
    }
  }
  return found;
}
