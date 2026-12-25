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

const LEFT = 0;
const DIRECTIONS = [
  [-1, 0],
  [0, -1],
  [1, 0],
  [0, 1],
] as const;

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

  pop(): [cost: number, item: number] | undefined {
    const [costs, items] = [this.#costs, this.#items];
    const [first, firstItem] = [costs[0], items[0]];
    const [cost, item] = [costs.pop(), items.pop()];
    if (first === undefined || firstItem === undefined) return undefined;
    if (cost === undefined || item === undefined || costs.length === 0) return [first, firstItem];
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
    return [first, firstItem];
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

  const stepCost = (x1: number, y1: number, x2: number, y2: number) => {
    let cost = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    const level = y1 === y2;
    for (const box of parts) {
      // A little larger than the part, so that wires do not run along its edge.
      const [left, right] = [box.left - 3, box.right + 3];
      const [top, bottom] = [box.top - 3, box.bottom + 3];
      if (level ? y1 > top && y1 < bottom : x1 > left && x1 < right) {
        cost += INSIDE * (level ? overlap(x1, x2, left, right) : overlap(y1, y2, top, bottom));
      }
    }
    for (const [a, b] of wires) {
      if (level && a[1] === b[1] && Math.abs(a[1] - y1) < GAP / 2) {
        cost += ON_TOP * overlap(x1, x2, a[0], b[0]);
      } else if (!level && a[0] === b[0] && Math.abs(a[0] - x1) < GAP / 2) {
        cost += ON_TOP * overlap(y1, y2, a[1], b[1]);
      }
    }
    // Among equal ways, the one with its long piece in the middle looks best.
    const off = level ? Math.abs(y1 - (middle[1] ?? 0)) : Math.abs(x1 - (middle[0] ?? 0));
    return cost + off * 1e-3;
  };

  const push = (cost: number, x: number, y: number, direction: number, last: number) => {
    const state = code(x, y, direction);
    if (cost >= (costs[state] ?? 0)) return;
    costs[state] = cost;
    before[state] = last;
    queue.push(cost, state);
  };
  const go = (cost: number, x: number, y: number, last: number, came: number) => {
    for (const [direction, [dx, dy]] of DIRECTIONS.entries()) {
      // Never straight back.
      if (came >= 0 && (direction + 2) % 4 === came) continue;
      const [nx, ny] = [x + dx, y + dy];
      const [x1, y1, x2, y2] = [xs[x], ys[y], xs[nx], ys[ny]];
      if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) continue;
      let more = stepCost(x1, y1, x2, y2);
      if (came < 0) {
        if (from.out && (from.out[0] !== dx || from.out[1] !== dy)) more += WRONG_WAY;
      } else if (came !== direction) more += BEND;
      const arrives = nx === goal[0] && ny === goal[1];
      if (arrives && to.out && (to.out[0] !== -dx || to.out[1] !== -dy)) more += WRONG_WAY;
      push(cost + more, nx, ny, direction, last);
    }
  };

  go(0, start[0], start[1], -1, LEFT - 1);
  for (let entry = queue.pop(); entry; entry = queue.pop()) {
    const [cost, state] = entry;
    if (cost > (costs[state] ?? 0)) continue;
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

/**
 * Finds the ways of all wires of a scene. While something is dragged, most wires
 * stay as they were, so earlier results are kept.
 */
export class Router {
  #known = new Map<string, Point[]>();

  all(requests: readonly Request[], parts: readonly Box[]): Point[][] {
    const known = new Map<string, Point[]>();
    const find = ({ from, to }: Request, avoid: readonly Segment[]): Point[] => {
      const region = regionOf(from, to);
      const near = parts.filter((box) => meets(box, region));
      const key = JSON.stringify([from, to, near.map(Object.values), avoid]);
      const points = known.get(key) ?? this.#known.get(key) ?? route(from, to, near, avoid);
      known.set(key, points);
      return points;
    };
    const placed: { net: number; segments: Segment[] }[] = [];
    const routes = requests.map((request) => {
      const direct = find(request, []);
      const others = placed.filter(({ net }) => net !== request.net);
      const covers = (points: readonly Point[]) => {
        const segments = segmentsOf(points);
        return others.some((other) =>
          other.segments.some((one) => segments.some((two) => coincide(one, two))),
        );
      };
      let points = direct;
      if (covers(direct)) {
        const region = regionOf(request.from, request.to);
        const avoid = others
          .flatMap(({ segments }) => segments)
          .filter(([a, b]) =>
            meets(region, {
              left: Math.min(a[0], b[0]) - 1,
              right: Math.max(a[0], b[0]) + 1,
              top: Math.min(a[1], b[1]) - 1,
              bottom: Math.max(a[1], b[1]) + 1,
            }),
          );
        points = find(request, avoid);
      }
      placed.push({ net: request.net, segments: segmentsOf(points) });
      return points;
    });
    // Only what this scene needs is kept.
    this.#known = known;
    return routes;
  }
}
