import {
  netsOf,
  type Part,
  type PartDefinition,
  portsOf,
  type Registry,
  type Scene,
  sizeOf,
  splitEnd,
} from "@lab/model";

/** Millimetres from the middle of one part to that of the next one. */
const COLUMN = 70;
/** Parts in one row. */
const COLUMNS = 6;
/** Room between rows, for wires and for what is written next to parts. */
const GAP = 30;
/** Parts and wires lie on this grid. */
const GRID = 10;

/** Parts that nobody has given a place, and whether somebody has turned them. */
export type Loose = ReadonlyMap<string, { readonly turned: boolean }>;

/** Something that lies in one row: a part, or parts that follow each other in a circuit. */
interface Item {
  readonly parts: readonly { readonly part: Part; readonly flipped: boolean }[];
  readonly column: number;
  /** Whether it leads to the upper (less than 0) or lower side of a larger part. */
  readonly side: number;
}

interface Row {
  readonly taken: boolean[];
  readonly parts: { part: Part; flipped: boolean; x: number }[];
}

interface Edge {
  readonly part: Part;
  /** The nets at its two points. */
  readonly ends: readonly [number, number];
}

/** How many rows so many parts need that follow each other. */
const rowsOf = (count: number) => Math.ceil(count / COLUMNS);

const snap = (value: number) => Math.round(value / GRID) * GRID + 0;

/** Lays out all parts that have no place of their own. The others stay where they are. */
export function placed(scene: Scene, loose: Loose, parts: Registry): Scene {
  if (!scene.parts.some(({ id }) => loose.has(id))) return scene;
  const layout = new Layout(scene, loose, parts);
  const places = layout.all();
  return {
    ...scene,
    parts: scene.parts.map((part) => {
      const place = places.get(part.id);
      if (!place) return part;
      const { flipped: _, ...others } = part;
      const flipped = loose.get(part.id)?.turned ? part.flipped : place.flipped;
      return { ...others, at: place.at, ...(flipped ? { flipped: true } : {}) };
    }),
  };
}

class Layout {
  readonly #scene: Scene;
  readonly #parts: Registry;
  readonly #loose: readonly Part[];
  readonly #nets: ReadonlyMap<string, number>;
  /** How many points of parts each net has, with those of parts that stay. */
  readonly #degrees = new Map<number, number>();
  /** Nets that lead to a part that stays. */
  readonly #anchored = new Set<number>();
  readonly #places = new Map<string, { at: [number, number]; flipped: boolean }>();
  #left = 0;
  #top = 0;

  constructor(scene: Scene, loose: Loose, parts: Registry) {
    this.#scene = scene;
    this.#parts = parts;
    this.#loose = scene.parts.filter(({ id }) => loose.has(id));
    this.#nets = netsOf(scene);
    for (const [end, net] of this.#nets) {
      this.#degrees.set(net, (this.#degrees.get(net) ?? 0) + 1);
      if (!loose.has(splitEnd(end)[0])) this.#anchored.add(net);
    }
    const staying = scene.parts.filter(({ id }) => !loose.has(id));
    if (staying.length === 0) return;
    const boxes = staying.map((part) => {
      const [width, height] = this.#size(part);
      return { left: part.at[0] - width / 2, bottom: part.at[1] + height / 2 };
    });
    this.#left = snap(Math.min(...boxes.map(({ left }) => left)) + COLUMN / 2);
    this.#top = snap(Math.max(...boxes.map(({ bottom }) => bottom)) + GAP + GRID);
  }

  all() {
    const single: Part[] = [];
    for (const circuit of this.#circuits()) {
      if (circuit.length === 1) single.push(...circuit);
      else this.#circuit(circuit);
    }
    // Parts whose wires come later, and notes.
    this.#stack(single.map((part) => ({ parts: [{ part, flipped: false }], column: 0, side: 0 })));
    return this.#places;
  }

  #definition({ type }: Part): PartDefinition | undefined {
    return this.#parts.find(type);
  }

  #size(part: Part): readonly [number, number] {
    const definition = this.#definition(part);
    const [width, height] = definition ? sizeOf(part, definition) : [40, 40];
    const angle = ((part.rotation ?? 0) * Math.PI) / 180;
    const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
    return [width * cos + height * sin, width * sin + height * cos];
  }

  #netsAt(part: Part): number[] {
    const definition = this.#definition(part);
    if (!definition) return [];
    return portsOf(part, definition, this.#scene)
      .map((name) => this.#nets.get(`${part.id}.${name}`) ?? -1)
      .filter((net) => net >= 0);
  }

  /** Pieces that wires hold together, in the order of the scene. */
  #circuits(): Part[][] {
    const byNet = new Map<number, Part[]>();
    for (const part of this.#loose) {
      for (const net of this.#netsAt(part)) byNet.set(net, [...(byNet.get(net) ?? []), part]);
    }
    const seen = new Set<Part>();
    return this.#loose.flatMap((first) => {
      if (seen.has(first)) return [];
      const circuit = new Set([first]);
      for (const part of circuit) {
        for (const net of this.#netsAt(part)) {
          for (const other of byNet.get(net) ?? []) circuit.add(other);
        }
      }
      for (const part of circuit) seen.add(part);
      return [this.#loose.filter((part) => circuit.has(part))];
    });
  }

  #circuit(circuit: readonly Part[]): void {
    const isSupply = (part: Part) => this.#definition(part)?.group === "supplies";
    const edges: Edge[] = [];
    const large: Part[] = [];
    const small: Part[] = [];
    for (const part of circuit) {
      const definition = this.#definition(part);
      const count = definition ? portsOf(part, definition, this.#scene).length : 0;
      const [one = -1, two = -1] = this.#endsOf(part);
      if (count === 2) edges.push({ part, ends: [one, two] });
      else if (count === 1) small.push(part);
      else large.push(part);
    }
    const isLogic = (part: Part) => this.#definition(part)?.group === "logic";
    const isSource = (part: Part) => this.#nets.has(`${part.id}.out`);
    // The supply closes the circuit above everything else.
    const supply = edges.find(({ part }) => isSupply(part));
    const others = edges.filter((edge) => edge !== supply);
    const rail = small.find((part) => part.type === "circuit.rail");
    const anchor = circuit
      .flatMap((part) => this.#netsAt(part))
      .find((net) => this.#anchored.has(net));
    const first = large.length > 0 || small.some(isSource) ? -1 : others[0]?.ends[0];
    const start = supply?.ends[0] ?? (rail && this.#netsAt(rail)[0]) ?? anchor ?? first ?? -1;
    // Signals go from the left to the right, as in every drawing of logic gates.
    const signals = small.filter(isSource).flatMap((part) => this.#netsAt(part));
    const depths = this.#depths(start, signals, others, large, supply);
    const depthOf = (net: number) => depths.get(net) ?? 0;

    const sides = this.#sides(large, [start, ...(supply?.ends ?? [])]);
    const items: Item[] = [
      ...this.#chains(others, supply, depthOf, sides),
      ...large.map((part) => ({
        parts: [{ part, flipped: false }],
        column: Math.min(...this.#netsAt(part).map(depthOf)),
        side: 0,
      })),
      ...small.filter(isLogic).map((part) => ({
        parts: [{ part, flipped: false }],
        column: isSource(part) ? 0 : depthOf(this.#netsAt(part)[0] ?? -1),
        side: 0,
      })),
    ].sort((a, b) => a.column - b.column || a.side - b.side);

    const above = [
      ...(supply ? [supply.part] : []),
      ...small.filter((part) => part !== undefined && part.type === "circuit.rail"),
    ];
    const below = small.filter((part) => part.type !== "circuit.rail" && !isLogic(part));
    const under = below.map((part) => ({
      parts: [{ part, flipped: false }],
      column: Math.max(depthOf(this.#netsAt(part)[0] ?? -1) - 1, 0),
      side: 0,
    }));
    this.#stack(items, above, under);
    // If a long way ends on the left, the supply has to be turned round, or wires cross.
    const [only] = items;
    if (supply && items.length === 1 && only && rowsOf(only.parts.length) % 2 === 0) {
      const place = this.#places.get(supply.part.id);
      if (place) this.#places.set(supply.part.id, { ...place, flipped: true });
    }
  }

  /** The nets at the points of a part, or -1 where there is no wire. */
  #endsOf(part: Part): number[] {
    const definition = this.#definition(part);
    if (!definition) return [];
    return portsOf(part, definition, this.#scene).map(
      (name) => this.#nets.get(`${part.id}.${name}`) ?? -1,
    );
  }

  /** How many parts lie between the plus of the supply and each net. */
  #depths(
    start: number,
    signals: readonly number[],
    edges: readonly Edge[],
    large: readonly Part[],
    supply: Edge | undefined,
  ): Map<number, number> {
    const groups = [
      ...edges.map(({ ends }) => [...ends]),
      ...large.map((part) => this.#netsAt(part)),
    ];
    const depths = new Map([...signals.map((net) => [net, 1] as const), [start, 0]]);
    const queue = [...depths.keys()].filter((net) => net >= 0);
    for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
      // What lies behind the minus of the supply is not on the way.
      if (at === supply?.ends[1]) continue;
      const depth = depths.get(at) ?? 0;
      for (const group of groups) {
        if (!group.includes(at)) continue;
        for (const net of group) {
          if (net < 0 || depths.has(net)) continue;
          depths.set(net, depth + 1);
          queue.push(net);
        }
      }
    }
    return depths;
  }

  /**
   * How high the point of a larger part lies to which a net leads, so that what belongs
   * to a collector lies above what belongs to a base. Supplies lead everywhere.
   */
  #sides(large: readonly Part[], supplies: readonly number[]): Map<number, number> {
    const sides = new Map<number, number>();
    for (const part of large) {
      const definition = this.#definition(part);
      for (const [name, [, y]] of Object.entries(definition?.ports ?? {})) {
        const net = this.#nets.get(`${part.id}.${name}`);
        if (net === undefined || supplies.includes(net)) continue;
        // Two larger parts may want different things. The first one decides.
        if (!sides.has(net)) sides.set(net, Math.sign(y));
      }
    }
    return sides;
  }

  /** Parts that follow each other without a branch, from the plus towards the minus. */
  #chains(
    edges: readonly Edge[],
    supply: Edge | undefined,
    depthOf: (net: number) => number,
    sides: ReadonlyMap<number, number>,
  ): Item[] {
    const isPlain = (net: number) =>
      net >= 0 &&
      this.#degrees.get(net) === 2 &&
      !this.#anchored.has(net) &&
      !supply?.ends.includes(net);
    const left = new Set(edges);
    const nextAt = (net: number) =>
      isPlain(net) ? [...left].find(({ ends }) => ends.includes(net)) : undefined;
    const items: Item[] = [];
    // Those that begin near the plus come first.
    const nearest = ({ ends }: Edge) => Math.min(...ends.filter((net) => net >= 0).map(depthOf));
    for (const first of [...edges].sort((a, b) => nearest(a) - nearest(b))) {
      if (!left.delete(first)) continue;
      const [one, two] = first.ends;
      const chain = [{ part: first.part, flipped: false }];
      let [head, tail] = [one, two];
      for (let next = nextAt(tail); next; next = nextAt(tail)) {
        left.delete(next);
        const isForward = next.ends[0] === tail;
        chain.push({ part: next.part, flipped: !isForward });
        tail = next.ends[isForward ? 1 : 0];
      }
      for (let next = nextAt(head); next; next = nextAt(head)) {
        left.delete(next);
        const isForward = next.ends[1] === head;
        chain.unshift({ part: next.part, flipped: !isForward });
        head = next.ends[isForward ? 0 : 1];
      }
      // An end without a wire lies as far away as possible.
      const depth = (net: number) => (net < 0 ? Number.POSITIVE_INFINITY : depthOf(net));
      const isBackwards = depth(head) > depth(tail);
      const parts = isBackwards
        ? chain.reverse().map(({ part, flipped }) => ({ part, flipped: !flipped }))
        : chain;
      const column = Math.min(depth(head), depth(tail));
      const side = sides.get(tail) ?? sides.get(head) ?? 0;
      items.push({ parts, column: Number.isFinite(column) ? column : 0, side });
    }
    return items;
  }

  /** Puts items into rows, each as high up as possible, and everything below what is there. */
  #stack(items: readonly Item[], above: readonly Part[] = [], below: readonly Item[] = []): void {
    const rows: Row[] = [];
    const lowest = rows.length;
    this.#fill(rows, items, lowest);
    this.#fill(rows, below, rows.length);
    const used = Math.max(...rows.map(({ taken }) => taken.length), above.length, 1);
    const width = (used - 1) * COLUMN;
    if (above.length > 0) {
      const from = (width - (above.length - 1) * COLUMN) / 2;
      const top = above.map((part, i) => ({ part, flipped: false, x: from + i * COLUMN }));
      rows.unshift({ taken: [], parts: top });
    }
    for (const row of rows) {
      const height = Math.max(...row.parts.map(({ part }) => this.#size(part)[1]));
      const y = snap(this.#top + height / 2);
      for (const { part, flipped, x } of row.parts) {
        this.#places.set(part.id, { at: [snap(this.#left + x), y], flipped });
      }
      this.#top = y + height / 2 + GAP;
    }
    if (rows.length > 0) this.#top += GRID;
  }

  #fill(rows: Row[], items: readonly Item[], from: number): void {
    for (const item of items) {
      const spans = item.parts.map(({ part }) => Math.ceil((this.#size(part)[0] + GRID) / COLUMN));
      const total = spans.reduce((sum, span) => sum + span, 0);
      if (total > COLUMNS && item.parts.length > 1) {
        this.#snake(rows, item);
        continue;
      }
      const column = Math.max(Math.min(item.column, COLUMNS - total), 0);
      const isFree = ({ taken }: Row, first: number) =>
        Array.from({ length: total }, (_, i) => taken[first + i]).every((one) => !one);
      // Single parts without wires may lie anywhere.
      const columnIn = (row: Row): number | undefined => {
        if (item.parts.length > 1 || this.#netsAt(item.parts[0]?.part as Part).length > 0) {
          return isFree(row, column) ? column : undefined;
        }
        for (let first = 0; first + total <= COLUMNS; first += 1)
          if (isFree(row, first)) return first;
        return undefined;
      };
      let row = rows.slice(from).find((one) => columnIn(one) !== undefined);
      if (!row) {
        row = { taken: [], parts: [] };
        rows.push(row);
      }
      let at = columnIn(row) ?? 0;
      for (const [i, one] of item.parts.entries()) {
        const span = spans[i] ?? 1;
        row.parts.push({ ...one, x: (at + (span - 1) / 2) * COLUMN });
        for (let k = 0; k < span; k += 1) row.taken[at + k] = true;
        at += span;
      }
    }
  }

  /** A long way goes to the right, and in the next row back to the left. */
  #snake(rows: Row[], { parts }: Item): void {
    const count = Math.ceil(parts.length / rowsOf(parts.length));
    for (let i = 0; i < parts.length; i += count) {
      const piece = parts.slice(i, i + count);
      const isBack = (i / count) % 2 === 1;
      rows.push({
        taken: Array.from({ length: count }, () => true),
        parts: piece.map(({ part, flipped }, k) => ({
          part,
          flipped: isBack ? !flipped : flipped,
          x: (isBack ? count - 1 - k : k) * COLUMN,
        })),
      });
    }
  }
}
