import { EngineFailure, type EngineLink, Runner, type RunnerState } from "@lab/engine-client";
import {
  applyCommands,
  type Command,
  History,
  type Lab,
  LabError,
  type LabFile,
  type LocalText,
  type Part,
  type Registry,
  type Scene,
  toEngineScene,
} from "@lab/model";
import { quantitiesOf } from "@lab/render";

export interface WorkbenchState {
  readonly lab: Lab;
  readonly scene: Scene;
  readonly selection: Part | undefined;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly unsaved: boolean;
  /** Counts opened labs, so the view can show each one from the start. */
  readonly opened: number;
  /** Why the last action was refused. */
  readonly problem: unknown;
}

/** Lets React follow a value that lives outside it. */
class Listeners {
  readonly #all = new Set<() => void>();
  readonly subscribe = (listener: () => void) => {
    this.#all.add(listener);
    return () => void this.#all.delete(listener);
  };
  notify(): void {
    for (const listener of this.#all) listener();
  }
}

export function emptyLab(title: LocalText): Lab {
  return {
    format: "lab",
    version: 1,
    title,
    level: "starter",
    seed: 1,
    scenes: [
      { id: "scene1", subject: "bench", settings: {}, parts: [], connections: [], displays: [] },
    ],
  };
}

/** The open lab, everything that can be done to it, and the running simulation. */
export class Workbench {
  readonly runner: Runner;
  readonly parts: Registry;
  readonly changes = new Listeners();
  readonly runs = new Listeners();
  /** Like `runs`, but at most ten times per second while running. */
  readonly readings = new Listeners();
  #lastReading = 0;
  #history: History;
  #assets: LabFile["assets"] = new Map();
  #saved: Lab;
  #state: WorkbenchState;
  /** What the engine is working on, to notice when it has to change. */
  #engineScene = "";

  constructor(lab: Lab, parts: Registry, link: EngineLink) {
    this.parts = parts;
    this.runner = new Runner(link, () => {
      this.runs.notify();
      const now = performance.now();
      if (this.runner.state.running && now - this.#lastReading < 100) return;
      this.#lastReading = now;
      this.readings.notify();
    });
    this.#history = new History(lab);
    this.#saved = lab;
    this.#state = this.#describe(undefined, undefined, 0);
    void this.#startScene();
  }

  readonly getState = (): WorkbenchState => this.#state;
  readonly getRun = (): RunnerState => this.runner.state;

  get file(): LabFile {
    return { lab: this.#history.current, assets: this.#assets };
  }

  /** Makes one edit, which can be undone in one step. Returns false if refused. */
  run(commands: readonly Command[], group?: string): boolean {
    try {
      const { lab, created } = applyCommands(this.#history.current, commands, this.parts);
      this.#history.push(lab, group);
      this.#setProblem(undefined);
      const added = created.at(-1);
      if (added === undefined) this.#update();
      else if (lab.scenes.some((scene) => scene.id === added)) this.#update({ scene: added });
      else this.#update({ selection: added });
      return true;
    } catch (error) {
      this.report(error);
      return false;
    }
  }

  undo(): void {
    this.#history.undo();
    this.#setProblem(undefined);
    this.#update();
  }

  redo(): void {
    this.#history.redo();
    this.#setProblem(undefined);
    this.#update();
  }

  /** Replaces the whole lab. The caller first asks about unsaved changes. */
  open({ lab, assets }: LabFile): void {
    this.#history = new History(lab);
    this.#assets = assets;
    this.#saved = lab;
    this.#state = this.#describe(undefined, undefined, this.#state.opened + 1);
    this.changes.notify();
    this.runner.clear();
    void this.#startScene();
  }

  markSaved(): void {
    this.#saved = this.#history.current;
    // One undo must not go past the saved state.
    this.#history.endGroup();
    this.#update();
  }

  select(id: string | undefined): void {
    if (id === this.#state.selection?.id) return;
    this.#history.endGroup();
    this.#update({ selection: id });
  }

  showScene(id: string): void {
    this.#history.endGroup();
    this.#update({ scene: id });
  }

  report(problem: unknown): void {
    if (!(problem instanceof LabError || problem instanceof EngineFailure)) console.error(problem);
    this.#setProblem(problem);
  }

  dismissProblem(): void {
    this.#setProblem(undefined);
  }

  /** Back to time zero, exactly as before the first run. */
  reset(): void {
    void this.#startScene();
  }

  #setProblem(problem: unknown): void {
    this.#state = { ...this.#state, problem };
    this.changes.notify();
  }

  #describe(
    sceneId: string | undefined,
    selection: string | undefined,
    opened: number,
  ): WorkbenchState {
    const lab = this.#history.current;
    const scene = lab.scenes.find(({ id }) => id === sceneId) ?? (lab.scenes[0] as Scene);
    return {
      lab,
      scene,
      selection: scene.parts.find(({ id }) => id === selection),
      canUndo: this.#history.canUndo,
      canRedo: this.#history.canRedo,
      unsaved: lab !== this.#saved,
      opened,
      problem: undefined,
    };
  }

  #update(change: { scene?: string; selection?: string | undefined } = {}): void {
    const old = this.#state;
    const { problem } = old;
    const selection = "selection" in change ? change.selection : old.selection?.id;
    // Errors stay until the user has read them or has made another edit.
    const next = this.#describe(change.scene ?? old.scene.id, selection, old.opened);
    this.#state = { ...next, problem };
    this.changes.notify();
    if (this.#state.scene.id !== old.scene.id) {
      this.runner.clear();
      void this.#startScene();
    } else if (this.#state.scene !== old.scene || this.#state.lab.seed !== old.lab.seed) {
      void this.#changeScene();
    }
  }

  async #startScene(): Promise<void> {
    this.#engineScene = "";
    await this.#sendScene((scene, names) => this.runner.reset(scene, names));
  }

  /** Moving a part on the bench does not concern the engine, so nothing is sent. */
  async #changeScene(): Promise<void> {
    await this.#sendScene((scene, names) => this.runner.apply(scene, names));
  }

  async #sendScene(send: Runner["apply"]): Promise<void> {
    const { lab, scene } = this.#state;
    try {
      const input = toEngineScene(lab, scene, this.parts);
      const text = JSON.stringify(input);
      if (text === this.#engineScene) return;
      this.#engineScene = text;
      await send(input, quantitiesOf(scene, this.parts));
    } catch (error) {
      if (!(error instanceof LabError)) throw error;
      this.#engineScene = "";
      this.runner.fail(error);
    }
  }
}
