import type { Point } from "@lab/model";
import type { Layer } from "./art.ts";
import { BENCH, type Frame, type Ink, type Letters, type Pen, type Picture } from "./pen.ts";
import type { Size, View } from "./view.ts";

/** Larger pieces are drawn directly, in pixels. Few of them fit on a screen at once. */
const MAX_STAMP = 256;
/** Stamps are prepared at quarters of a pixel, so that slow movement looks smooth. */
const PHASES = 4;
/** Outlines may stand out by half their width, in millimetres. */
const MARGIN = 1;
/** Smaller letters cannot be read anyway, in pixels. */
const LEAST_LETTERS = 4;

/** A layer drawn once, ready to be copied. Its centre is the centre of the part. */
type Stamp = HTMLCanvasElement;

/**
 * Draws on the screen. Each layer of artwork is drawn once and then copied like
 * a stamp. Copies always start on whole pixels and are never turned: without a
 * graphics card, that is about eight times faster than any other copy, and it
 * decides whether a cheap laptop can keep up. See docs/decisions/0001.
 */
export class CanvasPen implements Pen {
  readonly #context: CanvasRenderingContext2D;
  readonly #font: string;
  readonly #paths = new WeakMap<Layer, readonly Path2D[]>();
  readonly #outlines = new Map<string, Path2D>();
  /** By layer, then by turn, phase and colours. */
  readonly #stamps = new Map<Layer, Map<string, Stamp>>();
  /** The scale and colours for which the stamps are right. */
  #stampScale = 0;
  #stampTheme: unknown;
  /** Real pixels per millimetre, and the place of the bench's origin. */
  #scale = 1;
  #left = 0;
  #top = 0;
  #letters = "";

  constructor(context: CanvasRenderingContext2D, font = "sans-serif") {
    this.#context = context;
    this.#font = font;
  }

  /** Clears the canvas. `theme` only tells when colours have changed. */
  begin(view: View, size: Size, pixelRatio: number, theme: unknown): void {
    const scale = view.scale * pixelRatio;
    if (scale !== this.#stampScale || theme !== this.#stampTheme) {
      this.#stamps.clear();
      this.#stampScale = scale;
      this.#stampTheme = theme;
    }
    if (this.#outlines.size > 2000) this.#outlines.clear();
    this.#scale = scale;
    this.#left = -view.x * scale;
    this.#top = -view.y * scale;
    this.#letters = "";
    const context = this.#context;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.textBaseline = "alphabetic";
    context.clearRect(0, 0, size.width * pixelRatio, size.height * pixelRatio);
  }

  path(frame: Frame, outline: string, ink: Ink): void {
    let path = this.#outlines.get(outline);
    if (!path) {
      path = new Path2D(outline);
      this.#outlines.set(outline, path);
    }
    this.#enter(frame);
    this.#apply(ink, path);
  }

  line(points: readonly Point[], ink: Ink): void {
    const context = this.#context;
    this.#enter(BENCH);
    context.beginPath();
    for (const [index, [x, y]] of points.entries()) {
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    this.#apply(ink);
  }

  discs(places: readonly number[], radius: number, ink: Ink): void {
    if (places.length === 0) return;
    const context = this.#context;
    this.#enter(BENCH);
    context.beginPath();
    for (let i = 0; i + 1 < places.length; i += 2) {
      const [x, y] = [places[i] ?? 0, places[i + 1] ?? 0];
      context.moveTo(x + radius, y);
      context.arc(x, y, radius, 0, 2 * Math.PI);
    }
    this.#apply(ink);
  }

  text(text: string, [x, y]: Point, letters: Letters): void {
    const { colour, align = "start", bold = false, opacity = 1, room } = letters;
    const size = letters.size * this.#scale;
    if (size < LEAST_LETTERS) return;
    const context = this.#context;
    // In pixels, because some browsers round the size of letters.
    context.setTransform(1, 0, 0, 1, 0, 0);
    const font = `${bold ? "600 " : ""}${size}px ${this.#font}`;
    if (font !== this.#letters) {
      context.font = font;
      this.#letters = font;
    }
    context.textAlign = align === "middle" ? "center" : align === "end" ? "right" : "left";
    context.fillStyle = colour;
    context.globalAlpha = opacity;
    const place = [
      x * this.#scale + this.#left,
      y * this.#scale + this.#top + size * 0.35,
    ] as const;
    if (room === undefined) context.fillText(text, ...place);
    else context.fillText(text, ...place, room * this.#scale);
    context.globalAlpha = 1;
  }

  image({ source }: Picture, frame: Frame, [width, height]: Point): void {
    this.#enter(frame);
    this.#context.drawImage(source, -width / 2, -height / 2, width, height);
  }

  layer(
    layer: Layer,
    size: Point,
    [a, b, c, d, x, y]: Frame,
    shift: Point,
    colours: (name: string) => string,
    variant: string,
    opacity: number,
  ): void {
    const context = this.#context;
    const small = Math.max(size[0], size[1]) * this.#scale <= MAX_STAMP;
    const upright = (a === 0 || b === 0) && Math.abs(a + b) === 1;
    context.globalAlpha = opacity;
    if (!small || !upright) {
      this.#enter([a, b, c, d, x + shift[0], y + shift[1]]);
      this.#draw(context, layer, colours, opacity);
      context.globalAlpha = 1;
      return;
    }
    // In quarters of a pixel, then split into whole pixels and the rest.
    const stepsX = Math.round(shift[0] * this.#scale * PHASES);
    const stepsY = Math.round(shift[1] * this.#scale * PHASES);
    const [dx, dy] = [Math.floor(stepsX / PHASES), Math.floor(stepsY / PHASES)];
    const [phaseX, phaseY] = [stepsX - dx * PHASES, stepsY - dy * PHASES];
    const key = `${a},${b},${c},${d},${phaseX},${phaseY},${variant}`;
    let stamps = this.#stamps.get(layer);
    if (!stamps) {
      stamps = new Map();
      this.#stamps.set(layer, stamps);
    }
    let stamp = stamps.get(key);
    if (!stamp) {
      stamp = this.#stamp(layer, size, [a, b, c, d], [phaseX, phaseY], colours);
      stamps.set(key, stamp);
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    // Whole pixels keep the copies sharp.
    const left = Math.round(x * this.#scale + this.#left) + dx;
    const top = Math.round(y * this.#scale + this.#top) + dy;
    context.drawImage(stamp, left - stamp.width / 2, top - stamp.height / 2);
    context.globalAlpha = 1;
  }

  #enter([a, b, c, d, x, y]: Frame): void {
    const scale = this.#scale;
    this.#context.setTransform(
      a * scale,
      b * scale,
      c * scale,
      d * scale,
      x * scale + this.#left,
      y * scale + this.#top,
    );
  }

  #apply({ fill, stroke, width = 1, opacity = 1, dash }: Ink, path?: Path2D): void {
    const context = this.#context;
    context.globalAlpha = opacity;
    if (fill) {
      context.fillStyle = fill;
      if (path) context.fill(path);
      else context.fill();
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = width;
      if (dash) context.setLineDash([...dash]);
      if (path) context.stroke(path);
      else context.stroke();
      if (dash) context.setLineDash([]);
    }
    context.globalAlpha = 1;
  }

  #stamp(
    layer: Layer,
    size: Point,
    [a, b, c, d]: readonly [number, number, number, number],
    [phaseX, phaseY]: readonly [number, number],
    colours: (name: string) => string,
  ): Stamp {
    const scale = this.#scale;
    const stamp = document.createElement("canvas");
    // Even numbers put the centre between two pixels. One pixel more is for the phase.
    const [w, h] = a === 0 ? [size[1], size[0]] : size;
    stamp.width = 2 * Math.ceil((w / 2 + MARGIN) * scale) + 2;
    stamp.height = 2 * Math.ceil((h / 2 + MARGIN) * scale) + 2;
    const context = stamp.getContext("2d");
    if (!context) throw new Error("This browser cannot draw.");
    const x = stamp.width / 2 + phaseX / PHASES;
    const y = stamp.height / 2 + phaseY / PHASES;
    context.setTransform(a * scale, b * scale, c * scale, d * scale, x, y);
    context.lineCap = "round";
    context.lineJoin = "round";
    this.#draw(context, layer, colours, 1);
    return stamp;
  }

  #draw(
    context: CanvasRenderingContext2D,
    layer: Layer,
    colours: (name: string) => string,
    opacity: number,
  ): void {
    let paths = this.#paths.get(layer);
    if (!paths) {
      paths = layer.shapes.map((shape) => new Path2D(shape.d));
      this.#paths.set(layer, paths);
    }
    for (const [index, path] of paths.entries()) {
      const shape = layer.shapes[index];
      if (!shape) continue;
      context.globalAlpha = shape.opacity * opacity;
      if (shape.fill) {
        context.fillStyle = colours(shape.fill);
        context.fill(path);
      }
      if (shape.stroke) {
        context.strokeStyle = colours(shape.stroke);
        context.lineWidth = shape.width;
        context.stroke(path);
      }
    }
    context.globalAlpha = 1;
  }
}
