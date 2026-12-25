import { JUNCTION, netsOf, type Scene, splitEnd } from "@lab/model";

/** A wire between two ends, by their numbers. */
export type Edge = readonly [from: number, to: number];

/**
 * How currents divide in one net of wires. The engine knows only what flows into
 * each part; how parallel wires share it cannot be known, so all wires count as
 * equal small resistances.
 *
 * Returns one row per wire: its current from `from` to `to` is the sum of the
 * row's numbers times the currents that enter the net at each end. The currents
 * must add up to 0.
 */
export function shares(ends: number, edges: readonly Edge[]): Float64Array[] {
  // Potentials for a current of 1 that enters at one end and leaves at the last.
  const size = ends - 1;
  const matrix = Array.from({ length: size }, (_, row) => {
    const numbers = new Float64Array(2 * size);
    numbers[size + row] = 1;
    return numbers;
  });
  const add = (row: number, column: number, value: number) => {
    const numbers = matrix[row];
    if (numbers && column < size) numbers[column] = (numbers[column] ?? 0) + value;
  };
  for (const [from, to] of edges) {
    if (from === to) continue;
    add(from, from, 1);
    add(to, to, 1);
    add(from, to, -1);
    add(to, from, -1);
  }
  // Gauss and Jordan. The matrix is positive definite, so no rows are swapped.
  for (const [pivot, row] of matrix.entries()) {
    const head = row[pivot] || 1;
    for (let k = pivot; k < 2 * size; k += 1) row[k] = (row[k] ?? 0) / head;
    for (const other of matrix) {
      const factor = other === row ? 0 : (other[pivot] ?? 0);
      if (factor === 0) continue;
      for (let k = pivot; k < 2 * size; k += 1) other[k] = (other[k] ?? 0) - factor * (row[k] ?? 0);
    }
  }
  return edges.map(([from, to]) =>
    Float64Array.from({ length: ends }, (_, end) => {
      if (end === size) return 0;
      const potential = (at: number) => matrix[at]?.[size + end] ?? 0;
      const share = potential(from) - potential(to);
      return Math.abs(share) < 1e-12 ? 0 : share;
    }),
  );
}

/** The current in a wire, from `from` to `to`: a quantity times a factor. */
export interface Flow {
  readonly quantity: string;
  readonly factor: number;
}

export interface Wiring {
  readonly wires: readonly {
    readonly from: string;
    readonly to: string;
    readonly net: number;
    readonly flow: Flow | undefined;
  }[];
  /** Per net: the quantity that tells its voltage against 0 V, if a part is joined to it. */
  readonly potentials: readonly (string | undefined)[];
  /** What the engine must be asked for. */
  readonly quantities: readonly string[];
  /** Currents that are sums of others, with their terms. */
  readonly sums: ReadonlyMap<string, readonly Flow[]>;
}

/** Moving a part changes no connection, so its wiring stays as it was. */
const known = new WeakMap<Scene["connections"], { corners: string; wiring: Wiring }>();

/** What to ask the engine for, to know the current and the voltage of every wire. */
export function wiringOf(scene: Scene): Wiring {
  const corners = new Set(scene.parts.filter(({ type }) => type === JUNCTION).map(({ id }) => id));
  const names = [...corners].join(" ");
  const before = known.get(scene.connections);
  if (before?.corners === names) return before.wiring;
  const nets = netsOf(scene);
  const byNet = new Map<number, { ends: string[]; edges: Edge[]; wires: number[] }>();
  for (const [index, [from, to]] of scene.connections.entries()) {
    const net = nets.get(from) ?? -1;
    const group = byNet.get(net) ?? { ends: [], edges: [], wires: [] };
    byNet.set(net, group);
    const number = (end: string) => {
      const place = group.ends.indexOf(end);
      return place >= 0 ? place : group.ends.push(end) - 1;
    };
    group.edges.push([number(from), number(to)]);
    group.wires.push(index);
  }

  const flows = new Map<number, Flow>();
  const sums = new Map<string, readonly Flow[]>();
  const quantities = new Set<string>();
  const potentials: (string | undefined)[] = [];
  for (const [net, { ends, edges, wires }] of byNet) {
    const terminals = ends.filter((end) => !corners.has(splitEnd(end)[0]));
    for (const end of terminals) quantities.add(`${end}:current`).add(`${end}:potential`);
    potentials[net] = terminals[0] && `${terminals[0]}:potential`;
    for (const [row, share] of shares(ends.length, edges).entries()) {
      const wire = wires[row] ?? -1;
      // The engine tells what flows into the part, which is out of the wires.
      const factors = terminals.map((end) => -(share[ends.indexOf(end)] ?? 0));
      const terms = shortest(factors).flatMap((factor, index) =>
        factor === 0 ? [] : [{ quantity: `${terminals[index]}:current`, factor }],
      );
      const [first, second] = terms;
      if (!first) continue;
      const [from, to] = scene.connections[wire] ?? [];
      const name = `${from}~${to}`;
      if (second) sums.set(name, terms);
      flows.set(wire, second ? { quantity: name, factor: 1 } : first);
    }
  }
  const wiring: Wiring = {
    wires: scene.connections.map(([from, to], index) => ({
      from,
      to,
      net: nets.get(from) ?? -1,
      flow: flows.get(index),
    })),
    potentials,
    quantities: [...quantities],
    sums,
  };
  known.set(scene.connections, { corners: names, wiring });
  return wiring;
}

/**
 * All currents that enter a net add up to 0, so any number may be taken from all of
 * their factors. This one leaves the fewest: for a wire at a part, only its own.
 */
function shortest(factors: readonly number[]): number[] {
  const near = (one: number, other: number) => Math.abs(one - other) < 1e-9;
  let [best, most] = [0, factors.filter((factor) => near(factor, 0)).length];
  for (const factor of factors) {
    const same = factors.filter((other) => near(other, factor)).length;
    if (same > most) [best, most] = [factor, same];
  }
  return factors.map((factor) => (near(factor, best) ? 0 : factor - best));
}
