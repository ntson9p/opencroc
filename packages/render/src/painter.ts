import { JUNCTION, type Point } from "@lab/model";
import { COLOUR_NAMES, type ColourName } from "./art.ts";
import { currentIn, DOT_GAP, type Motion } from "./motion.ts";
import { drawNote } from "./note-painter.ts";
import { apply, BENCH, type Frame, type Pen, type Picture, type Row, within } from "./pen.ts";
import { segmentsOf } from "./route.ts";
import {
  boxOf,
  type Drawing,
  type DrawnEffect,
  type DrawnLabel,
  type DrawnPart,
  isBehind,
  LABEL_SIZE,
  type Reading,
  type Words,
} from "./scene.ts";
import type { Box } from "./view.ts";

/** Colours for this screen, such as `{ ink: "#1f2a2e", … }`. */
export type Theme = Readonly<Record<ColourName, string>>;

/** What was measured, in the order of the drawing's quantities. */
export interface Moment {
  /** Averages over the last frame, for everything that moves or shines. */
  readonly values: Float64Array;
  /** Averages over a longer time, for numbers that people read. */
  readonly readings: Float64Array;
  /** Simulated seconds over which the readings are averages. */
  readonly span: number;
  /** Simulated seconds. */
  readonly time: number;
}

/**
 * In less than one period at 50 Hz, an average says nothing about alternating
 * current. Then people want to see how the value rises and falls.
 */
const LEAST_SPAN = 0.0199;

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
  /** The part on which the keyboard acts. */
  readonly focus: string | undefined;
  /** Connection points without wires are only marked while somebody can use them. */
  readonly editable: boolean;
  /** Millimetres per CSS pixel, for marks that keep their size on the screen. */
  readonly pixel: number;
  readonly image: (name: string) => Picture | undefined;
  readonly trace: (part: string, quantities: readonly string[]) => Trace;
  readonly marks: Marks;
}

/** What only helps while building. It is never part of an exported picture. */
export interface Marks {
  /** The ways of selected wires. */
  readonly chosen?: readonly (readonly Point[])[];
  /** The connection point or place on a wire that a click would use. */
  readonly target?: Point | undefined;
  /** The handle that changes the size of the selected part. */
  readonly grip?: Point | undefined;
  /** Everything inside is going to be selected. */
  readonly frame?: Box | undefined;
}

/** What an oscilloscope shows. */
export interface Trace {
  /** For each channel x and y in turn, from 0 (left or bottom) to 1. */
  readonly lines: readonly (readonly number[])[];
  /** Up to two lines of text about the scales. */
  readonly captions: readonly string[];
}

const WIRE = 1.2;

/** What is painted: everything, or only what stays the same or changes as time goes on. */
export type Which = "all" | "still" | "moving";

/** Draws the whole scene with one pen. */
export function paint(pen: Pen, drawing: Drawing, moment: Moment, look: Look): void {
  paintBelow(pen, drawing, moment, look, "all");
  paintAbove(pen, drawing, moment, look, "all");
}

/** Frames, images and wires. */
export function paintBelow(
  pen: Pen,
  drawing: Drawing,
  moment: Moment,
  look: Look,
  which: Which,
): void {
  const { theme, pixel, marks, voltages } = look;
  if (which !== "moving") {
    for (const part of drawing.parts) if (isBehind(part)) drawPart(pen, part, moment, look);
    if (marks.chosen) {
      pen.lines(marks.chosen, { stroke: theme.accent, width: WIRE + 5 * pixel, opacity: 0.55 });
    }
    // All together is much faster than wire by wire.
    if (!voltages) {
      const lines = drawing.wires.map(({ points }) => points);
      pen.lines(lines, { stroke: theme.ink, width: WIRE });
    }
  }
  if (which !== "still") {
    if (voltages) drawColours(pen, drawing, moment, look);
    if (look.current !== "none") {
      if (look.still) drawArrows(pen, drawing, moment.values, look);
      else drawDots(pen, drawing, look);
    }
    if (voltages) drawVoltages(pen, drawing, moment, look);
  }
}

/** Parts, joints and all marks. Without `split`, everything is painted. */
export function paintAbove(
  pen: Pen,
  drawing: Drawing,
  moment: Moment,
  look: Look,
  which: Which,
  split: Split = { still: new Map(), labels: new Set(), marks: new Set() },
): void {
  if (which !== "moving") drawJoints(pen, drawing, look);
  for (const part of drawing.parts) {
    if (isBehind(part)) continue;
    const still = split.still.get(part) ?? 0;
    if (which === "all") drawPart(pen, part, moment, look);
    else if (which === "still" && still > 0) drawPart(pen, part, moment, look, 0, still);
    else if (which === "moving" && still < Number.POSITIVE_INFINITY) {
      drawPart(pen, part, moment, look, still);
    }
  }
  for (const part of drawing.parts) {
    for (const label of part.labels) {
      const changes = label.reading !== undefined || split.labels.has(label);
      if (isNow(which, changes)) drawLabel(pen, label, moment, look);
    }
    const marks = isNow(which, split.marks.has(part));
    if (marks && look.editable) drawPorts(pen, part, look);
    if (which !== "still" && part.broken >= 0 && (moment.values[part.broken] ?? 0) > 0.5) {
      drawBroken(pen, part, look);
    }
    if (marks && look.selection.has(part.id)) drawSelection(pen, part, look);
    if (marks && look.focus === part.id) drawFocus(pen, part, look);
  }
  if (which !== "still") drawMarks(pen, look);
}

/** What does not change as time goes on, so that it needs to be painted only once. */
export interface Split {
  /** How many layers of a part, counted from the lowest one. */
  readonly still: ReadonlyMap<DrawnPart, number>;
  /** Labels on top of something that moves. */
  readonly labels: ReadonlySet<DrawnLabel>;
  /** Parts whose marks lie on top of something else that moves. */
  readonly marks: ReadonlySet<DrawnPart>;
}

/** Whether something that changes as time goes on, or not, is painted now. */
const isNow = (which: Which, changes: boolean): boolean =>
  which === "all" || (which === "moving") === changes;

export function splitOf(drawing: Drawing): Split {
  const still = new Map<DrawnPart, number>();
  const labels = new Set<DrawnLabel>();
  const marks = new Set<DrawnPart>();
  const moving = new Map<DrawnPart, Box>();
  const covers = (box: Box, but?: DrawnPart) => {
    for (const [part, other] of moving) if (part !== but && overlap(box, other)) return true;
    return false;
  };
  for (const part of drawing.parts) {
    if (isBehind(part) || part.type === JUNCTION) continue;
    const box = boxOf(part);
    // What lies on top of something that moves must be painted after it.
    const layers = covers(box) ? 0 : stillLayers(part);
    still.set(part, layers);
    if (layers < Number.POSITIVE_INFINITY) moving.set(part, box);
  }
  for (const part of drawing.parts) {
    for (const label of part.labels) {
      const [x, y] = label.at;
      const left = label.align === "middle" ? x - label.width / 2 : x;
      const half = LABEL_SIZE * 0.7;
      const box = { left, right: left + label.width, top: y - half, bottom: y + half };
      if (covers(box)) labels.add(label);
    }
    if (covers(boxOf(part), part)) marks.add(part);
  }
  return { still, labels, marks };
}

const overlap = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function stillLayers({ note, art, layers, readings }: DrawnPart): number {
  const all = Number.POSITIVE_INFINITY;
  if (note) return ["stopwatch", "number", "bar"].includes(note.kind) ? 0 : all;
  if (!art) return all;
  const first = layers.findIndex(
    ({ layer, effects }) =>
      effects.some(({ effect, source }) => source.index >= 0 || effect.kind === "spin") ||
      layer.texts.some(({ value }) => value !== undefined && readings.has(value)),
  );
  if (first >= 0) return first;
  return art.screen ? layers.length : all;
}

function drawMarks(pen: Pen, { theme, pixel, marks }: Look): void {
  if (marks.target) pen.discs(marks.target, 3, { stroke: theme.accent, width: 1.2 });
  if (marks.grip) {
    pen.discs(marks.grip, 5 * pixel, { fill: theme.paper, stroke: theme.accent, width: 2 * pixel });
  }
  if (marks.frame) {
    const { left, top, right, bottom } = marks.frame;
    pen.path(BENCH, `M${left} ${top}H${right}V${bottom}H${left}Z`, {
      stroke: theme.accent,
      width: 1.5 * pixel,
      dash: [4 * pixel, 4 * pixel],
    });
  }
}

const frameOf = ({ at, turn: [a, b, c, d] }: DrawnPart): Frame => [a, b, c, d, at[0], at[1]];

/** Draws the layers of a part from `from` to before `to`. */
function drawPart(
  pen: Pen,
  part: DrawnPart,
  moment: Moment,
  look: Look,
  from = 0,
  to = Number.POSITIVE_INFINITY,
): void {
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
  for (const { layer, effects } of part.layers.slice(from, to)) {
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
  if (to === Number.POSITIVE_INFINITY) drawScreen(pen, part, look);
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
export function readingText(reading: Reading, moment: Moment, words: Words): string {
  const { unit, part, name } = reading;
  const { value, alternating } = readingAt(reading, moment);
  return `${alternating ? "~ " : ""}${words.reading(value, unit, part, name)}`;
}

export function readingAt(
  { index, rms }: Pick<Reading, "index" | "rms">,
  { readings, span }: Pick<Moment, "readings" | "span">,
): { readonly value: number; readonly alternating: boolean } {
  const value = readings[index] ?? 0;
  const effective = rms < 0 || span < LEAST_SPAN ? 0 : (readings[rms] ?? 0);
  return Math.abs(value) < effective / 2
    ? { value: effective, alternating: true }
    : { value, alternating: false };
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
    pen.lines([[inside(line, 0.02), inside(line, 0.98)]], ink);
    pen.lines([[inside(0.02, line), inside(0.98, line)]], ink);
  }
  const { lines, captions } = trace(part.id, screen.quantities);
  for (const [row, text] of captions.entries()) {
    pen.text(text, apply(frame, [left - 4, top + height + 3.6 + row * 4.4]), {
      size: 3.4,
      colour: theme.ink,
      room: 28,
    });
  }
  for (const [index, list] of lines.entries()) {
    const points: Point[] = [];
    for (let i = 0; i + 1 < list.length; i += 2)
      points.push(inside(list[i] ?? 0, list[i + 1] ?? 0));
    // The second line has gaps, so nobody needs to know the colours.
    const ink = { stroke: index === 0 ? theme.glow : theme.glass, width: 0.9 };
    if (points.length > 1) pen.lines([points], index === 0 ? ink : { ...ink, dash: [3, 1.8] });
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

/** Wires in the colour of their voltage. */
function drawColours(pen: Pen, { nets }: Drawing, { values }: Moment, look: Look): void {
  const { theme, motion } = look;
  // Everything of one colour together is much faster than wire by wire.
  const byColour = new Map<string, (readonly Point[])[]>();
  for (const { index, lines } of nets) {
    const share = motion.highest > 0 ? (values[index] ?? 0) / motion.highest : 0;
    const full = share < 0 ? theme.blue : theme.orange;
    const stroke = mix(theme.soft, full, Math.min(Math.abs(share), 1));
    const same = byColour.get(stroke);
    if (same) same.push(...lines);
    else byColour.set(stroke, [...lines]);
  }
  for (const [stroke, lines] of byColour) pen.lines(lines, { stroke, width: 2 * WIRE });
}

/** Where wires are joined, and where one ends without a part. */
function drawJoints(pen: Pen, drawing: Drawing, { theme }: Look): void {
  const places: number[] = [];
  for (const { at, wires } of drawing.joints) {
    if (wires >= 3) places.push(at[0], at[1]);
    else if (wires < 2)
      pen.discs(at, 1.4, { fill: theme.paper, stroke: theme["warn-ink"], width: 0.8 });
  }
  pen.discs(places, 1.7, { fill: theme.ink });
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
  const rows: Row[] = [];
  for (const wire of wires) {
    const phase = motion.phase(wire);
    const start = (current === "electrons" ? 1 - phase : phase) * DOT_GAP;
    // One walk along the wire for all of its dots.
    let before = 0;
    let next = start;
    for (const [a, b] of segmentsOf(wire.points)) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const count = Math.ceil((before + length - next) / DOT_GAP);
      if (count > 0) {
        const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
        const first: Point = [a[0] + dx * (next - before), a[1] + dy * (next - before)];
        rows.push({ first, step: [dx * DOT_GAP, dy * DOT_GAP], count });
        next += count * DOT_GAP;
      }
      before += length;
    }
  }
  const fill = current === "electrons" ? theme.blue : theme.yellow;
  pen.rows(rows, 1.5, { fill, stroke: theme.ink, width: 0.5 });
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
function drawVoltages(pen: Pen, { nets }: Drawing, { readings }: Moment, look: Look): void {
  const { theme, words } = look;
  const size = LABEL_SIZE * 0.9;
  // From far away nobody can read them, and empty boxes would only hide the wires.
  if (size < 5 * look.pixel) return;
  const labels = nets.flatMap(({ index, middle }) => {
    if (index < 0 || !middle) return [];
    const text = words.reading(readings[index] ?? 0, "V", "", "potential");
    return [{ text, middle, half: words.width(text, size, false) / 2 + 1 }];
  });
  // The boxes first and together, which is faster.
  const boxes = labels.map(({ middle: [x, y], half }): Point[] => [
    [x - half, y - 3],
    [x + half, y - 3],
    [x + half, y + 3],
    [x - half, y + 3],
    [x - half, y - 3],
  ]);
  pen.lines(boxes, { fill: theme.paper, stroke: theme.soft, width: 0.4 });
  for (const { text, middle } of labels) {
    pen.text(text, middle, { size, colour: theme.ink, align: "middle" });
  }
}

// ---- Marks ----

function drawLabel(
  pen: Pen,
  { text, reading, at, align }: DrawnLabel,
  moment: Moment,
  { theme, words }: Look,
): void {
  const shown = reading ? readingText(reading, moment, words) : text;
  const letters = { size: LABEL_SIZE, colour: theme.ink, align, bold: reading !== undefined };
  pen.text(shown, at, letters);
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

/** Where the keyboard is, like the frame around a button. */
function drawFocus(pen: Pen, part: DrawnPart, { theme, pixel }: Look): void {
  const [w, h] = [part.size[0] + 14 * pixel, part.size[1] + 14 * pixel];
  pen.path(frameOf(part), `M${-w / 2} ${-h / 2}h${w}v${h}h${-w}Z`, {
    stroke: theme.accent,
    width: 1.5 * pixel,
    dash: [4 * pixel, 5 * pixel],
  });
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
