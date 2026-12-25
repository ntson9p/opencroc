import {
  type Command,
  freeId,
  JUNCTION,
  type Point,
  type Registry,
  type Scene,
  splitEnd,
} from "@lab/model";

export type Wire = readonly [from: string, to: string];

/** Where a wire begins or ends. */
export type WireEnd =
  | { readonly kind: "port"; readonly end: string }
  | { readonly kind: "wire"; readonly wire: Wire; readonly at: Point }
  | { readonly kind: "corner"; readonly at: Point };

const cornersOf = (scene: Scene): Set<string> =>
  new Set(scene.parts.filter(({ type }) => type === JUNCTION).map(({ id }) => id));

export const isSameWire = (a: Wire, b: Wire): boolean => a.includes(b[0]) && a.includes(b[1]);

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

/**
 * All pieces of a wire: from one part or branch to the next, past corners that
 * only bend it. People see this as one wire.
 */
export function wholeWire(scene: Scene, wire: Wire): Wire[] {
  const corners = cornersOf(scene);
  const pieces = new Set<Wire>();
  const follow = (piece: Wire) => {
    if (pieces.has(piece)) return;
    pieces.add(piece);
    for (const end of piece) {
      if (!corners.has(splitEnd(end)[0])) continue;
      const here = scene.connections.filter((one) => one.includes(end));
      if (here.length === 2) for (const one of here) follow(one);
    }
  };
  const start = scene.connections.find((one) => isSameWire(one, wire));
  if (start) follow(start);
  return [...pieces];
}

/** Corners that only connect these parts. They belong to the group when it is moved or copied. */
export function cornersBetween(scene: Scene, ids: ReadonlySet<string>): Set<string> {
  const between = cornersOf(scene);
  const partOf = (end: string) => splitEnd(end)[0];
  for (let changed = true; changed; ) {
    changed = false;
    for (const [from, to] of scene.connections) {
      for (const [one, other] of [
        [partOf(from), partOf(to)],
        [partOf(to), partOf(from)],
      ] as const) {
        if (between.has(one) && !between.has(other) && !ids.has(other)) {
          between.delete(one);
          changed = true;
        }
      }
    }
  }
  // Corners in empty space that lead nowhere do not belong to anybody.
  const touched = new Set(scene.connections.flat().map(partOf));
  return new Set([...between].filter((id) => touched.has(id) && ids.size > 0));
}

export function removeWire(scene: Scene, wire: Wire): Command[] {
  return wholeWire(scene, wire).map(([from, to]) => ({
    command: "disconnect",
    scene: scene.id,
    from,
    to,
  }));
}

/**
 * Removes parts and branches together with the wires that lead to them. Without a
 * corner that only bends it, a wire is straight there.
 */
export function removeParts(scene: Scene, ids: readonly string[]): Command[] {
  const gone = new Set(ids);
  const corners = cornersOf(scene);
  const commands: Command[] = [];
  const removed = new Set<Wire>();
  const ways = new Map<string, number>();
  for (const id of scene.connections.flat().map((end) => splitEnd(end)[0])) {
    ways.set(id, (ways.get(id) ?? 0) + 1);
  }
  const bends = (id: string) => corners.has(id) && (ways.get(id) ?? 0) < 3;
  for (const wire of scene.connections) {
    const parts = wire.map((end) => splitEnd(end)[0]);
    if (!parts.some((id) => gone.has(id) && !bends(id))) continue;
    for (const piece of wholeWire(scene, wire)) {
      if (removed.has(piece)) continue;
      removed.add(piece);
      commands.push({ command: "disconnect", scene: scene.id, from: piece[0], to: piece[1] });
    }
  }
  const old = scene.connections.filter((wire) => !removed.has(wire));
  let left: readonly Wire[] = old;
  for (const id of gone) {
    const point = `${id}.point`;
    const here = corners.has(id) ? left.filter((wire) => wire.includes(point)) : [];
    // A corner disappears by itself with its last wire.
    if (corners.has(id) && here.length === 0 && ways.has(id)) continue;
    commands.push({ command: "removePart", scene: scene.id, part: id });
    const [from, to] = here.map((wire) => (wire[0] === point ? wire[1] : wire[0]));
    left = left.filter((wire) => !here.includes(wire));
    if (from !== undefined && to !== undefined && from !== to) left = [...left, [from, to]];
  }
  const joins = left
    .filter((wire) => !old.includes(wire))
    .map(([from, to]): Command => ({ command: "connect", scene: scene.id, from, to }));
  return [...commands, ...joins];
}

/** Collects commands that also need new corners with free names. */
export class Wiring {
  readonly commands: Command[] = [];
  readonly #parts: Registry;
  /** As it will be, as far as names matter. */
  #scene: Scene;

  constructor(scene: Scene, parts: Registry) {
    this.#scene = scene;
    this.#parts = parts;
  }

  /** Puts a corner on the bench and gives its connection point. */
  corner(at: Point): string {
    const id = freeId(this.#scene, JUNCTION, this.#parts);
    const part = { id, type: JUNCTION, at, props: {} };
    this.#scene = { ...this.#scene, parts: [...this.#scene.parts, part] };
    this.commands.push({ command: "addPart", scene: this.#scene.id, id, type: JUNCTION, at });
    return `${id}.point`;
  }

  /** Puts a corner into a wire. */
  split([from, to]: Wire, at: Point): string {
    const corner = this.corner(at);
    this.cut([from, to]);
    this.join(from, corner);
    this.join(corner, to);
    return corner;
  }

  cut(wire: Wire): void {
    const { id: scene, connections } = this.#scene;
    this.#scene = {
      ...this.#scene,
      connections: connections.filter((one) => !isSameWire(one, wire)),
    };
    this.commands.push({ command: "disconnect", scene, from: wire[0], to: wire[1] });
  }

  join(from: string, to: string): void {
    const { id: scene, connections } = this.#scene;
    if (from === to || connections.some((one) => isSameWire(one, [from, to]))) return;
    this.#scene = { ...this.#scene, connections: [...connections, [from, to]] };
    this.commands.push({ command: "connect", scene, from, to });
  }

  /** The connection point for a place where a wire begins or ends. */
  at(place: WireEnd): string {
    if (place.kind === "port") return place.end;
    if (place.kind === "corner") return this.corner(place.at);
    // Both ends of a new wire may lie on the same old one, which is split by the first.
    const known = this.#scene.connections.some((one) => isSameWire(one, place.wire));
    return known ? this.split(place.wire, place.at) : this.corner(place.at);
  }
}

/** A new wire, with corners in between. */
export function addWire(
  scene: Scene,
  parts: Registry,
  from: WireEnd,
  corners: readonly Point[],
  to: WireEnd,
): Command[] {
  const wiring = new Wiring(scene, parts);
  let last = wiring.at(from);
  for (const at of corners) {
    const next = wiring.corner(at);
    wiring.join(last, next);
    last = next;
  }
  wiring.join(last, wiring.at(to));
  return wiring.commands;
}
