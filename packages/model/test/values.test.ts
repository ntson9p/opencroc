import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  cellsOf,
  hasErrors,
  KELVINS,
  parseFormula,
  parseQuantity,
  readingOf,
  type Scene,
  scaled,
  unitAfter,
} from "../src/index.ts";
import { emptyLab } from "./helpers.ts";

describe("WB-08 typing values", () => {
  test.each([
    ["4k7", "Ω", 4700],
    ["4,7k", "Ω", 4700],
    ["4.7 kΩ", "Ω", 4700],
    ["4K7", "Ω", 4700],
    ["2R2", "Ω", 2.2],
    ["10 ohm", "Ω", 10],
    ["0.1 M", "Ω", 100_000],
    ["1M5", "Ω", 1_500_000],
    ["10 µF", "F", 10e-6],
    ["10 μF", "F", 10e-6],
    ["10u", "F", 10e-6],
    ["4n7", "F", 4.7e-9],
    ["100pF", "F", 100e-12],
    ["20 mA", "A", 0.02],
    ["20ma", "A", 0.02],
    ["-1.5", "V", -1.5],
    ["−1,5 V", "V", -1.5],
    ["1e3", "V", 1000],
    ["50 Hz", "Hz", 50],
    ["1 kHz", "Hz", 1000],
    ["25", "K", 298.15],
    ["25 °C", "K", 298.15],
    ["-40", "K", 233.15],
    ["0.5", "", 0.5],
    ["5 %", "", 0.05],
    ["100", "J/K", 100],
    ["90 °", "°", 90],
    [".5", "V", 0.5],
    // Whole units behind a prefix in the middle.
    ["4k7 Ω", "Ω", 4700],
    ["4k7ohm", "Ω", 4700],
    ["2M2 Hz", "Hz", 2.2e6],
    // Prefixes stand before every unit, and before none.
    ["5 k", "", 5000],
    ["100k", "", 1e5],
    ["0.5 MV/s", "V/s", 5e5],
    ["2 kJ/K", "J/K", 2000],
    ["3 m/s", "m/s", 3],
    ["30 mm/s", "m/s", 0.03],
    ["5 m", "m", 5],
    ["5 M", "m", 5e6],
    ["30 mm", "m", 0.03],
    ["5 mm", "mm", 5],
    ["3950", KELVINS, 3950],
    ["3950 K", KELVINS, 3950],
    ["300 K", "K", 300],
  ])("%s in a field in %s", (text, unit, value) => {
    expect(parseQuantity(text, unit)).toBe(value);
  });

  test.each([
    ["", "V"],
    ["abc", "V"],
    ["5 A", "V"],
    ["5 mm", "V"],
    ["1.000,5", "V"],
    ["1,000,000", "V"],
    ["4k7k", "Ω"],
    ["5 %", "V"],
    ["4k7 V", "Ω"],
    ["4R7 Ω", "Ω"],
    ["5 m", "mm"],
    ["5 k", "K"],
    ["5 m°", "°"],
    ["1e999", "V"],
    ["5 kK", "K"],
    ["--5", "V"],
    ["5 Mv A", "V"],
  ])("%s in a field in %s is refused", (text, unit) => {
    expect(parseQuantity(text, unit)).toBeUndefined();
  });

  test("m and M are never mixed up", () => {
    expect(parseQuantity("5 mV", "V")).toBe(0.005);
    expect(parseQuantity("5 MV", "V")).toBe(5e6);
  });
});

describe("showing values", () => {
  test.each([
    [0.0047, "A", 4.7, "mA"],
    [0.2, "A", 200, "mA"],
    [1, "A", 1, "A"],
    [0, "A", 0, "A"],
    [-0.02, "A", -20, "mA"],
    [4700, "Ω", 4.7, "kΩ"],
    [1e-5, "F", 10, "µF"],
    [1e-15, "F", 0.001, "pF"],
    [3e12, "Ω", 3000, "GΩ"],
    [0.99999999, "V", 0.99999999, "V"],
    [298.15, "K", 25, "°C"],
    [3950, KELVINS, 3950, "K"],
    [25, unitAfter("K"), 25, "°C"],
    [0.0001, "kg m²", 0.0001, "kg m²"],
  ])("%d %s", (value, unit, number, shown) => {
    expect(scaled(value, unit)).toEqual({ value: number, unit: shown });
  });

  test("what is shown can be typed again without a change", async () => {
    const units = fc.constantFrom("V", "Ω", "F", "K", "J/K", "", KELVINS, "m", "V/s");
    const values = fc.double({ min: 1e-11, max: 1e11, noNaN: true });
    await fc.assert(
      fc.property(units, values, (unit, raw) => {
        const value = Number(raw.toPrecision(6));
        const shown = scaled(value, unit);
        const typed = parseQuantity(`${shown.value} ${shown.unit}`, unit);
        // Near 0 °C, kelvin have fewer digits to give.
        const size = unit === "K" ? Math.max(value, 300) : value;
        expect(Math.abs((typed ?? 0) - value) / size).toBeLessThan(1e-12);
      }),
    );
  });
});

describe("WB-33 formulas", () => {
  const at = (text: string, x = 3) => parseFormula(text, ["x"])?.({ x });
  test.each([
    ["1 + 2 * 3", 7],
    ["(1 + 2) * 3", 9],
    ["2x", 6],
    ["2x^2", 18],
    ["-x^2", -9],
    ["2^3^2", 512],
    ["2^-1", 0.5],
    ["3(x + 1)", 12],
    ["(x+1)(x-1)", 8],
    ["6 / 2x", 9],
    ["10 - 4 - 3", 3],
    ["x²", 9],
    ["√(x + 1)", 2],
    ["√4", 2],
    ["2 × 3 ÷ 4", 1.5],
    ["0,5x", 1.5],
    ["ln(e)", 1],
    ["log 100", 2],
    ["sin 2x", Math.sin(6)],
    ["sin 2 pi x", Math.sin(6 * Math.PI)],
    ["2 sin x cos x", 2 * Math.sin(3) * Math.cos(3)],
    ["sin(2)x", Math.sin(2) * 3],
    ["sin(x)^2", Math.sin(3) ** 2],
    ["sin x^2", Math.sin(9)],
    ["sin x + 1", Math.sin(3) + 1],
    ["ln 2x / 2", Math.log(6) / 2],
    ["√2x", Math.SQRT2 * 3],
    ["sin(pi/2)", 1],
    ["cos(0) + abs(-2)", 3],
    ["1.5e3", 1500],
    ["X", 3],
    ["5 − 2", 3],
  ])("%s", (text, value) => {
    expect(at(text)).toBeCloseTo(value, 12);
  });

  test.each([
    "",
    "   ",
    "2 +",
    "(2",
    "2)",
    "y",
    "x x)",
    "alert(1)",
    "2 $ 3",
    "constructor",
    "1..2",
  ])("%s is refused", (text) => {
    expect(parseFormula(text, ["x"])).toBeUndefined();
  });

  test("has no value where mathematics has none", () => {
    expect(at("sqrt(-1)")).toBeNaN();
    expect(at("1/0")).toBe(Number.POSITIVE_INFINITY);
  });

  test("very deep brackets are refused, not a crash", () => {
    expect(parseFormula(`${"(".repeat(10_000)}1${")".repeat(10_000)}`, [])).toBeUndefined();
  });
});

describe("WB-34 tables", () => {
  const table = {
    id: "t",
    type: "table",
    columns: [
      { id: "c1", from: "r.current" },
      { id: "c2" },
      { id: "c3", formula: "c2/c1" },
      { id: "c4", formula: "2*c3" },
    ],
  };
  test("calculated columns use the columns before them", () => {
    const rows = [
      [0.5, 6, null, null],
      [0, 6, null, null],
      [null, 6, null, null],
    ];
    expect(cellsOf({ ...table, rows })).toEqual([
      [0.5, 6, 12, 24],
      [0, 6, undefined, undefined],
      [undefined, 6, undefined, undefined],
    ]);
  });

  test("temperatures are in °C, as people see them", () => {
    const columns = [
      { id: "c1", from: "l.temperature" },
      { id: "c2", formula: "2 c1" },
    ];
    expect(cellsOf({ ...table, columns, rows: [[300.15, null]] }, ["K", "°C"])).toEqual([[27, 54]]);
  });

  test("a column cannot use itself or a later one", () => {
    const columns = [
      { id: "c1", formula: "c1 + 1" },
      { id: "c2", formula: "c3" },
      { id: "c3", formula: "1" },
    ];
    expect(cellsOf({ ...table, columns, rows: [[null, null, null]] })).toEqual([
      [undefined, undefined, 1],
    ]);
  });
});

describe("WB-36 measurement errors", () => {
  const [base] = emptyLab.scenes;
  const scene = (settings: Scene["settings"]) => ({ ...(base as Scene), settings });

  test("are off by default", () => {
    expect(hasErrors(scene({}))).toBe(false);
    expect(readingOf(0.2, scene({}), 1, "a.current", 5, "A")).toBe(0.2);
  });

  test("a systematic error changes every reading by the same share", () => {
    const biased = scene({ systematicError: 0.1 });
    expect(hasErrors(biased)).toBe(true);
    for (const time of [0, 1e9]) expect(readingOf(2, biased, 1, "a.current", time, "A")).toBe(2.2);
  });

  test("a thermometer is wrong by a share of what it shows", () => {
    const biased = scene({ systematicError: 0.1 });
    expect(readingOf(293.15, biased, 1, "l.temperature", 0, "K")).toBeCloseTo(273.15 + 22, 10);
  });

  test("states are never wrong, because no instrument reads them", () => {
    const biased = scene({ systematicError: 0.1 });
    expect(readingOf(1, biased, 1, "s.closed", 0, "")).toBe(1);
    expect(readingOf(3, biased, 1, "n.count", 0, "")).toBe(3);
    // But a galvanometer is an instrument.
    expect(readingOf(1, biased, 1, "g.deflection", 0, "")).toBeCloseTo(1.1, 10);
  });

  test("random errors have the stated standard deviation and no bias", () => {
    const noisy = scene({ randomError: 0.05 });
    const readings = Array.from({ length: 20_000 }, (_, i) =>
      readingOf(10, noisy, 1, "a.current", i * 1e6, "A"),
    );
    const mean = readings.reduce((sum, x) => sum + x, 0) / readings.length;
    const spread = readings.reduce((sum, x) => sum + (x - mean) ** 2, 0) / readings.length;
    // Four standard errors: 0.5/√20000 and 0.5/√40000.
    expect(Math.abs(mean - 10)).toBeLessThan(0.0142);
    expect(Math.abs(Math.sqrt(spread) - 0.5)).toBeLessThan(0.01);
  });

  test("the same lab gives the same readings, and each quantity its own", () => {
    const noisy = scene({ randomError: 0.05 });
    const reading = readingOf(1, noisy, 7, "a.current", 123_456_789_012, "A");
    // Recorded once. Every device must give this value.
    expect(reading).toBe(1.0079088587895968);
    expect(readingOf(1, noisy, 7, "b.current", 123_456_789_012, "A")).not.toBe(reading);
    expect(readingOf(1, noisy, 8, "a.current", 123_456_789_012, "A")).not.toBe(reading);
  });
});
