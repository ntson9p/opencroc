import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkChemistry } from "../../tools/chemistry/check.ts";
import { parseEquation } from "../../tools/chemistry/formula.ts";
import { readChemistry } from "../../tools/chemistry/read.ts";

/**
 * What the Cambridge syllabuses 0620 and 9701 expect, written down by an agent that never saw
 * our records. Where we say something else, there must be a reason, and it stands here.
 */
interface Expected {
  readonly a: string;
  readonly b: string;
  readonly result: "reacts" | "nothing";
  readonly needs?: readonly string[];
  readonly signs?: readonly string[];
  /** Whether the syllabus is clear about it. */
  readonly sure: boolean;
}
interface Alone {
  readonly chemical: string;
  readonly makes: readonly string[];
  readonly sure: boolean;
}
const file = JSON.parse(readFileSync("tests/chemistry/syllabus.json", "utf8"));
const pairs = file.pairs as readonly Expected[];
const alone = file.alone as readonly Alone[];

const RUST = "It rusts within days, like in any water with air. No metal is pushed out.";
const YELLOW = "It is as yellow as in pure water, so nobody sees a change.";
const HOT = "Dilute acid does nothing. We add what the hot concentrated acid does.";
const ACID = "The record is for the usual test, with acid.";
const NO_HEAT = "Something can be seen before it is heated.";
const WEAK = "With 0.1 mol/L of both, hardly any lead chloride forms.";

/** Pairs for which we say something else than the syllabus. */
const DIFFERENT: Readonly<Record<string, string>> = {
  "copper + sulfuric-acid": HOT,
  "silver + sulfuric-acid": HOT,
  "iron + magnesium-chloride": RUST,
  "iron + magnesium-sulfate": RUST,
  "iron + magnesium-nitrate": RUST,
  "iron + zinc-chloride": RUST,
  "iron + zinc-sulfate": RUST,
  "iron + zinc-nitrate": RUST,
  "iron + iron-ii-sulfate": RUST,
  "methyl-orange + sodium-hydroxide": YELLOW,
  "methyl-orange + potassium-hydroxide": YELLOW,
  "methyl-orange + calcium-hydroxide": YELLOW,
  "methyl-orange + ammonia-solution": YELLOW,
  "magnesium-oxide + sodium-hydroxide": "It slowly reacts with the water of the solution.",
  "sodium-chloride + water": "It dissolves. For us, that is something to see.",
};

/** Pairs for which we need something else, such as heat. */
const OTHER_NEEDS: Readonly<Record<string, string>> = {
  "potassium + oxygen": "It loses its shine at once. The flame needs heat.",
  "sodium + oxygen": "It loses its shine at once. The flame needs heat.",
  "iron + water": "It rusts within days, if there is air. Steam is another experiment.",
  "lead-nitrate + hydrochloric-acid": WEAK,
  "lead-nitrate + sodium-chloride": WEAK,
  "lead-nitrate + potassium-chloride": WEAK,
  "lead-nitrate + lithium-chloride": WEAK,
  "lead-nitrate + ammonium-chloride": WEAK,
  "ammonium-chloride + calcium-oxide": NO_HEAT,
  "potassium-manganate-vii + iron-ii-sulfate": ACID,
  "potassium-manganate-vii + ammonium-iron-ii-sulfate": ACID,
  "potassium-manganate-vii + iron-ii-chloride": ACID,
};

const OXIDE = "The oxide on aluminium can keep it from reacting. No source says for how long.";
/** Pairs of the syllabus for which we have no data. */
const MISSING: Readonly<Record<string, string>> = {
  "sulfur-dioxide + calcium-oxide": "Only used hot or wet. No source describes the dry powder.",
  "aluminium + zinc-chloride": OXIDE,
  "aluminium + zinc-sulfate": OXIDE,
  "aluminium + zinc-nitrate": OXIDE,
  "aluminium + iron-ii-chloride": OXIDE,
  "aluminium + iron-ii-sulfate": OXIDE,
  "aluminium + silver-nitrate": OXIDE,
  "aluminium + copper-sulfate": OXIDE,
  "aluminium + copper-nitrate": OXIDE,
  "silver + copper-chloride": "Chloride lets dissolved copper attack silver, at least a little.",
};

/** Gases and solids that only one of the two mentions. */
const OTHER_SIGNS: Readonly<Record<string, string>> = {
  "aluminium + copper-chloride: bubbles": "Chloride opens the oxide. Our sources only name copper.",
  "calcium + water: precipitate": "The water turns cloudy.",
  "magnesium + copper-chloride: bubbles": "Magnesium also reacts with the water (Mellor 1923).",
  "magnesium + copper-nitrate: bubbles": "Magnesium also reacts with the water (Mellor 1923).",
  "magnesium + copper-sulfate: bubbles": "Magnesium also reacts with the water (Mellor 1923).",
  "magnesium + water: bubbles": "In hot water there are bubbles. The syllabus means steam.",
  "potassium-manganate-vii + hydrogen-peroxide: precipitate": "Without acid: a brown solid.",
  "potassium-manganate-vii + sodium-sulfite: precipitate": "Without acid: a brown solid.",
  "sodium-chloride + sulfuric-acid: bubbles": "The gas foams before it fumes in the air.",
};

/** Chemicals that change when heated, for which we have no record. */
const NOT_ALONE: Readonly<Record<string, string>> = {
  iodine: "It only turns into vapour. That is in the record of the substance.",
};

describe("what the syllabuses expect", () => {
  const all = readChemistry();
  const { coverage } = checkChemistry(all);
  if (!coverage) throw new Error("the data has mistakes");
  const things = new Map(coverage.things.map((thing) => [thing.id, thing]));
  const records = new Map(coverage.reactions.map((record) => [record.id, record]));
  const met = pairs.map((expected) => {
    const [a, b] = [things.get(expected.a), things.get(expected.b)];
    if (!a || !b) throw new Error(`${expected.a} or ${expected.b} is not on the shelf`);
    return { ...expected, name: `${expected.a} + ${expected.b}`, meeting: coverage.meet(a, b) };
  });
  const sure = met.filter((one) => one.sure);
  const names = (list: readonly { name: string }[]) => list.map(({ name }) => name).sort();
  const listed = (list: Readonly<Record<string, string>>) => Object.keys(list).sort();

  it("holds for each clear pair, or a reason is given", () => {
    const different = sure.filter(
      ({ result, meeting }) => meeting.result !== "unknown" && meeting.result !== result,
    );
    expect(names(different)).toEqual(listed(DIFFERENT));
  });

  it("agrees on what has to be heated and the like", () => {
    const other = sure.filter(
      ({ result, needs, meeting }) =>
        meeting.result === result && Boolean(needs?.length) !== Boolean(meeting.needs?.length),
    );
    expect(names(other)).toEqual(listed(OTHER_NEEDS));
  });

  it("has data for every pair, or a reason is given", () => {
    const missing = met.filter(({ meeting }) => meeting.result === "unknown");
    expect(names(missing)).toEqual(listed(MISSING));
  });

  it("agrees on gases and solids that people see", () => {
    const other = sure.flatMap(({ name, result, signs = [], meeting }) => {
      const record = records.get(meeting.by);
      if (!record || meeting.result !== result) return [];
      const seen = record.sees.map(({ what }) => what);
      return (["bubbles", "precipitate"] as const)
        .filter((sign) => signs.includes(sign) !== seen.includes(sign))
        .map((sign) => ({ name: `${name}: ${sign}` }));
    });
    expect(names(other)).toEqual(listed(OTHER_SIGNS));
  });

  it("holds for chemicals that change alone", () => {
    const dry = (name: string) => name.replace(/·\d*H2O/, "").replace(/\(\w+\)$/, "");
    const missing = alone.filter(({ chemical, makes, sure }) => {
      const thing = things.get(chemical);
      if (!thing || makes.length === 0 || !sure) return false;
      const own = new Set([...thing.solids, ...thing.species.keys()].map(dry));
      return ![...records.values()].some((record) => {
        const { left, right } = parseEquation(record.equation);
        const products = new Set(right.map(({ formula }) => formula));
        return (
          left.every(({ formula }) => own.has(dry(formula))) &&
          makes.every((name) => products.has(name.replace(/\(\w+\)$/, "")))
        );
      });
    });
    expect(missing.map(({ chemical }) => chemical).sort()).toEqual(listed(NOT_ALONE));
  });
});
