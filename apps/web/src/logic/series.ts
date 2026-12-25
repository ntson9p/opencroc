import type { Recording } from "@lab/engine-client";
import {
  cellsOf,
  type Display,
  hasErrors,
  type Registry,
  readingOf,
  type Scene,
  splitEnd,
} from "@lab/model";

/** The values of one quantity at all moments. */
export interface Series {
  /** Such as "lamp1.current", "table1.c2" or "time". */
  readonly name: string;
  readonly unit: string;
  readonly values: readonly number[];
}

/** Everything that one graph shows. */
export interface GraphData {
  /** Never goes back: simulated seconds, or rows of a table. Cursor and marks stay at one of these. */
  readonly moments: readonly number[];
  readonly x: Series;
  readonly lines: readonly Series[];
  /** The points come from a table. They are few, and nothing is known between them. */
  readonly dots: boolean;
}

const NOTHING: readonly number[] = [];

/** The unit in which a quantity or a column of a table is stored. */
export function unitOf(scene: Scene, parts: Registry, name: string): string {
  if (name === "time") return "s";
  const [id, key] = splitEnd(name);
  const column = scene.displays
    .find((display) => display.id === id)
    ?.columns?.find((one) => one.id === key);
  if (column) return column.from ? unitOf(scene, parts, column.from) : (column.unit ?? "");
  const part = scene.parts.find((one) => one.id === id);
  return (part && parts.find(part.type)?.quantities[key]?.unit) ?? "";
}

/** Collects the points of graphs, from the recording or from a table. */
export class SeriesSource {
  readonly #recording: Recording;
  readonly #parts: Registry;
  /** Readings with the errors of instruments. Working them out is slow, so they are kept. */
  readonly #read = new WeakMap<
    readonly number[],
    { scene: Scene; seed: number; values: number[] }
  >();
  #cells = new WeakMap<Display, (number | undefined)[][]>();

  constructor(recording: Recording, parts: Registry) {
    this.#recording = recording;
    this.#parts = parts;
  }

  read(scene: Scene, seed: number, display: Display): GraphData {
    const { x = "time", y = [] } = display;
    const table = scene.displays.find(
      ({ id, columns }) => columns !== undefined && y.some((name) => splitEnd(name)[0] === id),
    );
    const series = (name: string): Series => ({
      name,
      unit: unitOf(scene, this.#parts, name),
      values: table ? this.#column(table, name) : this.#recorded(scene, seed, name),
    });
    const lines = y.map(series);
    if (!table) return { moments: this.#recording.times, x: series(x), lines, dots: false };
    const rows = (table.rows ?? []).map((_, index) => index + 1);
    const across = series(x);
    // Without another choice, the rows are simply counted.
    const counted = { name: "", unit: "", values: rows };
    return { moments: rows, x: across.values.length > 0 ? across : counted, lines, dots: true };
  }

  #column(table: Display, name: string): readonly number[] {
    const [id, key] = splitEnd(name);
    const place = table.columns?.findIndex((column) => column.id === key) ?? -1;
    if (id !== table.id || place < 0) return NOTHING;
    let cells = this.#cells.get(table);
    if (!cells) {
      cells = cellsOf(table);
      this.#cells.set(table, cells);
    }
    return cells.map((row) => row[place] ?? Number.NaN);
  }

  #recorded(scene: Scene, seed: number, name: string): readonly number[] {
    const { times } = this.#recording;
    if (name === "time") return times;
    const exact = this.#recording.values(name);
    if (!hasErrors(scene)) return exact;
    let read = this.#read.get(exact);
    if (read?.scene.settings !== scene.settings || read.seed !== seed) {
      read = { scene, seed, values: [] };
      this.#read.set(exact, read);
    }
    const { values } = read;
    for (let i = values.length; i < exact.length; i += 1) {
      const nanos = Math.round((times[i] ?? 0) * 1e9);
      values.push(readingOf(exact[i] ?? Number.NaN, scene, seed, name, nanos));
    }
    return values;
  }
}
