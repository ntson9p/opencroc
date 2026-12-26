import {
  type Measurement,
  MOMENTS,
  MOMENTS_FOR_SOUND,
  mayOperate,
  NoticeBoard,
  operationOf,
  Readings,
} from "@lab/bench";
import {
  EngineFailure,
  type EngineLink,
  type EngineNotice,
  type Explanation,
  type Explanations,
  explanationAt,
  Recording,
  Runner,
  type RunnerState,
  type Selection,
} from "@lab/engine-client";
import {
  applyCommands,
  type Command,
  checkHolds,
  freeId,
  History,
  isControlled,
  JUNCTION,
  type Lab,
  LabError,
  type LabFile,
  MAX_FILE_BYTES,
  type Part,
  type Point,
  type Registry,
  type Scene,
  splitEnd,
  toEngineScene,
  withUsedImages,
} from "@lab/model";
import { artFor } from "@lab/render";
import { sceneOfStep } from "./logic/activities.ts";
import { type Clip, copy, type Plan, paste, wayTo } from "./logic/building.ts";

import { removeParts, removeWire, type Wire, type WireEnd } from "./logic/wiring.ts";

/** What a click on the bench does. */
export type Tool =
  | { readonly kind: "select" }
  | { readonly kind: "place"; readonly type: string }
  | {
      readonly kind: "wire";
      readonly from: WireEnd;
      readonly corners: readonly (readonly [number, number])[];
    };

/** What visitors of an embedded lab may do. */
export type Access = "full" | "view";

export interface WorkbenchState {
  readonly lab: Lab;
  readonly scene: Scene;
  readonly selection: ReadonlySet<string>;
  /** The only selected part. */
  readonly selected: Part | undefined;
  /** Chosen with Shift, so moving the focus does not change it. */
  readonly pinned: boolean;
  /** It was only touched to use it, so nobody wants to know what else can be done with it. */
  readonly using: boolean;
  /** The part on which the keyboard acts. */
  readonly focus: string | undefined;
  /** The chosen wire, and where it was touched. */
  readonly wire: { readonly wire: Wire; readonly at: readonly [number, number] } | undefined;
  readonly tool: Tool;
  /** Every touch adds to the selection. */
  readonly several: boolean;
  /** A part was dropped on another one. The user has to decide. */
  readonly question: Plan | undefined;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly unsaved: boolean;
  /** Counts opened labs, so the view can show each one from the start. */
  readonly opened: number;
  /** Why the last action was refused. */
  readonly problem: unknown;
}

/** Lets React follow a value that lives outside it. */
export class Listeners {
  readonly #all = new Set<() => void>();
  readonly subscribe = (listener: () => void) => {
    this.#all.add(listener);
    return () => void this.#all.delete(listener);
  };
  notify(): void {
    for (const listener of this.#all) listener();
  }
}

/** What numbers, notices and activities show at the moment. Replaced as a whole. */
export interface Shown {
  readonly time: number;
  readonly notices: readonly EngineNotice[];
  /** Goes up with every change. */
  readonly version: number;
}

export interface Progress {
  readonly step: number;
  /** For each step whether its checks were all true at some moment. */
  readonly done: readonly boolean[];
}

const SELECT: Tool = { kind: "select" };
const NOTHING: ReadonlySet<string> = new Set();
/** Checks of an activity that need readings. */
const MEASURED: ReadonlySet<string> = new Set(["value", "whole"]);
/** While running, the accuracy is asked for this often, in milliseconds. */
const EXPLAIN = 1000;
/** Part of the largest file that images must leave free, in bytes. */
const ROOM_FOR_LAB = 1024 * 1024;
/** Pasted parts appear so far to the right of the last ones and below them, in millimetres. */
const PASTE = 10;

/** The open lab, everything that can be done to it, and the running simulation. */
export class Workbench {
  readonly runner: Runner;
  readonly parts: Registry;
  readonly access: Access;
  readonly recording = new Recording();
  readonly readings = new Readings();
  /** Edits, and everything else that the user chooses. */
  readonly changes = new Listeners();
  /** Every answer of the engine. */
  readonly runs = new Listeners();
  /** Like `runs`, but at most ten times per second while running. */
  readonly numbers = new Listeners();
  /** Progress in an activity. */
  readonly steps = new Listeners();
  readonly #link: EngineLink;
  readonly #notices = new NoticeBoard();
  #history: History;
  /** Push buttons that are held down. They are not part of the file, nor of undo. */
  #held: readonly Command[] = [];
  #assets: LabFile["assets"] = new Map();
  #saved: Lab;
  #savedAssets: LabFile["assets"] = this.#assets;
  #state: WorkbenchState;
  #shown: Shown = { time: 0, notices: [], version: 0 };
  /** What was measured before the last change, until the engine has answered to it. */
  #outdated: Float64Array | undefined;
  /** When the last change was made, in simulated seconds. */
  #changedAt = 0;
  #progress: Progress = { step: 0, done: [] };
  #explanations:
    | {
        readonly quantities: readonly string[];
        readonly places: ReadonlyMap<string, number>;
        readonly answers: Explanations;
      }
    | undefined;
  #explaining: ReturnType<typeof setTimeout> | undefined;
  /** When accuracy was last asked for. It changes with time, for example when a part gets hot. */
  #explained = 0;
  /** What the engine is working on, to notice when it has to change. */
  #engineScene = "";
  #recorded = "";
  #clip: Clip | undefined;
  /** How far the last copies are from the originals, and the place of the mouse then. */
  #pasted: { readonly by: Point; readonly at?: Point } = { by: [0, 0] };

  constructor(lab: Lab, parts: Registry, link: EngineLink, access: Access = "full") {
    this.parts = parts;
    this.access = access;
    this.#link = link;
    this.runner = new Runner(
      link,
      () => this.#answered(),
      (rows, names) => this.recording.add(rows, names),
    );
    this.#history = new History(lab);
    this.#saved = lab;
    this.#state = this.#describe({ lab, opened: 0 });
    this.#restartActivity();
    void this.#startScene();
  }

  readonly getState = (): WorkbenchState => this.#state;
  readonly getRun = (): RunnerState => this.runner.state;
  readonly getShown = (): Shown => this.#shown;
  readonly getProgress = (): Progress => this.#progress;

  get file(): LabFile {
    return { lab: this.#history.current, assets: this.#assets };
  }

  get editable(): boolean {
    return this.access === "full" && this.#state.scene.locked !== true;
  }

  // ---- Edits ----

  /** Makes one edit, which can be undone in one step. Returns false if refused. */
  run(commands: readonly Command[], group?: string): boolean {
    if (commands.length === 0) return true;
    if (this.access === "view" && !commands.every((command) => this.#isControl(command))) {
      return false;
    }
    try {
      const { lab, created } = applyCommands(this.#history.current, commands, this.parts);
      this.#history.push(lab, group);
      const scene = created.find((id) => lab.scenes.some((one) => one.id === id));
      if (scene !== undefined && commands.some(({ command }) => command === "addScene")) {
        this.#update({ problem: undefined, scene });
        return true;
      }
      const shown = lab.scenes.find(({ id }) => id === this.#state.scene.id);
      const added = (shown?.parts ?? []).filter(
        ({ id, type }) => type !== JUNCTION && created.includes(id),
      );
      this.#update({
        problem: undefined,
        ...(added.length > 0
          ? {
              selection: new Set(added.map(({ id }) => id)),
              pinned: added.length > 1,
              wire: undefined,
            }
          : {}),
      });
      return true;
    } catch (error) {
      this.report(error);
      return false;
    }
  }

  /** In a lab that can only be viewed, sliders and buttons still work. */
  #isControl(command: Command): boolean {
    const scene = this.#history.current.scenes.find(
      (one) => "scene" in command && one.id === command.scene,
    );
    return (
      command.command === "setProp" &&
      scene !== undefined &&
      isControlled(scene, `${command.part}.${command.name}`, this.parts)
    );
  }

  undo(): void {
    if (this.access === "view") return;
    const before = this.#history.current;
    this.#history.undo();
    this.#showChanges(before);
  }

  redo(): void {
    if (this.access === "view") return;
    const before = this.#history.current;
    this.#history.redo();
    this.#showChanges(before);
  }

  /** Nobody should wonder what "Undo" has done in a scene that is not shown. */
  #showChanges(before: Lab): void {
    const changed = this.#history.current.scenes.filter((scene) => !before.scenes.includes(scene));
    const { id } = this.#state.scene;
    const other = changed.some((scene) => scene.id === id) ? undefined : changed[0];
    this.#update({
      problem: undefined,
      tool: SELECT,
      ...(other ? { scene: other.id, selection: NOTHING, wire: undefined } : {}),
    });
  }

  /** Uses a part: switches a switch, presses a button. Returns whether that is possible. */
  operate(id: string): boolean {
    const { scene } = this.#state;
    const part = scene.parts.find((one) => one.id === id);
    const operation = part && operationOf(scene, part, this.parts);
    if (!operation || operation.kind === "slide") return false;
    if (operation.kind === "hold") return this.hold(id);
    return this.run(operation.commands);
  }

  /** Presses a push button until `release`. Returns whether there is one that may be pressed. */
  hold(id: string): boolean {
    const { scene } = this.#state;
    const part = scene.parts.find((one) => one.id === id);
    const operation = part && operationOf(scene, part, this.parts);
    if (operation?.kind !== "hold" || this.#held.length > 0) return false;
    if (!mayOperate(scene, operation, this.parts, this.access === "full")) return false;
    this.#held = operation.commands;
    this.#update({});
    return true;
  }

  release(): void {
    if (this.#held.length === 0) return;
    this.#held = [];
    this.#update({});
  }

  /** The lab as it is at this moment, with buttons that are held down. */
  #present(): Lab {
    const { current } = this.#history;
    if (this.#held.length === 0) return current;
    try {
      return applyCommands(current, this.#held, this.parts).lab;
    } catch {
      // The button has disappeared under the finger.
      this.#held = [];
      return current;
    }
  }

  /** The next edit is undone on its own. */
  endGroup(): void {
    this.#history.endGroup();
  }

  removeSelection(): boolean {
    const { scene, selection, wire } = this.#state;
    if (wire) return this.run(removeWire(scene, wire.wire));
    return this.run(removeParts(scene, [...selection]));
  }

  copy(): boolean {
    const clip = copy(this.#state.scene, this.#state.selection);
    if (!clip) return false;
    [this.#clip, this.#pasted] = [clip, { by: [0, 0] }];
    this.#update({});
    return true;
  }

  get canPaste(): boolean {
    return this.#clip !== undefined;
  }

  /**
   * Adds the copied parts at an empty place, for example where the mouse is. The
   * second time there, or without a place, they appear beside the last ones.
   */
  paste(at?: Point): boolean {
    const clip = this.#clip;
    if (!clip) return false;
    const last = this.#pasted;
    const again = !at || (last.at?.[0] === at[0] && last.at[1] === at[1]);
    const by: Point = again ? [last.by[0] + PASTE, last.by[1] + PASTE] : wayTo(clip, at);
    if (!this.#paste(clip, by)) return false;
    this.#pasted = at ? { by, at } : { by };
    return true;
  }

  duplicate(): boolean {
    const clip = copy(this.#state.scene, this.#state.selection);
    return clip !== undefined && this.#paste(clip, [PASTE, PASTE]);
  }

  #paste(clip: Clip, by: Point): boolean {
    const { scene } = this.#state;
    return this.run(paste(scene, this.parts, clip, by).commands);
  }

  /** Gives an image a name in the lab. It is part of the file as long as something shows it. */
  addImage(data: Uint8Array, kind: "png" | "jpg" | "webp"): string {
    const used = [...withUsedImages(this.file).assets.values(), data];
    // Such a lab could never be saved as a file. Some room is left for the lab itself.
    if (used.reduce((sum, { length }) => sum + length, 0) > MAX_FILE_BYTES - ROOM_FOR_LAB) {
      throw new LabError("file.imagesTooLarge", "The images would be too large together.");
    }
    let number = this.#assets.size + 1;
    while ([...this.#assets.keys()].some((name) => name.startsWith(`assets/image${number}.`))) {
      number += 1;
    }
    const name = `assets/image${number}.${kind}`;
    this.#assets = new Map([...this.#assets, [name, data]]);
    return name;
  }

  freeId(type: string): string {
    return freeId(this.#state.scene, type, this.parts);
  }

  // ---- The lab as a whole ----

  /** Replaces the whole lab. The caller first asks about unsaved changes. */
  open({ lab, assets }: LabFile): void {
    this.#history = new History(lab);
    this.#held = [];
    this.#assets = assets;
    this.#saved = lab;
    this.#savedAssets = assets;
    this.#state = this.#describe({ lab, opened: this.#state.opened + 1 });
    this.#restartActivity();
    this.changes.notify();
    this.#clear();
    void this.#startScene();
  }

  /** `file` is what was stored. The user may have gone on since. */
  markSaved(file: LabFile = this.file): void {
    this.#saved = file.lab;
    this.#savedAssets = file.assets;
    this.#update({});
  }

  showScene(id: string): void {
    this.#history.endGroup();
    this.#held = [];
    this.#update({ scene: id, selection: NOTHING, wire: undefined, tool: SELECT });
  }

  // ---- What the user has chosen ----

  /** Selects one part, or nothing. */
  select(id: string | undefined, using = false): void {
    this.#history.endGroup();
    this.#update({
      selection: id === undefined ? NOTHING : new Set([id]),
      using,
      pinned: false,
      wire: undefined,
    });
  }

  selectAll(ids: Iterable<string> = this.#state.scene.parts.map(({ id }) => id)): void {
    this.#history.endGroup();
    const selection = new Set(ids);
    this.#update({ selection, pinned: selection.size > 1, wire: undefined });
  }

  /** Adds to the selection or removes from it. */
  toggle(id: string): void {
    this.#history.endGroup();
    const selection = new Set(this.#state.selection);
    if (!selection.delete(id)) selection.add(id);
    this.#update({ selection, pinned: selection.size > 0, wire: undefined });
  }

  /** The keyboard has reached a part, or left all of them. */
  focusOn(id: string | undefined): void {
    if (id === this.#state.focus) return;
    if (id === undefined || this.#state.pinned || this.#state.selection.has(id)) {
      this.#update({ focus: id });
      return;
    }
    this.#history.endGroup();
    this.#update({ focus: id, selection: new Set([id]), wire: undefined });
  }

  selectWire(wire: Wire | undefined, at: readonly [number, number] = [0, 0]): void {
    this.#history.endGroup();
    this.#update({ selection: NOTHING, pinned: false, wire: wire && { wire, at } });
  }

  setSeveral(several: boolean): void {
    this.#update({ several });
  }

  setTool(tool: Tool): void {
    if (tool.kind !== "select" && !this.editable) return;
    this.#update({ tool, ...(tool.kind === "select" ? {} : { wire: undefined }) });
  }

  ask(question: Plan | undefined): void {
    this.#update({ question });
  }

  report(problem: unknown): void {
    if (!(problem instanceof LabError || problem instanceof EngineFailure)) console.error(problem);
    this.#update({ problem });
  }

  dismissProblem(): void {
    this.#update({ problem: undefined });
  }

  // ---- Running ----

  /** Back to time zero, exactly as before the first run. */
  reset(): void {
    void this.#startScene();
  }

  setSpeed(speed: number): void {
    this.runner.setSpeed(speed);
    if (this.#recorded !== "[]") void this.runner.select(this.#selection());
  }

  /** The present value of something like "lamp1.current", as an instrument shows it. */
  measure(quantity: string): Measurement | undefined {
    const { scene, lab } = this.#state;
    // Values of a part that has gone stay until the next answer of the engine.
    const [id] = splitEnd(quantity);
    if (!scene.parts.some((one) => one.id === id)) return undefined;
    return this.readings.measure(scene, lab.seed, quantity);
  }

  /** How accurate a value is. `undefined` until the engine has answered. */
  explain(quantity: string): Explanation | undefined {
    const known = this.#explanations;
    return known && explanationAt(known.answers, known.places.get(quantity) ?? -1);
  }

  #answered(): void {
    this.runs.notify();
    const { runner, readings } = this;
    const { state } = runner;
    if (this.#outdated && state.averages !== this.#outdated) {
      this.#outdated = undefined;
      this.#changedAt = state.time / 1e9;
    }
    const now = performance.now();
    const before = readings.time;
    if (!readings.take(state, now)) return;
    const { notices, running } = state;
    const changed = this.#notices.update(notices, now, {
      started: running || state.time > 0,
      running,
    });
    // Broken parts make their neighbours less certain.
    if (changed || !running || now - this.#explained > EXPLAIN) this.#explainSoon();
    this.#shown = {
      time: readings.time,
      notices: this.#notices.shown,
      version: this.#shown.version + 1,
    };
    this.numbers.notify();
    if (readings.time !== before || !state.running) this.#checkActivity();
  }

  #clear(): void {
    this.runner.clear();
    this.recording.clear();
    this.#notices.clear();
    this.#explanations = undefined;
  }

  /** Asks for the accuracy of everything, after a short while without changes. */
  #explainSoon(): void {
    if (this.#explaining !== undefined) return;
    this.#explaining = setTimeout(() => {
      this.#explaining = undefined;
      this.#explained = performance.now();
      const scene = this.#engineScene;
      const { averages: quantities } = this.readings.plan(this.#state.scene, this.parts);
      if (this.runner.state.error || quantities.length === 0) return;
      this.#link.request("explain", { quantities }).then(
        (answers) => {
          if (scene !== this.#engineScene) return this.#explainSoon();
          const old = this.#explanations;
          this.#explanations = {
            answers,
            places:
              old?.quantities === quantities
                ? old.places
                : new Map(quantities.map((name, index) => [name, index])),
            quantities,
          };
          // While the lab is running, numbers are shown anew very soon.
          const same = old && String(old.answers.places) === String(answers.places);
          if (same && this.runner.state.running) return;
          this.#shown = { ...this.#shown, version: this.#shown.version + 1 };
          this.numbers.notify();
          this.runs.notify();
        },
        // The next request to the engine tells what is wrong.
        () => {},
      );
    }, 100);
  }

  // ---- Activities ----

  goToStep(step: number): void {
    const steps = this.#state.lab.activity?.steps ?? [];
    const next = Math.min(Math.max(step, 0), steps.length);
    const { step: old, done } = this.#progress;
    // Steps without checks are done when the student goes on.
    const passed = steps.map(
      (one, index) =>
        done[index] === true || (index >= old && index < next && (one.checks?.length ?? 0) === 0),
    );
    this.#progress = { step: next, done: passed };
    this.steps.notify();
    const scene = sceneOfStep(this.#state.lab, next);
    if (scene && scene.id !== this.#state.scene.id) this.showScene(scene.id);
    this.#checkActivity();
  }

  #restartActivity(): void {
    this.#progress = { step: 0, done: [] };
    this.steps.notify();
    const scene = sceneOfStep(this.#state.lab, 0);
    if (scene) this.#state = this.#describe({ ...this.#state, scene });
  }

  /** Whether the readings tell what the last change has done. */
  get #isMeasured(): boolean {
    if (this.#outdated) return false;
    if (this.readings.measured > this.#changedAt) return true;
    // Gates and relays answer a moment later, and alternating current needs a whole period,
    // so time has to go on.
    const isSlow = this.#state.scene.parts.some(({ type }) => {
      const { group = "", props = {} } = this.parts.find(type) ?? {};
      const has = (name: string) => Object.hasOwn(props, name);
      return group === "logic" || group === "blocks" || has("delay") || has("frequency");
    });
    return !isSlow && !this.runner.state.running;
  }

  #checkActivity(): void {
    const { lab, scene } = this.#state;
    const { step, done } = this.#progress;
    const checks = lab.activity?.steps[step]?.checks ?? [];
    if (checks.length === 0 || done[step]) return;
    if ((sceneOfStep(lab, step) ?? scene).id !== scene.id) return;
    if (!this.#isMeasured && checks.some(({ type }) => MEASURED.has(type))) return;
    // Errors of instruments must not decide whether somebody has succeeded.
    const measure = (quantity: string) =>
      quantity === "time" ? this.readings.time : this.readings.exact(quantity);
    if (!checks.every((check) => checkHolds(check, scene, this.parts, measure))) return;
    const next = [...done];
    for (let index = 0; index <= step; index += 1) next[index] ??= false;
    next[step] = true;
    this.#progress = { step, done: next };
    this.steps.notify();
  }

  // ---- Inside ----

  #describe(
    change: Partial<Omit<WorkbenchState, "scene">> & {
      readonly scene?: string | Scene;
      readonly lab: Lab;
      readonly opened: number;
    },
  ): WorkbenchState {
    const { lab } = change;
    const wanted = typeof change.scene === "object" ? change.scene.id : change.scene;
    const scene = lab.scenes.find(({ id }) => id === wanted) ?? (lab.scenes[0] as Scene);
    const known = new Set(scene.parts.map(({ id }) => id));
    const old = change.selection ?? NOTHING;
    const kept = [...old].filter((id) => known.has(id));
    const selection = kept.length === old.size ? old : new Set(kept);
    const [only] = selection;
    const wire = change.wire;
    const wireStays =
      wire && scene.connections.some((ends) => wire.wire.every((end) => ends.includes(end)));
    return {
      lab,
      scene,
      selection,
      selected: selection.size === 1 ? scene.parts.find(({ id }) => id === only) : undefined,
      pinned: (change.pinned ?? false) && selection.size > 0,
      using: change.using ?? false,
      focus: change.focus !== undefined && known.has(change.focus) ? change.focus : undefined,
      wire: wireStays ? wire : undefined,
      tool: change.tool ?? SELECT,
      several: change.several ?? false,
      question: change.question,
      canUndo: this.#history.canUndo,
      canRedo: this.#history.canRedo,
      unsaved: this.#history.current !== this.#saved || this.#assets !== this.#savedAssets,
      opened: change.opened,
      problem: change.problem,
    };
  }

  #update(change: Partial<Omit<WorkbenchState, "scene">> & { readonly scene?: string }): void {
    const old = this.#state;
    // An error stays until the user has read it or has made another edit.
    const using = old.using && change.selection === undefined;
    const next = this.#describe({ ...old, using, ...change, lab: this.#present() });
    // A question is about the scene as it was when it was asked.
    this.#state = next.scene === old.scene ? next : { ...next, question: undefined };
    const { scene, lab } = this.#state;
    if (scene.id !== old.scene.id) {
      this.#clear();
      void this.#startScene();
    } else if (scene !== old.scene || lab.seed !== old.lab.seed) {
      void this.#changeScene();
    }
    this.changes.notify();
    if (lab.activity !== old.lab.activity) {
      // The author has changed it, so nobody knows any more what has been done.
      const last = lab.activity?.steps.length ?? 0;
      this.#progress = { step: Math.min(this.#progress.step, last), done: [] };
      this.steps.notify();
    }
    if (scene !== old.scene || lab.activity !== old.lab.activity) this.#checkActivity();
  }

  /** Quantities whose course over time is needed: by graphs, oscilloscopes and loudspeakers. */
  #graphed(): string[] {
    const { scene } = this.#state;
    const names = new Set<string>();
    const known = new Set(this.readings.plan(scene, this.parts).averages);
    for (const { type, x, y = [] } of scene.displays) {
      if (type !== "graph") continue;
      for (const name of [x, ...y]) if (name !== undefined && known.has(name)) names.add(name);
    }
    for (const part of scene.parts) {
      const definition = this.parts.find(part.type);
      const screen = definition && artFor(definition.type, definition.group, "iec")?.screen;
      for (const name of screen?.quantities ?? []) names.add(`${part.id}.${name}`);
      // The pitch of a loudspeaker is that of its current.
      if (definition && Object.hasOwn(definition.quantities, "soundLevel")) {
        names.add(`${part.id}.current`);
      }
    }
    return [...names];
  }

  #selection(): Selection {
    const recorded = this.#graphed();
    this.#recorded = JSON.stringify(recorded);
    this.recording.choose(recorded);
    const { speed } = this.runner.state;
    const { scene } = this.#state;
    // Faster than normal, loudspeakers are silent.
    const speaks =
      speed <= 1 &&
      scene.parts.some(({ type }) =>
        Object.hasOwn(this.parts.find(type)?.quantities ?? {}, "soundLevel"),
      );
    const interval = Math.round((1e9 * speed) / (speaks ? MOMENTS_FOR_SOUND : MOMENTS));
    const { names, averages, combined } = this.readings.plan(scene, this.parts);
    return { quantities: [], names, averages, combined, recorded, interval };
  }

  async #startScene(): Promise<void> {
    this.#engineScene = "";
    this.recording.clear();
    await this.#sendScene((scene, selection) => this.runner.reset(scene, selection));
  }

  /** Moving a part on the bench does not concern the engine, so nothing is sent. */
  async #changeScene(): Promise<void> {
    await this.#sendScene((scene, selection) => this.runner.apply(scene, selection));
  }

  async #sendScene(send: Runner["apply"]): Promise<void> {
    const { lab, scene } = this.#state;
    try {
      const input = toEngineScene(lab, scene, this.parts);
      const text = JSON.stringify(input);
      if (text === this.#engineScene) {
        if (JSON.stringify(this.#graphed()) !== this.#recorded) {
          await this.runner.select(this.#selection());
        }
        return;
      }
      this.#engineScene = text;
      this.#outdated = this.runner.state.averages;
      await send(input, this.#selection());
      this.#explainSoon();
    } catch (error) {
      if (!(error instanceof LabError)) throw error;
      this.#engineScene = "";
      this.runner.fail(error);
    }
  }
}
