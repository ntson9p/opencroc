import type { Part, PartDefinition, Point, Registry, Scene } from "@lab/model";
import type { Art, Layer } from "./art.ts";
import type { Box } from "./view.ts";

/** Shown instead of parts that this version does not know. */
const UNKNOWN_SIZE: Point = [40, 40];

export interface DrawnLayer {
  readonly layer: Layer;
  /** Place of the layer's quantity in the list of values, or -1 if it does not move. */
  readonly value: number;
}

export interface DrawnPart {
  readonly id: string;
  readonly type: string;
  readonly at: Point;
  /** Rotation and mirroring, as the first four numbers of a canvas transform. */
  readonly turn: readonly [number, number, number, number];
  readonly size: Point;
  /** Missing for parts that this version does not know. */
  readonly layers: readonly DrawnLayer[] | undefined;
}

/** A scene prepared for drawing, so that a frame needs no searching. */
export interface Drawing {
  readonly parts: readonly DrawnPart[];
  readonly wires: readonly (readonly [Point, Point])[];
  /** The quantities a frame needs, in the order the painter expects them. */
  readonly quantities: readonly string[];
}

/** All measurable quantities of a scene, such as "lamp1.current". */
export function quantitiesOf(scene: Scene, parts: Registry): string[] {
  return scene.parts.flatMap((part) =>
    Object.keys(parts.find(part.type)?.quantities ?? {}).map((name) => `${part.id}.${name}`),
  );
}

function turnOf(part: Part): DrawnPart["turn"] {
  const angle = ((part.rotation ?? 0) * Math.PI) / 180;
  const mirror = part.flipped ? -1 : 1;
  // Exactly 0 and 1 for right angles, which browsers draw faster and sharper.
  const tidy = (value: number) => Math.round(value * 1e12) / 1e12;
  const [cos, sin] = [tidy(Math.cos(angle)), tidy(Math.sin(angle))];
  return [cos * mirror, sin * mirror, -sin, cos];
}

function place({ at, turn }: DrawnPart, [x, y]: Point): Point {
  const [a, b, c, d] = turn;
  return [at[0] + a * x + c * y, at[1] + b * x + d * y];
}

export function prepare(scene: Scene, parts: Registry, artwork: ReadonlyMap<string, Art>): Drawing {
  const quantities = quantitiesOf(scene, parts);
  const places = new Map(quantities.map((name, index) => [name, index]));
  const byId = new Map<string, { drawn: DrawnPart; definition: PartDefinition | undefined }>();

  for (const part of scene.parts) {
    const definition = parts.find(part.type);
    const art = definition && artwork.get(definition.type);
    const layers = art?.layers.map((layer) => ({
      layer,
      value: layer.shift ? (places.get(`${part.id}.${layer.shift.quantity}`) ?? -1) : -1,
    }));
    const size = definition?.size ?? UNKNOWN_SIZE;
    byId.set(part.id, {
      drawn: { id: part.id, type: part.type, at: part.at, turn: turnOf(part), size, layers },
      definition,
    });
  }

  const portAt = (end: string): Point | undefined => {
    const [id = "", port = ""] = end.split(".");
    const found = byId.get(id);
    if (!found) return undefined;
    const ports = found.definition?.ports ?? {};
    return place(found.drawn, (Object.hasOwn(ports, port) && ports[port]) || [0, 0]);
  };
  return {
    parts: [...byId.values()].map(({ drawn }) => drawn),
    wires: scene.connections.flatMap(([from, to]) => {
      const [start, end] = [portAt(from), portAt(to)];
      return start && end ? [[start, end] as const] : [];
    }),
    quantities,
  };
}

/** Finds the topmost part at a bench position. `slack` helps fingers, in millimetres. */
export function partAt(drawing: Drawing, [x, y]: Point, slack = 0): string | undefined {
  return drawing.parts.findLast(({ at, turn: [a, b, c, d], size }) => {
    const [dx, dy] = [x - at[0], y - at[1]];
    // The turn has no stretching, so its inverse is its transpose.
    const [px, py] = [a * dx + b * dy, c * dx + d * dy];
    return Math.abs(px) <= size[0] / 2 + slack && Math.abs(py) <= size[1] / 2 + slack;
  })?.id;
}

/** The smallest box around all parts. */
export function boundsOf(drawing: Drawing): Box | undefined {
  if (drawing.parts.length === 0) return undefined;
  const boxes = drawing.parts.map(({ at, turn: [a, b, c, d], size }) => {
    const w = (Math.abs(a) * size[0] + Math.abs(c) * size[1]) / 2;
    const h = (Math.abs(b) * size[0] + Math.abs(d) * size[1]) / 2;
    return { left: at[0] - w, right: at[0] + w, top: at[1] - h, bottom: at[1] + h };
  });
  return boxes.reduce((all, box) => ({
    left: Math.min(all.left, box.left),
    right: Math.max(all.right, box.right),
    top: Math.min(all.top, box.top),
    bottom: Math.max(all.bottom, box.bottom),
  }));
}
