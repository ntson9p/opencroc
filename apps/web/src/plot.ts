import { FONT, lowerBound, onThemeChange, type SceneWords, type Translator } from "@lab/bench";
import { type Display, type Level, parseFormula, scaled } from "@lab/model";

import {
  areaBetween,
  bestFit,
  decimalsFor,
  extentOf,
  type Fit,
  gradientAt,
  nearest,
  roomy,
  type Span,
  spanOfTime,
  thinned,
  ticks,
  withZero,
} from "./logic/graph.ts";

import { type GraphData, type Series, SeriesSource } from "./logic/series.ts";

import { Listeners, type Workbench } from "./workbench.ts";

/** The part of the axis across that is visible. It can move along with time. */
interface Window {
  readonly from: number;
  readonly to: number;
  readonly follow: boolean;
}

/** What the graph says in numbers. */
export interface Readout {
  readonly x: number | undefined;
  readonly a: number | undefined;
  readonly b: number | undefined;
  readonly xUnit: string;
  readonly lines: readonly {
    readonly name: string;
    readonly unit: string;
    readonly value: number | undefined;
    readonly gradient: number | undefined;
    readonly area: number | undefined;
  }[];
  readonly fit: Fit | undefined;
}

export interface PlotShowing {
  readonly display: Display;
  readonly translator: Translator;
  readonly words: SceneWords;
  readonly level: Level;
}

interface Strip {
  readonly unit: string;
  readonly lines: readonly { readonly series: Series; readonly index: number }[];
  readonly top: number;
  readonly bottom: number;
  readonly low: number;
  readonly high: number;
}

const FONT_SIZE = 12;
const TOP = 6;
const RIGHT = 26;
const BOTTOM = 38;
const GAP = 14;
/** Strips lower than this cannot be read, so the graph grows and the page scrolls. */
export const STRIP_HEIGHT = 56;
/**
 * A line that grows does not need every picture of the bench. On slow
 * computers, where pictures take longer than `slow`, it waits twice as long.
 */
const PAUSE = { milliseconds: 40, pictures: 3, slow: 20 } as const;
/** Browsers draw several short lines much faster than a long one, in points. */
const PIECE = 100;
/** Travel in CSS pixels that turns a click into a drag. */
const DRAG_START = 5;

const COLOURS = ["ink", "soft", "line", "paper", "accent"] as const;
type Colours = Record<(typeof COLOURS)[number], string> & { readonly series: readonly string[] };

/** Draws one graph and follows the pointer. React only shows its numbers. */
export class Plot {
  /** The cursor, the marks or the visible part have changed. */
  readonly changes = new Listeners();
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D;
  readonly #workbench: Workbench;
  readonly #source: SeriesSource;
  readonly #stop = new AbortController();
  readonly #observer: ResizeObserver;
  #showing: PlotShowing;
  #size = { width: 0, height: 0 };
  #colours: Colours;
  #window: Window | undefined;
  /** Moments, not places, because old points are thinned out in long recordings. */
  #cursor: number | undefined;
  #a: number | undefined;
  #b: number | undefined;
  #active = 0;
  #version = 0;
  #frame = 0;
  #drawnAt = 0;
  #drawn = -1;
  readonly #pointers = new Map<number, { x: number; y: number }>();
  #moved = false;

  constructor(canvas: HTMLCanvasElement, workbench: Workbench, showing: PlotShowing) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot draw.");
    this.#canvas = canvas;
    this.#context = context;
    this.#workbench = workbench;
    this.#source = new SeriesSource(workbench.recording, workbench.parts);
    this.#showing = showing;
    this.#colours = coloursOf(canvas);
    const { signal } = this.#stop;
    onThemeChange(() => {
      this.#colours = coloursOf(canvas);
      this.#changed();
    }, signal);
    signal.addEventListener(
      "abort",
      workbench.runs.subscribe(() => {
        if (workbench.recording.changes !== this.#drawn) this.#schedule();
      }),
    );
    this.#observer = new ResizeObserver(() => this.#resize());
    this.#observer.observe(canvas);
    this.#listen(signal);
    this.#resize();
  }

  dispose(): void {
    this.#stop.abort();
    this.#observer.disconnect();
    cancelAnimationFrame(this.#frame);
  }

  show(showing: PlotShowing): void {
    const { x } = this.#showing.display;
    if (x !== showing.display.x) {
      this.#window = undefined;
      this.#cursor = undefined;
      this.#a = undefined;
      this.#b = undefined;
    }
    this.#showing = showing;
    this.#active = Math.min(this.#active, (showing.display.y?.length ?? 1) - 1);
    this.#schedule();
  }

  readonly getVersion = (): number => this.#version;

  /** The line for which gradient and area are drawn. */
  get active(): number {
    return this.#active;
  }

  set active(index: number) {
    this.#active = index;
    this.#changed();
  }

  get marks(): { readonly a: boolean; readonly b: boolean } {
    return { a: this.#a !== undefined, b: this.#b !== undefined };
  }

  get zoomed(): boolean {
    return this.#window !== undefined;
  }

  // ---- What buttons and keys do ----

  zoomBy(factor: number, anchor?: number): void {
    const data = this.#data();
    const { from, to } = this.#range(data);
    const width = (to - from) / factor;
    const [least, most] = this.#everything(data);
    if (width >= most - least) {
      this.fitAll();
      return;
    }
    // Closer than this, all points would be the same.
    if (width < Math.max(Math.abs(to), Math.abs(from)) * 1e-9) return;
    const at = anchor ?? this.#cursorX(data) ?? (from + to) / 2;
    const start = at - ((at - from) / (to - from)) * width;
    this.#look(data, start, start + width);
  }

  panBy(share: number): void {
    const data = this.#data();
    const { from, to } = this.#range(data);
    if (!this.#window) return;
    const by = (to - from) * share;
    this.#look(data, from + by, to + by);
  }

  fitAll(): void {
    this.#window = undefined;
    this.#changed();
  }

  /** Moves the cursor by a share of the width, or to the next point of a table. */
  moveCursor(steps: number): void {
    const data = this.#data();
    const { moments } = data;
    if (moments.length === 0) return;
    const at = this.#cursor === undefined ? moments.length - 1 : nearest(moments, this.#cursor);
    const step = Math.sign(steps);
    let next = at + step;
    // Two values for the same moment count as one point.
    while (moments[next] !== undefined && moments[next] === moments[at]) next += step;
    const least = next;
    if (!data.dots && data.x.name === "time") {
      const { from, to } = this.#range(data);
      next = nearest(moments, (moments[at] ?? 0) + (steps * (to - from)) / 100);
      if (next === at) next = least;
    } else if (!data.dots) next = at + Math.round((steps * moments.length) / 100 || steps);
    this.#cursor = moments[Math.min(Math.max(next, 0), moments.length - 1)];
    this.#reveal(data);
    this.#changed();
  }

  /** Puts a mark where the cursor is, or takes it away. */
  mark(which: "a" | "b"): void {
    const data = this.#data();
    const here = this.#cursor ?? data.moments.at(-1);
    if (which === "a") this.#a = this.#a === undefined ? here : undefined;
    else this.#b = this.#b === undefined ? here : undefined;
    this.#changed();
  }

  /** The numbers that belong to the picture. */
  readout(): Readout {
    const data = this.#data();
    const { moments, x, lines } = data;
    const place = (moment: number | undefined) =>
      moment === undefined || moments.length === 0 ? undefined : nearest(moments, moment);
    const [at, a, b] = [place(this.#cursor), place(this.#a), place(this.#b)];
    const { from, to } = this.#range(data);
    const value = (values: readonly number[], index: number | undefined) =>
      index === undefined ? undefined : finite(values[index]);
    return {
      x: value(x.values, at),
      a: value(x.values, a),
      b: value(x.values, b),
      xUnit: x.unit,
      lines: lines.map(({ name, unit, values }) => ({
        name,
        unit,
        value: value(values, at),
        gradient:
          at === undefined
            ? undefined
            : gradientAt(x.values, values, at, to - from, data.dots ? [] : moments),
        // Zero degrees are nothing special, so an area down to them would mean nothing.
        area:
          a === undefined || b === undefined || unit === "°C"
            ? undefined
            : areaBetween(x.values, values, a, b),
      })),
      fit: this.#fit(data),
    };
  }

  // ---- Inside ----

  #data(): GraphData {
    const { scene, lab } = this.#workbench.getState();
    return this.#source.read(scene, lab.seed, this.#showing.display);
  }

  #changed(): void {
    this.#version += 1;
    this.#drawnAt = 0;
    this.#schedule();
    this.changes.notify();
  }

  #everything({ x }: GraphData): [number, number] {
    const extent = extentOf(x.values);
    if (x.name === "time") return spanOfTime(extent);
    if (!extent) return [0, 0];
    return roomy(this.#showing.display.fit ? withZero(extent) : extent);
  }

  /** The visible part of the axis across. */
  #range(data: GraphData): { from: number; to: number } {
    const [from, to] = this.#everything(data);
    if (!this.#window) return { from, to };
    if (!this.#window.follow) return this.#window;
    return { from: to - (this.#window.to - this.#window.from), to };
  }

  #look(data: GraphData, from: number, to: number): void {
    const [least, most] = this.#everything(data);
    const width = to - from;
    const start = Math.min(Math.max(from, least), most - width);
    // At the newest moment, the view moves along with time.
    const follow = data.x.name === "time" && start + width >= most - width * 1e-6;
    this.#window = { from: start, to: start + width, follow };
    this.#changed();
  }

  #cursorX({ moments, x }: GraphData): number | undefined {
    return this.#cursor === undefined ? undefined : x.values[nearest(moments, this.#cursor)];
  }

  #reveal(data: GraphData): void {
    const at = this.#cursorX(data);
    const { from, to } = this.#range(data);
    if (!this.#window || at === undefined || (at >= from && at <= to)) return;
    this.#look(data, at - (to - from) / 2, at + (to - from) / 2);
  }

  /** Places of the visible points. In graphs of x against y, all points may be visible. */
  #visible({ x }: GraphData, { from, to }: { from: number; to: number }): Span {
    if (x.name !== "time") return { from: 0, to: x.values.length };
    const { values } = x;
    return {
      from: Math.max(lowerBound(values, from) - 1, 0),
      to: Math.min(lowerBound(values, to) + 2, values.length),
    };
  }

  #fit(data: GraphData): Fit | undefined {
    const kind = this.#showing.display.fit;
    const [first] = data.lines;
    if (!kind || !first) return undefined;
    const { from, to } = this.#range(data);
    const xs = data.x.values.map((x) => (x >= from && x <= to ? x : Number.NaN));
    return bestFit(xs, first.values, kind);
  }

  /** The gap and the scale for each unit. */
  #strips(data: GraphData, range: { from: number; to: number }): Strip[] {
    const { height } = this.#size;
    const units = [...new Set(data.lines.map(({ unit }) => unit))];
    const each = (height - TOP - BOTTOM - GAP * (units.length - 1)) / Math.max(units.length, 1);
    const span = this.#visible(data, range);
    const fit = this.#fit(data);
    return units.map((unit, place) => {
      const lines = data.lines.flatMap((series, index) =>
        series.unit === unit ? [{ series, index }] : [],
      );
      const extents = lines.flatMap(({ series }) => {
        const xs = data.x.values;
        if (!this.#window || data.x.name === "time") return [extentOf(series.values, span)];
        const inside = series.values.filter((_, i) => within(xs[i], range));
        return [extentOf(inside)];
      });
      // The best fit is a line of its own, which may go farther than the points.
      if (fit && lines.some(({ index }) => index === 0)) {
        extents.push(extentOf([range.from, range.to].map((x) => fit.m * x + fit.c)));
      }
      const known = extents.filter((extent) => extent !== undefined);
      const [low, high] =
        known.length === 0
          ? [0, 1]
          : roomy([
              Math.min(...known.map(([one]) => one)),
              Math.max(...known.map(([, one]) => one)),
            ]);
      const top = TOP + place * (each + GAP);
      return { unit, lines, top, bottom: top + each, low, high };
    });
  }

  #resize(): void {
    const { width, height } = this.#canvas.getBoundingClientRect();
    this.#size = { width, height };
    const ratio = window.devicePixelRatio || 1;
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    this.#context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#drawnAt = 0;
    this.#draw();
  }

  #schedule(): void {
    if (this.#frame !== 0) return;
    let pictures = 0;
    let begin = 0;
    const wait = (now: number) => {
      if (pictures === 0) begin = now;
      const isSlow = now - begin > PAUSE.slow * pictures;
      pictures += 1;
      const few = pictures < (isSlow ? 2 : 1) * PAUSE.pictures;
      if ((few || now - this.#drawnAt < PAUSE.milliseconds) && this.#drawnAt > 0)
        this.#frame = requestAnimationFrame(wait);
      else {
        this.#frame = 0;
        this.#drawnAt = now;
        this.#draw();
      }
    };
    this.#frame = requestAnimationFrame(wait);
  }

  // ---- Drawing ----

  /** Where the drawing area begins. It depends on the widest number beside the axis. */
  #left = 60;

  #draw(): void {
    const { width, height } = this.#size;
    if (width < 80 || height < 60) return;
    const context = this.#context;
    const colours = this.#colours;
    const data = this.#data();
    this.#drawn = this.#workbench.recording.changes;
    const range = this.#range(data);
    const strips = this.#strips(data, range);
    context.clearRect(0, 0, width, height);
    context.font = `${FONT_SIZE}px ${FONT}`;
    context.lineJoin = "round";
    context.lineCap = "round";

    const axes = strips.map((strip) => {
      const marks = this.#axis(strip.low, strip.high, strip.unit, (strip.bottom - strip.top) / 28);
      // The highest number also tells the unit.
      const { unit } = scaled(Math.max(Math.abs(strip.low), Math.abs(strip.high)), strip.unit);
      return marks.map(({ value, text }, at) => ({
        value,
        text: at === marks.length - 1 && unit !== "" ? `${text} ${unit}` : text,
      }));
    });
    const widest = Math.max(...axes.flat().map(({ text }) => context.measureText(text).width), 24);
    this.#left = Math.ceil(widest) + 14;
    const right = width - RIGHT;
    const x = (value: number) =>
      this.#left + ((value - range.from) / (range.to - range.from)) * (right - this.#left);

    // Lines across and their numbers.
    context.textBaseline = "middle";
    for (const [place, strip] of strips.entries()) {
      const y = heightIn(strip);
      context.textAlign = "right";
      for (const { value, text } of axes[place] ?? []) {
        this.#line(
          [this.#left, y(value)],
          [right, y(value)],
          value === 0 ? colours.soft : colours.line,
        );
        context.fillStyle = colours.soft;
        context.fillText(text, this.#left - 6, y(value));
      }
      this.#line([this.#left, strip.top], [this.#left, strip.bottom], colours.soft);
    }

    // The axis across.
    const floor = height - BOTTOM;
    const { translator, words } = this.#showing;
    context.textAlign = "center";
    const across = this.#axis(range.from, range.to, data.x.unit, (right - this.#left) / 80);
    for (const { value, text } of across) {
      this.#line([x(value), TOP], [x(value), floor], colours.line);
      context.fillStyle = colours.soft;
      context.fillText(text, x(value), floor + 11);
    }
    const largest = Math.max(Math.abs(range.from), Math.abs(range.to));
    const name = data.x.name === "" ? translator.text("table.row") : words.quantity(data.x.name);
    const unit = scaled(largest, data.x.unit).unit;
    context.fillStyle = colours.ink;
    context.fillText(unit ? `${name} (${unit})` : name, (this.#left + right) / 2, floor + 27);

    const span = this.#visible(data, range);
    for (const strip of strips) {
      context.save();
      context.beginPath();
      context.rect(this.#left, strip.top - 1, right - this.#left, strip.bottom - strip.top + 2);
      context.clip();
      this.#area(data, strip, x);
      for (const { series, index } of strip.lines) {
        this.#curve(data, series, index, strip, span, x);
      }
      // On top, because a good theory lies exactly on the measured line.
      if (strip === strips[0]) this.#theory(data, strip, range, x);
      this.#cursorIn(data, strip, range, x);
      context.restore();
      this.#names(data, strip, span, right, x);
    }
  }

  /** Numbers beside an axis, in a unit that suits all of them. */
  #axis(low: number, high: number, unit: string, most: number): { value: number; text: string }[] {
    const { translator } = this.#showing;
    const largest = Math.max(Math.abs(low), Math.abs(high));
    const factor = largest === 0 ? 1 : scaled(largest, unit).value / largest;
    const marks = ticks(low * factor, high * factor, Math.max(most, 1.5));
    const decimals = decimalsFor(marks);
    return marks.map((mark) => ({ value: mark / factor, text: translator.fixed(mark, decimals) }));
  }

  #line([x0, y0]: [number, number], [x1, y1]: [number, number], colour: string, width = 1): void {
    const context = this.#context;
    context.strokeStyle = colour;
    context.lineWidth = width;
    context.beginPath();
    // Half pixels keep thin lines sharp.
    const sharp = (value: number) => (width === 1 ? Math.round(value) + 0.5 : value);
    context.moveTo(sharp(x0), sharp(y0));
    context.lineTo(sharp(x1), sharp(y1));
    context.stroke();
  }

  #curve(
    data: GraphData,
    series: Series,
    index: number,
    strip: Strip,
    span: Span,
    x: (value: number) => number,
  ): void {
    const context = this.#context;
    const y = heightIn(strip);
    const colour = this.#colours.series[index] ?? this.#colours.ink;
    const xs = data.x.values;
    const px = (i: number) => x(xs[i] ?? Number.NaN);
    const py = (i: number) => y(series.values[i] ?? Number.NaN);
    if (data.dots) {
      for (let i = span.from; i < span.to; i += 1) {
        if (!Number.isFinite(px(i)) || !Number.isFinite(py(i))) continue;
        context.beginPath();
        context.arc(px(i), py(i), 4, 0, 2 * Math.PI);
        context.fillStyle = colour;
        context.fill();
        context.lineWidth = 2;
        context.strokeStyle = this.#colours.paper;
        context.stroke();
      }
      return;
    }
    context.strokeStyle = colour;
    context.lineWidth = index === this.#active && data.lines.length > 1 ? 2.75 : 2;
    context.beginPath();
    let pen = false;
    let last: [number, number] = [Number.NaN, Number.NaN];
    /** The end of a level piece, which is drawn once the line leaves that level. */
    let level: number | undefined;
    let points = 0;
    const lineTo = (a: number, b: number) => {
      context.lineTo(a, b);
      points += 1;
      if (points % PIECE !== 0) return;
      context.stroke();
      context.beginPath();
      context.moveTo(a, b);
    };
    const settle = () => {
      if (level !== undefined) lineTo(level, last[1]);
      level = undefined;
    };
    const visit = (i: number, always: boolean) => {
      const [a, b] = [px(i), py(i)];
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        settle();
        pen = false;
        return;
      }
      // Steps that nobody can see are left out.
      if (pen && !always && Math.abs(a - last[0]) + Math.abs(b - last[1]) < 0.5) return;
      if (pen && Math.abs(b - last[1]) < 0.01) {
        level = a;
        last = [a, last[1]];
        return;
      }
      settle();
      if (pen) lineTo(a, b);
      else context.moveTo(a, b);
      last = [a, b];
      pen = true;
    };
    if (data.x.name === "time") {
      for (const i of thinned(xs.length, span, px, series.values)) visit(i, i === span.to - 1);
    } else for (let i = span.from; i < span.to; i += 1) visit(i, i === span.to - 1);
    settle();
    context.stroke();
  }

  /** The number of each line at its end, so that nobody has to rely on colours. */
  #names(
    data: GraphData,
    strip: Strip,
    span: Span,
    right: number,
    x: (value: number) => number,
  ): void {
    if (data.lines.length < 2) return;
    const context = this.#context;
    const y = heightIn(strip);
    const ends = strip.lines.flatMap(({ series, index }) => {
      for (let i = span.to - 1; i >= span.from; i -= 1) {
        const [a, b] = [x(data.x.values[i] ?? Number.NaN), y(series.values[i] ?? Number.NaN)];
        if (Number.isFinite(b) && a <= right + 1 && a >= this.#left) return [{ index, y: b }];
      }
      return [];
    });
    ends.sort((a, b) => a.y - b.y);
    // Close ones move apart, first down and then up again if there is no room.
    let next = strip.top + 6;
    const places = ends.map((end) => {
      const at = Math.max(end.y, next);
      next = at + 13;
      return { ...end, at };
    });
    let most = strip.bottom - 4;
    for (const place of places.reverse()) {
      place.at = Math.min(place.at, most);
      most = place.at - 13;
    }
    context.textAlign = "center";
    context.textBaseline = "middle";
    for (const { index, at } of places) {
      context.fillStyle = this.#colours.series[index] ?? this.#colours.ink;
      context.fillRect(right + 3, at - 5, 3, 10);
      context.fillStyle = this.#colours.ink;
      context.fillText(String(index + 1), right + 14, at);
    }
  }

  /** Curves from formulas, dashed because nobody has measured them. The best fit is a thin line. */
  #theory(
    data: GraphData,
    strip: Strip,
    range: { from: number; to: number },
    x: (value: number) => number,
  ): void {
    const context = this.#context;
    const y = heightIn(strip);
    const fit = this.#fit(data);
    if (fit) {
      const at = (value: number): [number, number] => [x(value), y(fit.m * value + fit.c)];
      this.#line(at(range.from), at(range.to), this.#colours.ink, 1.25);
    }
    // Students may be asked for a prediction. Before anything has run, nothing gives it away.
    if (data.x.name === "time" && !((data.x.values.at(-1) ?? 0) > 0)) return;
    for (const text of this.#showing.display.theory ?? []) {
      const formula = parseFormula(text, ["x", "t"]);
      if (!formula) continue;
      context.setLineDash([7, 5]);
      context.lineWidth = 1.75;
      context.strokeStyle = this.#colours.ink;
      context.beginPath();
      let pen = false;
      const [left, right] = [x(range.from), x(range.to)];
      for (let pixel = left; pixel <= right; pixel += 1) {
        const value = range.from + ((pixel - left) / (right - left)) * (range.to - range.from);
        const height = y(formula({ x: value, t: value }));
        // Far outside, for example near a pole, the line is interrupted.
        if (!Number.isFinite(height) || Math.abs(height) > 1e5) pen = false;
        else if (pen) context.lineTo(pixel, height);
        else {
          context.moveTo(pixel, height);
          pen = true;
        }
      }
      context.stroke();
      context.setLineDash([]);
    }
  }

  #area(data: GraphData, strip: Strip, x: (value: number) => number): void {
    const active = strip.lines.find(({ index }) => index === this.#active);
    if (!active || this.#a === undefined || this.#b === undefined) return;
    const context = this.#context;
    const y = heightIn(strip);
    const { moments } = data;
    if (moments.length === 0) return;
    const [a, b] = [nearest(moments, this.#a), nearest(moments, this.#b)].sort((p, q) => p - q) as [
      number,
      number,
    ];
    const xs = data.x.values;
    context.beginPath();
    context.moveTo(x(xs[a] ?? 0), y(0));
    const step = Math.max(1, Math.floor((b - a) / 4000));
    for (let i = a; i < b; i += step) {
      context.lineTo(x(xs[i] ?? 0), y(active.series.values[i] ?? 0));
    }
    context.lineTo(x(xs[b] ?? 0), y(active.series.values[b] ?? 0));
    context.lineTo(x(xs[b] ?? 0), y(0));
    context.closePath();
    context.globalAlpha = 0.18;
    context.fillStyle = this.#colours.series[active.index] ?? this.#colours.ink;
    context.fill();
    context.globalAlpha = 1;
  }

  /** The cursor, the marks, and how steep the chosen line is there. */
  #cursorIn(
    data: GraphData,
    strip: Strip,
    range: { from: number; to: number },
    x: (value: number) => number,
  ): void {
    const context = this.#context;
    const { moments } = data;
    if (moments.length === 0) return;
    const xs = data.x.values;
    const y = heightIn(strip);
    for (const [letter, moment] of [
      ["A", this.#a],
      ["B", this.#b],
    ] as const) {
      if (moment === undefined) continue;
      const at = x(xs[nearest(moments, moment)] ?? Number.NaN);
      this.#line([at, strip.top], [at, strip.bottom], this.#colours.accent);
      context.fillStyle = this.#colours.accent;
      context.textAlign = "left";
      context.textBaseline = "top";
      context.fillText(letter, at + 4, strip.top + 2);
      context.textBaseline = "middle";
    }
    if (this.#cursor === undefined) return;
    const place = nearest(moments, this.#cursor);
    const here = xs[place] ?? Number.NaN;
    const at = x(here);
    this.#line([at, strip.top], [at, strip.bottom], this.#colours.soft);
    for (const { series, index } of strip.lines) {
      const value = series.values[place] ?? Number.NaN;
      if (!Number.isFinite(value)) continue;
      if (index === this.#active && !data.dots) {
        const gradient = gradientAt(xs, series.values, place, range.to - range.from);
        if (gradient !== undefined) {
          const perPixel = (range.to - range.from) / (x(range.to) - x(range.from));
          const rise = y(value + gradient * perPixel) - y(value);
          const half = 45 / Math.hypot(1, rise);
          this.#line(
            [at - half, y(value) - half * rise],
            [at + half, y(value) + half * rise],
            this.#colours.ink,
            1.5,
          );
        }
      }
      context.beginPath();
      context.arc(at, y(value), 4.5, 0, 2 * Math.PI);
      context.fillStyle = this.#colours.series[index] ?? this.#colours.ink;
      context.fill();
      context.lineWidth = 2;
      context.strokeStyle = this.#colours.paper;
      context.stroke();
    }
  }

  // ---- The pointer ----

  #listen(signal: AbortSignal): void {
    const canvas = this.#canvas;
    const on = <Name extends "pointerdown" | "pointermove" | "pointerup" | "pointercancel">(
      name: Name,
      listener: (event: PointerEvent) => void,
    ) => canvas.addEventListener(name, listener, { signal });
    on("pointerdown", (event) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      this.#pointers.set(event.pointerId, { x: event.offsetX, y: event.offsetY });
      this.#moved = this.#pointers.size > 1;
    });
    on("pointermove", (event) => {
      const old = this.#pointers.get(event.pointerId);
      if (!old) {
        if (event.pointerType === "mouse") this.#point(event.offsetX, event.offsetY);
        return;
      }
      const travel = Math.abs(event.offsetX - old.x);
      if (!this.#moved && travel < DRAG_START) return;
      this.#moved = true;
      const other = [...this.#pointers].find(([id]) => id !== event.pointerId)?.[1];
      const drawn = this.#size.width - RIGHT - this.#left;
      if (other) {
        const [before, now] = [Math.abs(old.x - other.x), Math.abs(event.offsetX - other.x)];
        if (before > 10 && now > 10) this.zoomBy(now / before, this.#valueAt(other.x));
      } else this.panBy((old.x - event.offsetX) / drawn);
      this.#pointers.set(event.pointerId, { x: event.offsetX, y: event.offsetY });
    });
    const up = (event: PointerEvent) => {
      if (!this.#pointers.delete(event.pointerId)) return;
      if (!this.#moved && event.type === "pointerup") this.#point(event.offsetX, event.offsetY);
    };
    on("pointerup", up);
    on("pointercancel", up);
    canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
          this.panBy(event.deltaX / (this.#size.width - this.#left));
          return;
        }
        const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 30 : 1;
        this.zoomBy(Math.exp(-event.deltaY * lines * 0.002), this.#valueAt(event.offsetX));
      },
      { signal, passive: false },
    );
    canvas.addEventListener("dblclick", () => this.fitAll(), { signal });
  }

  #valueAt(pixel: number): number {
    const { from, to } = this.#range(this.#data());
    const right = this.#size.width - RIGHT;
    const share = (pixel - this.#left) / (right - this.#left);
    return from + Math.min(Math.max(share, 0), 1) * (to - from);
  }

  /** Moves the cursor to the point nearest to the pointer. */
  #point(px: number, py: number): void {
    const data = this.#data();
    const { moments, x } = data;
    if (moments.length === 0) return;
    if (x.name === "time") {
      this.#cursor = moments[nearest(x.values, this.#valueAt(px))];
    } else {
      const range = this.#range(data);
      const right = this.#size.width - RIGHT;
      const scale = (right - this.#left) / (range.to - range.from);
      let best = Number.POSITIVE_INFINITY;
      for (const strip of this.#strips(data, range)) {
        const y = heightIn(strip);
        for (const { series } of strip.lines) {
          for (let i = 0; i < x.values.length; i += 1) {
            const dx = this.#left + ((x.values[i] ?? Number.NaN) - range.from) * scale - px;
            const distance = dx * dx + (y(series.values[i] ?? Number.NaN) - py) ** 2;
            if (distance < best) [best, this.#cursor] = [distance, moments[i]];
          }
        }
      }
    }
    this.#changed();
  }
}

const finite = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) ? value : undefined;

const within = (value: number | undefined, { from, to }: { from: number; to: number }): boolean =>
  value !== undefined && value >= from && value <= to;

/** From a value to its height on the canvas. */
const heightIn =
  ({ top, bottom, low, high }: Strip) =>
  (value: number): number =>
    bottom - ((value - low) / (high - low)) * (bottom - top);

function coloursOf(element: Element): Colours {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    ...(Object.fromEntries(COLOURS.map((name) => [name, read(name)])) as Omit<Colours, "series">),
    series: Array.from({ length: 8 }, (_, index) => read(`series-${index + 1}`)),
  };
}
