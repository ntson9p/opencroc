import type { RunnerState } from "@lab/engine-client";
import type { Part, Point } from "@lab/model";
import {
  boundsOf,
  type Drawing,
  fit,
  Painter,
  pan,
  partAt,
  prepare,
  type Size,
  standardArt,
  type Theme,
  toBench,
  type View,
  zoom,
} from "@lab/render";
import { leaveField } from "./focus.ts";
import { onThemeChange, readTheme } from "./theme.ts";
import type { Workbench } from "./workbench.ts";

/** Parts snap to this grid, in millimetres. */
export const GRID = 5;
/** Pointer travel, in pixels, that turns a click into a drag. */
const DRAG_START = 4;

/** The button that stands for a part in the list for keyboards and screen readers. */
export const partButtonId = (part: string) => `part-${part}`;

type Gesture =
  | { readonly kind: "part"; readonly part: Part; readonly grab: Point; readonly start: Point }
  | { readonly kind: "pan"; readonly start: Point; moved: boolean };

/** Travel is measured on the screen, because the canvas may move under the pointer. */
const onScreen = (event: MouseEvent): Point => [event.clientX, event.clientY];

function snap([x, y]: Point, free: boolean): Point {
  // Dividing by a whole number keeps files tidy: 0.3, not 0.30000000000000004.
  const round = (value: number) =>
    free ? Math.round(value * 10) / 10 : Math.round(value / GRID) * GRID;
  // Adding 0 turns -0 into 0.
  return [round(x) + 0, round(y) + 0];
}

/** Draws the bench and handles mouse, pen and touch. The keyboard is in `PartList`. */
export class Bench {
  readonly #canvas: HTMLCanvasElement;
  readonly #painter: Painter;
  readonly #workbench: Workbench;
  readonly #stop = new AbortController();
  readonly #observer: ResizeObserver;
  readonly #pointers = new Map<number, Point>();
  #view: View = { x: 0, y: 0, scale: 1 };
  #size: Size = { width: 0, height: 0 };
  #pixelRatio = 1;
  #theme: Theme;
  #drawing: Drawing | undefined;
  /** A part shown at a new place before the user lets go. */
  #preview: Part | undefined;
  #gesture: Gesture | undefined;
  #frame = 0;
  #opened = -1;
  /** Where each drawn quantity is found while the engine still has the old scene. */
  #order:
    | { from: readonly string[]; to: readonly string[]; places: number[] | undefined }
    | undefined;

  constructor(canvas: HTMLCanvasElement, workbench: Workbench) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot draw.");
    this.#canvas = canvas;
    this.#painter = new Painter(context);
    this.#workbench = workbench;
    this.#theme = readTheme(canvas);

    const { signal } = this.#stop;
    // Otherwise the browser would take the focus away from the chosen part.
    canvas.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
    canvas.addEventListener("pointerdown", (event) => this.#down(event), { signal });
    canvas.addEventListener("pointermove", (event) => this.#move(event), { signal });
    canvas.addEventListener("pointerup", (event) => this.#up(event), { signal });
    canvas.addEventListener("pointercancel", (event) => this.#cancel(event), { signal });
    canvas.addEventListener("wheel", (event) => this.#wheel(event), { signal, passive: false });
    onThemeChange(() => this.#recolour(), signal);
    signal.addEventListener(
      "abort",
      workbench.changes.subscribe(() => this.#changed()),
    );
    signal.addEventListener(
      "abort",
      workbench.runs.subscribe(() => this.#schedule()),
    );
    this.#observer = new ResizeObserver(() => this.#resize());
    this.#observer.observe(canvas);
    this.#resize();
  }

  dispose(): void {
    this.#stop.abort();
    this.#observer.disconnect();
    cancelAnimationFrame(this.#frame);
  }

  /** Shows a new part under the pointer. Returns whether it is over the bench. */
  previewNew(type: string, event: PointerEvent): boolean {
    const at = this.#placeFor(event);
    this.#setPreview(at && { id: "+", type, at, props: {} });
    return at !== undefined;
  }

  dropNew(type: string, event: PointerEvent): void {
    const at = this.#placeFor(event);
    this.#setPreview(undefined);
    if (at) this.#add(type, at);
  }

  cancelNew(): void {
    this.#setPreview(undefined);
  }

  /** Adds a part near the middle of the view, beside any parts already there. */
  addNew(type: string): void {
    const { width, height } = this.#size;
    const [x, y] = toBench(this.#view, [width / 2, height / 2]);
    const drawing = this.#drawingNow();
    for (let i = 0; ; i += 1) {
      const at = snap([x + (i % 5) * 50, y + Math.floor(i / 5) * 50], false);
      if (partAt(drawing, at)) continue;
      this.#add(type, at);
      return;
    }
  }

  zoomBy(factor: number): void {
    this.#setView(zoom(this.#view, factor, [this.#size.width / 2, this.#size.height / 2]));
  }

  fitAll(): void {
    this.#setView(fit(boundsOf(this.#drawingNow()), this.#size));
  }

  #add(type: string, at: Point): void {
    const { scene } = this.#workbench.getState();
    this.#workbench.run([{ command: "addPart", scene: scene.id, type, at }]);
  }

  #placeFor(event: PointerEvent): Point | undefined {
    const [x, y] = this.#pointOf(event);
    const { width, height } = this.#size;
    if (x < 0 || y < 0 || x > width || y > height) return undefined;
    return snap(toBench(this.#view, [x, y]), event.altKey);
  }

  #pointOf(event: MouseEvent): Point {
    const box = this.#canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  // ---- Pointer ----

  #down(event: PointerEvent): void {
    if (event.button > 1) return;
    // Leaving a field stores what was typed, before another part is selected.
    leaveField();
    const point = this.#pointOf(event);
    this.#canvas.setPointerCapture(event.pointerId);
    this.#pointers.set(event.pointerId, point);
    if (this.#pointers.size > 1) {
      // A second finger means zooming, not moving a part.
      this.#gesture = undefined;
      this.#setPreview(undefined);
      return;
    }
    const at = toBench(this.#view, point);
    const slack = (event.pointerType === "mouse" ? 3 : 12) / this.#view.scale;
    const id = event.button === 0 ? partAt(this.#drawingNow(), at, slack) : undefined;
    const part = this.#workbench.getState().scene.parts.find((item) => item.id === id);
    if (part) {
      this.#workbench.select(part.id);
      document.getElementById(partButtonId(part.id))?.focus({ preventScroll: true });
      const grab: Point = [part.at[0] - at[0], part.at[1] - at[1]];
      this.#gesture = { kind: "part", part, grab, start: onScreen(event) };
    } else {
      this.#gesture = { kind: "pan", start: onScreen(event), moved: false };
    }
  }

  #move(event: PointerEvent): void {
    const before = this.#pointers.get(event.pointerId);
    if (!before) return;
    const point = this.#pointOf(event);
    this.#pointers.set(event.pointerId, point);
    if (this.#pointers.size === 2) {
      this.#pinch(event.pointerId, before, point);
      return;
    }
    const gesture = this.#gesture;
    if (!gesture) return;
    const [x0, y0] = onScreen(event);
    const [dx, dy] = [x0 - gesture.start[0], y0 - gesture.start[1]];
    const travel = Math.hypot(dx, dy);
    if (gesture.kind === "pan") {
      if (!gesture.moved && travel < DRAG_START) return;
      const step: Point = gesture.moved ? [point[0] - before[0], point[1] - before[1]] : [dx, dy];
      gesture.moved = true;
      this.#setView(pan(this.#view, ...step));
    } else if (this.#preview || travel >= DRAG_START) {
      const [x, y] = toBench(this.#view, point);
      const at = snap([x + gesture.grab[0], y + gesture.grab[1]], event.altKey);
      this.#setPreview({ ...gesture.part, at });
    }
  }

  #pinch(moved: number, before: Point, now: Point): void {
    const [fixed] = [...this.#pointers].filter(([id]) => id !== moved).map(([, at]) => at);
    if (!fixed) return;
    const span = (point: Point) => Math.hypot(point[0] - fixed[0], point[1] - fixed[1]);
    const middle = (point: Point): Point => [(point[0] + fixed[0]) / 2, (point[1] + fixed[1]) / 2];
    const [from, to] = [middle(before), middle(now)];
    const moving = pan(this.#view, to[0] - from[0], to[1] - from[1]);
    this.#setView(zoom(moving, span(now) / Math.max(span(before), 1), to));
  }

  #up(event: PointerEvent): void {
    this.#pointers.delete(event.pointerId);
    const [gesture, preview] = [this.#gesture, this.#preview];
    this.#gesture = undefined;
    this.#setPreview(undefined);
    if (gesture?.kind === "part" && preview) {
      const { scene } = this.#workbench.getState();
      const { id: part, at } = preview;
      this.#workbench.run([{ command: "movePart", scene: scene.id, part, at }]);
    } else if (gesture?.kind === "pan" && !gesture.moved) {
      this.#workbench.select(undefined);
      // Otherwise the keyboard would still act on the part.
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.id.startsWith(partButtonId(""))) active.blur();
    }
  }

  #cancel(event: PointerEvent): void {
    this.#pointers.delete(event.pointerId);
    this.#gesture = undefined;
    this.#setPreview(undefined);
  }

  #wheel(event: WheelEvent): void {
    event.preventDefault();
    // Browsers report pixels, lines or pages.
    const pixels = event.deltaY * ([1, 16, 400][event.deltaMode] ?? 1);
    // Pinching on a touchpad arrives as a wheel with Ctrl and small steps.
    const factor = Math.exp(-pixels * (event.ctrlKey ? 0.01 : 0.0015));
    this.#setView(zoom(this.#view, factor, this.#pointOf(event)));
  }

  // ---- Drawing ----

  #changed(): void {
    this.#drawing = undefined;
    if (this.#opened !== this.#workbench.getState().opened) this.#firstView();
    this.#schedule();
  }

  /** Shows a newly opened lab as a whole, as soon as the size is known. */
  #firstView(): void {
    if (this.#size.width === 0) return;
    this.#opened = this.#workbench.getState().opened;
    this.fitAll();
  }

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    // Sharper than 2 is hard to see and expensive on phones.
    this.#pixelRatio = Math.min(devicePixelRatio, 2);
    this.#size = { width, height };
    this.#canvas.width = Math.round(width * this.#pixelRatio);
    this.#canvas.height = Math.round(height * this.#pixelRatio);
    if (this.#opened < 0) this.#firstView();
    // At once, because resizing clears the canvas.
    this.#draw();
  }

  #setView(view: View): void {
    this.#view = view;
    // The grid is a page background, so moving it costs nothing per frame.
    const step = [10, 50, 100, 500].find((mm) => mm * view.scale >= 14) ?? 1000;
    const { style } = this.#canvas;
    style.backgroundSize = `${step * view.scale}px ${step * view.scale}px`;
    const offset = (origin: number) => (-origin - step / 2) * view.scale;
    style.backgroundPosition = `${offset(view.x)}px ${offset(view.y)}px`;
    this.#schedule();
  }

  #setPreview(part: Part | undefined): void {
    if (part === this.#preview) return;
    this.#preview = part;
    this.#drawing = undefined;
    this.#schedule();
  }

  #drawingNow(): Drawing {
    this.#drawing ??= (() => {
      const { scene } = this.#workbench.getState();
      const preview = this.#preview;
      if (!preview) return prepare(scene, this.#workbench.parts, standardArt);
      const known = scene.parts.some(({ id }) => id === preview.id);
      const parts = known
        ? scene.parts.map((part) => (part.id === preview.id ? preview : part))
        : [...scene.parts, preview];
      return prepare({ ...scene, parts }, this.#workbench.parts, standardArt);
    })();
    return this.#drawing;
  }

  /** The engine answers a moment after an edit. Until then, match values by name. */
  #valuesFor(drawing: Drawing, run: RunnerState): Float64Array {
    const [from, to] = [run.quantities, drawing.quantities];
    if (this.#order?.from !== from || this.#order.to !== to) {
      const same = from.length === to.length && from.every((name, i) => name === to[i]);
      const places = same ? undefined : to.map((name) => from.indexOf(name));
      this.#order = { from, to, places };
    }
    const { places } = this.#order;
    return places ? Float64Array.from(places, (place) => run.values[place] ?? 0) : run.values;
  }

  #schedule(): void {
    if (this.#frame === 0) this.#frame = requestAnimationFrame((now) => this.#onFrame(now));
  }

  #onFrame(now: number): void {
    this.#frame = 0;
    const { runner } = this.#workbench;
    if (runner.state.running) {
      void runner.frame(now);
      this.#schedule();
    }
    this.#draw();
  }

  #draw(): void {
    const { runner } = this.#workbench;
    const drawing = this.#drawingNow();
    this.#painter.paint(drawing, this.#valuesFor(drawing, runner.state), {
      view: this.#view,
      size: this.#size,
      pixelRatio: this.#pixelRatio,
      theme: this.#theme,
      selection: this.#workbench.getState().selection?.id,
    });
  }

  #recolour(): void {
    this.#theme = readTheme(this.#canvas);
    this.#schedule();
  }
}
