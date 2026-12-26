import { vi } from "vitest";
import { withRow } from "../../apps/web/src/logic/displays.ts";
import { type GraphData, SeriesSource } from "../../apps/web/src/logic/series.ts";
import { setting } from "../../apps/web/src/logic/setting.ts";
import { removeParts } from "../../apps/web/src/logic/wiring.ts";
import { Workbench } from "../../apps/web/src/workbench.ts";
import { createServer } from "../../packages/engine-client/src/index.ts";
import { loadEngines } from "../../packages/engine-client/src/node.ts";
import {
  type Command,
  type Lab,
  type Part,
  type Point,
  type Scene,
  splitEnd,
  standardParts,
  type Value,
} from "../../packages/model/src/index.ts";

const engines = await loadEngines();
/** The app draws 60 pictures per second. A few less make no difference here. */
const FRAME = 20;

let clock = 1000;
vi.spyOn(performance, "now").mockImplementation(() => clock);

/**
 * Somebody who works through an activity. Uses the workbench of the app, so what counts
 * as done is what the app says. Only the screen is missing.
 */
export class Student {
  readonly workbench: Workbench;
  /** Codes of all problems that the app has reported in the present step, with the part. */
  readonly problems = new Set<string>();
  readonly #series: SeriesSource;
  /** How many times "Run" had to be pressed, because the lab stood still. */
  starts = 0;
  #isStopped = true;
  /** How fast time goes on where the activity does not say it. */
  readonly #speed: number;

  private constructor(lab: Lab, speed: number) {
    this.#speed = speed;
    const server = createServer(
      async () => engines,
      () => clock,
    );
    this.workbench = new Workbench(lab, standardParts, {
      request: (name, input) => server(name, input),
    });
    this.#series = new SeriesSource(this.workbench.recording, standardParts);
  }

  static async open(lab: Lab, speed = 1): Promise<Student> {
    const student = new Student(lab, speed);
    await student.settle();
    return student;
  }

  get scene(): Scene {
    return this.workbench.getState().scene;
  }

  part(id: string): Part {
    const part = this.scene.parts.find((one) => one.id === id);
    if (!part) throw new Error(`There is no ${id}.`);
    return part;
  }

  isDone(step: number): boolean {
    return this.workbench.getProgress().done[step] === true;
  }

  async goTo(step: number): Promise<void> {
    this.problems.clear();
    const { id } = this.scene;
    this.workbench.goToStep(step);
    if (this.scene.id !== id) this.stop();
    await this.settle();
  }

  // ---- What hands do ----

  async do(...commands: readonly Command[]): Promise<void> {
    if (!this.workbench.run(commands)) {
      throw new Error(`Refused: ${String(this.workbench.getState().problem)}`);
    }
    await this.settle();
  }

  /** Clicks a switch or another part that can be operated. */
  async click(...ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      if (!this.workbench.operate(id)) throw new Error(`${id} cannot be operated.`);
    }
    await this.settle();
  }

  /** Types a value, moves a slider or chooses something in the properties. */
  set(id: string, name: string, value: Value): Promise<void> {
    return this.do(...setting(this.scene, standardParts, this.part(id), name, value));
  }

  /** Connects pairs of ends, given as "battery1.plus lamp1.a". */
  wire(...pairs: readonly string[]): Promise<void> {
    return this.do(...pairs.map((pair) => this.#wire("connect", pair)));
  }

  unwire(...pairs: readonly string[]): Promise<void> {
    return this.do(...pairs.map((pair) => this.#wire("disconnect", pair)));
  }

  #wire(command: "connect" | "disconnect", pair: string): Command {
    const [from = "", to = ""] = pair.split(" ");
    return { command, scene: this.scene.id, from, to };
  }

  /** Takes a part from the library. The library or the tray of the scene must have it. */
  async add(id: string, type: string, at: Point = [0, -120], props = {}): Promise<void> {
    const { tray } = this.scene;
    if (tray && !tray.includes(`circuit.${type}`)) throw new Error(`The tray has no ${type}.`);
    await this.do({
      command: "addPart",
      scene: this.scene.id,
      id,
      type: `circuit.${type}`,
      at,
      props,
    });
  }

  /** Drops a part from the library on a wire. It becomes part of that. */
  async insert(id: string, type: string, wire: string, ends = ["a", "b"], props = {}) {
    const [from = "", to = ""] = wire.split(" ");
    const scene = this.scene.id;
    await this.do(
      { command: "disconnect", scene, from, to },
      { command: "addPart", scene, id, type: `circuit.${type}`, at: [0, -120], props },
      { command: "connect", scene, from, to: `${id}.${ends[0]}` },
      { command: "connect", scene, from: `${id}.${ends[1]}`, to },
    );
  }

  /** Drops a part of another type on this one. */
  replace(id: string, type: string, by: string): Promise<void> {
    const command = "replacePart";
    return this.do({ command, scene: this.scene.id, part: id, type: `circuit.${type}`, id: by });
  }

  remove(...ids: readonly string[]): Promise<void> {
    return this.do(...removeParts(this.scene, ids));
  }

  /** "Record a row" */
  record(table = "table1"): Promise<void> {
    const display = this.scene.displays.find(({ id }) => id === table);
    if (!display) throw new Error(`There is no ${table}.`);
    const next = withRow(display, (name) =>
      name === "time" ? this.workbench.readings.time : this.read(name),
    );
    return this.do({ command: "setDisplay", scene: this.scene.id, display: next });
  }

  /** The numbers in a row of a table. The first row is 0. */
  row(index: number, table = "table1"): Record<string, number> {
    const display = this.scene.displays.find(({ id }) => id === table);
    const row = display?.rows?.[index];
    if (!row) throw new Error(`${table} has no row ${index}.`);
    return Object.fromEntries((display.columns ?? []).map(({ id }, i) => [id, Number(row[i])]));
  }

  // ---- Time ----

  /** The next time, "Run" has to be pressed. */
  stop(): void {
    this.#isStopped = true;
  }

  /** Lets the lab run for so many simulated seconds, or until everybody can read the numbers. */
  async run(wanted: number, speed = this.#speed): Promise<void> {
    if (this.#isStopped) this.starts += 1;
    this.#isStopped = false;
    const seconds = speed > 1 ? Math.max(wanted, 0.3 * speed) : wanted;
    const { runner } = this.workbench;
    if (runner.state.speed !== speed) this.workbench.setSpeed(speed);
    await this.settle();
    runner.play();
    await runner.frame(clock);
    const end = runner.state.time + seconds * 1e9;
    while (runner.state.time < end - 1) {
      const left = (end - runner.state.time) / 1e6 / speed;
      clock += Math.min(FRAME, left);
      await runner.frame(clock);
      this.#look();
      if (runner.state.error) throw new Error(runner.state.error.message);
    }
    // A last look, so that numbers are those of the end.
    clock += 100;
    runner.pause();
    this.#look();
  }

  async reset(): Promise<void> {
    this.stop();
    this.workbench.reset();
    await this.settle();
  }

  // ---- What eyes see ----

  /** What an instrument shows, or the present value of anything that can be measured. */
  read(quantity: string): number {
    const value = this.workbench.readings.exact(quantity);
    if (value === undefined) throw new Error(`${quantity} cannot be measured.`);
    return value;
  }

  /** A value that is set. */
  prop(name: string): number {
    const [id, key] = splitEnd(name);
    const part = this.part(id);
    const prop = standardParts.find(part.type)?.props[key];
    return Number(part.props[key] ?? prop?.default);
  }

  graph(id = "graph1"): GraphData {
    const display = this.scene.displays.find((one) => one.id === id);
    if (!display) throw new Error(`There is no ${id}.`);
    return this.#series.read(this.scene, this.workbench.getState().lab.seed, display);
  }

  /** The value of a line in a graph where x has this value for the first time. */
  at(line: string, x: number, id = "graph1"): number {
    const { x: across, lines } = this.graph(id);
    const values = lines.find(({ name }) => name === line)?.values;
    if (!values) throw new Error(`The graph has no ${line}.`);
    for (let i = 1; i < across.values.length; i += 1) {
      const [before = 0, after = 0] = [across.values[i - 1], across.values[i]];
      if (before === after || (before - x) * (after - x) > 0) continue;
      const [low = 0, high = 0] = [values[i - 1], values[i]];
      return low + ((high - low) * (x - before)) / (after - before);
    }
    throw new Error(`The graph never reaches ${x}.`);
  }

  /** Everything that a line in a graph shows, between two moments. */
  line(name: string, from = 0, to = Number.POSITIVE_INFINITY, id = "graph1"): number[] {
    const { moments, lines } = this.graph(id);
    const values = lines.find((one) => one.name === name)?.values ?? [];
    return values.filter((_, i) => (moments[i] ?? 0) >= from && (moments[i] ?? 0) <= to);
  }

  #look(): void {
    for (const { code, part } of this.workbench.getShown().notices) {
      this.problems.add(`${code.replace("circuit.", "")} ${part}`);
    }
  }

  /** The engine answers in the background. */
  async settle(): Promise<void> {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
    this.#look();
  }
}
