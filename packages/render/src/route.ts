import type { Point } from "@lab/model";
import type { Box } from "./view.ts";

/** One end of a wire. */
export interface End {
  readonly at: Point;
  /** The direction in which the wire should leave its part. Corners have none. */
  readonly out: Point | undefined;
}

export type Segment = readonly [Point, Point];

/** How far wires stay away from parts and from each other, in millimetres. */
const GAP = 5;
/** Wires go straight for this long before their first bend. */
const STUB = 10;
/** What a route costs besides its length, in millimetres. */
const BEND = 12;
const WRONG_WAY = 100;
/** Per millimetre inside a part or on top of another wire. */
const INSIDE = 10;
const ON_TOP = 6;

/** Directions are numbers: left, up, right, down. */
const ACROSS = [-1, 0, 1, 0];
const DOWN = [0, -1, 0, 1];
/** At the beginning, a wire comes from nowhere. */
const NOWHERE = -1;

const overlap = (a1: number, a2: number, b1: number, b2: number) =>
  Math.max(
    0,
    Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2)),
  );

/** The part of the bench in which a route may look for its way. */
export function regionOf(from: End, to: End): Box {
  const margin = 40;
  return {
    left: Math.min(from.at[0], to.at[0]) - margin,
    right: Math.max(from.at[0], to.at[0]) + margin,
    top: Math.min(from.at[1], to.at[1]) - margin,
    bottom: Math.max(from.at[1], to.at[1]) + margin,
  };
}

export const meets = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The box around some points, a little larger, so that it is never flat. */
function boundsOf(points: readonly Point[]): Box {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return {
    left: Math.min(...xs) - 1,
    right: Math.max(...xs) + 1,
    top: Math.min(...ys) - 1,
    bottom: Math.max(...ys) + 1,
  };
}

const tidy = (values: Iterable<number>) =>
  [...new Set([...values].map((value) => Math.round(value * 1000) / 1000))].sort((a, b) => a - b);

/** A queue that gives the cheapest entry first. */
class Queue {
  readonly #costs: number[] = [];
  readonly #items: number[] = [];

  push(cost: number, item: number): void {
    const [costs, items] = [this.#costs, this.#items];
    let at = costs.length;
    costs.push(cost);
    items.push(item);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if ((costs[parent] ?? 0) <= cost) break;
      costs[at] = costs[parent] ?? 0;
      items[at] = items[parent] ?? 0;
      at = parent;
    }
    costs[at] = cost;
    items[at] = item;
  }

  pop(): number | undefined {
    const [costs, items] = [this.#costs, this.#items];
    const first = items[0];
    const [cost, item] = [costs.pop(), items.pop()];
    if (cost === undefined || item === undefined || costs.length === 0) return first;
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= costs.length) break;
      if ((costs[child + 1] ?? Number.POSITIVE_INFINITY) < (costs[child] ?? 0)) child += 1;
      if ((costs[child] ?? 0) >= cost) break;
      costs[at] = costs[child] ?? 0;
      items[at] = items[child] ?? 0;
      at = child;
    }
    costs[at] = cost;
    items[at] = item;
    return first;
  }
}

/**
 * The cheapest way with horizontal and vertical pieces. It only bends on a few
 * lines: those of the ends, the middle, and around parts and other wires. So it
 * takes a fraction of a millisecond, and the same scene always looks the same.
 */
export function route(
  from: End,
  to: End,
  parts: readonly Box[] = [],
  wires: readonly Segment[] = [],
): Point[] {
  const middle = [(from.at[0] + to.at[0]) / 2, (from.at[1] + to.at[1]) / 2];
  const lines = (axis: 0 | 1, low: "left" | "top", high: "right" | "bottom") => {
    const values = [from.at[axis], to.at[axis], Math.round((middle[axis] ?? 0) / GAP) * GAP];
    for (const { at } of [from, to]) values.push(at[axis] - STUB, at[axis] + STUB);
    for (const box of parts) values.push(box[low] - GAP, box[high] + GAP);
    for (const [a, b] of wires) {
      if (a[axis] === b[axis]) values.push(a[axis] - GAP, a[axis] + GAP);
    }
    return tidy(values);
  };
  const xs = lines(0, "left", "right");
  const ys = lines(1, "top", "bottom");
  const find = (values: readonly number[], value: number) =>
    values.indexOf(Math.round(value * 1000) / 1000);

  // A state is a crossing of lines and the direction in which it was reached.
  const code = (x: number, y: number, direction: number) => (y * xs.length + x) * 4 + direction;
  const costs = new Float64Array(xs.length * ys.length * 4).fill(Number.POSITIVE_INFINITY);
  const before = new Int32Array(costs.length).fill(-1);
  const queue = new Queue();
  const start = [find(xs, from.at[0]), find(ys, from.at[1])] as const;
  const goal = [find(xs, to.at[0]), find(ys, to.at[1])] as const;
  if (start[0] === goal[0] && start[1] === goal[1]) return [from.at, to.at];

  /** What lies along a line, from where to where, and what it costs per millimetre. */
  type Obstacle = readonly [from: number, to: number, cost: number];
  const along = (axis: 0 | 1, place: number): Obstacle[] => {
    const across = axis === 0 ? 1 : 0;
    const found: Obstacle[] = [];
    for (const { left, right, top, bottom } of parts) {
      // A little larger than the part, so that wires do not run along its edge.
      const [near, far] = axis === 0 ? [top - 3, bottom + 3] : [left - 3, right + 3];
      if (place <= near || place >= far) continue;
      found.push(axis === 0 ? [left - 3, right + 3, INSIDE] : [top - 3, bottom + 3, INSIDE]);
    }
    for (const [a, b] of wires) {
      if (a[across] !== b[across] || Math.abs(a[across] - place) >= GAP / 2) continue;
      found.push([a[axis], b[axis], ON_TOP]);
    }
    return found;
  };
  const rows: Obstacle[][] = [];
  const columns: Obstacle[][] = [];
  const steps = new Float64Array(xs.length * ys.length * 2).fill(-1);
  /** From a crossing to the next one at the right, if `level`, or below. */
  const stepCost = (level: boolean, x: number, y: number) => {
    const step = (y * xs.length + x) * 2 + (level ? 0 : 1);
    const known = steps[step] ?? 0;
    if (known >= 0) return known;
    const [own, other, first, line] = level ? [xs, ys, x, y] : [ys, xs, y, x];
    const [start, end, place] = [own[first] ?? 0, own[first + 1] ?? 0, other[line] ?? 0];
    const lines = level ? rows : columns;
    lines[line] ??= along(level ? 0 : 1, place);
    // Among equal ways, the one with its long piece in the middle looks best.
    let cost = end - start + Math.abs(place - (middle[level ? 1 : 0] ?? 0)) * 1e-3;
    for (const [from, to, more] of lines[line] ?? []) cost += more * overlap(start, end, from, to);
    steps[step] = cost;
    return cost;
  };

  const push = (cost: number, x: number, y: number, direction: number, last: number) => {
    const state = code(x, y, direction);
    if (cost >= (costs[state] ?? 0)) return;
    costs[state] = cost;
    before[state] = last;
    // No way is shorter than the straight distance. So ways that lead off are tried last.
    const ahead = Math.abs((xs[x] ?? 0) - to.at[0]) + Math.abs((ys[y] ?? 0) - to.at[1]);
    queue.push(cost + ahead, state);
  };
  const go = (cost: number, x: number, y: number, last: number, came: number) => {
    for (let direction = 0; direction < 4; direction += 1) {
      // Never straight back.
      if (came !== NOWHERE && (direction + 2) % 4 === came) continue;
      const [dx, dy] = [ACROSS[direction] ?? 0, DOWN[direction] ?? 0];
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || ny < 0 || nx >= xs.length || ny >= ys.length) continue;
      let more = stepCost(dy === 0, Math.min(x, nx), Math.min(y, ny));
      if (came === NOWHERE) {
        if (from.out && (from.out[0] !== dx || from.out[1] !== dy)) more += WRONG_WAY;
      } else if (came !== direction) more += BEND;
      const arrives = nx === goal[0] && ny === goal[1];
      if (arrives && to.out && (to.out[0] !== -dx || to.out[1] !== -dy)) more += WRONG_WAY;
      push(cost + more, nx, ny, direction, last);
    }
  };

  go(0, start[0], start[1], -1, NOWHERE);
  const done = new Uint8Array(costs.length);
  for (let state = queue.pop(); state !== undefined; state = queue.pop()) {
    if (done[state]) continue;
    done[state] = 1;
    const cost = costs[state] ?? 0;
    const direction = state % 4;
    const crossing = (state - direction) / 4;
    const x = crossing % xs.length;
    const y = (crossing - x) / xs.length;
    if (x !== goal[0] || y !== goal[1]) {
      go(cost, x, y, state, direction);
      continue;
    }
    const points: Point[] = [to.at];
    for (let at = before[state] ?? -1; at >= 0; at = before[at] ?? -1) {
      const place = (at - (at % 4)) / 4;
      const column = place % xs.length;
      points.push([xs[column] ?? 0, ys[(place - column) / xs.length] ?? 0]);
    }
    points.push(from.at);
    return withoutStraight(points.reverse());
  }
  return [from.at, to.at];
}

/** Leaves out points in the middle of straight pieces. */
function withoutStraight(points: readonly Point[]): Point[] {
  return points.filter((point, index) => {
    const [last, next] = [points[index - 1], points[index + 1]];
    if (!last || !next) return true;
    const level = Math.abs(last[1] - point[1]) < 1e-3 && Math.abs(next[1] - point[1]) < 1e-3;
    const upright = Math.abs(last[0] - point[0]) < 1e-3 && Math.abs(next[0] - point[0]) < 1e-3;
    return !level && !upright;
  });
}

export const segmentsOf = (points: readonly Point[]): Segment[] =>
  points.slice(1).map((point, index) => [points[index] ?? point, point]);

/** Whether two pieces of wire lie on top of each other, so that nobody can tell them apart. */
export function coincide([a, b]: Segment, [c, d]: Segment): boolean {
  if (a[1] === b[1] && c[1] === d[1]) {
    return Math.abs(a[1] - c[1]) < 1 && overlap(a[0], b[0], c[0], d[0]) > 0.5;
  }
  if (a[0] === b[0] && c[0] === d[0]) {
    return Math.abs(a[0] - c[0]) < 1 && overlap(a[1], b[1], c[1], d[1]) > 0.5;
  }
  return false;
}

export interface Request {
  readonly from: End;
  readonly to: End;
  /** Wires of the same net may lie on top of each other. */
  readonly net: number;
}

const nameOf = ({ left, right, top, bottom }: Box) => `${left} ${right} ${top} ${bottom}`;
const endsOf = ({ from, to }: Request) => [from.at, from.out, to.at, to.out].join("|");

/** Whether a way leads through one of these parts. */
const isBlocked = (points: readonly Point[], parts: readonly Box[]) =>
  parts.length > 0 &&
  segmentsOf(points).some((ends) => {
    const box = boundsOf(ends);
    return parts.some((part) => meets(box, part));
  });

/**
 * Finds the ways of all wires of a scene. While something is dragged, most wires
 * stay as they were, so earlier results are kept.
 */
export class Router {
  #known = new Map<string, Point[]>();
  /** The result of the last search for all wires, and the parts that it went around. */
  #ways = new Map<string, Point[]>();
  #parts = new Set<string>();

  all(requests: readonly Request[], parts: readonly Box[]): Point[][] {
    const before = this.#known;
    // Only what this scene needs is kept.
    this.#known = new Map();
    const routes = this.#search(requests, parts, [], before);
    this.#ways = new Map(requests.map((request, index) => [endsOf(request), routes[index] ?? []]));
    this.#parts = new Set(parts.map(nameOf));
    return routes;
  }

  /**
   * The same while something is dragged. Only the wires that go along or are in the way
   * look for a new way. That is faster, and nothing else on the bench moves.
   */
  follow(requests: readonly Request[], parts: readonly Box[]): Point[][] {
    const moved = parts.filter((box) => !this.#parts.has(nameOf(box)));
    const kept = requests.map((request) => {
      const points = this.#ways.get(endsOf(request));
      return points && !isBlocked(points, moved) ? points : undefined;
    });
    return this.#search(requests, parts, kept);
  }

  #search(
    requests: readonly Request[],
    parts: readonly Box[],
    kept: readonly (Point[] | undefined)[],
    before?: ReadonlyMap<string, Point[]>,
  ): Point[][] {
    const names = parts.map(nameOf);
    const find = (request: Request, avoid: readonly Segment[]): Point[] => {
      const { from, to } = request;
      const region = regionOf(from, to);
      const around = names.filter((_, index) => meets(parts[index] ?? region, region));
      const key = [endsOf(request), ...around, "", ...avoid.flat()].join("|");
      const near = () => parts.filter((box) => meets(box, region));
      const points = this.#known.get(key) ?? before?.get(key) ?? route(from, to, near(), avoid);
      this.#known.set(key, points);
      return points;
    };
    const placed: { net: number; segments: Segment[]; box: Box }[] = [];
    const place = ({ net }: Request, points: Point[]) => {
      placed.push({ net, segments: segmentsOf(points), box: boundsOf(points) });
      return points;
    };
    for (const [index, request] of requests.entries()) {
      const points = kept[index];
      if (points) place(request, points);
    }
    return requests.map((request, index) => {
      const known = kept[index];
      if (known) return known;
      const direct = find(request, []);
      const others = placed.filter(({ net }) => net !== request.net);
      const [segments, box] = [segmentsOf(direct), boundsOf(direct)];
      const isCovered = others.some(
        (other) =>
          meets(other.box, box) &&
          other.segments.some((one) => segments.some((two) => coincide(one, two))),
      );
      if (!isCovered) return place(request, direct);
      const region = regionOf(request.from, request.to);
      const avoid = others
        .flatMap(({ segments }) => segments)
        .filter((ends) => meets(region, boundsOf(ends)));
      return place(request, find(request, avoid));
    });
  }
}
