import { type Column, cellsOf, type Display } from "@lab/model";
import { describe, expect, test } from "vitest";
import {
  freeColumn,
  graphOf,
  newTable,
  toCsv,
  withAcross,
  withCell,
  withColumn,
  withLine,
  withoutColumn,
  withoutLine,
  withoutRow,
  withRow,
} from "../src/logic/displays.ts";
import { add, labOf, run, sceneOf } from "./helpers.ts";

const lamp = labOf(add("lamp1", "lamp", [0, 0]), add("cell1", "cell", [100, 0]));
const table = run(
  lamp,
  {
    command: "addDisplay",
    scene: "scene1",
    display: { id: "table1", ...newTable(["lamp1.voltage", "lamp1.current"]) },
  },
  {
    command: "addDisplay",
    scene: "scene1",
    display: { id: "graph1", type: "graph", x: "time", y: ["lamp1.current"] },
  },
);
const displayIn = (lab: typeof table, id: string) =>
  sceneOf(lab).displays.find((one) => one.id === id) as Display;
const scene = sceneOf(table);
const graph = displayIn(table, "graph1");

describe("WB-32 lines of a graph", () => {
  test("up to eight lines, none twice", () => {
    const names = ["voltage", "power", "temperature", "brightness", "broken"];
    let next = graph;
    for (const name of names) next = withLine(scene, next, `lamp1.${name}`);
    for (const name of ["voltage", "current", "power"])
      next = withLine(scene, next, `cell1.${name}`);
    expect(next.y).toHaveLength(8);
    expect(withLine(scene, next, "lamp1.current")).toBe(next);
    run(table, { command: "setDisplay", scene: "scene1", display: next });
  });

  test("a column of a table replaces lines of the running lab, and the other way round", () => {
    const fromTable = withLine(scene, { ...graph, fit: "line", theory: ["x"] }, "table1.c3");
    expect(fromTable).toEqual({ id: "graph1", type: "graph", x: "table1.c1", y: ["table1.c3"] });
    run(table, { command: "setDisplay", scene: "scene1", display: fromTable });
    expect(withLine(scene, fromTable, "table1.c2").y).toEqual(["table1.c3", "table1.c2"]);
    expect(withLine(scene, fromTable, "lamp1.power")).toMatchObject({
      x: "time",
      y: ["lamp1.power"],
    });
  });

  test("another quantity across keeps the lines that fit to it", () => {
    expect(withAcross(scene, graph, "lamp1.voltage")).toMatchObject({
      x: "lamp1.voltage",
      y: ["lamp1.current"],
    });
    expect(withAcross(scene, graph, "table1.c2")).toMatchObject({
      x: "table1.c2",
      y: ["table1.c1"],
    });
  });

  test("a graph without lines goes", () => {
    expect(withoutLine(graph, "lamp1.current")).toBeUndefined();
    expect(withoutLine({ ...graph, y: ["a.b", "c.d"] }, "a.b")?.y).toEqual(["c.d"]);
  });

  test("a quantity joins the present graph, or gets the first one", () => {
    expect(graphOf(scene, "lamp1.power")).toMatchObject({
      command: "setDisplay",
      display: { id: "graph1", y: ["lamp1.current", "lamp1.power"] },
    });
    const command = graphOf(sceneOf(lamp), "lamp1.power");
    expect(command).toMatchObject({ command: "addDisplay", display: { y: ["lamp1.power"] } });
    run(lamp, command);
  });
});

describe("WB-34 tables", () => {
  const start = displayIn(table, "table1");
  test("a row holds the present readings, and typed columns wait for a number", () => {
    const more = withColumn(start, { id: "c4", unit: "cm" });
    const read = { time: 1.5, "lamp1.voltage": 6 } as Record<string, number>;
    const filled = withRow(more, (name) => read[name]);
    expect(filled.rows).toEqual([[1.5, 6, null, null]]);
    expect(withCell(filled, 0, 3, 12).rows).toEqual([[1.5, 6, null, 12]]);
    expect(withoutRow(filled, 0).rows).toEqual([]);
    run(table, { command: "setDisplay", scene: "scene1", display: filled });
  });

  test("a calculated column follows the others", () => {
    const resistance: Column = { id: "c4", formula: "c2/c3", unit: "Ω" };
    const read = { time: 0, "lamp1.voltage": 6, "lamp1.current": 0.2 } as Record<string, number>;
    const filled = withRow(withColumn(start, resistance), (name) => read[name]);
    expect(cellsOf(filled)[0]?.[3]).toBeCloseTo(30, 12);
  });

  test("a column that measures something else forgets its numbers, a renamed one keeps them", () => {
    const filled = { ...start, rows: [[1, 2, 3]] };
    expect(withColumn(filled, { id: "c2", from: "lamp1.power" }).rows).toEqual([[1, null, 3]]);
    const renamed = { id: "c2", from: "lamp1.voltage", name: { en: "U" } };
    expect(withColumn(filled, renamed).rows).toEqual([[1, 2, 3]]);
  });

  test("columns can go, but not the last one", () => {
    const filled = { ...start, rows: [[1, 2, 3]] };
    const less = withoutColumn(filled, "c2");
    expect(less).toMatchObject({ columns: [{ id: "c1" }, { id: "c3" }], rows: [[1, 3]] });
    expect(freeColumn(less?.columns ?? [])).toBe("c2");
    expect(withoutColumn({ ...start, columns: [{ id: "c1" }], rows: [] }, "c1")).toBeUndefined();
  });

  test("a full table takes no more rows", () => {
    const full = { ...start, rows: Array.from({ length: 1000 }, () => [0, 0, 0]) };
    expect(withRow(full, () => 1)).toBe(full);
  });

  test("CSV files follow the language, and run nothing in a spreadsheet", () => {
    const rows = [
      [0.5, 1e-7],
      [undefined, -3],
    ];
    expect(toCsv(["U (V)", "a,b"], rows, ".")).toBe('\uFEFFU (V),"a,b"\r\n0.5,1e-7\r\n,-3\r\n');
    expect(toCsv(["Hiệu điện thế", 'say "x"'], rows, ",")).toBe(
      '\uFEFFHiệu điện thế;"say ""x"""\r\n0,5;1e-7\r\n;-3\r\n',
    );
    expect(toCsv(["=HYPERLINK(1)"], [], ".")).toContain("'=HYPERLINK(1)");
  });
});
