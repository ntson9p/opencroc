import { JUNCTION, type Point } from "@lab/model";
import { COLOUR_NAMES, type ColourName } from "./art.ts";
import { currentIn, DOT_GAP, type Motion } from "./motion.ts";
import { drawNote } from "./note-painter.ts";
import { apply, BENCH, type Frame, type Pen, type Picture, within } from "./pen.ts";
import { segmentsOf } from "./route.ts";
import {
  type Drawing,
  type DrawnEffect,
  type DrawnPart,
  type DrawnWire,
  isBehind,
  LABEL_SIZE,
  type Reading,
  type Words,
} from "./scene.ts";

/** Colours for this screen, such as `{ ink: "#1f2a2e", … }`. */
export type Theme = Readonly<Record<ColourName, string>>;

/** What was measured, in the order of the drawing's quantities. */
export interface Moment {
  /** Averages over the last frame, for everything that moves or shines. */
  readonly values: Float64Array;
  /** Averages over a longer time, for numbers that people read. */
  readonly readings: Float64Array;
  /** Simulated seconds. */
  readonly time: number;
}

export interface Look {
  readonly theme: Theme;
  readonly words: Words;
  readonly motion: Motion;
  /** How currents are shown. */
  readonly current: "none" | "conventional" | "electrons";
  /** Arrows instead of moving dots. */
  readonly still: boolean;
  /** Whether wires are coloured by voltage. */
  readonly voltages: boolean;
  readonly selection: ReadonlySet<string>;
  /** Connection points without wires are only marked while somebody can use them. */
  readonly editable: boolean;
  /** Millimetres per CSS pixel, for marks that keep their size on the screen. */
  readonly pixel: number;
  readonly image: (name: string) => Picture | undefined;
  /** Recorded values between 0 (bottom or left) and 1, as x and y in turn. */
  readonly trace: (quantity: string) => readonly number[];
}

const WIRE = 1.2;

/** Draws the whole scene with one pen. */
export function paint(pen: Pen, drawing: Drawing, moment: Moment, look: Look): void {
  for (const part of drawing.parts) if (isBehind(part)) drawPart(pen, part, moment, look);
  drawWires(pen, drawing, moment, look);
  for (const part of drawing.parts) if (!isBehind(part)) drawPart(pen, part, moment, look);
  for (const part of drawing.parts) {
    drawLabels(pen, part, moment, look);
    if (look.editable) drawPorts(pen, part, look);
    if (part.broken >= 0 && (moment.values[part.broken] ?? 0) > 0.5) drawBroken(pen, part, look);
    if (look.selection.has(part.id)) drawSelection(pen, part, look);
  }
}

const frameOf = ({ at, turn: [a, b, c, d] }: DrawnPart): Frame => [a, b, c, d, at[0], at[1]];

function drawPart(pen: Pen, part: DrawnPart, moment: Moment, look: Look): void {
  const { theme } = look;
  if (part.type === JUNCTION) return;
  if (part.note) {
    drawNote(pen, part, part.note, moment, look);
    return;
  }
  if (!part.art) {
    drawUnknown(pen, part, look);
    return;
  }
  const colours = (name: string): string => {
    const own = Object.hasOwn(part.colours, name) ? part.colours[name] : name;
    return COLOUR_NAMES.includes(own as ColourName) ? theme[own as ColourName] : (own ?? theme.ink);
  };
  const variant = Object.values(part.colours).join();
  const base = frameOf(part);
  for (const { layer, effects } of part.layers) {
    let opacity = 1;
    let visible = true;
    /** Movement without turning can use prepared copies. */
    let shift: Point | undefined = [0, 0];
    let inner: Frame = BENCH;
    for (const { effect, source } of effects) {
      const value = valueIn(source, moment.values);
      switch (effect.kind) {
        case "if":
          visible &&= value > 0.5 !== effect.not;
          break;
        case "glow":
          opacity *= Math.min(Math.max((value - effect.zero) * effect.scale, 0), 1);
          break;
        case "shift": {
          const by = value * effect.scale;
          inner = within(inner, [1, 0, 0, 1, effect.down ? 0 : by, effect.down ? by : 0]);
          break;
        }
        default: {
          const degrees =
            effect.kind === "turn"
              ? Math.min(Math.max(value * effect.scale, -effect.max), effect.max)
              : (look.motion.angle(part.id) * 180) / Math.PI;
          inner = within(inner, turned(degrees, effect.pivot));
          shift = undefined;
        }
      }
    }
    if (!visible || opacity < 0.004) continue;
    const frame = within(base, inner);
    if (shift) shift = [frame[4] - base[4], frame[5] - base[5]];
    if (layer.shapes.length > 0) {
      pen.layer(layer, part.size, shift ? base : frame, shift ?? [0, 0], colours, variant, opacity);
    }
    for (const { at, size, colour, text, value } of layer.texts) {
      const reading = value === undefined ? undefined : part.readings.get(value);
      const shown = reading ? readingText(reading, moment, look.words) : text;
      const letters = { size, colour: colours(colour), align: "middle", opacity } as const;
      pen.text(shown, apply(frame, at), reading ? { ...letters, room: 23 } : letters);
    }
  }
  drawScreen(pen, part, look);
}

const valueIn = ({ index, fixed }: DrawnEffect["source"], values: Float64Array): number =>
  index < 0 ? fixed : (values[index] ?? 0);

function turned(degrees: number, [x, y]: readonly [number, number]): Frame {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y];
}

/**
 * Meters show the average. If the direction changes all the time, that is about
 * 0, and the effective value is shown instead, marked with "~".
 */
export function readingText(reading: Reading, { readings }: Moment, words: Words): string {
  const { unit, part, name, index, rms } = reading;
  const value = readings[index] ?? 0;
  const effective = rms < 0 ? 0 : (readings[rms] ?? 0);
  return Math.abs(value) < effective / 2
    ? `~ ${words.reading(effective, unit, part, name)}`
    : words.reading(value, unit, part, name);
}

/** The screen of an oscilloscope. */
function drawScreen(pen: Pen, part: DrawnPart, { theme, trace }: Look): void {
  const screen = part.art?.screen;
  if (!screen) return;
  const [[left, top], [width, height]] = [screen.at, screen.size];
  const frame = frameOf(part);
  const inside = (x: number, y: number) => apply(frame, [left + width * x, top + height * (1 - y)]);
  for (const line of [0.25, 0.5, 0.75]) {
    const ink = { stroke: theme.soft, width: 0.3 };
    pen.line([inside(line, 0.02), inside(line, 0.98)], ink);
    pen.line([inside(0.02, line), inside(0.98, line)], ink);
  }
  for (const [index, name] of screen.quantities.entries()) {
    const list = trace(`${part.id}.${name}`);
    const points: Point[] = [];
    for (let i = 0; i + 1 < list.length; i += 2)
      points.push(inside(list[i] ?? 0, list[i + 1] ?? 0));
    // The second line has gaps, so nobody needs to know the colours.
    const ink = { stroke: index === 0 ? theme.glow : theme.glass, width: 0.9 };
    if (points.length > 1) pen.line(points, index === 0 ? ink : { ...ink, dash: [3, 1.8] });
  }
}

// ---- Wires ----

/** Mixes two colours such as "#1f2a2e". Others cannot be mixed, as in high contrast. */
export function mix(from: string, to: string, share: number): string {
  const parse = (colour: string) =>
    /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i
      .exec(colour)
      ?.slice(1)
      .map((two) => Number.parseInt(two, 16));
  const [a, b] = [parse(from), parse(to)];
  if (!a || !b) return from;
  const parts = a.map((value, index) => Math.round(value + ((b[index] ?? 0) - value) * share));
  return `#${parts.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function drawWires(pen: Pen, drawing: Drawing, moment: Moment, look: Look): void {
  const { theme, motion, voltages } = look;
  const { values } = moment;
  const colours = drawing.potentials.map((index) => {
    const share = motion.highest > 0 ? (values[index] ?? 0) / motion.highest : 0;
    return mix(theme.soft, share < 0 ? theme.blue : theme.orange, Math.min(Math.abs(share), 1));
  });
  for (const { points, net } of drawing.wires) {
    if (voltages) pen.line(points, { stroke: colours[net] ?? theme.ink, width: 2 * WIRE });
    else pen.line(points, { stroke: theme.ink, width: WIRE });
  }
  if (look.current !== "none") {
    if (look.still) drawArrows(pen, drawing, values, look);
    else drawDots(pen, drawing, look);
  }
  const places: number[] = [];
  for (const { at, wires } of drawing.joints) {
    if (wires >= 3) places.push(at[0], at[1]);
    else if (wires < 2)
      pen.discs(at, 1.4, { fill: theme.paper, stroke: theme["warn-ink"], width: 0.8 });
  }
  pen.discs(places, 1.7, { fill: theme.ink });
  if (voltages) drawVoltages(pen, drawing, moment, look);
}

/** The point at a distance along the wire, and the direction there. */
function along(points: readonly Point[], distance: number): { at: Point; direction: Point } {
  let left = distance;
  let last: { at: Point; direction: Point } = { at: points[0] ?? [0, 0], direction: [1, 0] };
  for (const [a, b] of segmentsOf(points)) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0) continue;
    const direction: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    if (left <= length) {
      return { at: [a[0] + direction[0] * left, a[1] + direction[1] * left], direction };
    }
    left -= length;
    last = { at: b, direction };
  }
  return last;
}

export const lengthOf = (points: readonly Point[]): number =>
  segmentsOf(points).reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);

function drawDots(pen: Pen, { wires }: Drawing, { theme, motion, current }: Look): void {
  if (motion.charge === 0) return;
  const places: number[] = [];
  for (const wire of wires) {
    const phase = motion.phase(wire);
    const start = (current === "electrons" ? 1 - phase : phase) * DOT_GAP;
    // One walk along the wire for all of its dots.
    let before = 0;
    let next = start;
    for (const [a, b] of segmentsOf(wire.points)) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (; next < before + length; next += DOT_GAP) {
        const share = (next - before) / length;
        places.push(a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share);
      }
      before += length;
    }
  }
  const fill = current === "electrons" ? theme.blue : theme.yellow;
  pen.discs(places, 1.5, { fill, stroke: theme.ink, width: 0.5 });
}

/** For people who asked for less motion: one arrow per wire, larger for more current. */
function drawArrows(pen: Pen, { wires }: Drawing, values: Float64Array, look: Look): void {
  const { theme, motion, current } = look;
  for (const wire of wires) {
    const flow = currentIn(wire, values) * (current === "electrons" ? -1 : 1);
    const share = motion.largest > 0 ? Math.abs(flow) / motion.largest : 0;
    if (share < 1e-3) continue;
    const { at, direction } = along(wire.points, lengthOf(wire.points) / 2);
    const [x, y] = [direction[0] * Math.sign(flow), direction[1] * Math.sign(flow)];
    const size = 2 + 3 * Math.sqrt(share);
    pen.path(
      [x, y, -y, x, at[0], at[1]],
      `M${size} 0L${-size} ${-size}L${-size / 2} 0L${-size} ${size}Z`,
      { fill: theme.yellow, stroke: theme.ink, width: 0.6 },
    );
  }
}

/** Every piece of wiring tells its voltage, so nobody has to know the colours. */
function drawVoltages(pen: Pen, drawing: Drawing, { readings }: Moment, look: Look): void {
  const { theme, words } = look;
  for (const [net, index] of drawing.potentials.entries()) {
    if (index < 0) continue;
    let best: { at: Point; length: number } | undefined;
    for (const [a, b] of drawing.wires
      .filter((wire: DrawnWire) => wire.net === net)
      .flatMap(({ points }) => segmentsOf(points))) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length <= (best?.length ?? 0)) continue;
      best = { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], length };
    }
    if (!best) continue;
    const text = words.reading(readings[index] ?? 0, "V", "", "potential");
    const width = words.width(text, LABEL_SIZE * 0.9, false) + 2;
    const [x, y] = best.at;
    pen.path(BENCH, `M${x - width / 2} ${y - 3}h${width}v6h${-width}Z`, {
      fill: theme.paper,
      stroke: theme.soft,
      width: 0.4,
    });
    pen.text(text, best.at, { size: LABEL_SIZE * 0.9, colour: theme.ink, align: "middle" });
  }
}

// ---- Marks ----

function drawLabels(pen: Pen, part: DrawnPart, moment: Moment, { theme, words }: Look): void {
  for (const { text, reading, at, align } of part.labels) {
    const shown = reading ? readingText(reading, moment, words) : text;
    pen.text(shown, at, {
      size: LABEL_SIZE,
      colour: theme.ink,
      align,
      bold: reading !== undefined,
    });
  }
}

function drawPorts(pen: Pen, part: DrawnPart, { theme }: Look): void {
  const free = part.ports.filter(({ wires }) => wires === 0).flatMap(({ at }) => at);
  pen.discs(free, 1.4, { fill: theme.paper, stroke: theme.ink, width: 0.6 });
}

/** A crack across the part. */
function drawBroken(pen: Pen, part: DrawnPart, { theme }: Look): void {
  const h = Math.min(part.size[1] / 2, 12);
  const crack = `M3 ${-h}L-2.5 ${-h / 4}L2.5 ${h / 4}L-3 ${h}`;
  const frame = frameOf(part);
  pen.path(frame, crack, { stroke: theme.paper, width: 3.4 });
  pen.path(frame, crack, { stroke: theme["warn-ink"], width: 1.6 });
}

function drawUnknown(pen: Pen, part: DrawnPart, { theme }: Look): void {
  const [w, h] = part.size;
  pen.path(frameOf(part), `M${-w / 2} ${-h / 2}h${w}v${h}h${-w}Z`, {
    stroke: theme.soft,
    width: 0.8,
    dash: [3, 2],
  });
  const [x, y] = part.at;
  pen.text("?", [x, y - 2], { size: 16, colour: theme.soft, align: "middle" });
  pen.text(part.type, [x, y + 12], { size: 4, colour: theme.soft, align: "middle", room: w - 4 });
}

/** Four corner marks. A shape, not only a colour, shows what is selected. */
function drawSelection(pen: Pen, part: DrawnPart, { theme, pixel }: Look): void {
  const [w, h] = [part.size[0] / 2 + 4 * pixel, part.size[1] / 2 + 4 * pixel];
  const arm = Math.min(w, h) / 2.5;
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;
  const outline = corners
    .map(
      ([sx, sy]) => `M${sx * (w - arm)} ${sy * h}L${sx * w} ${sy * h}L${sx * w} ${sy * (h - arm)}`,
    )
    .join("");
  pen.path(frameOf(part), outline, { stroke: theme.accent, width: 2.5 * pixel });
  if (part.locked) {
    // A small padlock at the upper right corner.
    const frame: Frame = [pixel, 0, 0, pixel, part.at[0] + w + 10 * pixel, part.at[1] - h];
    pen.path(frame, "M-5 -1H5V7H-5ZM-3 -1V-4A3 3 0 0 1 3 -4V-1", {
      stroke: theme.accent,
      width: 1.8,
    });
  }
}
