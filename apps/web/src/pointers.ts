import { mayChange, mayOperate, operationOf, type Slide, slideTo } from "@lab/bench";
import { type Command, JUNCTION, type Part, type Point, splitEnd } from "@lab/model";
import {
  type Box,
  type DrawnPart,
  labelAt,
  type Marks,
  pan,
  partAt,
  place,
  portAt,
  SLIDER_MARGIN,
  toBench,
  turnOf,
  wireAt,
  zoom,
} from "@lab/render";
import { type Bench, type Hover, partButtonId } from "./bench.ts";
import { goToBench, leaveField } from "./focus.ts";
import { type Plan, planDrop, snap } from "./logic/building.ts";

import {
  addWire,
  cornersBetween,
  isSameWire,
  type Wire,
  type WireEnd,
  Wiring,
  wholeWire,
} from "./logic/wiring.ts";

/** How exact mouse and fingers are, in CSS pixels, and at most in millimetres on the bench. */
const REACH = {
  mouse: { drag: 4, part: 3, port: [9, 4], wire: [7, 4], grip: 9 },
  touch: { drag: 8, part: 10, port: [22, 9], wire: [18, 7], grip: 22 },
} as const;
type Reach = (typeof REACH)[keyof typeof REACH];

/** What the pointer has begun when it was pressed down. */
type Gesture =
  /** Moves the view. Without movement it is a click on the empty bench. */
  | { readonly kind: "pan"; readonly click: () => void }
  /** Moves parts. Without movement it is a click on one of them. */
  | {
      readonly kind: "move";
      readonly parts: readonly Part[];
      readonly click: () => void;
      plan?: Plan;
    }
  /** Bends a wire. */
  | { readonly kind: "bend"; readonly wire: Wire; readonly click: () => void; at?: Point }
  | { readonly kind: "slide"; readonly slider: Part; readonly slide: Slide }
  | { readonly kind: "hold" }
  | { readonly kind: "resize"; readonly part: Part; commands?: readonly Command[] }
  | { readonly kind: "frame"; readonly before: ReadonlySet<string> }
  /** A wire is being drawn. The tool of the workbench knows from where. */
  | {
      readonly kind: "wire";
      /** It began with this press of the pointer. */
      readonly fresh: boolean;
    }
  | { readonly kind: "place"; readonly type: string };

/** Mouse, pen and touch on the bench. */
export class Pointers {
  readonly #bench: Bench;
  readonly #pointers = new Map<number, Point>();
  #gesture: Gesture | undefined;
  /** Where the gesture began: on the page, and on the bench. */
  #start: Point = [0, 0];
  #from: Point = [0, 0];
  #moved = false;
  #reach: Reach = REACH.mouse;
  /** Where the mouse is while a part is being placed or a wire is being drawn. */
  #last: Point | undefined;
  /** Where the mouse is on the canvas, in pixels. */
  #mouse: Point | undefined;
  /** The values were asked for with a tap. Lifting the finger must not remove them. */
  #stays = false;

  constructor(bench: Bench, signal: AbortSignal) {
    this.#bench = bench;
    const { canvas } = bench;
    // Otherwise the browser would take the focus away from the chosen part.
    canvas.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
    canvas.addEventListener("pointerdown", (event) => this.#down(event), { signal });
    canvas.addEventListener("pointermove", (event) => this.#move(event), { signal });
    canvas.addEventListener("pointerup", (event) => this.#up(event), { signal });
    canvas.addEventListener("pointercancel", (event) => this.#lost(event), { signal });
    canvas.addEventListener("pointerleave", () => this.#left(), { signal });
    canvas.addEventListener("wheel", (event) => this.#wheel(event), { signal, passive: false });
    canvas.addEventListener("dblclick", (event) => this.#twice(event), { signal });
  }

  // ---- For the bench ----

  /** The state of the workbench has changed. */
  follow(): void {
    const { tool, selected } = this.#bench.workbench.getState();
    if (tool.kind === "select") {
      if (!this.#gesture) this.#show(undefined, {});
      // A moved handle follows by itself.
      if (selected && !this.#gesture) this.#markGrip();
    } else if (this.#last) this.#preview(this.#last, false);
    this.#cursor();
  }

  cancel(): boolean {
    const { workbench } = this.#bench;
    const busy = this.#gesture !== undefined || workbench.getState().tool.kind !== "select";
    this.#gesture = undefined;
    workbench.release();
    this.#show(undefined, {});
    if (workbench.getState().tool.kind !== "select") workbench.setTool({ kind: "select" });
    this.#markGrip();
    return busy;
  }

  previewNew(type: string, event: PointerEvent): boolean {
    const plan = this.#planNew(type, event);
    this.#show(plan?.commands, {});
    return plan !== undefined;
  }

  dropNew(type: string, event: PointerEvent): boolean {
    const plan = this.#planNew(type, event);
    this.#show(undefined, {});
    return plan !== undefined && this.#finish(plan);
  }

  #planNew(type: string, event: PointerEvent): Plan | undefined {
    const [x, y] = this.#pointOf(event);
    const { width, height } = this.#bench.size;
    if (x < 0 || y < 0 || x > width || y > height) return undefined;
    return this.#planFor(type, toBench(this.#bench.view, [x, y]), event.altKey);
  }

  /** The ways of all pieces of a wire. */
  piecesOf(wire: Wire): (readonly Point[])[] {
    const { scene } = this.#bench.workbench.getState();
    const pieces = wholeWire(scene, wire);
    return this.#bench.shown.wires
      .filter(({ from, to }) => pieces.some((piece) => isSameWire(piece, [from, to])))
      .map(({ points }) => points);
  }

  /** The place on the bench where the mouse is, if nothing lies there. */
  get emptyPlace(): Point | undefined {
    const { view, drawing } = this.#bench;
    const at = this.#mouse && toBench(view, this.#mouse);
    return at && partAt(drawing, at, 0) === undefined ? at : undefined;
  }

  // ---- Events ----

  #pointOf(event: MouseEvent): Point {
    const box = this.#bench.canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  #within([pixels, most]: readonly [number, number]): number {
    return Math.min(pixels / this.#bench.view.scale, most);
  }

  #down(event: PointerEvent): void {
    if (event.button > 1) return;
    const bench = this.#bench;
    const { workbench } = bench;
    // Leaving a field stores what was typed, before another part is selected.
    leaveField();
    goToBench();
    bench.edit();
    bench.setHover(undefined);
    const point = this.#pointOf(event);
    bench.canvas.setPointerCapture(event.pointerId);
    this.#pointers.set(event.pointerId, point);
    if (this.#pointers.size > 1) {
      // A second finger means zooming, not moving a part.
      this.#gesture = undefined;
      workbench.release();
      this.#show(undefined, {});
      return;
    }
    this.#reach = event.pointerType === "mouse" ? REACH.mouse : REACH.touch;
    // Travel is measured on the page, because the canvas may move under the pointer.
    this.#start = [event.clientX, event.clientY];
    this.#from = toBench(bench.view, point);
    this.#moved = false;
    this.#gesture = this.#begin(event);
  }

  /** Decides what this pointer is going to do. */
  #begin(event: PointerEvent): Gesture {
    const bench = this.#bench;
    const { workbench } = bench;
    const { scene, tool, several } = workbench.getState();
    const at = this.#from;
    const adding = event.shiftKey || several;
    if (event.button === 1) return { kind: "pan", click: () => {} };
    if (tool.kind === "place") {
      this.#preview(at, event.altKey);
      return { kind: "place", type: tool.type };
    }
    if (tool.kind === "wire") {
      this.#preview(at, event.altKey);
      return { kind: "wire", fresh: false };
    }

    const { drawing } = bench;
    const { editable } = workbench;
    const grip = editable && !adding ? this.#grip() : undefined;
    if (
      grip &&
      Math.hypot(grip.at[0] - at[0], grip.at[1] - at[1]) * bench.view.scale < this.#reach.grip
    ) {
      return { kind: "resize", part: grip.part };
    }
    if (editable && !adding) {
      const port = portAt(drawing, at, this.#within(this.#reach.port));
      const type = port && scene.parts.find(({ id }) => id === splitEnd(port)[0])?.type;
      // Corners are moved. A new wire from one begins with the button next to it.
      if (port && type !== JUNCTION) {
        workbench.selectWire(undefined);
        workbench.setTool({ kind: "wire", from: { kind: "port", end: port }, corners: [] });
        return { kind: "wire", fresh: true };
      }
    }
    const label = adding ? undefined : this.#labelAt(at);
    const id = label?.part ?? partAt(drawing, at, this.#reach.part / bench.view.scale);
    const part = scene.parts.find((item) => item.id === id);
    if (part) return this.#beginOn(part, adding, label?.label.prop);

    const wire = wireAt(drawing, at, this.#within(this.#reach.wire));
    if (wire && editable && !adding) {
      const ends: Wire = [wire.wire.from, wire.wire.to];
      return { kind: "bend", wire: ends, click: () => workbench.selectWire(ends, wire.at) };
    }
    if (adding) return { kind: "frame", before: workbench.getState().selection };
    return {
      kind: "pan",
      click: () => {
        workbench.select(undefined);
        // Otherwise the keyboard would still act on the part.
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.id.startsWith(partButtonId(""))) active.blur();
      },
    };
  }

  #beginOn(part: Part, adding: boolean, prop: string | undefined): Gesture {
    const { workbench } = this.#bench;
    const { scene, selection } = workbench.getState();
    if (adding) return { kind: "pan", click: () => workbench.toggle(part.id) };

    const operation = operationOf(scene, part, workbench.parts);
    const usable =
      operation && mayOperate(scene, operation, workbench.parts, workbench.access === "full");
    if (operation?.kind === "slide" && usable && part.type === "common.slider") {
      const drawn = this.#bench.drawing.parts.find(({ id }) => id === part.id);
      const movable = workbench.editable && part.locked !== true;
      // The upper half has the title. There the slider can be moved to another place.
      if (drawn && (!movable || this.#inside(drawn, this.#from)[1] > -2)) {
        this.#choose(part, true);
        const gesture: Gesture = { kind: "slide", slider: part, slide: operation };
        this.#slide(gesture, this.#from);
        return gesture;
      }
    }
    if (operation?.kind === "hold" && usable) {
      // While it is pressed it cannot be moved. The keyboard and the name can do that.
      const held = !workbench.editable || this.#nearCentre(part);
      this.#choose(part, held);
      if (held) {
        workbench.hold(part.id);
        return { kind: "hold" };
      }
    }

    const group = selection.has(part.id) && selection.size > 1;
    const movable = workbench.editable && part.locked !== true;
    const click = () => {
      if (group) workbench.select(part.id);
      if (prop !== undefined) this.#bench.edit(part.id, prop);
      else if (operation?.kind === "click") {
        // The workbench explains why a locked part cannot be used.
        workbench.operate(part.id);
      }
    };
    if (!group) this.#choose(part);
    if (!movable) return { kind: "pan", click };
    const ids = group ? new Set([...selection, ...cornersBetween(scene, selection)]) : undefined;
    const others = ids
      ? scene.parts.filter(({ id, locked }) => id !== part.id && ids.has(id) && locked !== true)
      : [];
    return { kind: "move", parts: [part, ...others], click };
  }

  /** A value that is written on the bench and may be changed there. */
  #labelAt(at: Point): ReturnType<typeof labelAt> {
    const { workbench, drawing } = this.#bench;
    const { scene } = workbench.getState();
    const found = workbench.access === "full" ? labelAt(drawing, at) : undefined;
    const part = scene.parts.find(({ id }) => id === found?.part);
    const prop = found?.label.prop;
    if (!part || prop === undefined) return undefined;
    return mayChange(scene, part, prop, workbench.parts, true) ? found : undefined;
  }

  #choose(part: Part, using = false): void {
    this.#bench.workbench.select(part.id, using);
    document.getElementById(partButtonId(part.id))?.focus({ preventScroll: true });
  }

  /** The place seen from the part, without its turn. */
  #inside({ at, turn: [a, b, c, d] }: DrawnPart, [x, y]: Point): Point {
    const [dx, dy] = [x - at[0], y - at[1]];
    return [a * dx + b * dy, c * dx + d * dy];
  }

  #nearCentre(part: Part): boolean {
    return Math.hypot(this.#from[0] - part.at[0], this.#from[1] - part.at[1]) <= 12;
  }

  #move(event: PointerEvent): void {
    const point = this.#pointOf(event);
    const before = this.#pointers.get(event.pointerId);
    const at = toBench(this.#bench.view, point);
    if (!before) {
      this.#over(at, event);
      return;
    }
    this.#pointers.set(event.pointerId, point);
    if (this.#pointers.size === 2) {
      this.#pinch(event.pointerId, before, point);
      return;
    }
    const gesture = this.#gesture;
    if (!gesture) return;
    const [dx, dy] = [event.clientX - this.#start[0], event.clientY - this.#start[1]];
    const first = !this.#moved;
    if (first && Math.hypot(dx, dy) < this.#reach.drag) return;
    this.#moved = true;
    const bench = this.#bench;
    const { workbench } = bench;
    const { scene } = workbench.getState();
    switch (gesture.kind) {
      case "pan": {
        const step: Point = first ? [dx, dy] : [point[0] - before[0], point[1] - before[1]];
        bench.view = pan(bench.view, ...step);
        break;
      }
      case "move": {
        const by: Point = [at[0] - this.#from[0], at[1] - this.#from[1]];
        const parts = gesture.parts.map((part) => ({
          ...part,
          at: [part.at[0] + by[0], part.at[1] + by[1]] as const,
        }));
        const { drawing } = bench;
        const context = { scene, parts: workbench.parts, drawing };
        gesture.plan = planDrop(context, parts, { isNew: false, free: event.altKey });
        this.#show(gesture.plan.commands, {});
        break;
      }
      case "bend":
        gesture.at = snap(at, event.altKey);
        this.#show(this.#bend(gesture.wire, gesture.at), {});
        break;
      case "slide":
        this.#slide(gesture, at);
        break;
      case "resize":
        gesture.commands = this.#resized(gesture.part, at, event.altKey);
        this.#show(gesture.commands, {});
        break;
      case "frame":
        this.#show(undefined, { frame: this.#frameTo(at) });
        break;
      case "wire":
      case "place":
        this.#preview(at, event.altKey);
        break;
      default:
    }
  }

  #up(event: PointerEvent): void {
    const last = this.#pointers.get(event.pointerId);
    if (!last) return;
    // What counts is where the pointer was lifted, even if no movement to there was reported.
    const [x, y] = this.#pointOf(event);
    if (x !== last[0] || y !== last[1]) this.#move(event);
    this.#pointers.delete(event.pointerId);
    const gesture = this.#gesture;
    this.#gesture = undefined;
    if (!gesture) return;
    const { workbench } = this.#bench;
    const at = toBench(this.#bench.view, this.#pointOf(event));
    const moved = this.#moved;
    if (gesture.kind === "wire") {
      this.#wireTo(at, event.altKey, gesture.fresh && !moved);
      return;
    }
    this.#show(undefined, {});
    switch (gesture.kind) {
      case "pan":
      case "move":
      case "bend":
        if (!moved) gesture.click();
        else if (gesture.kind === "move" && gesture.plan) this.#finish(gesture.plan);
        else if (gesture.kind === "bend" && gesture.at) {
          workbench.run(this.#bend(gesture.wire, gesture.at));
        }
        break;
      case "slide":
        workbench.endGroup();
        break;
      case "hold":
        workbench.release();
        break;
      case "resize":
        if (gesture.commands) workbench.run(gesture.commands);
        break;
      case "frame": {
        if (!moved) break;
        const { left, right, top, bottom } = this.#frameTo(at);
        const inside = this.#bench.drawing.parts.filter(
          ({ at: [x, y] }) => x >= left && x <= right && y >= top && y <= bottom,
        );
        workbench.selectAll([...gesture.before, ...inside.map(({ id }) => id)]);
        break;
      }
      case "place": {
        const plan = this.#planFor(gesture.type, at, event.altKey);
        workbench.setTool({ kind: "select" });
        if (plan) this.#finish(plan);
        break;
      }
      default:
    }
    this.#markGrip();
    // A finger cannot point at something without touching it.
    const isTap =
      !moved && (gesture.kind === "pan" || gesture.kind === "bend" || gesture.kind === "move");
    if (isTap && event.pointerType !== "mouse") this.#tapped(at);
  }

  #lost(event: PointerEvent): void {
    this.#pointers.delete(event.pointerId);
    this.#gesture = undefined;
    this.#bench.workbench.release();
    this.#show(undefined, {});
  }

  #left(): void {
    if (this.#pointers.size > 0) return;
    this.#last = undefined;
    this.#mouse = undefined;
    if (!this.#stays) this.#bench.setHover(undefined);
    if (this.#bench.workbench.getState().tool.kind !== "select") this.#show(undefined, {});
  }

  /** Runs what was planned, or asks first if a part would be replaced. */
  #finish(plan: Plan): boolean {
    const { workbench } = this.#bench;
    if (plan.replaces === undefined) return workbench.run(plan.commands);
    workbench.ask(plan);
    return true;
  }

  #pinch(moved: number, before: Point, now: Point): void {
    const [fixed] = [...this.#pointers].filter(([id]) => id !== moved).map(([, at]) => at);
    if (!fixed) return;
    const span = (point: Point) => Math.hypot(point[0] - fixed[0], point[1] - fixed[1]);
    const middle = (point: Point): Point => [(point[0] + fixed[0]) / 2, (point[1] + fixed[1]) / 2];
    const [from, to] = [middle(before), middle(now)];
    const moving = pan(this.#bench.view, to[0] - from[0], to[1] - from[1]);
    this.#bench.view = zoom(moving, span(now) / Math.max(span(before), 1), to);
  }

  #wheel(event: WheelEvent): void {
    event.preventDefault();
    this.#bench.edit();
    // Browsers report pixels, lines or pages.
    const pixels = event.deltaY * ([1, 16, 400][event.deltaMode] ?? 1);
    // Pinching on a touchpad arrives as a wheel with Ctrl and small steps.
    const factor = Math.exp(-pixels * (event.ctrlKey ? 0.01 : 0.0015));
    this.#bench.view = zoom(this.#bench.view, factor, this.#pointOf(event));
  }

  /** A wire that is being drawn ends where somebody clicks twice. */
  #twice(event: MouseEvent): void {
    const { workbench } = this.#bench;
    const { tool, scene } = workbench.getState();
    if (tool.kind !== "wire" || tool.corners.length === 0) return;
    event.preventDefault();
    // The two clicks have made two corners at the same place.
    const corners = tool.corners.filter(
      (at, index, all) =>
        index === 0 || at[0] !== all[index - 1]?.[0] || at[1] !== all[index - 1]?.[1],
    );
    const last = corners.at(-1);
    if (!last) return;
    workbench.setTool({ kind: "select" });
    const end: WireEnd = { kind: "corner", at: last };
    workbench.run(addWire(scene, workbench.parts, tool.from, corners.slice(0, -1), end));
  }

  // ---- Plans ----

  #planFor(type: string, at: Point, free: boolean): Plan | undefined {
    const { workbench, drawing } = this.#bench;
    const { scene } = workbench.getState();
    if (!workbench.parts.find(type)) return undefined;
    const part: Part = { id: workbench.freeId(type), type, at, props: {} };
    return planDrop({ scene, parts: workbench.parts, drawing }, [part], { isNew: true, free });
  }

  #bend(wire: Wire, at: Point): Command[] {
    const { workbench } = this.#bench;
    const wiring = new Wiring(workbench.getState().scene, workbench.parts);
    wiring.split(wire, at);
    return wiring.commands;
  }

  /** The connection point, wire or empty place at which a new wire would end now. */
  #endAt(at: Point, free: boolean): WireEnd {
    const { drawing } = this.#bench;
    const port = portAt(drawing, at, this.#within(this.#reach.port));
    if (port) return { kind: "port", end: port };
    const wire = wireAt(drawing, at, this.#within(this.#reach.wire));
    if (wire) {
      const { from, to } = wire.wire;
      const [x, y] = snap(wire.at, free);
      // On the wire, and on the grid along it.
      const on: Point = wire.level ? [x, wire.at[1]] : [wire.at[0], y];
      return { kind: "wire", wire: [from, to], at: on };
    }
    return { kind: "corner", at: snap(at, free) };
  }

  /** Whether a wire would end where it begins. */
  #isSamePlace(from: WireEnd, to: WireEnd): boolean {
    if (from.kind === "port") return to.kind === "port" && from.end === to.end;
    return to.kind === from.kind && Math.hypot(from.at[0] - to.at[0], from.at[1] - to.at[1]) < 3;
  }

  /** The pointer was released while a wire is being drawn. `began` if this only started it. */
  #wireTo(at: Point, free: boolean, began: boolean): void {
    const { workbench } = this.#bench;
    const { tool, scene } = workbench.getState();
    if (tool.kind !== "wire") return;
    const end = this.#endAt(at, free);
    if (this.#isSamePlace(tool.from, end)) {
      // The first click begins the wire. A second one at the same place gives it up.
      if (began) this.#preview(at, free);
      else this.cancel();
      return;
    }
    if (end.kind === "corner") {
      this.#last = at;
      workbench.setTool({ ...tool, corners: [...tool.corners, end.at] });
      return;
    }
    this.#show(undefined, {});
    workbench.setTool({ kind: "select" });
    workbench.run(addWire(scene, workbench.parts, tool.from, tool.corners, end));
  }

  /** Shows what a click would do now, while a part is placed or a wire is drawn. */
  #preview(at: Point, free: boolean): void {
    const { workbench, drawing } = this.#bench;
    const { tool, scene } = workbench.getState();
    this.#last = at;
    if (tool.kind === "place") {
      this.#show(this.#planFor(tool.type, at, free)?.commands, {});
      return;
    }
    if (tool.kind !== "wire") return;
    const end = this.#endAt(at, free);
    const portOf = (name: string): Point | undefined => {
      const [id, port] = splitEnd(name);
      const part = drawing.parts.find((one) => one.id === id);
      return part?.type === JUNCTION ? part.at : part?.ports.find((one) => one.name === port)?.at;
    };
    const target = end.kind === "port" ? portOf(end.end) : end.kind === "wire" ? end.at : undefined;
    const commands = this.#isSamePlace(tool.from, end)
      ? undefined
      : addWire(scene, workbench.parts, tool.from, tool.corners, end);
    this.#show(commands, target ? { target } : {});
  }

  #show(commands: readonly Command[] | undefined, marks: Marks): void {
    this.#bench.preview(commands);
    this.#bench.mark(marks);
  }

  // ---- Sliders, sizes and frames ----

  #slide({ slider, slide }: { slider: Part; slide: Slide }, at: Point): void {
    const { workbench, drawing } = this.#bench;
    const drawn = drawing.parts.find(({ id }) => id === slider.id);
    if (!drawn) return;
    const [x] = this.#inside(drawn, at);
    const room = drawn.size[0] - 2 * SLIDER_MARGIN;
    const command = slideTo(workbench.getState().scene, slide, x / room + 0.5);
    workbench.run([command], `slide ${slider.id}`);
  }

  /** The handle at the lower right corner of a selected note. */
  #grip(): { readonly part: Part; readonly at: Point } | undefined {
    const { workbench } = this.#bench;
    const { selected } = workbench.getState();
    if (!selected || selected.locked || !workbench.editable) return undefined;
    if (!workbench.parts.find(selected.type)?.resize) return undefined;
    const drawn = this.#bench.shown.parts.find(({ id }) => id === selected.id);
    if (!drawn) return undefined;
    return { part: selected, at: place(drawn, [drawn.size[0] / 2, drawn.size[1] / 2]) };
  }

  #markGrip(): void {
    const grip = this.#grip();
    this.#bench.mark(grip ? { grip: grip.at } : {});
  }

  /** Changes the size, while the opposite corner stays where it is. */
  #resized(part: Part, at: Point, free: boolean): Command[] {
    const { workbench, drawing } = this.#bench;
    const { scene } = workbench.getState();
    const definition = workbench.parts.find(part.type);
    const drawn = drawing.parts.find(({ id }) => id === part.id);
    if (!definition?.resize || !drawn) return [];
    const [across, down] = definition.resize;
    const [w, h] = drawn.size;
    const [x, y] = this.#inside(drawn, at);
    const fit = (name: string, wanted: number) => {
      const prop = definition.props[name];
      if (prop?.kind !== "number") return wanted;
      const [size] = snap([wanted, 0], free);
      return Math.min(Math.max(size, prop.min), prop.max);
    };
    const width = fit(across, x + w / 2);
    const half = down?.endsWith("/2") === true;
    const height = half ? width / 2 : down === null ? h : fit(down ?? "", y + h / 2);
    const centre = place({ at: part.at, turn: turnOf(part) }, [(width - w) / 2, (height - h) / 2]);
    const set = (name: string, value: number): Command => ({
      command: "setProp",
      scene: scene.id,
      part: part.id,
      name,
      value,
    });
    const tidy = (value: number) => Math.round(value * 100) / 100 + 0;
    return [
      set(across, width),
      ...(down === null || half ? [] : [set(down ?? "", height)]),
      {
        command: "movePart",
        scene: scene.id,
        part: part.id,
        at: [tidy(centre[0]), tidy(centre[1])],
      },
    ];
  }

  #frameTo([x, y]: Point): Box {
    const [x0, y0] = this.#from;
    return {
      left: Math.min(x, x0),
      right: Math.max(x, x0),
      top: Math.min(y, y0),
      bottom: Math.max(y, y0),
    };
  }

  // ---- Hovering ----

  /** The mouse moves without a button. */
  #over(at: Point, event: PointerEvent): void {
    if (event.pointerType === "touch") return;
    this.#mouse = this.#pointOf(event);
    const bench = this.#bench;
    const { workbench } = bench;
    const { tool, scene } = workbench.getState();
    this.#reach = REACH.mouse;
    if (tool.kind !== "select") {
      this.#preview(at, event.altKey);
      this.#cursor("crosshair");
      return;
    }
    const { drawing } = bench;
    const port = workbench.editable
      ? portAt(drawing, at, this.#within(this.#reach.port))
      : undefined;
    const portPart =
      port === undefined ? undefined : scene.parts.find(({ id }) => id === splitEnd(port)[0]);
    if (port !== undefined && portPart?.type !== JUNCTION) {
      const drawn = drawing.parts.find(({ id }) => id === portPart?.id);
      const target = drawn?.ports.find(({ name }) => name === splitEnd(port)[1])?.at;
      const grip = this.#grip()?.at;
      bench.mark({ target, grip });
      this.#cursor("crosshair");
      bench.setHover(portPart && { kind: "part", part: portPart.id, at });
      return;
    }
    this.#markGrip();
    const id = partAt(drawing, at, this.#reach.part / bench.view.scale);
    const part = scene.parts.find((one) => one.id === id);
    if (part && part.type !== JUNCTION) {
      const label = this.#labelAt(at);
      const operation = operationOf(scene, part, workbench.parts);
      this.#cursor(label ? "text" : operation && operation.kind !== "slide" ? "pointer" : "move");
      this.#hoverOn({ kind: "part", part: part.id, at });
      return;
    }
    const wire = wireAt(drawing, at, this.#within(this.#reach.wire));
    this.#cursor(part ? "move" : wire ? "pointer" : undefined);
    this.#hoverOn(wire && { kind: "wire", wire: [wire.wire.from, wire.wire.to], at: wire.at });
  }

  /** The values of what was touched stay until the bench is touched again. */
  #tapped(at: Point): void {
    const { drawing, view, workbench, getEdited } = this.#bench;
    const { tool, scene, several, question } = workbench.getState();
    if (tool.kind !== "select" || several || question || getEdited()) return;
    const id = partAt(drawing, at, this.#reach.part / view.scale);
    const part = scene.parts.find((one) => one.id === id);
    if (part) {
      const measured = Object.keys(workbench.parts.find(part.type)?.quantities ?? {});
      if (measured.length > 0) this.#hoverOn({ kind: "part", part: part.id, at }, true);
      return;
    }
    const wire = wireAt(drawing, at, this.#within(this.#reach.wire));
    this.#hoverOn(
      wire && { kind: "wire", wire: [wire.wire.from, wire.wire.to], at: wire.at },
      true,
    );
  }

  /** Moving over the same thing changes nothing. */
  #hoverOn(hover: Hover | undefined, stays = false): void {
    this.#stays ||= stays;
    const old = this.#bench.getHover();
    if (old?.kind === "part" && hover?.kind === "part" && old.part === hover.part) return;
    if (old?.kind === "wire" && hover?.kind === "wire" && isSameWire(old.wire, hover.wire)) return;
    this.#stays = stays;
    this.#bench.setHover(hover);
  }

  #cursor(cursor?: string): void {
    const { tool } = this.#bench.workbench.getState();
    this.#bench.canvas.style.cursor = tool.kind === "select" ? (cursor ?? "") : "crosshair";
  }
}
