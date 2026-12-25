import {
  applyCommands,
  type Command,
  type Lab,
  type Point,
  type Scene,
  settingOf,
} from "@lab/model";
import {
  type Box,
  boundsOf,
  boxOf,
  type Drawing,
  fit,
  type Look,
  type Marks,
  type Moment,
  Motion,
  type Picture,
  prepare,
  Router,
  type Size,
  Stage,
  type Style,
  type Theme,
  type Trace,
  toBench,
  toCanvas,
  type View,
  zoom,
} from "@lab/render";
import type { Translator } from "./i18n.ts";
import { freePlace } from "./logic/building.ts";
import { autoScope } from "./logic/scope.ts";
import { isSameWire, type Wire } from "./logic/wiring.ts";
import type { Pictures } from "./pictures.ts";
import { Pointers } from "./pointers.ts";
import type { Symbols } from "./preferences.ts";
import { onThemeChange, readTheme } from "./theme.ts";
import { FONT, SceneWords } from "./words.ts";
import { Listeners, type Workbench } from "./workbench.ts";

/** The button that stands for a part in the list for keyboards and screen readers. */
export const partButtonId = (part: string) => `part-${part}`;
/** That list, which takes the focus when its part has gone. */
export const PART_LIST = "bench-parts";

/** What the user has chosen for all labs. */
export interface Showing {
  readonly translator: Translator;
  readonly symbols: Symbols;
}

/** What lies under the mouse. */
export type Hover =
  | { readonly kind: "part"; readonly part: string; readonly at: Point }
  | { readonly kind: "wire"; readonly wire: Wire; readonly at: Point };

const LESS_MOTION = "(prefers-reduced-motion: reduce)";

/** Draws the bench. Mouse, pen and touch are in `Pointers`, the keyboard in `PartList`. */
export class Bench {
  readonly canvas: HTMLCanvasElement;
  readonly workbench: Workbench;
  /** The view or the drawing has changed, so messages next to parts must follow. */
  readonly moves = new Listeners();
  readonly hovers = new Listeners();
  readonly motion = new Motion();
  /** A value that is edited where it is written. */
  readonly editing = new Listeners();
  readonly #stage: Stage;
  readonly #pictures: Pictures;
  readonly #pointers: Pointers;
  readonly #stop = new AbortController();
  readonly #observer: ResizeObserver;
  readonly #router = new Router();
  #showing: Showing;
  #theme: Theme;
  #still = matchMedia(LESS_MOTION).matches;
  #view: View = { x: 0, y: 0, scale: 1 };
  /** The view that shows everything, for as long as the user has not chosen another. */
  #fitted: View | undefined;
  #size: Size = { width: 0, height: 0 };
  #pixelRatio = 1;
  /** The scene as it is, and as it would be if the user let go now. */
  #base: { readonly scene: Scene; readonly drawing: Drawing } | undefined;
  #preview: { readonly scene: Scene; readonly drawing: Drawing } | undefined;
  #previewed: readonly Command[] | undefined;
  #marks: Marks = {};
  #hover: Hover | undefined;
  #edited: { readonly part: string; readonly prop: string } | undefined;
  #words: SceneWords | undefined;
  #frame = 0;
  /** Whether nothing but time has changed since the last picture. */
  #calm = false;
  /** Which lab and scene the view belongs to, and views of other scenes of this lab. */
  #shown = "";
  #views = new Map<string, View>();
  /** Where each drawn quantity is found in the answers of the engine. */
  #places: { from: readonly string[]; to: readonly string[]; places: number[] } | undefined;
  #shownReadings:
    | (Pick<Moment, "readings" | "alternating"> & {
        readonly source: Float64Array;
        readonly drawing: Drawing;
        readonly errors: string;
      })
    | undefined;
  /** To notice what has changed since the last answer. */
  #answer: Float64Array | undefined;
  #time = 0;
  #speed = 1;
  #engineScene: Scene | undefined;

  constructor(
    canvas: HTMLCanvasElement,
    workbench: Workbench,
    pictures: Pictures,
    showing: Showing,
  ) {
    this.canvas = canvas;
    this.workbench = workbench;
    this.#stage = new Stage(canvas, FONT);
    this.#pictures = pictures;
    this.#showing = showing;
    this.#theme = readTheme(canvas);
    const { signal } = this.#stop;
    this.#pointers = new Pointers(this, signal);
    onThemeChange(() => this.#recolour(), signal);
    matchMedia(LESS_MOTION).addEventListener(
      "change",
      ({ matches }) => {
        this.#still = matches;
        this.schedule();
      },
      { signal },
    );
    const follow = (listeners: Listeners, listener: () => void) =>
      signal.addEventListener("abort", listeners.subscribe(listener));
    follow(workbench.changes, () => this.#changed());
    follow(workbench.runs, () => this.#ran());
    follow(workbench.numbers, () => this.#goOn());
    follow(pictures.changes, () => this.schedule());
    this.#observer = new ResizeObserver(() => this.#resize());
    this.#observer.observe(canvas);
    this.#resize();
  }

  dispose(): void {
    this.#stop.abort();
    this.#observer.disconnect();
    cancelAnimationFrame(this.#frame);
  }

  /** Another language or another kind of symbols. */
  show(showing: Showing): void {
    if (
      showing.translator === this.#showing.translator &&
      showing.symbols === this.#showing.symbols
    )
      return;
    this.#showing = showing;
    this.#forget();
    this.schedule();
  }

  get size(): Size {
    return this.#size;
  }

  get view(): View {
    return this.#view;
  }

  set view(view: View) {
    this.#view = view;
    // The grid is a page background, so moving it costs nothing per frame.
    const step = [10, 50, 100, 500].find((mm) => mm * view.scale >= 14) ?? 1000;
    const { style, dataset } = this.canvas;
    dataset.grid = String(step);
    style.backgroundSize = `${step * view.scale}px ${step * view.scale}px`;
    const offset = (origin: number) => (-origin - step / 2) * view.scale;
    style.backgroundPosition = `${offset(view.x)}px ${offset(view.y)}px`;
    this.schedule();
    this.moves.notify();
  }

  /** The scene without anything that only follows the pointer. */
  get drawing(): Drawing {
    const { scene } = this.workbench.getState();
    if (this.#base?.scene !== scene) this.#base = { scene, drawing: this.#prepare(scene) };
    return this.#base.drawing;
  }

  /** What is on the screen. */
  get shown(): Drawing {
    return this.#preview?.drawing ?? this.drawing;
  }

  get style(): Style {
    const { scene, lab } = this.workbench.getState();
    return settingOf(scene, "view", lab.level) === "picture" ? "picture" : this.#showing.symbols;
  }

  get words(): SceneWords {
    return this.#words ?? this.#makeWords(this.workbench.getState().scene);
  }

  readonly getHover = (): Hover | undefined => this.#hover;
  setHover(hover: Hover | undefined): void {
    if (hover === this.#hover) return;
    this.#hover = hover;
    this.hovers.notify();
  }

  readonly getEdited = () => this.#edited;
  /** Opens a field on top of a value on the bench, or closes it. */
  edit(part?: string, prop?: string): void {
    if (part === undefined && !this.#edited) return;
    this.#edited = part === undefined || prop === undefined ? undefined : { part, prop };
    this.editing.notify();
    this.schedule();
  }

  /** Shows what these commands would do, without doing it. */
  preview(commands: readonly Command[] | undefined): void {
    if (commands === this.#previewed) return;
    this.#previewed = commands;
    this.#makePreview();
    this.schedule();
    this.moves.notify();
  }

  mark(marks: Marks): void {
    this.#marks = marks;
    this.schedule();
  }

  /** Puts the box of a part, in CSS pixels, into words that HTML understands. */
  screenBoxOf(id: string): Box | undefined {
    const part = this.shown.parts.find((one) => one.id === id);
    if (!part) return undefined;
    const { left, top, right, bottom } = boxOf(part);
    const [x0, y0] = toCanvas(this.#view, [left, top]);
    const [x1, y1] = toCanvas(this.#view, [right, bottom]);
    return { left: x0, top: y0, right: x1, bottom: y1 };
  }

  /** Current and voltage of a wire, as lines of text. */
  readWire(wire: Wire): string[] {
    const { drawing, words } = this;
    const { translator } = this.#showing;
    const drawn = drawing.wires.find(({ from, to }) => isSameWire(wire, [from, to]));
    if (!drawn) return [];
    const moment = this.#read(drawing);
    const line = (key: "wire.current" | "wire.voltage", index: number, unit: string) => {
      const value = moment.readings[index] ?? 0;
      const shown = key === "wire.current" ? Math.abs(value * (drawn.flow?.factor ?? 0)) : value;
      const mark = moment.alternating[index] ? "~ " : "";
      return `${translator.text(key)}: ${mark}${words.reading(shown, unit, "", "")}`;
    };
    const potential = drawing.nets.find(({ net }) => net === drawn.net)?.index ?? -1;
    return [
      line("wire.current", drawn.flow?.index ?? -1, "A"),
      ...(potential < 0 ? [] : [line("wire.voltage", potential, "V")]),
    ];
  }

  /** The charge for which one moving dot stands, in coulombs. 0 if there are no dots. */
  get dotCharge(): number {
    const { current, still } = this.look();
    return current === "none" || still ? 0 : this.motion.charge;
  }

  get middle(): Point {
    const { width, height } = this.#room;
    return toBench(this.#view, [width / 2, height / 2]);
  }

  /**
   * The bench without what lies above it: the zoom buttons at the right, or at the bottom
   * on phones, and below everything what can be done with a chosen part.
   */
  get #room(): Size {
    const { width, height } = this.#size;
    const zoom = this.canvas.parentElement?.querySelector<HTMLElement>(".zoom");
    if (!zoom || height === 0) return { width, height };
    const button = zoom.querySelector("button")?.offsetHeight ?? 0;
    if (zoom.offsetWidth > zoom.offsetHeight) return { width, height: zoom.offsetTop };
    const bar = this.workbench.editable ? 1.75 * button : 0;
    return { width: zoom.offsetLeft, height: height - bar };
  }

  // ---- What the rest of the app can ask for ----

  /** Adds a part near the middle of the view, beside any parts already there. */
  addNew(type: string): boolean {
    const definition = this.workbench.parts.find(type);
    if (!definition) return false;
    const { scene } = this.workbench.getState();
    const at = freePlace(this.drawing, this.middle, definition.size);
    const added = this.workbench.run([{ command: "addPart", scene: scene.id, type, at }]);
    if (added) this.#reveal(at, definition.size);
    return added;
  }

  /** Drags a new part from the library over the bench. */
  previewNew(type: string, event: PointerEvent): boolean {
    return this.#pointers.previewNew(type, event);
  }

  dropNew(type: string, event: PointerEvent): boolean {
    return this.#pointers.dropNew(type, event);
  }

  zoomBy(factor: number): void {
    const { width, height } = this.#room;
    this.view = zoom(this.#view, factor, [width / 2, height / 2]);
  }

  fitAll(): void {
    this.view = fit(boundsOf(this.drawing), this.#room);
    this.#fitted = this.#view;
  }

  /** The place where the mouse is, if nothing lies there. */
  get emptyPlace(): Point | undefined {
    return this.#pointers.emptyPlace;
  }

  /** Gives up whatever the pointer has begun. Returns whether there was anything. */
  cancel(): boolean {
    return this.#pointers.cancel();
  }

  /** Moves the view, if necessary, so that a part can be seen. */
  revealPart(id: string): void {
    const part = this.drawing.parts.find((one) => one.id === id);
    if (part) this.#reveal(part.at, part.size);
  }

  #reveal([x, y]: Point, [width, height]: Point): void {
    const { width: w, height: h } = this.#room;
    const [left, top] = toCanvas(this.#view, [x - width / 2, y - height / 2]);
    const [right, bottom] = toCanvas(this.#view, [x + width / 2, y + height / 2]);
    if (w === 0 || (left >= 0 && top >= 0 && right <= w && bottom <= h)) return;
    const { scale } = this.#view;
    this.view = { x: x - w / 2 / scale, y: y - h / 2 / scale, scale };
  }

  // ---- Following the workbench ----

  #makeWords(scene: Scene): SceneWords {
    const { workbench } = this;
    const { lab } = workbench.getState();
    this.#words = new SceneWords(
      this.#showing.translator,
      workbench.parts,
      lab.level,
      scene,
      workbench,
    );
    return this.#words;
  }

  #prepare(scene: Scene, dragging = false): Drawing {
    const words = this.#makeWords(scene);
    const { parts } = this.workbench;
    return prepare(scene, parts, { style: this.style, words, router: this.#router, dragging });
  }

  #forget(): void {
    this.#base = undefined;
    this.#words = undefined;
    this.#shownReadings = undefined;
    this.#makePreview();
  }

  #makePreview(): void {
    this.#preview = undefined;
    if (!this.#previewed || this.#previewed.length === 0) return;
    const { lab, scene } = this.workbench.getState();
    try {
      const next: Lab = applyCommands(lab, this.#previewed, this.workbench.parts).lab;
      const shown = next.scenes.find(({ id }) => id === scene.id);
      if (shown) this.#preview = { scene: shown, drawing: this.#prepare(shown, true) };
    } catch {
      // Something that is not allowed. The user learns why after letting go.
    }
  }

  #level = "";
  #changed(): void {
    const { scene, opened, lab } = this.workbench.getState();
    if (this.#level !== lab.level) {
      this.#level = lab.level;
      this.#forget();
    } else if (this.#base?.scene !== scene) {
      this.#shownReadings = undefined;
      this.#makePreview();
    }
    const shown = `${opened} ${scene.id}`;
    if (shown !== this.#shown) this.#showScene(shown);
    if (this.#edited && !scene.parts.some(({ id }) => id === this.#edited?.part)) this.edit();
    this.#pointers.follow();
    this.schedule();
    this.moves.notify();
  }

  /** Shows a scene as a whole for the first time, and later as the user has left it. */
  #showScene(shown: string): void {
    if (this.#size.width === 0) return;
    if (this.#shown) this.#views.set(this.#shown, this.#view);
    if (this.#shown.split(" ")[0] !== shown.split(" ")[0]) this.#views.clear();
    this.#shown = shown;
    this.motion.reset();
    this.edit();
    this.setHover(undefined);
    const known = this.#views.get(shown);
    if (known) this.view = known;
    else this.fitAll();
  }

  /** Everything that moves has moved a little. */
  #ran(): void {
    const { state } = this.workbench.runner;
    const { scene } = this.workbench.getState();
    const time = state.time / 1e9;
    if (time < this.#time || state.error) this.motion.reset();
    if (state.speed !== this.#speed) this.motion.rescale(state.speed);
    if (scene !== this.#engineScene) {
      if (scene.id === this.#engineScene?.id) this.motion.edited();
      this.#engineScene = scene;
    }
    if (state.averages !== this.#answer) {
      const passed = Math.max(time - this.#time, 0);
      this.motion.step(this.drawing, this.#values(this.drawing), passed, passed / state.speed);
      this.#answer = state.averages;
    }
    this.#time = time;
    this.#speed = state.speed;
    this.#goOn();
  }

  /** Averages of the last frame in the order of the drawing. */
  #values(drawing: Drawing): Float64Array {
    const { averages } = this.workbench.runner.state;
    return this.#inOrder(drawing, this.workbench.runner.state.averaged, averages);
  }

  /** The engine answers a moment after an edit. Until then, values are matched by name. */
  #inOrder(drawing: Drawing, from: readonly string[], values: ArrayLike<number>): Float64Array {
    const to = drawing.quantities;
    if (this.#places?.from !== from || this.#places.to !== to) {
      const known = new Map(from.map((name, index) => [name, index]));
      this.#places = { from, to, places: to.map((name) => known.get(name) ?? -1) };
    }
    const { places } = this.#places;
    const result = new Float64Array(places.length);
    for (let i = 0; i < places.length; i += 1) result[i] = values[places[i] ?? -1] ?? 0;
    return result;
  }

  /** What instruments show, with the errors that the author of the lab asked for. */
  #read(drawing: Drawing): Pick<Moment, "readings" | "alternating"> {
    const { readings } = this.workbench;
    const { scene, lab } = this.workbench.getState();
    const errors = `${scene.settings.systematicError} ${scene.settings.randomError} ${lab.seed}`;
    const old = this.#shownReadings;
    if (old?.source === readings.values && old.drawing === drawing && errors === old.errors) {
      return old;
    }
    const values = this.#inOrder(drawing, readings.names, readings.all(scene, lab.seed));
    const alternating = this.#inOrder(drawing, readings.names, readings.alternating);
    this.#shownReadings = {
      source: readings.values,
      drawing,
      errors,
      readings: values,
      alternating,
    };
    return this.#shownReadings;
  }

  // ---- Drawing ----

  #resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    // Sharper than 2 is hard to see and expensive on phones.
    this.#pixelRatio = Math.min(devicePixelRatio, 2);
    const before = this.#size;
    this.#size = { width, height };
    this.canvas.width = Math.round(width * this.#pixelRatio);
    this.canvas.height = Math.round(height * this.#pixelRatio);
    if (before.width === 0) this.#changed();
    // Everything stays in sight, also when a graph opens below.
    else if (this.#view === this.#fitted) this.fitAll();
    // Otherwise, what was in the middle stays there.
    else if (width !== before.width || height !== before.height) {
      const { x, y, scale } = this.#view;
      this.view = {
        x: x + (before.width - width) / 2 / scale,
        y: y + (before.height - height) / 2 / scale,
        scale,
      };
    }
    // At once, because resizing clears the canvas.
    this.#calm = false;
    this.#draw();
    this.moves.notify();
  }

  /** Something has changed that is on the screen. */
  schedule(): void {
    this.#calm = false;
    this.#goOn();
  }

  /** Nothing has changed except for time and what depends on it. */
  #goOn(): void {
    if (this.#frame === 0) this.#frame = requestAnimationFrame((now) => this.#onFrame(now));
  }

  #onFrame(now: number): void {
    this.#frame = 0;
    const { runner } = this.workbench;
    if (runner.state.running) {
      void runner.frame(now);
      this.#goOn();
    }
    this.#draw();
  }

  /** What is drawn at this moment, for the screen or for a file. */
  moment(drawing: Drawing): Moment {
    const { readings, alternating } = this.#read(drawing);
    const { time } = this.workbench.readings;
    return { values: this.#values(drawing), readings, alternating, time };
  }

  /** Everything except what helps while building. */
  look(): Omit<Look, "theme"> {
    const { scene } = this.workbench.getState();
    const current = settingOf(scene, "current");
    return {
      words: this.words,
      motion: this.motion,
      current: current === "conventional" || current === "electrons" ? current : "none",
      still: this.#still,
      voltages: settingOf(scene, "wireColours") === "voltage",
      selection: new Set(),
      focus: undefined,
      editable: false,
      pixel: 1 / this.#view.scale,
      image: (name): Picture | undefined => this.#pictures.find(name),
      trace: (part, quantities) => this.#trace(part, quantities),
      marks: {},
    };
  }

  #draw(): void {
    const { width, height } = this.#size;
    if (width === 0 || height === 0) return;
    const { workbench } = this;
    const { selection, focus, wire } = workbench.getState();
    const drawing = this.shown;
    const place = { view: this.#view, size: this.#size, pixelRatio: this.#pixelRatio };
    const chosen = wire ? this.#pointers.piecesOf(wire.wire) : undefined;
    const look: Look = {
      ...this.look(),
      theme: this.#theme,
      selection,
      focus: this.#focusVisible ? focus : undefined,
      editable: workbench.editable,
      marks: chosen ? { ...this.#marks, chosen } : this.#marks,
    };
    this.#stage.paint(place, drawing, this.moment(drawing), look, this.#calm);
    this.#calm = true;
  }

  /** The frame around a part is for people who use the keyboard. */
  get #focusVisible(): boolean {
    const active = document.activeElement;
    return active?.id.startsWith(partButtonId("")) === true && active.matches(":focus-visible");
  }

  #trace(part: string, quantities: readonly string[]): Trace {
    const { recording, runner } = this.workbench;
    const channels = quantities.map((name) => recording.values(`${part}.${name}`));
    const screen = autoScope(recording.times, channels, 0.1 * runner.state.speed);
    if (!screen) return { lines: [], captions: [] };
    const { translator } = this.#showing;
    const [first, second] = screen.scales;
    const per = (value: number, unit: string) => translator.exact(value, unit);
    return {
      lines: screen.lines,
      captions: [
        `${per(first ?? 1, "V")}, ${per(second ?? first ?? 1, "V")}`,
        `${per(screen.time, "s")}`,
      ],
    };
  }

  #recolour(): void {
    this.#theme = readTheme(this.canvas);
    this.schedule();
  }
}
