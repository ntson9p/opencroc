import type { ColourName, Layer } from "./art.ts";
import type { Drawing, DrawnPart } from "./scene.ts";
import type { Size, View } from "./view.ts";

/** Colours for this screen, such as `{ ink: "#1f2a2e", … }`. */
export type Theme = Readonly<Record<ColourName, string>>;

export interface Look {
  readonly view: View;
  /** Of the canvas, in CSS pixels. */
  readonly size: Size;
  /** Real pixels per CSS pixel. */
  readonly pixelRatio: number;
  readonly theme: Theme;
  /** Name of the part to mark. */
  readonly selection: string | undefined;
}

/** Larger pieces are drawn directly, in pixels. Few of them fit on a screen at once. */
const MAX_STAMP = 256;
/** Stamps are prepared at quarters of a pixel, so that slow movement looks smooth. */
const PHASES = 4;

/** A layer drawn once, ready to be copied. Its centre is the centre of the part. */
type Stamp = HTMLCanvasElement;

const isRightAngle = ([a, b]: DrawnPart["turn"]) => a === 0 || b === 0;

/**
 * Draws frames. Each piece of artwork is drawn once and then copied like a
 * stamp. Copies always start on whole pixels and are never turned: without a
 * graphics card, that is about eight times faster than any other copy, and it
 * decides whether a cheap laptop can keep up. See docs/decisions/0001.
 */
export class Painter {
  readonly #context: CanvasRenderingContext2D;
  readonly #paths = new WeakMap<Layer, readonly Path2D[]>();
  /** By layer, then by turn and phase. */
  readonly #stamps = new Map<Layer, Map<number, Stamp>>();
  /** The scale and colours for which the stamps are right. */
  #stampScale = 0;
  #stampTheme: Theme | undefined;

  constructor(context: CanvasRenderingContext2D) {
    this.#context = context;
  }

  paint(drawing: Drawing, values: Float64Array, look: Look): void {
    const { view, size, pixelRatio, theme, selection } = look;
    const context = this.#context;
    const scale = view.scale * pixelRatio;
    if (scale !== this.#stampScale || theme !== this.#stampTheme) {
      this.#stamps.clear();
      this.#stampScale = scale;
      this.#stampTheme = theme;
    }
    const [left, top] = [-view.x * scale, -view.y * scale];
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, size.width * pixelRatio, size.height * pixelRatio);
    this.#drawWires(drawing, theme, scale, left, top);

    for (const part of drawing.parts) {
      // Whole pixels keep the copies sharp.
      const x = Math.round(left + part.at[0] * scale);
      const y = Math.round(top + part.at[1] * scale);
      const [a, b, c, d] = part.turn;
      const [w, h] = part.size;
      const small = Math.max(w, h) * scale <= MAX_STAMP;
      if (part.layers && small && isRightAngle(part.turn)) {
        context.setTransform(1, 0, 0, 1, 0, 0);
        for (const { layer, value } of part.layers) {
          const shift = layer.shift ? (values[value] ?? 0) * layer.shift.scale * scale : 0;
          // In quarters of a pixel, then split into whole pixels and the rest.
          const stepsX = Math.round(shift * a * PHASES);
          const stepsY = Math.round(shift * b * PHASES);
          const [dx, dy] = [Math.floor(stepsX / PHASES), Math.floor(stepsY / PHASES)];
          const phase = [stepsX - dx * PHASES, stepsY - dy * PHASES] as const;
          const stamp = this.#stampOf(layer, part, phase, theme, scale);
          context.drawImage(stamp, x + dx - stamp.width / 2, y + dy - stamp.height / 2);
        }
      } else {
        context.setTransform(a * scale, b * scale, c * scale, d * scale, x, y);
        for (const { layer, value } of part.layers ?? []) {
          const shift = layer.shift ? (values[value] ?? 0) * layer.shift.scale : 0;
          context.translate(shift, 0);
          this.#drawLayer(context, layer, theme);
          context.translate(-shift, 0);
        }
        if (!part.layers) drawUnknown(context, part, theme);
      }
      if (part.id === selection) {
        context.setTransform(a * scale, b * scale, c * scale, d * scale, x, y);
        drawSelection(context, part, theme, view);
      }
    }
  }

  #drawWires({ wires }: Drawing, theme: Theme, scale: number, left: number, top: number): void {
    if (wires.length === 0) return;
    const context = this.#context;
    context.setTransform(scale, 0, 0, scale, left, top);
    context.beginPath();
    for (const [start, end] of wires) {
      context.moveTo(start[0], start[1]);
      context.lineTo(end[0], end[1]);
    }
    context.strokeStyle = theme.ink;
    context.lineWidth = 1.2;
    context.lineCap = "round";
    context.stroke();
  }

  #stampOf(
    layer: Layer,
    { size, turn: [a, b, c, d] }: DrawnPart,
    [phaseX, phaseY]: readonly [number, number],
    theme: Theme,
    scale: number,
  ): Stamp {
    let stamps = this.#stamps.get(layer);
    if (!stamps) {
      stamps = new Map();
      this.#stamps.set(layer, stamps);
    }
    // Right angles, mirrored or not, differ in the signs of these numbers.
    const turn = (a + 1) * 27 + (b + 1) * 9 + (c + 1) * 3 + d + 1;
    const key = (turn * PHASES + phaseX) * PHASES + phaseY;
    const known = stamps.get(key);
    if (known) return known;

    const stamp = document.createElement("canvas");
    // Even numbers put the centre between two pixels. The margin is for the phase.
    const [w, h] = a === 0 ? [size[1], size[0]] : size;
    stamp.width = 2 * Math.ceil((w * scale) / 2) + 2;
    stamp.height = 2 * Math.ceil((h * scale) / 2) + 2;
    const context = stamp.getContext("2d");
    if (!context) throw new Error("This browser cannot draw.");
    const x = stamp.width / 2 + phaseX / PHASES;
    const y = stamp.height / 2 + phaseY / PHASES;
    context.setTransform(a * scale, b * scale, c * scale, d * scale, x, y);
    this.#drawLayer(context, layer, theme);
    stamps.set(key, stamp);
    return stamp;
  }

  #drawLayer(context: CanvasRenderingContext2D, layer: Layer, theme: Theme): void {
    let paths = this.#paths.get(layer);
    if (!paths) {
      paths = layer.shapes.map((shape) => new Path2D(shape.d));
      this.#paths.set(layer, paths);
    }
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const [index, path] of paths.entries()) {
      const { fill, stroke, width = 0 } = layer.shapes[index] ?? {};
      if (fill) {
        context.fillStyle = theme[fill];
        context.fill(path);
      }
      if (stroke) {
        context.strokeStyle = theme[stroke];
        context.lineWidth = width;
        context.stroke(path);
      }
    }
  }
}

function drawUnknown(context: CanvasRenderingContext2D, part: DrawnPart, theme: Theme): void {
  const [w, h] = part.size;
  context.strokeStyle = theme.soft;
  context.lineWidth = 0.8;
  context.setLineDash([3, 2]);
  context.strokeRect(-w / 2, -h / 2, w, h);
  context.setLineDash([]);
  context.fillStyle = theme.soft;
  context.font = "16px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText("?", 0, -2);
  context.font = "4px sans-serif";
  context.fillText(part.type, 0, 12, w - 4);
}

/** Four corner marks. A shape, not only a colour, shows what is selected. */
function drawSelection(
  context: CanvasRenderingContext2D,
  part: DrawnPart,
  theme: Theme,
  view: View,
): void {
  const pixel = 1 / view.scale;
  const [w, h] = [part.size[0] / 2 + 4 * pixel, part.size[1] / 2 + 4 * pixel];
  const arm = Math.min(w, h) / 2.5;
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  context.beginPath();
  for (const [sx, sy] of corners) {
    context.moveTo(sx * (w - arm), sy * h);
    context.lineTo(sx * w, sy * h);
    context.lineTo(sx * w, sy * (h - arm));
  }
  context.strokeStyle = theme.accent;
  context.lineWidth = 2.5 * pixel;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.stroke();
}
