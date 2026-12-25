/** Colours by meaning, so the same artwork suits light, dark and high-contrast modes. */
export const COLOUR_NAMES = [
  "ink",
  "soft",
  "paper",
  "accent",
  "warn-ink",
  // Materials and lights in pictures.
  "metal",
  "dark",
  "glass",
  "copper",
  "tan",
  "glow",
  "hot",
  "white",
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
] as const;
export type ColourName = (typeof COLOUR_NAMES)[number];

/** `own` is the colour that the part has as a property. The others are the rings of a resistor. */
export const OWN_COLOURS = ["own", "band1", "band2", "band3", "gold"] as const;
export type ArtColour = ColourName | (typeof OWN_COLOURS)[number];

export interface Shape {
  /** An SVG path in millimetres, measured from the centre of the part. */
  readonly d: string;
  readonly fill: ArtColour | undefined;
  readonly stroke: ArtColour | undefined;
  readonly width: number;
  readonly opacity: number;
}

/** Letters in a drawing. They stay upright when the part is turned or flipped. */
export interface ArtText {
  /** The middle of the text. */
  readonly at: readonly [number, number];
  /** Height of the letters' line in millimetres. */
  readonly size: number;
  readonly colour: ArtColour;
  readonly text: string;
  /** Shows the present value of this quantity instead of the text. */
  readonly value: string | undefined;
}

/**
 * What a layer does with a value: a quantity, a property or a setting of the
 * scene, whichever is found first.
 */
export type Effect =
  /** Only visible if the value is yes, or is this choice. */
  | {
      readonly kind: "if";
      readonly name: string;
      readonly choice: string | undefined;
      readonly not: boolean;
    }
  /** Moves by `scale` millimetres per unit. */
  | {
      readonly kind: "shift";
      readonly name: string;
      readonly scale: number;
      readonly down: boolean;
    }
  /** Turns by `scale` degrees per unit around `pivot`, but never beyond `max`. */
  | {
      readonly kind: "turn";
      readonly name: string;
      readonly scale: number;
      readonly max: number;
      readonly pivot: readonly [number, number];
    }
  /** Goes on turning, by `scale` radians per second and unit. */
  | {
      readonly kind: "spin";
      readonly name: string;
      readonly scale: number;
      readonly pivot: readonly [number, number];
    }
  /** Appears by `scale` per unit above `zero`: a light, or the glow of something hot. */
  | { readonly kind: "glow"; readonly name: string; readonly scale: number; readonly zero: number };

/** Neighbouring shapes and texts that behave alike. */
export interface Layer {
  readonly shapes: readonly Shape[];
  readonly texts: readonly ArtText[];
  /** From the outside to the inside. */
  readonly effects: readonly Effect[];
}

/** A rectangle that shows the recorded values of quantities, like an oscilloscope. */
export interface Screen {
  readonly at: readonly [number, number];
  readonly size: readonly [number, number];
  readonly quantities: readonly string[];
}

export interface Art {
  /** Width and height in millimetres. Nothing outside is drawn. */
  readonly size: readonly [number, number];
  readonly layers: readonly Layer[];
  readonly screen: Screen | undefined;
}

type Attributes = Record<string, string>;

const COMMON = ["fill", "stroke", "stroke-width", "opacity"];
const PIVOT = "data-pivot";
/** One group can have one effect. Groups inside each other combine theirs. */
const EFFECTS: Record<string, readonly string[]> = {
  "data-if": [],
  "data-shift-x": ["data-scale"],
  "data-shift-y": ["data-scale"],
  "data-turn": ["data-scale", "data-max", PIVOT],
  "data-spin": ["data-scale", PIVOT],
  "data-glow": ["data-scale", "data-zero"],
};
const ALLOWED: Record<string, readonly string[]> = {
  svg: ["xmlns", "viewBox"],
  g: [...Object.keys(EFFECTS), "data-scale", "data-max", "data-zero", PIVOT],
  path: ["d", ...COMMON],
  rect: ["x", "y", "width", "height", "rx", "data-screen", ...COMMON],
  circle: ["cx", "cy", "r", ...COMMON],
  line: ["x1", "y1", "x2", "y2", ...COMMON],
  // The last three are for drawing programs. The app always does it this way.
  text: ["x", "y", "font-size", "fill", "data-value", "font-family", "text-anchor", "dy"],
};

function number(attributes: Attributes, name: string, fallback?: number): number {
  const text = attributes[name];
  if (text === undefined && fallback !== undefined) return fallback;
  if (text === undefined || !/^-?\d+(\.\d+)?$/.test(text)) {
    throw new Error(`Artwork: "${name}" must be a plain number, not "${text}".`);
  }
  return Number(text);
}

function colour(attributes: Attributes, name: string): ArtColour | undefined {
  const text = attributes[name];
  if (text === undefined || text === "none") return undefined;
  // The second colour is for drawing programs. The app uses the name.
  const found = /^var\(--([a-z0-9-]+), #[0-9a-f]{6}\)$/.exec(text)?.[1];
  const known = [...COLOUR_NAMES, ...OWN_COLOURS].find((colourName) => colourName === found);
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

const NAME = /^[a-z][A-Za-z0-9]*$/;

function effectOf(attributes: Attributes): Effect {
  const [found, ...others] = Object.keys(EFFECTS).filter((name) => attributes[name] !== undefined);
  if (!found || others.length > 0) throw new Error("Artwork: a group needs one effect of its own.");
  const extra = Object.keys(attributes).find(
    (name) => name !== found && !EFFECTS[found]?.includes(name),
  );
  if (extra) throw new Error(`Artwork: "${extra}" does not belong to "${found}".`);

  const text = attributes[found] ?? "";
  const get = (name: string, fallback?: number) => number(attributes, name, fallback);
  const named = (name: string) => {
    if (!NAME.test(name)) throw new Error(`Artwork: "${text}" is not the name of a value.`);
    return name;
  };
  const pivot = () => {
    const [, x, y] = /^(-?[\d.]+) (-?[\d.]+)$/.exec(attributes[PIVOT] ?? "0 0") ?? [];
    if (x === undefined) throw new Error("Artwork: the pivot needs two numbers.");
    return [Number(x), Number(y)] as const;
  };
  switch (found) {
    case "data-if": {
      const [, not, name = "", choice] = /^(!?)([^=]*)(?:=([A-Za-z0-9]+))?$/.exec(text) ?? [];
      return { kind: "if", name: named(name), choice, not: not === "!" };
    }
    case "data-shift-x":
    case "data-shift-y": {
      const down = found === "data-shift-y";
      return { kind: "shift", name: named(text), scale: get("data-scale"), down };
    }
    case "data-turn":
      return {
        kind: "turn",
        name: named(text),
        scale: get("data-scale"),
        max: get("data-max", 360),
        pivot: pivot(),
      };
    case "data-spin":
      return { kind: "spin", name: named(text), scale: get("data-scale", 1), pivot: pivot() };
    default:
      return {
        kind: "glow",
        name: named(text),
        scale: get("data-scale", 1),
        zero: get("data-zero", 0),
      };
  }
}

const ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">" };

/**
 * Reads the small part of SVG that our artwork uses. Anything else is an error,
 * so a drawing can never look different from what its author saw.
 */
export function parseArt(svg: string): Art {
  const layers: { shapes: Shape[]; texts: ArtText[]; effects: readonly Effect[] }[] = [];
  const open: { tag: string; effects: readonly Effect[] }[] = [];
  let size: Art["size"] | undefined;
  let screen: Screen | undefined;
  const token =
    /<!--[\s\S]*?-->|<\/([a-z]+)>|<([a-z]+)((?:\s+[\w-]+="[^"<]*")*)\s*(\/?)>([^<]*(?=<\/text>))?|\s+/y;
  let at = 0;
  while (at < svg.length) {
    token.lastIndex = at;
    const match = token.exec(svg);
    if (!match) throw new Error(`Artwork: cannot read "${svg.slice(at, at + 30)}".`);
    at = token.lastIndex;
    const [, closing, tag, list = "", selfClosing, content] = match;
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
    let effects = open.at(-1)?.effects ?? [];
    if (tag === "g") effects = [...effects, effectOf(attributes)];
    if (tag !== "svg" && tag !== "g") {
      let last = layers.at(-1);
      if (!last || last.effects !== effects) {
        last = { shapes: [], texts: [], effects };
        layers.push(last);
      }
      if (tag === "text") {
        last.texts.push(textOf(attributes, content));
      } else {
        const fill = colour(attributes, "fill");
        const stroke = colour(attributes, "stroke");
        const width = stroke ? number(attributes, "stroke-width") : 0;
        const opacity = number(attributes, "opacity", 1);
        if (!fill && !stroke) throw new Error(`Artwork: a <${tag}> would be invisible.`);
        last.shapes.push({ d: outline(tag, attributes), fill, stroke, width, opacity });
      }
      const names = attributes["data-screen"];
      if (names !== undefined) {
        const get = (name: string) => number(attributes, name);
        screen = {
          at: [get("x"), get("y")],
          size: [get("width"), get("height")],
          quantities: names.split(" "),
        };
      }
    }
    if (!selfClosing) open.push({ tag, effects });
  }
  if (open.length > 0 || !size || layers.length === 0) {
    throw new Error("Artwork: the file is incomplete.");
  }
  return { size, layers, screen };
}

function textOf(attributes: Attributes, content = ""): ArtText {
  const get = (name: string) => number(attributes, name);
  const text = content.trim().replace(/&\w+;/g, (entity) => {
    const plain = ENTITIES[entity];
    if (!plain) throw new Error(`Artwork: "${entity}" is not supported.`);
    return plain;
  });
  const fill = colour(attributes, "fill");
  if (!text || !fill) throw new Error("Artwork: a <text> would be invisible.");
  return {
    at: [get("x"), get("y")],
    size: get("font-size"),
    colour: fill,
    text,
    value: attributes["data-value"],
  };
}
