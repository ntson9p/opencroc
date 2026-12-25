import { describe, expect, it } from "vitest";
import { checkChemistry, type Folder, type RawChemistry } from "../../tools/chemistry/check.ts";
import { imbalance, parseEquation, parseFormula } from "../../tools/chemistry/formula.ts";
import { coloursAgree, gradeOf, perWater, solubilityCurve } from "../../tools/chemistry/grade.ts";

const atoms = (text: string) => Object.fromEntries(parseFormula(text).atoms);
const at = { source: "a", place: "page 1", text: "1" };

describe("formulas and equations", () => {
  it("counts atoms and charge", () => {
    expect(atoms("CuSO4·5H2O")).toEqual({ Cu: 1, S: 1, O: 9, H: 10 });
    expect(atoms("(NH4)2Fe(SO4)2·6H2O")).toEqual({ N: 2, H: 20, Fe: 1, S: 2, O: 14 });
    expect(atoms("Co")).toEqual({ Co: 1 });
    expect(atoms("CO")).toEqual({ C: 1, O: 1 });
    expect(parseFormula("SO4-2").charge).toBe(-2);
    expect(parseFormula("NH4+").charge).toBe(1);
    expect(parseFormula("Cu").charge).toBe(0);
    for (const wrong of ["", "x", "Cu(", "CuSO4.5H2O", "+2"]) {
      expect(() => parseFormula(wrong), wrong).toThrow();
    }
  });

  it("notices what is not balanced", () => {
    const wrong = (text: string) => imbalance(parseEquation(text));
    expect(wrong("Zn(s) + 2 H+(aq) = Zn+2(aq) + H2(g)")).toBeUndefined();
    expect(wrong("Zn(s) + H+(aq) = Zn+2(aq) + H2(g)")).toBe("charge, H");
    expect(wrong("2 H2(g) + O2(g) = 2 H2O(l)")).toBeUndefined();
    expect(() => parseEquation("Zn + 2 H+(aq) = Zn+2(aq) + H2(g)")).toThrow(/state/);
  });
});

describe("grades", () => {
  const density = (...from: object[]) => ({ property: "density" as const, from: from as never });

  it("needs two independent sources that agree", () => {
    const one = { ...at, value: 2.16, unit: "g/cm3" };
    const two = { ...one, source: "b", value: 2.17 };
    expect(gradeOf(density(one)).grade).toBe("B");
    expect(gradeOf(density(one, two))).toMatchObject({ value: 2.16, grade: "A" });
    expect(gradeOf(density(one, { ...two, value: 2.5 })).grade).toBe("B");
    // Two sites that repeat the same book count as one.
    expect(gradeOf(density(one, { ...two, origin: "a" })).grade).toBe("B");
    // One that disagrees is enough for doubt.
    expect(gradeOf(density(one, two, { ...two, source: "c", value: 2.5 })).grade).toBe("B");
  });

  it("converts units", () => {
    const salt = density({ ...at, value: 27.02, unit: "cm3/mol" });
    expect(gradeOf(salt, 58.443).value).toBeCloseTo(2.163, 3);
    const melting = { property: "melting" as const, from: [{ ...at, value: 212, unit: "°F" }] };
    expect(gradeOf(melting as never).value).toBeCloseTo(100, 9);
  });

  it("compares solubilities as grams without crystal water", () => {
    const mass = { dry: 159.6, crystals: 249.7 };
    // 36.6 g of crystals bring 13.2 g of water with them.
    const crystals = perWater(36.6, { unit: "g/100 g water", counts: "crystals" }, mass);
    expect(crystals).toBeCloseTo(20.66, 2);
    const mole = perWater(
      6.13,
      { unit: "mol/kg water", counts: "dry" },
      { dry: 58.44, crystals: 58.44 },
    );
    expect(mole).toBeCloseTo(35.82, 2);
    const share = perWater(50, { unit: "g/100 g solution", counts: "dry" }, mass);
    expect(share).toBeCloseTo(100, 9);
    const fraction = perWater(0.5, { unit: "mole fraction", counts: "dry" }, mass);
    expect(fraction).toBeCloseTo(159.6 / 0.18015, 6);
  });

  it("grades every point of a solubility curve", () => {
    const base = { ...at, unit: "g/100 g water" as const, counts: "dry" as const };
    const curve = solubilityCurve(
      {
        from: [
          {
            ...base,
            points: [
              [0, 10],
              [20, 20],
              [40, 40],
              [60, 80],
            ],
          },
          {
            ...base,
            source: "b",
            points: [
              [10, 15],
              [30, 30],
              [50, 90],
            ],
          },
        ],
      },
      { dry: 100, crystals: 100 },
    );
    expect(curve.map(({ grade }) => grade)).toEqual(["B", "B", "B", "B"]);
    expect(curve[1]?.spread).toBeCloseTo(2.5, 9);
  });

  it("knows different words for the same colour", () => {
    const say = (source: string, colour: string) => ({ source, colour });
    expect(coloursAgree([say("a", "colourless"), say("b", "white")])).toBe(true);
    expect(coloursAgree([say("a", "blue"), say("b", "green")])).toBe(false);
    expect(coloursAgree([say("a", "blue"), say("a", "blue")])).toBe(false);
  });
});

describe("records", () => {
  const good = {
    id: "salt",
    names: { iupac: "salt", en: "Salt", vi: "Muối" },
    formula: "NaCl",
    roomState: "solid",
    values: [
      { property: "density", from: [{ ...at, text: "2.16", value: 2.16, unit: "g/cm3" }] },
      { property: "melting", from: [{ ...at, text: "801", value: 801, unit: "°C" }] },
      { property: "boiling", from: [{ ...at, text: "1 465", value: 1465, unit: "°C" }] },
      {
        property: "formationEnthalpy",
        from: [{ ...at, text: "-411", value: -411, unit: "kJ/mol" }],
      },
    ],
    solubility: [
      {
        solid: "NaCl",
        from: [{ ...at, unit: "g/100 g water", counts: "dry", points: [[20, 36]] }],
      },
    ],
    looks: [{ state: "solid", from: [{ ...at, text: "white", colour: "white" }] }],
    hazards: [],
    reviewedBy: [],
  };
  const check = (record: object, folder: Folder = "substances") => {
    const source = {
      title: "A",
      authors: "A",
      year: 2000,
      page: "https://example.org",
      terms: "none",
    };
    const element = (number: number) => ({ number, mass: number * 2, uncertainty: 0.1 });
    const raw: RawChemistry = {
      sources: {
        sources: { a: source, b: source },
        origins: { book: { title: "Book", confirmOnly: true } },
      },
      elements: { source: "a", elements: { Na: element(11), Cl: element(17) } },
      shelf: {},
      folders: {
        substances: new Map(),
        ions: new Map(),
        indicators: new Map(),
        mixtures: new Map(),
        equilibria: new Map(),
        [folder]: new Map([[`${(record as { id: string }).id}.json`, record]]),
      },
    };
    return checkChemistry(raw).problems;
  };

  it("accepts a complete record", () => {
    expect(check(good)).toEqual([]);
  });

  it.each([
    ["no source", { values: [{ property: "density", from: [] }] }, /values\.0\.from/],
    ["no density", { values: good.values.slice(1) }, /has no density/],
    ["no hazards", { hazards: undefined }, /has no hazards/],
    ["no name in Vietnamese", { names: { iupac: "salt", en: "Salt" } }, /names\.vi/],
    ["a formula with a charge", { formula: "Na+" }, /has a charge/],
    ["an unknown element", { formula: "KCl" }, /no "K"/],
    [
      "a number that is not in the text",
      {
        values: [
          { property: "density", from: [{ ...at, text: "2.16", value: 2.61, unit: "g/cm3" }] },
        ],
      },
      /does not contain 2\.61/,
    ],
    [
      "an unknown source",
      {
        looks: [{ state: "solid", from: [{ ...at, source: "x", text: "white", colour: "white" }] }],
      },
      /unknown source "x"/,
    ],
    [
      "a number that only a handbook gives",
      {
        values: [
          {
            property: "density",
            from: [{ ...at, origin: "book", text: "2.16", value: 2.16, unit: "g/cm3" }],
          },
        ],
      },
      /may only confirm/,
    ],
    [
      "something missing that is there",
      { missing: [{ what: "density", why: "nobody has it" }] },
      /is not missing/,
    ],
  ])("refuses %s", (_, change, problem) => {
    expect(check({ ...good, ...change }).join("\n")).toMatch(problem);
  });

  it("refuses an equation that is not balanced", () => {
    const equation = {
      id: "dissolving",
      equation: "NaCl(s) = Na+(aq) + 2 Cl-(aq)",
      values: [{ property: "logK", from: [{ ...at, text: "1.6", value: 1.6, unit: "" }] }],
      reviewedBy: [],
    };
    expect(check(equation, "equilibria").join()).toMatch(/not balanced/);
    const right = { ...equation, equation: "NaCl(s) = Na+(aq) + Cl-(aq)" };
    expect(check(right, "equilibria")).toEqual([]);
  });
});
