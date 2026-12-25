import type { Column, Command, Display, Scene } from "@lab/model";
import { LIMITS, splitEnd } from "@lab/model";

export const isGraph = (display: Display): boolean => display.type === "graph";

/** The table to which a name like "table1.c2" belongs. */
export const tableOf = (scene: Scene, name: string): Display | undefined =>
  scene.displays.find((one) => one.type === "table" && one.id === splitEnd(name)[0]);

/**
 * Adds a line to a graph. All lines come either from the running lab or from
 * one table, so another kind of line takes the place of the old ones.
 */
export function withLine(scene: Scene, graph: Display, name: string): Display {
  const { y = [] } = graph;
  if (y.includes(name)) return graph;
  const table = tableOf(scene, name);
  const same = y.every((one) => tableOf(scene, one) === table);
  if (same && y.length >= LIMITS.lines) return graph;
  if (same && y.length > 0) return { ...graph, y: [...y, name] };
  const first = table?.columns?.find(({ id }) => `${table.id}.${id}` !== name);
  const { fit: _fit, theory: _theory, ...rest } = graph;
  return { ...rest, x: first && table ? `${table.id}.${first.id}` : "time", y: [name] };
}

/** Returns nothing if this was the last line. */
export function withoutLine(graph: Display, name: string): Display | undefined {
  const y = graph.y?.filter((one) => one !== name) ?? [];
  return y.length === 0 ? undefined : { ...graph, y };
}

/** Another quantity across. Lines that do not fit to it go. */
export function withAcross(scene: Scene, graph: Display, x: string): Display {
  const table = tableOf(scene, x);
  const y = graph.y?.filter((name) => tableOf(scene, name) === table) ?? [];
  if (y.length > 0) return { ...graph, x, y };
  const column = table?.columns?.find(({ id }) => `${table.id}.${id}` !== x) ?? table?.columns?.[0];
  return table && column ? { ...graph, x, y: [`${table.id}.${column.id}`] } : { ...graph, x };
}

/** Shows a quantity in the last graph that has room, or in a new one. */
export function graphOf(scene: Scene, name: string): Command {
  const graph = scene.displays.findLast(
    ({ type, y = [], x = "time" }) =>
      type === "graph" &&
      x === "time" &&
      y.length < LIMITS.lines &&
      y.every((one) => !tableOf(scene, one)),
  );
  return graph
    ? { command: "setDisplay", scene: scene.id, display: withLine(scene, graph, name) }
    : { command: "addDisplay", scene: scene.id, display: { type: "graph", x: "time", y: [name] } };
}

/** The lowest number that no column has. */
export function freeColumn(columns: readonly Column[]): string {
  let number = 1;
  while (columns.some(({ id }) => id === `c${number}`)) number += 1;
  return `c${number}`;
}

/** A table with one column for each quantity, or two empty ones. */
export function newTable(quantities: readonly string[]) {
  const columns =
    quantities.length > 0
      ? ["time", ...quantities].map((from, index) => ({ id: `c${index + 1}`, from }))
      : [{ id: "c1" }, { id: "c2" }];
  return { type: "table", columns, rows: [] };
}

/** Stores what the instruments show now. Typed columns stay empty for the moment. */
export function withRow(table: Display, read: (quantity: string) => number | undefined): Display {
  const { columns = [], rows = [] } = table;
  if (rows.length >= LIMITS.rows) return table;
  const row = columns.map(({ from }) => (from === undefined ? null : (read(from) ?? null)));
  return { ...table, rows: [...rows, row] };
}

export const withoutRow = (table: Display, index: number): Display => ({
  ...table,
  rows: table.rows?.filter((_, place) => place !== index) ?? [],
});

export function withCell(
  table: Display,
  row: number,
  column: number,
  value: number | null,
): Display {
  const rows = table.rows?.map((cells, place) =>
    place === row ? cells.map((cell, at) => (at === column ? value : cell)) : cells,
  );
  return { ...table, rows: rows ?? [] };
}

/** Adds a column at the end, or replaces the one with the same name. */
export function withColumn(table: Display, column: Column): Display {
  const { columns = [], rows = [] } = table;
  const place = columns.findIndex(({ id }) => id === column.id);
  if (place < 0) {
    return { ...table, columns: [...columns, column], rows: rows.map((row) => [...row, null]) };
  }
  const old = columns[place];
  // Numbers of another quantity would be wrong in this column.
  const keeps = old?.from === column.from && column.formula === undefined;
  return {
    ...table,
    columns: columns.map((one, index) => (index === place ? column : one)),
    rows: keeps ? rows : rows.map((row) => row.map((cell, at) => (at === place ? null : cell))),
  };
}

/** Returns nothing if this was the last column. */
export function withoutColumn(table: Display, id: string): Display | undefined {
  const { columns = [], rows = [] } = table;
  const place = columns.findIndex((column) => column.id === id);
  if (columns.length <= 1 || place < 0) return undefined;
  const others = <Item>(list: readonly Item[]) => list.filter((_, index) => index !== place);
  return { ...table, columns: others(columns), rows: rows.map(others) };
}

/** Numbers and names for a spreadsheet, in the number format of the language. */
export function toCsv(
  header: readonly string[],
  rows: readonly (readonly (number | undefined)[])[],
  decimal: "." | ",",
): string {
  const separator = decimal === "," ? ";" : ",";
  const name = (text: string) => {
    // Spreadsheets would run a name that looks like a formula.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",;\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const cell = (value: number | undefined) =>
    value === undefined || !Number.isFinite(value) ? "" : String(value).replace(".", decimal);
  const lines = [header.map(name), ...rows.map((row) => row.map(cell))];
  // The mark at the start tells Excel that this is Unicode.
  return `\uFEFF${lines.map((line) => line.join(separator)).join("\r\n")}\r\n`;
}
