import type { Point } from "@lab/model";
import type { Layer } from "./art.ts";

/** Colours are ready to use here, such as "#1f2a2e". Lengths are millimetres on the bench. */
export interface Ink {
  readonly fill?: string | undefined;
  readonly stroke?: string | undefined;
  readonly width?: number;
  readonly opacity?: number;
  readonly dash?: readonly number[];
}

export interface Letters {
  readonly size: number;
  readonly colour: string;
  readonly align?: "start" | "middle" | "end";
  readonly bold?: boolean;
  readonly opacity?: number;
  /** Text wider than this is made narrower. */
  readonly room?: number;
  /**
   * On a screen, letters that are too small to read are left out. This takes their
   * place, in letters that can be read, even if it is wider than the thing it belongs to.
   */
  readonly small?: string;
}

/** Where something stands and how it is turned: the six numbers of a canvas transform. */
export type Frame = readonly [a: number, b: number, c: number, d: number, x: number, y: number];

export const BENCH: Frame = [1, 0, 0, 1, 0, 0];

/** The second frame inside the first. */
export const within = ([a, b, c, d, x, y]: Frame, [a2, b2, c2, d2, x2, y2]: Frame): Frame => [
  a * a2 + c * b2,
  b * a2 + d * b2,
  a * c2 + c * d2,
  b * c2 + d * d2,
  x + a * x2 + c * y2,
  y + b * x2 + d * y2,
];

export const apply = (
  [a, b, c, d, x, y]: Frame,
  [px, py]: Point | readonly [number, number],
): Point => [x + a * px + c * py, y + b * px + d * py];

/** A picture that can be drawn. The address is needed for SVG files. */
export interface Picture {
  readonly source: CanvasImageSource;
  readonly address: string;
}

/** Places at equal distances: the first one, the step to the next one, and how many. */
export interface Row {
  readonly first: Point;
  readonly step: Point;
  readonly count: number;
}

/** The places of a row, x and y of each. */
export const placesOf = ({ first: [x, y], step: [dx, dy], count }: Row): number[] =>
  Array.from({ length: count }, (_, k) => [x + k * dx, y + k * dy]).flat();

/**
 * Everything on the bench is drawn with this. One kind of pen draws on the
 * screen, another writes an SVG file, so both always look the same.
 */
export interface Pen {
  /** An outline in SVG's language, seen from `frame`. */
  path(frame: Frame, outline: string, ink: Ink): void;
  /** Lines on the bench, each through some points. */
  lines(lines: readonly (readonly Point[])[], ink: Ink): void;
  /** Rows of equal discs on the bench. */
  rows(rows: readonly Row[], radius: number, ink: Ink): void;
  /** Equal discs on the bench: x and y of each. */
  discs(places: readonly number[], radius: number, ink: Ink): void;
  /** One line of text. `at` is on the middle line. It is never turned. */
  text(text: string, at: Point, letters: Letters): void;
  image(picture: Picture, frame: Frame, size: Point): void;
  /** The shapes of an artwork layer, moved from the place of the part by `shift` on the bench. */
  layer(
    layer: Layer,
    size: Point,
    frame: Frame,
    shift: Point,
    colours: (name: string) => string,
    /** Differs between parts whose own colours differ. */
    variant: string,
    opacity: number,
  ): void;
}
