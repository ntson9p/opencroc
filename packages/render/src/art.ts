/** Colours by meaning, so the same artwork suits light, dark and high-contrast modes. */
export const COLOUR_NAMES = ["ink", "soft", "paper", "accent"] as const;
export type ColourName = (typeof COLOUR_NAMES)[number];

export interface Shape {
  /** An SVG path in millimetres, measured from the centre of the part. */
  readonly d: string;
  readonly fill: ColourName | undefined;
  readonly stroke: ColourName | undefined;
  readonly width: number;
}

/** Moves a layer sideways with a quantity, such as the position of a slider. */
export interface Shift {
  readonly quantity: string;
  /** Millimetres on the bench per unit of the quantity. */
  readonly scale: number;
}

/** Neighbouring shapes that move together. */
export interface Layer {
  readonly shapes: readonly Shape[];
  readonly shift: Shift | undefined;
}

export interface Art {
  /** Width and height in millimetres. Nothing outside is drawn. */
  readonly size: readonly [number, number];
  readonly layers: readonly Layer[];
}

type Attributes = Record<string, string>;

const COMMON = ["fill", "stroke", "stroke-width"];
const ALLOWED: Record<string, readonly string[]> = {
  svg: ["xmlns", "viewBox"],
  g: ["data-shift-x", "data-shift-scale"],
  path: ["d", ...COMMON],
  rect: ["x", "y", "width", "height", "rx", ...COMMON],
  circle: ["cx", "cy", "r", ...COMMON],
  line: ["x1", "y1", "x2", "y2", ...COMMON],
};

function number(attributes: Attributes, name: string, fallback?: number): number {
  const text = attributes[name];
  if (text === undefined && fallback !== undefined) return fallback;
  if (text === undefined || !/^-?\d+(\.\d+)?$/.test(text)) {
    throw new Error(`Artwork: "${name}" must be a plain number, not "${text}".`);
  }
  return Number(text);
}

function colour(attributes: Attributes, name: string): ColourName | undefined {
  const text = attributes[name];
  if (text === undefined || text === "none") return undefined;
  // The second colour is for drawing programs. The app uses the name.
  const found = /^var\(--([a-z]+), #[0-9a-f]{6}\)$/.exec(text)?.[1];
  const known = COLOUR_NAMES.find((colourName) => colourName === found);
  if (!known) throw new Error(`Artwork: ${name}="${text}" is not a named colour.`);
  return known;
}

function outline(tag: string, attributes: Attributes): string {
  const get = (name: string, fallback?: number) => number(attributes, name, fallback);
  switch (tag) {
    case "path":
      if (!attributes.d) throw new Error("Artwork: a path is empty.");
      return attributes.d;
    case "rect": {
      const [x, y, w, h, r] = [get("x"), get("y"), get("width"), get("height"), get("rx", 0)];
      const corner = (dx: number, dy: number) => (r ? `a${r} ${r} 0 0 1 ${dx} ${dy}` : "");
      return [
        `M${x + r} ${y}h${w - 2 * r}${corner(r, r)}`,
        `v${h - 2 * r}${corner(-r, r)}h${2 * r - w}${corner(-r, -r)}v${2 * r - h}${corner(r, -r)}Z`,
      ].join("");
    }
    case "circle": {
      const [x, y, r] = [get("cx"), get("cy"), get("r")];
      return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
    }
    default:
      return `M${get("x1")} ${get("y1")}L${get("x2")} ${get("y2")}`;
  }
}

function sizeOf(attributes: Attributes): Art["size"] {
  const [x, y, w = 0, h = 0] = (attributes.viewBox ?? "").split(" ").map(Number);
  if (!(w > 0 && h > 0 && x === -w / 2 && y === -h / 2)) {
    throw new Error("Artwork: the viewBox must have 0 0 in its centre.");
  }
  return [w, h];
}

/**
 * Reads the small part of SVG that our artwork uses. Anything else is an error,
 * so a drawing can never look different from what its author saw.
 */
export function parseArt(svg: string): Art {
  const layers: { shapes: Shape[]; shift: Shift | undefined }[] = [];
  const open: { tag: string; shift: Shift | undefined }[] = [];
  let size: Art["size"] | undefined;
  const token = /<!--[\s\S]*?-->|<\/([a-z]+)>|<([a-z]+)((?:\s+[\w-]+="[^"<]*")*)\s*(\/?)>|\s+/y;
  let at = 0;
  while (at < svg.length) {
    token.lastIndex = at;
    const match = token.exec(svg);
    if (!match) throw new Error(`Artwork: cannot read "${svg.slice(at, at + 30)}".`);
    at = token.lastIndex;
    const [, closing, tag, list = "", selfClosing] = match;
    if (closing !== undefined && open.pop()?.tag !== closing) {
      throw new Error(`Artwork: </${closing}> closes the wrong element.`);
    }
    if (tag === undefined) continue;

    const allowed = Object.hasOwn(ALLOWED, tag) ? ALLOWED[tag] : undefined;
    if (!allowed) throw new Error(`Artwork: <${tag}> is not supported.`);
    if ((tag === "svg") !== (open.length === 0)) throw new Error("Artwork: needs one <svg>.");
    const attributes: Attributes = {};
    for (const [, name = "", value = ""] of list.matchAll(/([\w-]+)="([^"]*)"/g)) {
      if (!allowed.includes(name)) throw new Error(`Artwork: <${tag} ${name}> is not supported.`);
      attributes[name] = value;
    }
    if (tag === "svg") {
      if (size) throw new Error("Artwork: needs one <svg>.");
      size = sizeOf(attributes);
    }
    let shift = open.at(-1)?.shift;
    if (tag === "g") {
      const quantity = attributes["data-shift-x"];
      if (shift || !quantity) throw new Error("Artwork: a group needs one movement of its own.");
      shift = { quantity, scale: number(attributes, "data-shift-scale") };
    }
    if (tag !== "svg" && tag !== "g") {
      const fill = colour(attributes, "fill");
      const stroke = colour(attributes, "stroke");
      const width = stroke ? number(attributes, "stroke-width") : 0;
      if (!fill && !stroke) throw new Error(`Artwork: a <${tag}> would be invisible.`);
      const last = layers.at(-1);
      const shape = { d: outline(tag, attributes), fill, stroke, width };
      if (last && last.shift === shift) last.shapes.push(shape);
      else layers.push({ shapes: [shape], shift });
    }
    if (!selfClosing) open.push({ tag, shift });
  }
  if (open.length > 0 || !size || layers.length === 0) {
    throw new Error("Artwork: the file is incomplete.");
  }
  return { size, layers };
}
