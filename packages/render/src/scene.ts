import {
  JUNCTION,
  netsOf,
  type Part,
  type PartDefinition,
  type Point,
  portsOf,
  type Registry,
  type Scene,
  settingOf,
  sizeOf,
  splitEnd,
  type Value,
} from "@lab/model";
import type { Art, Effect, Layer } from "./art.ts";
import { bandsOf } from "./bands.ts";
import { type Edge, shares } from "./flow.ts";
import { type Note, noteOf } from "./notes.ts";
import { type End, Router, type Segment, segmentsOf } from "./route.ts";
import { artFor, type Style } from "./standard-art.ts";
import type { Box } from "./view.ts";

/** Shown instead of parts that this version does not know. */
const UNKNOWN_SIZE: Point = [40, 40];
/** Height of the letters next to parts, in millimetres. */
export const LABEL_SIZE = 5;

/** Names and numbers in the language of the user, at the level of the lab. */
export interface Words {
  /** What is written next to a part, such as "R1" or a name of its own. */
  title(part: Part): string;
  /** The text of a note. */
  text(part: Part): string;
  /** A property, such as "4.7 kΩ". */
  setting(part: Part, name: string): string;
  /** A measured value, such as "≈0.2 A". The names are those of the quantity. */
  reading(value: number, unit: string, part: string, name: string): string;
  /** "Lamp 1: current" */
  quantity(name: string): string;
  /** "00:01.25" */
  time(seconds: number): string;
  /** Width in millimetres of a text whose letters are `size` millimetres high. */
  width(text: string, size: number, bold: boolean): number;
}

export interface Options {
  readonly style: Style;
  readonly words: Words;
  /** Remembers the ways of wires from one call to the next. */
  readonly router?: Router;
}

/** A value for an effect: the place in the list of quantities, or a fixed number. */
export interface Source {
  readonly index: number;
  readonly fixed: number;
}

export interface DrawnEffect {
  readonly effect: Effect;
  readonly source: Source;
}

export interface DrawnLayer {
  readonly layer: Layer;
  readonly effects: readonly DrawnEffect[];
}

export interface DrawnPort {
  readonly name: string;
  readonly at: Point;
  /** How many wires end here. */
  readonly wires: number;
}

/** One value next to a part. A click on a property edits it. */
export interface DrawnLabel {
  readonly text: string;
  readonly prop: string | undefined;
  /** For measured values. */
  readonly reading: Reading | undefined;
  /** The left end of the middle line, or the middle for readings. */
  readonly at: Point;
  readonly width: number;
  readonly align: "start" | "middle";
}

export interface Reading {
  readonly part: string;
  readonly name: string;
  readonly unit: string;
  readonly index: number;
  /** The effective value, which counts if the direction changes all the time. */
  readonly rms: number;
}

export interface DrawnPart {
  readonly id: string;
  readonly type: string;
  readonly at: Point;
  /** Rotation and mirroring, as the first four numbers of a canvas transform. */
  readonly turn: readonly [number, number, number, number];
  readonly size: Point;
  readonly locked: boolean;
  readonly art: Art | undefined;
  readonly layers: readonly DrawnLayer[];
  /** Values inside the artwork, in the order of its texts with a value. */
  readonly readings: ReadonlyMap<string, Reading>;
  /** Colours that only this part has, by their names in the artwork. */
  readonly colours: Readonly<Record<string, string>>;
  readonly ports: readonly DrawnPort[];
  readonly labels: readonly DrawnLabel[];
  readonly note: Note | undefined;
  /** Place of the quantity that tells whether the part is broken, or -1. */
  readonly broken: number;
}

export interface DrawnWire {
  readonly from: string;
  readonly to: string;
  readonly points: readonly Point[];
  readonly net: number;
  /** The current from `from` to `to` is the sum of these quantities times their factors. */
  readonly flow: readonly { readonly index: number; readonly factor: number }[];
}

/** A scene prepared for drawing, so that a frame needs no searching. */
/** Wires that are joined, so that they all have the same voltage. */
export interface DrawnNet {
  readonly net: number;
  /** The place of its potential in the list of quantities, or -1. */
  readonly index: number;
  readonly lines: readonly (readonly Point[])[];
  /** The middle of its longest straight piece. */
  readonly middle: Point | undefined;
}

export interface Drawing {
  readonly parts: readonly DrawnPart[];
  readonly wires: readonly DrawnWire[];
  readonly nets: readonly DrawnNet[];
  /** Where wires are joined, and where one ends without a part. */
  readonly joints: readonly { readonly at: Point; readonly wires: number }[];
  /** The quantities a frame needs, in the order the painter expects them. */
  readonly quantities: readonly string[];
}

export function turnOf(part: Pick<Part, "rotation" | "flipped">): DrawnPart["turn"] {
  const angle = ((part.rotation ?? 0) * Math.PI) / 180;
  const mirror = part.flipped ? -1 : 1;
  // Exactly 0 and 1 for right angles, which browsers draw faster and sharper.
  const tidy = (value: number) => Math.round(value * 1e12) / 1e12 + 0;
  const [cos, sin] = [tidy(Math.cos(angle)), tidy(Math.sin(angle))];
  return [cos * mirror + 0, sin * mirror + 0, 0 - sin, cos];
}

/** From the part's own coordinates to the bench. */
export function place(
  { at, turn }: Pick<DrawnPart, "at" | "turn">,
  [x, y]: Point | readonly [number, number],
): Point {
  const [a, b, c, d] = turn;
  return [at[0] + a * x + c * y, at[1] + b * x + d * y];
}

/** The box around a turned part. */
export function boxOf({
  at,
  turn: [a, b, c, d],
  size,
}: Pick<DrawnPart, "at" | "turn" | "size">): Box {
  const w = (Math.abs(a) * size[0] + Math.abs(c) * size[1]) / 2;
  const h = (Math.abs(b) * size[0] + Math.abs(d) * size[1]) / 2;
  return { left: at[0] - w, right: at[0] + w, top: at[1] - h, bottom: at[1] + h };
}

/** The side of the part on which a connection point lies, as a direction on the bench. */
export function outOf(part: Pick<DrawnPart, "turn" | "size">, [x, y]: Point): Point {
  const [w, h] = part.size;
  const own: Point = Math.abs(x) * h >= Math.abs(y) * w ? [Math.sign(x), 0] : [0, Math.sign(y)];
  const [dx, dy] = place({ at: [0, 0], turn: part.turn }, own);
  return Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
}

const asNumber = (value: Value | undefined): number =>
  typeof value === "number" ? value : value === true ? 1 : 0;

/** Collects the quantities that a drawing needs, each once. */
class Needs {
  readonly names: string[] = [];
  readonly #places = new Map<string, number>();

  place(name: string): number {
    let index = this.#places.get(name);
    if (index === undefined) {
      index = this.names.length;
      this.#places.set(name, index);
      this.names.push(name);
    }
    return index;
  }

  reading(definition: PartDefinition, part: string, name: string): Reading | undefined {
    const quantity = definition.quantities[name];
    if (!quantity) return undefined;
    const rms = `rms${name.charAt(0).toUpperCase()}${name.slice(1)}`;
    return {
      part,
      name,
      unit: quantity.unit,
      index: this.place(`${part}.${name}`),
      rms: Object.hasOwn(definition.quantities, rms) ? this.place(`${part}.${rms}`) : -1,
    };
  }
}

/** Keeps the layers that can be visible, and finds the values that they need. */
function layersOf(
  art: Art,
  part: Part,
  definition: PartDefinition,
  scene: Scene,
  needs: Needs,
  derived: Readonly<Record<string, unknown>>,
): DrawnLayer[] {
  const known = (name: string): Value | undefined => {
    const prop = definition.props[name];
    if (prop) return part.props[name] ?? prop.default;
    return Object.hasOwn(derived, name) || Object.hasOwn(definition.quantities, name)
      ? undefined
      : settingOf(scene, name);
  };
  return art.layers.flatMap((layer) => {
    const effects: DrawnEffect[] = [];
    for (const effect of layer.effects) {
      const value = known(effect.name);
      const measured = value === undefined && Object.hasOwn(definition.quantities, effect.name);
      if (effect.kind === "if" && !measured) {
        const holds = Object.hasOwn(derived, effect.name)
          ? Boolean(derived[effect.name])
          : effect.choice === undefined
            ? asNumber(value) > 0.5
            : value === effect.choice;
        if (holds === effect.not) return [];
        continue;
      }
      const index = measured ? needs.place(`${part.id}.${effect.name}`) : -1;
      effects.push({ effect, source: { index, fixed: asNumber(value) } });
    }
    return [{ layer, effects }];
  });
}

/** Values are written below a part, or where no wires leave it. */
function labelsOf(
  drawn: Pick<DrawnPart, "at" | "turn" | "size">,
  part: Part,
  definition: PartDefinition,
  outs: readonly Point[],
  options: Options,
  needs: Needs,
  shownInside: ReadonlySet<string>,
  several: boolean,
): DrawnLabel[] {
  const { words, style } = options;
  type Piece = Pick<DrawnLabel, "text" | "prop" | "reading">;
  const pieces: Piece[] = [];
  // Names that somebody chose, letters of symbols, and whatever is needed to tell parts apart.
  const named =
    part.text !== undefined ||
    (Object.keys(definition.quantities).length > 0 &&
      (several || (style !== "picture" && definition.symbol !== undefined)));
  const title = named ? words.title(part) : "";
  for (const name of definition.labels ?? []) {
    if (Object.hasOwn(definition.props, name)) {
      pieces.push({ text: words.setting(part, name), prop: name, reading: undefined });
    } else if (!shownInside.has(name)) {
      pieces.push({ text: "", prop: undefined, reading: needs.reading(definition, part.id, name) });
    }
  }
  const lines: Piece[][] = [];
  if (title) lines.push([{ text: title, prop: undefined, reading: undefined }]);
  if (pieces.length > 0) lines.push(pieces);
  if (lines.length === 0) return [];

  const box = boxOf(drawn);
  const taken = (x: number, y: number) => outs.some((out) => out[0] === x && out[1] === y);
  const height = LABEL_SIZE * 1.2;
  const gap = LABEL_SIZE * 0.6;
  const middle = (box.left + box.right) / 2;
  let [x, y] = [middle, box.bottom + height * 0.6];
  let centred = true;
  if (taken(0, 1)) {
    centred = false;
    if (taken(1, 0)) [x, y] = [middle + 3, box.bottom + height * 0.6];
    else [x, y] = [box.right + 2, drawn.at[1] - ((lines.length - 1) * height) / 2];
  }
  return lines.flatMap((line, row) => {
    const widths = line.map(({ text }) => words.width(text, LABEL_SIZE, false));
    const total = widths.reduce((sum, width) => sum + width, gap * (line.length - 1));
    let left = centred ? x - total / 2 : x;
    return line.map((piece, index): DrawnLabel => {
      const width = widths[index] ?? 0;
      const label: DrawnLabel = {
        ...piece,
        at: [piece.reading && centred ? x : left, y + row * height],
        width,
        align: piece.reading && centred ? "middle" : "start",
      };
      left += width + gap;
      return label;
    });
  });
}

const router = new Router();

export function prepare(scene: Scene, parts: Registry, options: Options): Drawing {
  const needs = new Needs();
  const wireCounts = new Map<string, number>();
  for (const end of scene.connections.flat()) wireCounts.set(end, (wireCounts.get(end) ?? 0) + 1);

  const kinds = new Map<string, number>();
  for (const { type } of scene.parts) kinds.set(type, (kinds.get(type) ?? 0) + 1);
  const drawnParts: DrawnPart[] = [];
  /** Every connection point of the scene, also those that are not shown. */
  const ends = new Map<string, End>();
  const obstacles: Box[] = [];
  const joints: { at: Point; wires: number }[] = [];

  for (const part of scene.parts) {
    const definition = parts.find(part.type);
    if (definition?.type === JUNCTION) {
      ends.set(`${part.id}.point`, { at: part.at, out: undefined });
      joints.push({ at: part.at, wires: wireCounts.get(`${part.id}.point`) ?? 0 });
    }
    const note = definition && noteOf(part, definition, scene, parts, options.words, needs);
    const size = note?.size ?? (definition ? sizeOf(part, definition) : UNKNOWN_SIZE);
    const base = { id: part.id, type: part.type, at: part.at, turn: turnOf(part), size };
    const derived = { ...(definition ? bandsOf(part, definition) : {}) };
    const art = definition && artFor(definition.type, definition.group, options.style);
    const outs: Point[] = [];
    const ports: DrawnPort[] = [];
    if (definition && definition.type !== JUNCTION) {
      const shown = new Set(portsOf(part, definition, scene));
      for (const [name, offset] of Object.entries(definition.ports)) {
        const end = { at: place(base, offset), out: outOf(base, offset) };
        const wires = wireCounts.get(`${part.id}.${name}`) ?? 0;
        ends.set(`${part.id}.${name}`, end);
        if (!shown.has(name)) continue;
        outs.push(end.out);
        ports.push({ name, at: end.at, wires });
        if (wires > 1) joints.push({ at: end.at, wires: wires + 1 });
      }
      if (ports.length > 0) obstacles.push(boxOf(base));
    }
    const readings = new Map<string, Reading>();
    for (const { value } of art?.layers.flatMap(({ texts }) => texts) ?? []) {
      const reading = value && definition && needs.reading(definition, part.id, value);
      if (reading) readings.set(reading.name, reading);
    }
    const { colour } = part.props;
    const own = colour ?? (definition?.props.colour?.default as Value | undefined);
    drawnParts.push({
      ...base,
      locked: part.locked === true,
      art,
      layers: art && definition ? layersOf(art, part, definition, scene, needs, derived) : [],
      readings,
      colours: { ...derived, ...(typeof own === "string" ? { own } : {}) },
      ports,
      labels:
        definition && !note
          ? labelsOf(
              base,
              part,
              definition,
              outs,
              options,
              needs,
              new Set(readings.keys()),
              (kinds.get(part.type) ?? 0) > 1,
            )
          : [],
      note,
      broken:
        definition && Object.hasOwn(definition.quantities, "broken")
          ? needs.place(`${part.id}.broken`)
          : -1,
    });
  }

  const nets = netsOf(scene);
  const byNet = new Map<number, { ends: string[]; edges: Edge[]; wires: number[] }>();
  const wires: { from: string; to: string; net: number }[] = [];
  for (const [from, to] of scene.connections) {
    const net = nets.get(from) ?? -1;
    if (!ends.has(from) || !ends.has(to)) continue;
    let group = byNet.get(net);
    if (!group) {
      group = { ends: [], edges: [], wires: [] };
      byNet.set(net, group);
    }
    const number = (end: string) => {
      const known = group.ends.indexOf(end);
      return known >= 0 ? known : group.ends.push(end) - 1;
    };
    group.edges.push([number(from), number(to)]);
    group.wires.push(wires.length);
    wires.push({ from, to, net });
  }

  const flows: DrawnWire["flow"][] = [];
  const potentials = new Map<number, number>();
  const isCorner = (end: string) =>
    scene.parts.find(({ id }) => id === splitEnd(end)[0])?.type === JUNCTION;
  for (const [net, { ends: names, edges, wires: numbers }] of byNet) {
    const terminals = names.map((end) => (isCorner(end) ? -1 : needs.place(`${end}Current`)));
    const first = names[terminals.findIndex((index) => index >= 0)];
    potentials.set(net, first === undefined ? -1 : needs.place(`${first}Potential`));
    // The engine tells what flows into the part, which is out of the wires.
    for (const [row, share] of shares(names.length, edges).entries()) {
      flows[numbers[row] ?? -1] = terminals.flatMap((index, end) => {
        const factor = -(share[end] ?? 0);
        return index >= 0 && factor !== 0 ? [{ index, factor }] : [];
      });
    }
  }
  const requests = wires.map(({ from, to, net }) => {
    const none: End = { at: [0, 0], out: undefined };
    return { from: ends.get(from) ?? none, to: ends.get(to) ?? none, net };
  });
  const routes = (options.router ?? router).all(requests, obstacles);
  return {
    parts: drawnParts,
    wires: wires.map((wire, index) => ({
      ...wire,
      points: routes[index] ?? [],
      flow: flows[index] ?? [],
    })),
    nets: [...potentials].map(([net, index]) => {
      const lines = routes.filter((_, wire) => wires[wire]?.net === net);
      return { net, index, lines, middle: middleOfLongest(lines) };
    }),
    joints,
    quantities: needs.names,
  };
}

function middleOfLongest(lines: readonly (readonly Point[])[]): Point | undefined {
  let best: { at: Point; length: number } | undefined;
  for (const [a, b] of lines.flatMap(segmentsOf)) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length <= (best?.length ?? 0)) continue;
    best = { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], length };
  }
  return best?.at;
}

/** All measurable quantities of a scene, such as "lamp1.current". */
export function quantitiesOf(scene: Scene, parts: Registry): string[] {
  return scene.parts.flatMap((part) =>
    Object.keys(parts.find(part.type)?.quantities ?? {}).map((name) => `${part.id}.${name}`),
  );
}

// ---- What is where ----

const inside = ({ at, turn: [a, b, c, d], size }: DrawnPart, [x, y]: Point, slack: number) => {
  const [dx, dy] = [x - at[0], y - at[1]];
  // The turn has no stretching, so its inverse is its transpose.
  const [px, py] = [a * dx + b * dy, c * dx + d * dy];
  return Math.abs(px) <= size[0] / 2 + slack && Math.abs(py) <= size[1] / 2 + slack;
};

/** Parts are drawn in this order: frames and images first, corners last. */
export const isBehind = ({ note }: DrawnPart): boolean =>
  note?.kind === "rectangle" || note?.kind === "ellipse" || note?.kind === "image";

/** Finds the topmost part at a bench position. `slack` helps fingers, in millimetres. */
export function partAt(drawing: Drawing, at: Point, slack = 0): string | undefined {
  const hits = drawing.parts.filter((part) => {
    if (part.type === JUNCTION) {
      return Math.hypot(at[0] - part.at[0], at[1] - part.at[1]) <= Math.max(2, slack);
    }
    if (!inside(part, at, slack)) return false;
    // One can reach through a frame, but not through a filled one.
    const { note } = part;
    if ((note?.kind !== "rectangle" && note?.kind !== "ellipse") || note.filled) return true;
    return !inside(part, at, -Math.max(3, slack));
  });
  return (hits.findLast((part) => !isBehind(part)) ?? hits.at(-1))?.id;
}

/** The nearest connection point, such as "lamp1.a", or a corner of a wire. */
export function portAt(drawing: Drawing, [x, y]: Point, reach: number): string | undefined {
  let best: { name: string; distance: number } | undefined;
  for (const part of drawing.parts) {
    const ports = part.type === JUNCTION ? [{ name: "point", at: part.at }] : part.ports;
    for (const { name, at } of ports) {
      const distance = Math.hypot(at[0] - x, at[1] - y);
      if (distance <= reach && distance < (best?.distance ?? Number.POSITIVE_INFINITY)) {
        best = { name: `${part.id}.${name}`, distance };
      }
    }
  }
  return best?.name;
}

function nearest([a, b]: Segment, [x, y]: Point): Point {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = dx * dx + dy * dy;
  const share = length === 0 ? 0 : ((x - a[0]) * dx + (y - a[1]) * dy) / length;
  const along = Math.min(Math.max(share, 0), 1);
  return [a[0] + along * dx, a[1] + along * dy];
}

/** The nearest wire, and its point closest to the given one. */
export function wireAt(
  { wires }: Drawing,
  at: Point,
  reach: number,
): { readonly wire: DrawnWire; readonly at: Point; readonly level: boolean } | undefined {
  let best: { wire: DrawnWire; at: Point; level: boolean } | undefined;
  let least = reach;
  for (const wire of wires) {
    for (const segment of segmentsOf(wire.points)) {
      const point = nearest(segment, at);
      const distance = Math.hypot(point[0] - at[0], point[1] - at[1]);
      if (distance > least || (distance === least && best)) continue;
      least = distance;
      best = { wire, at: point, level: segment[0][1] === segment[1][1] };
    }
  }
  return best;
}

/** The property whose value is written at this place. */
export function labelAt(
  drawing: Drawing,
  [x, y]: Point,
): { readonly part: string; readonly label: DrawnLabel } | undefined {
  for (const part of drawing.parts) {
    for (const label of part.labels) {
      if (label.prop === undefined) continue;
      const [left, middle] = label.at;
      if (
        x >= left - 1 &&
        x <= left + label.width + 1 &&
        Math.abs(y - middle) <= LABEL_SIZE * 0.6
      ) {
        return { part: part.id, label };
      }
    }
  }
  return undefined;
}

const joined = (boxes: readonly Box[]): Box | undefined =>
  boxes.length === 0
    ? undefined
    : boxes.reduce((all, box) => ({
        left: Math.min(all.left, box.left),
        right: Math.max(all.right, box.right),
        top: Math.min(all.top, box.top),
        bottom: Math.max(all.bottom, box.bottom),
      }));

/** The smallest box around everything, or around some of the parts. */
export function boundsOf(drawing: Drawing, some?: ReadonlySet<string>): Box | undefined {
  const parts = drawing.parts.filter(({ id }) => !some || some.has(id));
  const wires = some ? [] : drawing.wires.flatMap(({ points }) => points);
  const labels = parts.flatMap((part) => part.labels);
  return joined([
    ...parts.map(boxOf),
    ...wires.map(([x, y]) => ({ left: x, right: x, top: y, bottom: y })),
    ...labels.map(({ at: [x, y], width }) => ({
      left: x,
      right: x + width,
      top: y - LABEL_SIZE / 2,
      bottom: y + LABEL_SIZE / 2,
    })),
  ]);
}
