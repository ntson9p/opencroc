import { describe, expect, it } from "vitest";
import { checkChemistry, type Folder, type RawChemistry } from "../../tools/chemistry/check.ts";
import { imbalance, parseEquation, parseFormula } from "../../tools/chemistry/formula.ts";
import { coloursAgree, gradeOf, perWater, solubilityCurve } from "../../tools/chemistry/grade.ts";
import { numbersIn } from "../../tools/chemistry/numbers.ts";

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
    const dry = (unit: "g/kg water" | "mg/L solution" | "g/L solution" | "g/100 cm3 solution") =>
      perWater(1, { unit, counts: "dry" }, mass);
    expect(dry("g/kg water")).toBeCloseTo(0.1, 9);
    expect(dry("mg/L solution")).toBeCloseTo(dry("g/L solution") / 1000, 12);
    expect(dry("g/100 cm3 solution")).toBeCloseTo(dry("g/L solution") * 10, 9);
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

  it("does not confirm tiny solubilities that differ much", () => {
    const grade = (value: number) => {
      const base = { ...at, unit: "g/100 g water" as const, counts: "dry" as const };
      const from = [
        { ...base, points: [[25, 1.4e-5]] as [number, number][] },
        { ...base, source: "b", points: [[25, value]] as [number, number][] },
      ];
      return solubilityCurve({ from }, { dry: 100, crystals: 100 })[0]?.grade;
    };
    expect(grade(1.42e-5)).toBe("A");
    expect(grade(2.6e-5)).toBe("B");
  });

  it("knows different words for the same colour", () => {
    const say = (source: string, colour: string) => ({ source, colour });
    expect(coloursAgree([say("a", "colourless"), say("b", "white")])).toBe(true);
    expect(coloursAgree([say("a", "blue"), say("b", "green")])).toBe(false);
    expect(coloursAgree([say("a", "blue"), say("a", "blue")])).toBe(false);
  });
});

describe("numbers in a quoted text", () => {
  const read = (text: string) => numbersIn(text).map(({ value }) => value);

  it("keeps the neighbours of a table apart", () => {
    expect(read("88.29 20.7")).toEqual([88.29, 20.7]);
    expect(read("-411.3|72.1 27.02")).toEqual([411.3, 72.1, 27.02]);
    expect(read("NaCl2 0.5")).toEqual([2, 0.5]);
  });

  it("reads groups of three digits both ways", () => {
    expect(read("1 465")).toEqual([1, 1465, 465]);
    expect(read("6,300 mg/L")).toEqual(expect.arrayContaining([6300]));
    expect(read("12 345 678.5")).toEqual(expect.arrayContaining([12345678.5]));
    // Two or four digits are no group.
    expect(read("20 36")).toEqual([20, 36]);
    expect(read("1 4650")).toEqual([1, 4650]);
  });

  it("knows decimal commas, old decimal points and powers of ten", () => {
    expect(read("1,54")).toContain(1.54);
    expect(read("1,54")).not.toContain(154);
    expect(read("4'3 grams")).toContain(4.3);
    expect(read("6.6X10-4 g")).toContain(6.6e-4);
    expect(read("2.9 × 10+3 mg/L")).toContain(2900);
  });

  it("sees the sign", () => {
    expect(numbersIn("cr -411.3")).toEqual([{ value: 411.3, negative: true }]);
    expect(numbersIn("−7.2 °C")).toEqual([{ value: 7.2, negative: true }]);
    // A range and a mineral with a hyphen have no minus.
    expect(numbersIn("8.2-10.0").every(({ negative }) => !negative)).toBe(true);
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
        from: [{ ...at, text: "36", unit: "g/100 g water", counts: "dry", points: [[20, 36]] }],
      },
    ],
    looks: [{ state: "solid", from: [{ ...at, text: "white", colour: "white" }] }],
    hazards: [],
    reviewedBy: [],
  };
  const report = (record: object, folder: Folder = "substances", ...others: object[]) => {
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
        sources: { a: source, b: source, c: source },
        origins: { book: { title: "Book", confirmOnly: true } },
      },
      elements: { source: "a", elements: { Na: element(11), Cl: element(17) } },
      shelf: {},
      salts: [],
      folders: {
        substances: new Map(others.map((other) => [`${(other as { id: string }).id}.json`, other])),
        ions: new Map(),
        indicators: new Map(),
        mixtures: new Map(),
        equilibria: new Map(),
        reactions: new Map(),
        quiet: new Map(),
        [folder]: new Map([[`${(record as { id: string }).id}.json`, record]]),
      },
    };
    return checkChemistry(raw);
  };
  const check = (record: object, folder: Folder = "substances") => report(record, folder).problems;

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
      "a number that is only a part of others",
      {
        values: [
          {
            property: "density",
            from: [{ ...at, text: "88.29 20.7", value: 2920.7, unit: "g/L" }],
          },
        ],
      },
      /does not contain 2920\.7/,
    ],
    [
      "another sign than in the text without a reason",
      {
        values: [
          ...good.values.slice(0, 3),
          {
            property: "formationEnthalpy",
            from: [{ ...at, text: "411", value: -411, unit: "kJ/mol" }],
          },
        ],
      },
      /another sign/,
    ],
    [
      "a solubility that is not in the text",
      {
        solubility: [
          {
            solid: "NaCl",
            from: [{ ...at, text: "35", unit: "g/100 g water", counts: "dry", points: [[20, 36]] }],
          },
        ],
      },
      /contains none of the values/,
    ],
    [
      "a warning without a known source",
      { warnings: [{ ...at, source: "z" }] },
      /warnings: unknown source "z"/,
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

  it("keeps the warnings of others for chemicals that the EU list does not name", () => {
    const warnings = [
      { ...at, text: "The substance is a strong oxidant.", note: "About the dry salt" },
      { ...at, origin: "book", text: "Irritating to eyes" },
    ];
    expect(check({ ...good, warnings })).toEqual([]);
  });

  it("refuses strong solutions in units that need their density", () => {
    const strong = (unit: string, value: number) =>
      check({
        ...good,
        solubility: [
          {
            solid: "NaCl",
            from: [{ ...at, text: String(value), unit, counts: "dry", points: [[20, value]] }],
          },
        ],
      });
    for (const [unit, weak, limit] of [
      ["g/L solution", 20, 21],
      ["g/100 cm3 solution", 2, 2.1],
      ["mg/L solution", 20000, 21000],
    ] as const) {
      expect(strong(unit, weak), unit).toEqual([]);
      expect(strong(unit, limit).join(), unit).toMatch(/needs the density/);
    }
  });

  it("does not count two sources with the same origin as two", () => {
    const indicator = (...from: object[]) => ({
      id: "dye",
      names: good.names,
      changes: [{ below: "red", above: "yellow", from }],
      reviewedBy: [],
    });
    const range = (source: string, low: number, origin?: string) => ({
      ...at,
      source,
      text: `${low}-${low + 1}`,
      low,
      high: low + 1,
      ...(origin && { origin }),
    });
    const graded = (...from: object[]) => report(indicator(...from), "indicators").graded.a;
    expect(graded(range("a", 3), range("b", 3))).toBe(1);
    expect(graded(range("a", 3), range("b", 3, "a"))).toBe(0);
    expect(graded(range("a", 3), range("b", 3), range("c", 4))).toBe(0);
    // A repetition cannot confirm a value, but it can contradict it.
    expect(graded(range("a", 3), range("b", 3), range("c", 4, "a"))).toBe(0);

    const share = (source: string, text: string, value: number, origin?: string) => ({
      ...at,
      source,
      text,
      share: value,
      ...(origin && { origin }),
    });
    const mixture = (...from: object[]) => {
      const parts = [
        { substance: "salt", from },
        { substance: "salt", from: [share("a", "50%", 0.5)] },
      ];
      return report({ id: "mix", names: good.names, parts, reviewedBy: [] }, "mixtures", good);
    };
    const alone = mixture(share("a", "50%", 0.5)).graded.a;
    expect(mixture(share("a", "50%", 0.5), share("b", "0.5", 0.5)).graded.a).toBe(alone + 1);
    expect(mixture(share("a", "50%", 0.5), share("b", "0.5", 0.5, "a")).graded.a).toBe(alone);
    expect(mixture(share("a", "0.5", 0.5), share("b", "500000", 0.5)).problems).toEqual([]);
    expect(mixture(share("a", "0.6", 0.5)).problems.join()).toMatch(/does not contain/);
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
