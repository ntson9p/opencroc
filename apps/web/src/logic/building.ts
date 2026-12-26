import {
  COMMON,
  type Command,
  freeId,
  JUNCTION,
  type Part,
  type Point,
  partnersFor,
  portsOf,
  type Registry,
  type Scene,
  splitEnd,
} from "@lab/model";
import { type Box, boxOf, type Drawing, type DrawnWire, place, turnOf, wireAt } from "@lab/render";
import { cornersBetween, Wiring } from "./wiring.ts";

/** Parts snap to this grid, in millimetres. */
export const GRID = 5;
/** How close a connection point must come to another one. */
const JOIN = 6;
/** How close the centre of a part must come to a wire. */
const INSERT = 6;
/** How close the centres of two parts must come. */
const REPLACE = 8;
/** Places that are so near to each other look like one, in millimetres. */
const SAME_PLACE = 0.5;

export function snap([x, y]: Point, free: boolean): Point {
  // Dividing by a whole number keeps files tidy: 0.3, not 0.30000000000000004.
  const round = (value: number) =>
    free ? Math.round(value * 10) / 10 : Math.round(value / GRID) * GRID;
  // Adding 0 turns -0 into 0.
  return [round(x) + 0, round(y) + 0];
}

/** What happens if the user lets go now. */
export interface Plan {
  /** The parts at their new places, for a preview. */
  readonly parts: readonly Part[];
  readonly commands: readonly Command[];
  /** The part that would be replaced. The user is asked first. */
  readonly replaces?: string;
  /** If the user wants to keep both. */
  readonly otherwise?: readonly Command[];
}

interface Bench {
  readonly scene: Scene;
  readonly parts: Registry;
  /** The scene as it was before the move. */
  readonly drawing: Drawing;
}

/** The connection points of a part that have no wire. */
function freePorts({ scene, parts }: Bench, part: Part): { name: string; at: Point }[] {
  const definition = parts.find(part.type);
  if (!definition || part.type === JUNCTION) return [];
  const wired = new Set(scene.connections.flat());
  const base = { at: part.at, turn: turnOf(part) };
  return portsOf(part, definition, scene)
    .filter((name) => !wired.has(`${part.id}.${name}`))
    .map((name) => ({ name, at: place(base, definition.ports[name] ?? [0, 0]) }));
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const moved = (part: Part, by: Point): Part => ({
  ...part,
  at: [tidy(part.at[0] + by[0]), tidy(part.at[1] + by[1])],
});
const tidy = (value: number) => Math.round(value * 1000) / 1000 + 0;

/**
 * Decides what happens to parts that are dragged to a new place: whether they
 * snap to the grid, join other parts, go into a wire, or replace a part. `parts`
 * are at the exact place of the pointer. A new part has a free name already.
 */
export function planDrop(
  bench: Bench,
  parts: readonly Part[],
  options: { readonly isNew: boolean; readonly free: boolean },
): Plan {
  const { scene } = bench;
  const [first] = parts;
  if (!first) return { parts: [], commands: [] };
  const grid = snap(first.at, options.free);
  const onGrid = parts.map((part) => moved(part, [grid[0] - first.at[0], grid[1] - first.at[1]]));
  const toCommands = (list: readonly Part[]): Command[] =>
    list.flatMap((part): Command[] => {
      const { id, type, at, rotation, flipped, props, text } = part;
      const turn = rotation === undefined ? {} : { rotation };
      if (options.isNew) {
        const more = { ...(flipped ? { flipped } : {}), ...(text ? { text } : {}) };
        return [{ command: "addPart", scene: scene.id, id, type, at, ...turn, ...more, props }];
      }
      return [{ command: "movePart", scene: scene.id, part: id, at, ...turn }];
    });
  if (options.free) return { parts: onGrid, commands: toCommands(onGrid) };

  if (parts.length === 1) {
    const replaced = planReplace(bench, first, options.isNew);
    if (replaced) return { ...replaced, otherwise: toCommands(onGrid) };
  }

  const shift = joiningShift(bench, parts);
  if (shift) {
    const joined = parts.map((part) => moved(part, shift));
    const others = pointsOf(bench.drawing, new Set(parts.map(({ id }) => id)));
    const pairs = joined.flatMap((part) =>
      freePorts(bench, part).flatMap(({ name, at }) =>
        others
          .filter((other) => distance(at, other.at) < 0.01)
          .slice(0, 1)
          .map(({ end }) => ({ part, name, end })),
      ),
    );
    const [only] = pairs;
    const commands =
      (parts.length === 1 && pairs.length === 1 && only && planThrough(bench, only)) ||
      pairs.map(
        ({ part, name, end }): Command => ({
          command: "connect",
          scene: scene.id,
          from: `${part.id}.${name}`,
          to: end,
        }),
      );
    return { parts: joined, commands: [...toCommands(joined), ...commands] };
  }

  if (parts.length === 1) {
    const inserted = planInsert(bench, first, onGrid[0] ?? first);
    if (inserted) {
      const { part, commands } = inserted;
      return { parts: [part], commands: [...toCommands([part]), ...commands] };
    }
  }
  return { parts: onGrid, commands: toCommands(onGrid) };
}

/** All connection points and corners that a moved part could join. */
function pointsOf(drawing: Drawing, without: ReadonlySet<string>): { end: string; at: Point }[] {
  return drawing.parts
    .filter(({ id }) => !without.has(id))
    .flatMap((part) =>
      part.type === JUNCTION
        ? [{ end: `${part.id}.point`, at: part.at }]
        : part.ports.map(({ name, at }) => ({ end: `${part.id}.${name}`, at })),
    );
}

/** How far the parts have to jump so that the nearest two points meet. */
function joiningShift(bench: Bench, parts: readonly Part[]): Point | undefined {
  const others = pointsOf(bench.drawing, new Set(parts.map(({ id }) => id)));
  let best: Point | undefined;
  let least = JOIN;
  for (const part of parts) {
    for (const { at } of freePorts(bench, part)) {
      for (const other of others) {
        const far = distance(at, other.at);
        if (far > least || (far === least && best)) continue;
        least = far;
        best = [other.at[0] - at[0], other.at[1] - at[1]];
      }
    }
  }
  return best;
}

function planReplace(bench: Bench, part: Part, isNew: boolean): Plan | undefined {
  const { scene, parts } = bench;
  const definition = parts.find(part.type);
  if (!definition || definition.subject === COMMON || part.type === JUNCTION) return undefined;
  const wired = scene.connections.some((ends) => ends.some((end) => splitEnd(end)[0] === part.id));
  if (Object.keys(definition.ports).length === 0 || wired) return undefined;
  const old = scene.parts.find((one) => {
    if (one.id === part.id || one.locked || distance(one.at, part.at) > REPLACE) return false;
    const known = parts.find(one.type);
    return (
      known !== undefined &&
      known.subject === definition.subject &&
      known.type !== JUNCTION &&
      // Putting a second equal part there must have another reason.
      (known.type !== definition.type || !isNew) &&
      Object.keys(known.ports).length > 0 &&
      partnersFor(scene, one, definition, parts) !== undefined
    );
  });
  if (!old) return undefined;
  const { rotation, flipped } = old;
  const target = { scene: scene.id, part: old.id };
  const shown: Part = {
    ...part,
    at: old.at,
    ...(rotation === undefined ? {} : { rotation }),
    ...(flipped === undefined ? {} : { flipped }),
  };
  const { id } = part;
  // What shows or controls a loose part stays with it.
  if (!isNew) {
    const commands: Command[] = [{ command: "replacePart", ...target, with: id }];
    return { parts: [shown], commands, replaces: old.id };
  }
  const commands: Command[] = [
    { command: "replacePart", ...target, type: part.type, id },
    ...Object.entries(part.props).map(
      ([name, value]): Command => ({
        command: "setProp",
        scene: scene.id,
        part: id,
        name,
        value,
      }),
    ),
  ];
  return { parts: [shown], commands, replaces: old.id };
}

/** How far along a wire its nearest place to a point is, and how far away the point. */
function along({ points }: DrawnWire, at: Point): { readonly way: number; readonly far: number } {
  let before = 0;
  let best = { way: 0, far: Number.POSITIVE_INFINITY };
  for (const [index, b] of points.slice(1).entries()) {
    const a = points[index] ?? b;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const share = ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / length ** 2;
    const inside = Math.min(Math.max(share, 0), 1);
    const far = distance(at, [a[0] + dx * inside, a[1] + dy * inside]);
    if (far < best.far) best = { way: before + length * inside, far };
    before += length;
  }
  return best;
}

function planInsert(
  bench: Bench,
  exact: Part,
  onGrid: Part,
): { readonly part: Part; readonly commands: readonly Command[] } | undefined {
  const { scene, parts } = bench;
  const wires = bench.drawing.wires.filter(({ from, to }) =>
    [from, to].every((end) => splitEnd(end)[0] !== exact.id),
  );
  const near = wireAt({ ...bench.drawing, wires }, exact.at, INSERT);
  const definition = parts.find(exact.type);
  if (!near || !definition) return undefined;
  let part = onGrid;
  const free = freePorts(bench, exact);
  const all = portsOf(exact, definition, scene).length;
  if (all === 2) {
    if (free.length !== 2) return undefined;
    const rotation = exact.rotation ?? 0;
    // Half turns stay, because they decide which way round the part is.
    const fits = rotation % 180 === (near.level ? 0 : 90);
    const next = fits
      ? rotation
      : rotation % 90 === 0
        ? (rotation + 90) % 360
        : near.level
          ? 0
          : 90;
    part = {
      ...onGrid,
      ...(next === rotation ? {} : { rotation: next }),
      at: near.level ? [onGrid.at[0], near.at[1]] : [near.at[0], onGrid.at[1]],
    };
  }
  const on = freePorts(bench, part)
    .map(({ name, at }) => ({ name, at, ...along(near.wire, at) }))
    .filter(({ far }) => all === 2 || far < GRID / 2)
    .sort((a, b) => a.way - b.way);
  const [first, second] = on;
  if (on.length !== 2 || !first || !second) return undefined;
  const { from, to } = near.wire;
  const places = [near.at, first.at, second.at];
  const [before, behind] = [from, to].map((end) => bundle(wires, near.wire, end, places));
  const isBehind = (behind?.length ?? 0) > (before?.length ?? 0);
  const commands = isBehind
    ? intoWires(bench, part, to, [second.name, first.name], behind ?? [])
    : intoWires(bench, part, from, [first.name, second.name], before ?? []);
  return { part, commands };
}

/**
 * This wire and all others that begin or end at the same connection point and lie on top of
 * it at these places, so people see one wire. Places beside the wire do not count, because a
 * part near a corner reaches past it.
 */
function bundle(
  wires: readonly DrawnWire[],
  wire: DrawnWire,
  end: string,
  places: readonly Point[],
): readonly DrawnWire[] {
  const isOn = (one: DrawnWire, at: Point) => along(one, at).far < SAME_PLACE;
  const shared = places.filter((at) => isOn(wire, at));
  return wires.filter(
    (one) =>
      one === wire || ((one.from === end || one.to === end) && shared.every((at) => isOn(one, at))),
  );
}

/** Puts a part between a connection point and all these wires, which begin or end there. */
function intoWires(
  { scene, parts }: Bench,
  { id }: Part,
  start: string,
  [near, far]: readonly [string, string],
  wires: readonly DrawnWire[],
): readonly Command[] {
  const wiring = new Wiring(scene, parts);
  for (const { from, to } of wires) wiring.cut([from, to]);
  wiring.join(start, `${id}.${near}`);
  for (const { from, to } of wires) wiring.join(`${id}.${far}`, from === start ? to : from);
  return wiring.commands;
}

/**
 * A part whose one end was put on a connection point may lie on a wire that begins there.
 * Then it goes into that wire. Otherwise it would only touch, but look as if it were part
 * of the circuit.
 */
function planThrough(
  bench: Bench,
  { part, name, end }: { readonly part: Part; readonly name: string; readonly end: string },
): readonly Command[] | undefined {
  const free = freePorts(bench, part);
  const far = free.find((one) => one.name !== name);
  if (free.length !== 2 || !far) return undefined;
  const wires = bench.drawing.wires.filter(
    ({ from, to }) =>
      (from === end || to === end) && [from, to].every((one) => splitEnd(one)[0] !== part.id),
  );
  const near = wireAt({ ...bench.drawing, wires }, part.at, INSERT);
  if (!near) return undefined;
  const all = bundle(wires, near.wire, end, [near.at, far.at]);
  return intoWires(bench, part, end, [name, far.name], all);
}

/** The nearest place around `at` where nothing lies yet. Of two equally near ones, the right or lower. */
export function freePlace(drawing: Drawing, at: Point, [width, height]: Point): Point {
  // A part on a wire that it is not connected to would look as if it were.
  const lines = drawing.wires.flatMap(({ points }) =>
    points.slice(1).map((to, index): Box => {
      const from = points[index] ?? to;
      return {
        left: Math.min(from[0], to[0]) - GRID,
        right: Math.max(from[0], to[0]) + GRID,
        top: Math.min(from[1], to[1]) - GRID,
        bottom: Math.max(from[1], to[1]) + GRID,
      };
    }),
  );
  const boxes = [...drawing.parts.map(boxOf), ...lines];
  const step = [Math.max(width + 10, 50), Math.max(height + 20, 50)] as const;
  const clear = ([x, y]: Point) =>
    boxes.every(
      (box) =>
        x + width / 2 <= box.left ||
        x - width / 2 >= box.right ||
        y + height / 2 <= box.top ||
        y - height / 2 >= box.bottom,
    );
  for (let ring = 0; ring < 30; ring += 1) {
    const ways: Point[] = [];
    for (let row = ring; row >= -ring; row -= 1) {
      for (let column = ring; column >= -ring; column -= 1) {
        if (Math.max(Math.abs(row), Math.abs(column)) !== ring) continue;
        ways.push([column * step[0], row * step[1]]);
      }
    }
    ways.sort((a, b) => Math.hypot(...a) - Math.hypot(...b) || b[0] - a[0] || b[1] - a[1]);
    for (const [dx, dy] of ways) {
      const place = snap([at[0] + dx, at[1] + dy], false);
      if (clear(place)) return place;
    }
  }
  return snap(at, false);
}

export type Side = "left" | "centre" | "right" | "top" | "middle" | "bottom";

/** Lines up parts. Everything refers to the box around all of them. */
export function align(
  scene: Scene,
  drawing: Drawing,
  ids: ReadonlySet<string>,
  side: Side,
): Command[] {
  const boxes = drawing.parts
    .filter(({ id, type }) => ids.has(id) && type !== JUNCTION)
    .map((part) => ({ part, box: boxOf(part) }));
  const all: Box = {
    left: Math.min(...boxes.map(({ box }) => box.left)),
    right: Math.max(...boxes.map(({ box }) => box.right)),
    top: Math.min(...boxes.map(({ box }) => box.top)),
    bottom: Math.max(...boxes.map(({ box }) => box.bottom)),
  };
  return boxes.flatMap(({ part, box }): Command[] => {
    const [x, y] = part.at;
    const [dx, dy] = {
      left: [all.left - box.left, 0],
      right: [all.right - box.right, 0],
      centre: [(all.left + all.right) / 2 - (box.left + box.right) / 2, 0],
      top: [0, all.top - box.top],
      bottom: [0, all.bottom - box.bottom],
      middle: [0, (all.top + all.bottom) / 2 - (box.top + box.bottom) / 2],
    }[side] as [number, number];
    if (dx === 0 && dy === 0) return [];
    const at: Point = [tidy(x + dx), tidy(y + dy)];
    return [{ command: "movePart", scene: scene.id, part: part.id, at }];
  });
}

/** Copied parts, with the wires between them. */
export interface Clip {
  readonly subject: string;
  readonly parts: readonly Part[];
  readonly connections: Scene["connections"];
}

export function copy(scene: Scene, ids: ReadonlySet<string>): Clip | undefined {
  const all = new Set([...ids, ...cornersBetween(scene, ids)]);
  const connections = scene.connections.filter((ends) =>
    ends.every((end) => all.has(splitEnd(end)[0])),
  );
  // A corner without a wire would only be a dot.
  const wired = new Set(connections.flat().map((end) => splitEnd(end)[0]));
  const parts = scene.parts.filter(
    ({ id, type }) => all.has(id) && (type !== JUNCTION || wired.has(id)),
  );
  if (parts.every(({ type }) => type === JUNCTION)) return undefined;
  return { subject: scene.subject, parts, connections };
}

/** How far copies have to be moved, so that their middle is at a place. */
export function wayTo({ parts }: Clip, at: Point): Point {
  const solid = parts.filter(({ type }) => type !== JUNCTION);
  const middle = (axis: 0 | 1) => {
    const values = solid.map((part) => part.at[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  };
  return snap([at[0] - middle(0), at[1] - middle(1)], false);
}

/** Commands that add the copied parts under new names, and those names. */
export function paste(
  scene: Scene,
  parts: Registry,
  clip: Clip,
  by: Point,
): { readonly commands: Command[]; readonly ids: string[] } {
  const names = new Map<string, string>();
  const commands: Command[] = [];
  let target = scene;
  for (const part of clip.parts) {
    const id = freeId(target, part.type, parts);
    names.set(part.id, id);
    target = { ...target, parts: [...target.parts, { ...part, id }] };
  }
  const later: Command[] = [];
  /** Whether a part that is already there has such a value. In another scene, it may be another kind. */
  const has = (id: string, key: string, kind: "quantity" | "property") => {
    const part = scene.parts.find((one) => one.id === id);
    const definition = part && parts.find(part.type);
    const table = kind === "quantity" ? definition?.quantities : definition?.props;
    return table !== undefined && Object.hasOwn(table, key);
  };
  for (const part of clip.parts) {
    const id = names.get(part.id) ?? part.id;
    const definition = parts.find(part.type);
    const props: Record<string, Part["props"][string]> = {};
    for (const [name, value] of Object.entries(part.props)) {
      const { kind } = definition?.props[name] ?? {};
      if ((kind !== "quantity" && kind !== "property") || typeof value !== "string" || !value) {
        props[name] = value;
        continue;
      }
      // Copies belong to the copies of their parts, if there are any.
      const [about, key] = splitEnd(value);
      const next = names.get(about);
      if (next === undefined && !has(about, key, kind)) continue;
      // The other part may not exist yet.
      const reference = `${next ?? about}.${key}`;
      later.push({ command: "setProp", scene: scene.id, part: id, name, value: reference });
    }
    const { type, at, rotation, flipped, text } = part;
    commands.push({
      command: "addPart",
      scene: scene.id,
      id,
      type,
      at: [tidy(at[0] + by[0]), tidy(at[1] + by[1])],
      ...(rotation === undefined ? {} : { rotation }),
      ...(flipped === undefined ? {} : { flipped }),
      ...(text === undefined ? {} : { text }),
      props,
    });
  }
  const renamed = (end: string) => {
    const [id, name] = splitEnd(end);
    return `${names.get(id) ?? id}.${name}`;
  };
  for (const [from, to] of clip.connections) {
    commands.push({
      command: "connect",
      scene: scene.id,
      from: renamed(from),
      to: renamed(to),
    });
  }
  const ids = clip.parts.filter(({ type }) => type !== JUNCTION).map(({ id }) => id);
  return { commands: [...commands, ...later], ids: ids.map((id) => names.get(id) ?? id) };
}

/** Turns several parts together, or one on the spot. */
export function turn(scene: Scene, ids: ReadonlySet<string>): Command[] {
  const all = new Set([...ids, ...(ids.size > 1 ? cornersBetween(scene, ids) : [])]);
  const parts = scene.parts.filter(({ id }) => all.has(id));
  const solid = parts.filter(({ type }) => type !== JUNCTION);
  const middle = (axis: 0 | 1) => {
    const values = solid.map(({ at }) => at[axis]);
    return Math.round((Math.min(...values) + Math.max(...values)) / 2 / GRID) * GRID;
  };
  const [cx, cy] = [middle(0), middle(1)];
  return parts.map((part): Command => {
    const [x, y] = part.at;
    const at: Point = parts.length === 1 ? part.at : [tidy(cx - (y - cy)), tidy(cy + (x - cx))];
    const target = { command: "movePart", scene: scene.id, part: part.id, at } as const;
    if (part.type === JUNCTION) return target;
    return { ...target, rotation: ((part.rotation ?? 0) + 90) % 360 };
  });
}

/** Mirrors left and right. */
export function flip(scene: Scene, ids: ReadonlySet<string>): Command[] {
  const all = new Set([...ids, ...(ids.size > 1 ? cornersBetween(scene, ids) : [])]);
  const parts = scene.parts.filter(({ id }) => all.has(id));
  const values = parts.filter(({ type }) => type !== JUNCTION).map(({ at }) => at[0]);
  const sum = Math.round((Math.min(...values) + Math.max(...values)) / GRID) * GRID;
  return parts.map((part): Command => {
    const at: Point = parts.length === 1 ? part.at : [tidy(sum - part.at[0]), part.at[1]];
    const target = { command: "movePart", scene: scene.id, part: part.id, at } as const;
    if (part.type === JUNCTION) return target;
    // On the bench, a mirrored part turns the other way round.
    const rotation = part.rotation ?? 0;
    const other = rotation % 180 === 0 ? {} : { rotation: 360 - rotation };
    return { ...target, flipped: !part.flipped, ...other };
  });
}
