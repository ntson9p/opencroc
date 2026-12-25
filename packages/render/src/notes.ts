import {
  COMMON,
  type Part,
  type PartDefinition,
  type Point,
  type Registry,
  type Scene,
  sizeOf,
  splitEnd,
  type Value,
} from "@lab/model";
import type { ColourName } from "./art.ts";
import type { Reading, Words } from "./scene.ts";

/** What texts, instruments, displays and controls look like at the moment. */
export type Note = { readonly size: Point } & (
  | {
      readonly kind: "text";
      readonly lines: readonly string[];
      readonly letters: number;
      readonly colour: ColourName;
    }
  | { readonly kind: "image"; readonly name: string }
  | { readonly kind: "arrow" | "line"; readonly thickness: number; readonly colour: ColourName }
  | {
      readonly kind: "rectangle" | "ellipse";
      readonly thickness: number;
      readonly colour: ColourName;
      readonly filled: boolean;
    }
  | { readonly kind: "ruler" | "protractor" | "stopwatch" }
  | { readonly kind: "number"; readonly title: string; readonly reading: Reading | undefined }
  | {
      readonly kind: "bar";
      readonly title: string;
      readonly reading: Reading | undefined;
      readonly min: number;
      readonly max: number;
    }
  | {
      readonly kind: "slider";
      readonly title: string;
      readonly value: string;
      /** From 0 at the left to 1 at the right. */
      readonly fraction: number;
    }
  | {
      readonly kind: "button";
      readonly title: string;
      /** What it has switched or will set. Empty if the author has written a title. */
      readonly value: string;
      readonly pressed: boolean;
    }
);

/** Knobs of sliders move between these places, measured from the ends of the slider. */
export const SLIDER_MARGIN = 5;

/** Converts between the place of a slider's knob, from 0 to 1, and its value. */
export function sliderScale(min: number, max: number) {
  const wide = min > 0 && max / min > 1000;
  return {
    toFraction(value: number): number {
      const share = wide
        ? Math.log(value / min) / Math.log(max / min)
        : (value - min) / (max - min);
      return Number.isFinite(share) ? Math.min(Math.max(share, 0), 1) : 0;
    },
    /** In 100 steps, as numbers that are easy to read. */
    fromFraction(fraction: number): number {
      const share = Math.round(Math.min(Math.max(fraction, 0), 1) * 100) / 100;
      if (share === 0) return min;
      if (share === 1) return max;
      const value = wide ? min * (max / min) ** share : min + (max - min) * share;
      return Number(value.toPrecision(wide ? 3 : 12));
    },
  };
}

/** Breaks a text into lines that fit. Words that are too long get a line of their own. */
export function wrap(text: string, room: number, width: (text: string) => number): string[] {
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.split(" ")) {
      const longer = line === "" ? word : `${line} ${word}`;
      if (line !== "" && width(longer) > room) {
        lines.push(line);
        line = word;
      } else line = longer;
    }
    return [...lines, line];
  });
}

export function noteOf(
  part: Part,
  definition: PartDefinition,
  scene: Scene,
  parts: Registry,
  words: Words,
  needs: { reading(definition: PartDefinition, part: string, name: string): Reading | undefined },
): Note | undefined {
  if (definition.subject !== COMMON) return undefined;
  const value = (name: string): Value | undefined =>
    part.props[name] ?? (definition.props[name]?.default as Value | undefined);
  const number = (name: string) => Number(value(name) ?? 0);
  const text = (name: string) => String(value(name) ?? "");
  const size = sizeOf(part, definition);
  const colour = text("colour") as ColourName;

  const target = (name: string) => {
    const [id, key] = splitEnd(text(name));
    const found = scene.parts.find((one) => one.id === id);
    const about = found && parts.find(found.type);
    return about ? { part: found, definition: about, name: key } : undefined;
  };
  const measured = target("quantity");
  const reading = measured && needs.reading(measured.definition, measured.part.id, measured.name);
  const controlled = target("target");
  const prop = controlled?.definition.props[controlled.name];
  const present = controlled?.part.props[controlled.name] ?? (prop?.default as Value | undefined);
  const about = text("quantity") || text("target");
  const title = part.text ? words.text(part) : about ? words.quantity(about) : words.title(part);

  const kind = definition.type.slice(COMMON.length + 1);
  switch (kind) {
    case "text": {
      const letters = number("size");
      const lines = wrap(words.text(part) || words.title(part), size[0], (line) =>
        words.width(line, letters, false),
      );
      return { kind, lines, letters, colour, size: [size[0], lines.length * letters * 1.3] };
    }
    case "image":
      return { kind, size, name: text("image") };
    case "arrow":
    case "line": {
      const thickness = number("thickness");
      return { kind, thickness, colour, size: [size[0], Math.max(size[1], thickness)] };
    }
    case "rectangle":
    case "ellipse":
      return {
        kind,
        size,
        thickness: number("thickness"),
        colour,
        filled: value("filled") === true,
      };
    case "ruler":
    case "protractor":
    case "stopwatch":
      return { kind, size };
    case "number":
      return { kind, size, title, reading };
    case "bar":
      return { kind, size, title, reading, min: number("min"), max: number("max") };
    case "slider": {
      const { toFraction } = sliderScale(number("min"), number("max"));
      return {
        kind,
        size,
        title,
        value: controlled && prop ? words.setting(controlled.part, controlled.name) : "",
        fraction: typeof present === "number" ? toFraction(present) : 0,
      };
    }
    case "button": {
      // What it switches over is told as it is now, everything else as the button sets it.
      const isFlag = prop?.kind === "flag";
      const sets = (about: NonNullable<typeof controlled>): Part =>
        isFlag ? about.part : { ...about.part, props: { [about.name]: value("value") ?? 0 } };
      return {
        kind,
        size,
        title,
        value:
          part.text || !controlled || !prop ? "" : words.setting(sets(controlled), controlled.name),
        pressed: isFlag ? present === true : present === value("value"),
      };
    }
    default:
      return undefined;
  }
}
