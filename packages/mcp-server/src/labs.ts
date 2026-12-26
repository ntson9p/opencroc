import { randomBytes } from "node:crypto";
import type { EngineModule } from "@lab/engine-client";
import type { Lab, LabFile, Registry } from "@lab/model";
import type { LooseParts } from "./commands.ts";
import { fail } from "./problem.ts";
import { Simulation } from "./simulation.ts";
import { Queue } from "./work.ts";

/** A lab in memory, with the clocks of its scenes. */
export class OpenLab {
  readonly handle: string;
  readonly queue = new Queue();
  /** Images by name. */
  readonly assets: LabFile["assets"];
  /** Whether it may contain texts of somebody else. */
  readonly foreign: boolean;
  readonly #simulations = new Map<string, Simulation>();
  readonly #create: () => Simulation;
  lab: Lab;
  version = 1;
  /** Which view has made each change, beginning with version 2. Nothing if it was the agent. */
  readonly #authors: (string | undefined)[] = [];
  loose: LooseParts = new Map();

  constructor(
    handle: string,
    { lab, assets }: LabFile,
    foreign: boolean,
    create: () => Simulation,
  ) {
    this.handle = handle;
    this.lab = lab;
    this.assets = assets;
    this.foreign = foreign;
    this.#create = create;
  }

  /** The clock of this scene. */
  simulation(scene: string): Simulation {
    let simulation = this.#simulations.get(scene);
    if (!simulation) {
      simulation = this.#create();
      this.#simulations.set(scene, simulation);
    }
    return simulation;
  }

  /** A clock at 0, for trying something without a change to this lab. */
  copy(): Simulation {
    return this.#create();
  }

  /** Whether nobody except this view has changed the lab since this version. */
  isKnown(version: number | undefined, view: string | undefined): boolean {
    if (version === undefined || version < 1) return false;
    const authors = this.#authors.slice(version - 1);
    return authors.every((author) => author !== undefined && author === view);
  }

  /** Takes over what an edit has made. */
  change(lab: Lab, loose: LooseParts, view?: string): void {
    this.#authors.push(view);
    this.lab = lab;
    this.loose = loose;
    this.version += 1;
    const scenes = new Set(lab.scenes.map(({ id }) => id));
    for (const id of this.#simulations.keys()) if (!scenes.has(id)) this.#simulations.delete(id);
  }
}

/** All labs that the agent has made or opened. Nothing is kept when the program ends. */
export class Labs {
  readonly #labs = new Map<string, OpenLab>();
  readonly #most: number;
  readonly #create: () => Simulation;

  constructor(most: number, load: () => Promise<EngineModule>, parts: Registry) {
    this.#most = most;
    this.#create = () => new Simulation(load, parts);
  }

  add(file: LabFile, foreign: boolean): OpenLab {
    // Somebody else's handle must not be guessed, in case that a chat app shares this program.
    const open = new OpenLab(`lab-${randomBytes(5).toString("hex")}`, file, foreign, this.#create);
    this.#labs.set(open.handle, open);
    for (const handle of this.#labs.keys()) {
      if (this.#labs.size <= this.#most) break;
      this.#labs.delete(handle);
    }
    return open;
  }

  has(handle: string): boolean {
    return this.#labs.has(handle);
  }

  find(handle: string): OpenLab {
    const open = this.#labs.get(handle);
    if (!open) {
      if (/\.(lab|json)$/i.test(handle)) {
        return fail(
          `"${handle.slice(0, 100)}" is a file, not a lab that is open. Open it with create_lab and "file". Its reply has the name of the lab.`,
        );
      }
      return fail(
        `There is no lab "${handle.slice(0, 40)}". Labs are kept until this program ends, and only the ${this.#most} used last. Make one with create_lab.`,
      );
    }
    // The one used last is the last one to go.
    this.#labs.delete(handle);
    this.#labs.set(handle, open);
    return open;
  }
}
