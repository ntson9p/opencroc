import type { Point } from "@lab/model";
import type { Layer } from "./art.ts";
import {
  BENCH,
  type Frame,
  type Ink,
  type Letters,
  type Pen,
  type Picture,
  placesOf,
  type Row,
} from "./pen.ts";
import type { Size, View } from "./view.ts";

/** Larger pieces are drawn directly, in pixels. Few of them fit on a screen at once. */
const MAX_STAMP = 256;
/** Stamps are prepared at quarters of a pixel, so that slow movement looks smooth. */
const PHASES = 4;
/** Rows of discs are prepared up to this length, in pixels. */
const STRIP = 512;
/** Outlines may stand out by half their width, in millimetres. */
const MARGIN = 1;
/** A text that has been drawn so often gets a stamp. */
const LASTING = 10;
/** Smaller letters cannot be read anyway, in pixels. */
const LEAST_LETTERS = 6;
/** Size of the letters for what has to be readable all the same, in pixels. */
const SMALL_LETTERS = 9;

/** A layer drawn once, ready to be copied. Its centre is the centre of the part. */
type Stamp = HTMLCanvasElement;

/** What is left of a place after whole pixels, in quarters of a pixel. */
type Phase = readonly [number, number];

/**
 * Draws on the screen. Each layer of artwork is drawn once and then copied like
 * a stamp. Copies always start on whole pixels and are never turned: without a
 * graphics card, that is about eight times faster than any other copy, and it
 * decides whether a cheap laptop can keep up. See docs/decisions/0001.
 */
export class CanvasPen implements Pen {
  #context: CanvasRenderingContext2D;
  readonly #font: string;
  readonly #paths = new WeakMap<Layer, readonly Path2D[]>();
  readonly #outlines = new Map<string, Path2D>();
  /** By layer, then by turn, phase and colours. */
  readonly #stamps = new Map<Layer, Map<string, Stamp>>();
  /** By size and colours, then by phase. */
  readonly #discs = new Map<string, Stamp[]>();
  readonly #strips = new Map<string, Stamp>();
  /** By words, letters and colour. */
  readonly #texts = new Map<string, { stamp: Stamp; left: number; top: number }>();
  /** How often texts without a stamp have been drawn. */
  readonly #seen = new Map<string, number>();
  /** The scale and colours for which the stamps are right. */
  #stampScale = 0;
  #stampTheme: unknown;
  /** Real pixels per millimetre, and the place of the bench's origin. */
  #scale = 1;
  #pixelRatio = 1;
  #left = 0;
  #top = 0;
  #letters = "";

  constructor(context: CanvasRenderingContext2D, font = "sans-serif") {
    this.#context = context;
    this.#font = font;
  }

  /** Clears the canvas. `theme` only tells when colours have changed. */
  begin(view: View, size: Size, pixelRatio: number, theme: unknown): void {
    this.#pixelRatio = pixelRatio;
    // Numbers and units keep their order on pages that are written from the right.
    this.#context.direction = "ltr";
    const scale = view.scale * pixelRatio;
    if (scale !== this.#stampScale || theme !== this.#stampTheme) {
      this.#stamps.clear();
      this.#discs.clear();
      this.#strips.clear();
      this.#texts.clear();
      this.#stampScale = scale;
      this.#stampTheme = theme;
    }
    if (this.#outlines.size > 2000) this.#outlines.clear();
    if (this.#texts.size > 1000) this.#texts.clear();
    if (this.#seen.size > 1000) this.#seen.clear();
    this.#scale = scale;
    this.#left = -view.x * scale;
    this.#top = -view.y * scale;
    this.#prepare();
    this.#context.clearRect(0, 0, size.width * pixelRatio, size.height * pixelRatio);
  }

  /** Draws on another empty canvas of the same size for a while. */
  on(context: CanvasRenderingContext2D, work: () => void): void {
    const own = this.#context;
    this.#context = context;
    this.#prepare();
    work();
    this.#context = own;
    this.#letters = "";
  }

  /** Everything that has been drawn on a canvas of the same size. */
  copy(canvas: HTMLCanvasElement): void {
    this.#context.setTransform(1, 0, 0, 1, 0, 0);
    this.#context.drawImage(canvas, 0, 0);
  }

  /** What nobody can see costs nothing. */
  #isOutside(left: number, top: number, width: number, height: number): boolean {
    const { canvas } = this.#context;
    return left > canvas.width || top > canvas.height || left + width < 0 || top + height < 0;
  }

  #put(stamp: Stamp, left: number, top: number): void {
    if (this.#isOutside(left, top, stamp.width, stamp.height)) return;
    this.#context.drawImage(stamp, left, top);
  }

  #prepare(): void {
    const context = this.#context;
    this.#letters = "";
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.textBaseline = "alphabetic";
  }

  path(frame: Frame, outline: string, ink: Ink): void {
    let path = this.#outlines.get(outline);
    if (!path) {
      path = new Path2D(outline);
      this.#outlines.set(outline, path);
    }
    this.#enter(frame);
    apply(this.#context, ink, path);
  }

  lines(lines: readonly (readonly Point[])[], ink: Ink): void {
    if (lines.length === 0) return;
    const context = this.#context;
    this.#enter(BENCH);
    context.beginPath();
    for (const points of lines) {
      for (const [index, [x, y]] of points.entries()) {
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
    }
    apply(context, ink);
  }

  rows(rows: readonly Row[], radius: number, ink: Ink): void {
    const context = this.#context;
    const reach = radius + (ink.stroke ? (ink.width ?? 1) / 2 : 0);
    const single: number[] = [];
    context.setTransform(1, 0, 0, 1, 0, 0);
    for (const row of rows) {
      const { first, step, count } = row;
      const across = step[1] === 0;
      const gap = Math.abs(across ? step[0] : step[1]) * this.#scale;
      const upright = across || step[0] === 0;
      // Whole rows can be copied if they are straight and the discs do not touch.
      if (!upright || count < 2 || gap < 2 * reach * this.#scale + 1) {
        single.push(...placesOf(row));
        continue;
      }
      // From the left or from the top.
      const back = (across ? step[0] : step[1]) < 0;
      const [x, y] = back
        ? [first[0] + step[0] * (count - 1), first[1] + step[1] * (count - 1)]
        : first;
      const [left, phaseX] = split(x * this.#scale + this.#left);
      const [top, phaseY] = split(y * this.#scale + this.#top);
      const strip = this.#strip(across, gap, radius, [phaseX, phaseY], ink);
      const ahead = aheadOf(gap, across ? phaseX : phaseY);
      const most = Math.floor(STRIP / gap);
      for (let done = 0; done < count; done += most) {
        // Each piece begins at a disc, on a whole pixel like all others.
        const length = Math.round(Math.min(count - done, most) * gap);
        const start = Math.round(done * gap) - ahead;
        if (across) {
          const { height } = strip;
          const at = top - height / 2;
          if (this.#isOutside(left + start, at, length, height)) continue;
          context.drawImage(strip, 0, 0, length, height, left + start, at, length, height);
        } else {
          const { width } = strip;
          const at = left - width / 2;
          if (this.#isOutside(at, top + start, width, length)) continue;
          context.drawImage(strip, 0, 0, width, length, at, top + start, width, length);
        }
      }
    }
    this.discs(single, radius, ink);
  }

  discs(places: readonly number[], radius: number, ink: Ink): void {
    const context = this.#context;
    const { fill, stroke, width, opacity } = ink;
    const key = `${radius} ${fill} ${stroke} ${width} ${opacity}`;
    let stamps = this.#discs.get(key);
    if (!stamps) {
      stamps = [];
      this.#discs.set(key, stamps);
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = 0; i + 1 < places.length; i += 2) {
      const [left, phaseX] = split((places[i] ?? 0) * this.#scale + this.#left);
      const [top, phaseY] = split((places[i + 1] ?? 0) * this.#scale + this.#top);
      const place = phaseX + PHASES * phaseY;
      stamps[place] ??= this.#disc(radius, [phaseX, phaseY], ink);
      const stamp = stamps[place];
      if (stamp) this.#put(stamp, left - stamp.width / 2, top - stamp.height / 2);
    }
  }

  text(full: string, [x, y]: Point, letters: Letters): void {
    const { colour, align = "start", bold = false, opacity = 1 } = letters;
    const least = letters.small === undefined ? LEAST_LETTERS : SMALL_LETTERS * this.#pixelRatio;
    const isSmall = letters.size * this.#scale < least;
    const text = isSmall ? letters.small : full;
    if (!text) return;
    const size = isSmall ? least : letters.size * this.#scale;
    const room = isSmall ? undefined : letters.room;
    const context = this.#context;
    const font = `${bold ? "600 " : ""}${size}px ${this.#font}`;
    const [left, top] = [
      Math.round(x * this.#scale + this.#left),
      Math.round(y * this.#scale + this.#top),
    ];
    // Letters are never wider than high.
    const most = text.length * size;
    if (this.#isOutside(left - most, top - size, 2 * most, 2 * size)) return;
    // In pixels, because some browsers round the size of letters.
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = opacity;
    const key = `${font}|${align}|${colour}|${room}|${text}`;
    const known = this.#texts.get(key);
    if (known) {
      this.#put(known.stamp, left - known.left, top - known.top);
      context.globalAlpha = 1;
      return;
    }
    // Most texts stay the same for a long time. Values that change are not worth a stamp.
    const times = (this.#seen.get(key) ?? 0) + 1;
    this.#seen.set(key, times);
    const write = (target: CanvasRenderingContext2D, atX: number, atY: number) => {
      target.textAlign = align === "middle" ? "center" : align === "end" ? "right" : "left";
      target.fillStyle = colour;
      const line = atY + Math.round(size * 0.35);
      if (room === undefined) target.fillText(text, atX, line);
      else target.fillText(text, atX, line, room * this.#scale);
    };
    if (font !== this.#letters) {
      context.font = font;
      this.#letters = font;
    }
    if (times >= LASTING) {
      const full = context.measureText(text).width;
      const across = Math.ceil(room === undefined ? full : Math.min(full, room * this.#scale));
      // Letters such as "j" may stand out a little on both sides.
      const edge = Math.ceil(size / 2);
      const stamp = document.createElement("canvas");
      stamp.width = 2 * Math.ceil(across / 2) + 2 * edge;
      stamp.height = 2 * Math.ceil(size);
      const share =
        align === "middle" ? stamp.width / 2 : align === "end" ? stamp.width - edge : edge;
      const [own, middle] = [contextOf(stamp), stamp.height / 2];
      own.font = font;
      write(own, share, middle);
      this.#texts.set(key, { stamp, left: share, top: middle });
      this.#seen.delete(key);
    }
    write(context, left, top);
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
    const reach = (Math.max(size[0], size[1]) + Math.hypot(...shift)) * this.#scale;
    const [farX, farY] = [x * this.#scale + this.#left, y * this.#scale + this.#top];
    if (this.#isOutside(farX - reach, farY - reach, 2 * reach, 2 * reach)) return;
    const small = Math.max(size[0], size[1]) * this.#scale <= MAX_STAMP;
    const upright = (a === 0 || b === 0) && Math.abs(a + b) === 1;
    context.globalAlpha = opacity;
    if (!small || !upright) {
      this.#enter([a, b, c, d, x + shift[0], y + shift[1]]);
      this.#draw(context, layer, colours, opacity);
      context.globalAlpha = 1;
      return;
    }
    const [dx, phaseX] = split(shift[0] * this.#scale);
    const [dy, phaseY] = split(shift[1] * this.#scale);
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
    this.#put(stamp, left - stamp.width / 2, top - stamp.height / 2);
    context.globalAlpha = 1;
  }

  /** A long row of discs, drawn once. The first centre is half a gap from the beginning. */
  #strip(across: boolean, gap: number, radius: number, [phaseX, phaseY]: Phase, ink: Ink): Stamp {
    const key = `${across} ${gap} ${radius} ${ink.fill} ${ink.stroke} ${ink.width} ${phaseX} ${phaseY}`;
    const known = this.#strips.get(key);
    if (known) return known;
    const scale = this.#scale;
    const strip = document.createElement("canvas");
    const thick = 2 * Math.ceil((radius + (ink.width ?? 1) / 2) * scale) + 4;
    strip.width = across ? STRIP : thick;
    strip.height = across ? thick : STRIP;
    const context = contextOf(strip);
    const begin = aheadOf(gap, across ? phaseX : phaseY);
    for (let k = 0; k < Math.floor(STRIP / gap); k += 1) {
      const [x, y] = across ? [begin + k * gap, thick / 2] : [thick / 2, begin + k * gap];
      context.setTransform(scale, 0, 0, scale, x + phaseX / PHASES, y + phaseY / PHASES);
      context.beginPath();
      context.arc(0, 0, radius, 0, 2 * Math.PI);
      apply(context, ink);
    }
    this.#strips.set(key, strip);
    return strip;
  }

  /** A disc drawn once, with its centre in the middle of the stamp. */
  #disc(radius: number, [phaseX, phaseY]: Phase, ink: Ink): Stamp {
    const scale = this.#scale;
    const stamp = document.createElement("canvas");
    stamp.width = 2 * Math.ceil((radius + (ink.stroke ? (ink.width ?? 1) / 2 : 0)) * scale) + 4;
    stamp.height = stamp.width;
    const context = contextOf(stamp);
    const middle = stamp.width / 2;
    context.setTransform(scale, 0, 0, scale, middle + phaseX / PHASES, middle + phaseY / PHASES);
    context.beginPath();
    context.arc(0, 0, radius, 0, 2 * Math.PI);
    apply(context, ink);
    return stamp;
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

  #stamp(
    layer: Layer,
    size: Point,
    [a, b, c, d]: readonly [number, number, number, number],
    [phaseX, phaseY]: Phase,
    colours: (name: string) => string,
  ): Stamp {
    const scale = this.#scale;
    const stamp = document.createElement("canvas");
    // Even numbers put the centre between two pixels. One pixel more is for the phase.
    const [w, h] = a === 0 ? [size[1], size[0]] : size;
    stamp.width = 2 * Math.ceil((w / 2 + MARGIN) * scale) + 2;
    stamp.height = 2 * Math.ceil((h / 2 + MARGIN) * scale) + 2;
    const context = contextOf(stamp);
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

/** Whole pixels, and quarters of a pixel that are left. */
function split(place: number): [whole: number, phase: number] {
  const steps = Math.round(place * PHASES);
  const whole = Math.floor(steps / PHASES);
  return [whole, steps - whole * PHASES];
}

/** Whole pixels from the beginning of a strip to its first disc, so that cuts lie between discs. */
const aheadOf = (gap: number, phase: number) => Math.max(0, Math.round(gap / 2 - phase / PHASES));

export function contextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot draw.");
  return context;
}

/** Fills and strokes `path`, or what has just been outlined. */
function apply(
  context: CanvasRenderingContext2D,
  { fill, stroke, width = 1, opacity = 1, dash }: Ink,
  path?: Path2D,
): void {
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
