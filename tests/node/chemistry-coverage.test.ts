import { describe, expect, it } from "vitest";
import { checkChemistry } from "../../tools/chemistry/check.ts";
import type { Coverage } from "../../tools/chemistry/coverage.ts";
import { readChemistry } from "../../tools/chemistry/read.ts";
import { balance, constantsOf, excess, formed } from "../../tools/chemistry/solution.ts";

const meet = (coverage: Coverage | undefined, first: string, second: string) => {
  const [a, b] = [first, second].map((id) => coverage?.things.find((thing) => thing.id === id));
  if (!coverage || !a || !b) throw new Error(`${first} or ${second} is not on the shelf`);
  const meeting = coverage.meet(a, b);
  expect(coverage.meet(b, a).result, "the order does not matter").toBe(meeting.result);
  return meeting;
};

describe("what is calculated", () => {
  const ions = (...amounts: [string, number][]) => new Map(amounts);

  it("counts how much ions hold each other back", () => {
    // By hand, with the equation of Davies: 0.509 · (0.3162 / 1.3162 − 0.3 · 0.1) = 0.107.
    const acid = balance(ions(["H+", 0.1], ["Cl-", 0.1]), constantsOf([]));
    expect(acid.strength).toBeCloseTo(0.1, 6);
    expect(acid.pH).toBeCloseTo(1.107, 2);
    // Four times as much for ions with two charges: 10^(−2 · 4 · 0.509 · …), at 0.4 mol/L.
    const salt = balance(ions(["Mg+2", 0.1], ["SO4-2", 0.1]), constantsOf([]));
    expect(salt.strength).toBeCloseTo(0.4, 6);
    const solid = { record: "", formula: "", ions: [], logK: 0 };
    const both = [
      { species: "Mg+2", count: 1 },
      { species: "SO4-2", count: 1 },
    ];
    const held = 2 * 4 * 0.509 * (0.6325 / 1.6325 - 0.3 * 0.4);
    expect(excess(salt, { ...solid, ions: both })).toBeCloseTo(-2 - held, 2);
  });

  it("counts how much of a solid forms", () => {
    const ion = (species: string) => ({ species, count: 1 });
    const solid = { record: "", formula: "", ions: [ion("Ag+"), ion("Cl-")] };
    const both = ions(["Ag+", 0.2], ["Cl-", 0.2]);
    // Half of it is left dissolved, if the limit is that of 0.1 mol/L: 2 · (−1 − 0.107).
    expect(formed(both, constantsOf([]), { ...solid, logK: -2.214 })).toBeCloseTo(0.1, 3);
    expect(formed(both, constantsOf([]), { ...solid, logK: -9.7 })).toBeCloseTo(0.2, 3);
    expect(formed(both, constantsOf([]), { ...solid, logK: 0 })).toBeLessThan(1e-5);
  });
});

describe("pairs without any record of a reaction", () => {
  const all = readChemistry();
  const { coverage } = checkChemistry({
    ...all,
    folders: { ...all.folders, reactions: new Map(), quiet: new Map() },
  });

  it.each([
    ["silver-nitrate", "sodium-chloride", "a precipitate"],
    ["barium-chloride", "sodium-sulfate", "a precipitate"],
    ["carbon-dioxide", "calcium-hydroxide", "limewater turns milky"],
    ["hydrochloric-acid", "sodium-hydroxide", "acid and alkali"],
    ["hydrochloric-acid", "sodium-carbonate", "carbon dioxide"],
    ["ammonium-chloride", "sodium-hydroxide", "ammonia"],
    ["zinc", "copper-sulfate", "displacement"],
    ["copper-sulfate", "water", "it dissolves"],
    ["methyl-orange", "hydrochloric-acid", "red"],
    ["phenolphthalein", "sodium-hydroxide", "pink"],
    ["calcium-chloride", "sodium-sulfate", "a precipitate, although ions hold each other back"],
    ["sulfur-dioxide", "calcium-hydroxide", "even weak limewater is an alkali"],
    ["iron", "copper-sulfate", "metals far apart in the series"],
  ])("%s and %s react: %s", (a, b) => {
    expect(meet(coverage, a, b).result).toBe("reacts");
  });

  it.each([
    ["sodium-chloride", "potassium-nitrate", "all combinations dissolve"],
    ["ammonium-chloride", "ammonia-solution", "a buffer"],
    ["sulfuric-acid", "hydrochloric-acid", "two acids"],
    ["hydrogen", "sodium-chloride", "a gas that does nothing to dissolved salts"],
    ["methyl-orange", "sodium-hydroxide", "as yellow as in water"],
    ["phenolphthalein", "hydrochloric-acid", "as colourless as in water"],
  ])("%s and %s show nothing: %s", (a, b) => {
    expect(meet(coverage, a, b).result).toBe("nothing");
  });

  // Something happens here. To say "no visible change" would be a wrong lesson.
  it.each([
    ["chlorine-water", "sodium-hydroxide", "halogens and alkalis"],
    ["iodine", "sodium-hydroxide", "halogens and alkalis"],
    ["bromine-water", "sodium-carbonate", "halogens and carbonates"],
    ["bromine-water", "silver-nitrate", "halogens and silver"],
    ["sodium-thiosulfate", "hydrochloric-acid", "thiosulfate is no ordinary base"],
    ["nitrogen-dioxide", "sodium-hydroxide", "a gas that is an acid with water"],
    ["potassium-iodide", "chlorine-water", "electrons"],
    ["potassium-manganate-vii", "hydrochloric-acid", "electrons"],
    ["potassium-iodide", "iron-iii-chloride", "electrons"],
    ["copper", "nitric-acid", "an acid that attacks noble metals"],
    ["copper", "iron-iii-chloride", "electrons from a noble metal"],
    ["calcium-carbonate", "hydrochloric-acid", "a solid and an acid"],
    ["silver-nitrate", "sodium-sulfate", "too close to the limit to say whether a solid forms"],
    ["calcium-hydroxide", "sodium-sulfate", "too close to the limit to say whether a solid forms"],
    ["iron", "cobalt-chloride", "metals so close in the series that oxide can decide"],
    ["magnesium", "lead-bromide", "two dry solids have no water to react in"],
    ["zinc-oxide", "bromothymol-blue", "hardly any of the oxide dissolves"],
    ["sodium-hydrogencarbonate", "potassium-dichromate", "dichromate is a weak acid"],
    ["lead-nitrate", "carbon-dioxide", "too little solid to see"],
    ["nickel-sulfate", "litmus", "too close to the start of its colour step"],
    ["zinc-oxide", "lead-nitrate", "basic salts dissolve less than the hydroxide"],
    ["zinc-oxide", "silver-nitrate", "the two oxides dissolve about as little"],
  ])("%s and %s stay without data: %s", (a, b) => {
    expect(meet(coverage, a, b).result).toBe("unknown");
  });
});

describe("the record that fits two chemicals", () => {
  const { coverage } = checkChemistry(readChemistry());

  it.each([
    ["iron", "iron-iii-chloride", "iron-with-iron-iii-ions", "there is more iron(III) than acid"],
    ["lead-oxide", "hydrochloric-acid", "lead-oxide-into-lead-chloride", "it names more of it"],
    ["lithium", "water", "lithium-with-water", "not with the air above it"],
    ["sodium", "sodium-chloride", "sodium-with-water", "with the water of the solution"],
    ["sodium", "hydrochloric-acid", "sodium-with-acid", "the acid comes before the water"],
    ["iron-ii-sulfate", "air", "iron-ii-with-oxygen", "air brings oxygen"],
    ["hydrogen-peroxide", "manganese-dioxide", "hydrogen-peroxide-with-manganese-dioxide", ""],
    ["iron", "sodium-chloride", "rusting-of-iron", "with water and air"],
    ["iron", "water", "rusting-of-iron", "long before there is steam"],
    ["iodine", "potassium-iodide", "iodine-dissolves-in-iodide", "most crystals are still there"],
    ["aluminium-chloride", "air", "aluminium-chloride-in-moist-air", "the crystals are meant"],
    ["nitric-acid", "iron-iii-nitrate", "iron-iii-with-acid", "it turns paler"],
    ["hydrochloric-acid", "iron-iii-nitrate", "iron-iii-with-hydrochloric-acid", "yellow instead"],
    ["zinc-oxide", "iron-iii-chloride", "zinc-oxide-with-iron-iii-ions", "not with an acid"],
    ["aluminium", "copper-chloride", "aluminium-with-copper-ions", "chloride opens the oxide"],
    ["magnesium-oxide", "iron-iii-chloride", "magnesium-oxide-with-iron-iii-ions", "brown solid"],
    ["magnesium-oxide", "ammonium-chloride", "magnesium-oxide-with-ammonium-ions", "not the water"],
    ["magnesium-hydroxide", "nickel-sulfate", "magnesium-hydroxide-with-nickel-ii-ions", ""],
    ["calcium-hydroxide", "sulfur-dioxide", "calcium-hydroxide-with-sulfur-dioxide", "milky"],
    ["tin", "iron-iii-chloride", "tin-with-iron-iii-ions", "there is more iron(III) than acid"],
    ["carbon-dioxide", "ammonia", "carbon-dioxide-with-ammonia", "two gases make a solid"],
    ["magnesium", "sodium-chloride", "magnesium-with-salt-solutions", "without heat"],
    ["magnesium", "calcium-nitrate", "magnesium-with-salt-solutions", "without heat"],
    ["magnesium", "sodium-hydrogencarbonate", "magnesium-metal-with-hydrogencarbonate", ""],
    ["magnesium", "cobalt-chloride", "displacement: Mg Co+2", "cobalt comes before the water"],
  ])("%s and %s: %s %s", (a, b, record) => {
    expect(meet(coverage, a, b)).toEqual({ result: "reacts", by: record });
  });

  it.each([
    ["zinc", "water", ["steam", "strong heat"]],
    ["iron", "oxygen", ["flame"]],
    ["manganese-dioxide", "hydrochloric-acid", ["concentrated", "heat"]],
    ["ammonium-chloride", "sodium-hydroxide", ["heat"]],
    // The bottle holds dilute acid.
    ["sodium-chloride", "sulfuric-acid", ["concentrated"]],
    // A third chemical, which people can add.
    ["potassium-dichromate", "potassium-iodide", ["acid"]],
    ["magnesium", "water", ["heat"]],
    ["magnesium", "sodium-sulfate", ["heat"]],
    // In the usual test for iodides, dilute nitric acid sets no iodine free.
    ["nitric-acid", "potassium-iodide", ["concentrated"]],
    ["lead-nitrate", "sodium-chloride", ["concentrated"]],
    ["silver-nitrate", "sodium-sulfate", ["concentrated"]],
    // At this strength, the forces between ions are not known well enough.
    ["silver-nitrate", "aluminium-sulfate", ["concentrated"]],
    ["manganese-dioxide", "sulfuric-acid", ["heat", "concentrated"]],
    ["magnesium-chloride", "sulfuric-acid", ["concentrated"]],
    ["ammonia", "air", ["strong heat", "catalyst"]],
  ])("%s and %s need %j", (a, b, needs) => {
    const meeting = meet(coverage, a, b);
    expect([meeting.result, meeting.needs]).toEqual(["reacts", needs]);
  });

  it.each([
    ["iron", "sodium-hydroxide", "alkali keeps iron from rusting"],
    ["magnesium", "ammonia-solution", "there are too few ammonium ions"],
    ["ammonium-chloride", "ammonia-solution", "ammonia is no strong alkali"],
    ["copper-chloride", "sodium-sulfate", "nothing takes up protons, so no hydroxide forms"],
    ["zinc-sulfate", "nitrogen", "nitrogen does nothing"],
    ["copper-sulfate", "iron-ii-sulfate", "copper and iron(III) end up as these two"],
    ["lead-bromide", "sodium-chloride", "too little lead dissolves"],
    ["starch", "calcium-chloride", "only the alkali in limewater makes starch a solid"],
    ["iron-iii-nitrate", "sodium-chloride", "nobody asks for an acid to change a shade"],
    ["zinc-oxide", "nickel-sulfate", "the oxide is too weak a base"],
    ["iron-ii-sulfate", "iron-iii-nitrate", "two ions of one metal only trade places"],
    ["methyl-orange", "carbon-dioxide", "a source says so, close to the colour step"],
    ["lead-nitrate", "carbon-dioxide", "a source says so, close to the limit"],
    ["iron-iii-oxide", "iron-iii-chloride", "only hot acid dissolves the oxide"],
    ["calcium-carbonate", "ammonium-chloride", "hardly any of it dissolves"],
  ])("%s and %s show nothing: %s", (a, b) => {
    expect(meet(coverage, a, b).result).toBe("nothing");
  });

  it.each([
    ["nitrogen-dioxide", "potassium-iodide", "that it dissolves would hide the rest"],
    ["hydrogen-peroxide", "copper-oxide", "it could fall apart faster"],
    ["aluminium-oxide", "calcium-hydroxide", "limewater is never concentrated"],
    ["aluminium", "zinc-sulfate", "the oxide on aluminium can keep it from reacting"],
    ["aluminium", "copper-sulfate", "without chloride, the oxide can keep it from reacting"],
    ["copper", "copper-chloride", "chloride lets dissolved copper attack copper"],
    ["starch", "calcium-hydroxide", "limewater can make starch a solid"],
    ["lead-oxide", "sodium-sulfate", "it can turn into the sulfate"],
    ["magnesium", "sodium-carbonate", "it reacts, but no source says what forms"],
    ["phenolphthalein", "sodium-hydrogencarbonate", "pink if some of it has become carbonate"],
    ["magnesium-oxide", "aluminium-chloride", "that water turns it into the hydroxide hides more"],
    ["zinc", "aluminium-sulfate", "the acid that the metal ion makes does not run out"],
    ["ethanoic-acid", "iron-iii-nitrate", "a record leaves it out: it may turn darker"],
    [
      "sulfuric-acid",
      "ammonium-nitrate",
      "a record leaves it out: hot ammonium nitrate can explode",
    ],
    ["magnesium-oxide", "ammonium-iron-ii-sulfate", "a record leaves iron(II) out"],
  ])("%s and %s stay without data: %s", (a, b) => {
    expect(meet(coverage, a, b).result).toBe("unknown");
  });

  // Not every acid does what the strong ones do. "nothing" and "unknown" have no record.
  it.each([
    ["aluminium", "ethanoic-acid", "nothing", ""],
    ["aluminium", "citric-acid", "unknown", ""],
    ["tin", "hydrochloric-acid", "reacts", "tin-with-acid"],
    ["tin", "sulfuric-acid", "nothing", ""],
    ["tin", "ethanoic-acid", "unknown", ""],
    // Vinegar slowly dissolves lead, which is a poison.
    ["lead", "ethanoic-acid", "unknown", ""],
    ["lead", "hydrochloric-acid", "nothing", ""],
    ["lead-oxide", "phosphoric-acid", "unknown", ""],
    ["lead-oxide", "ethanoic-acid", "reacts", "lead-oxide-with-acid"],
    ["calcium-oxide", "phosphoric-acid", "reacts", "calcium-oxide-with-water"],
    // The oxide takes electrons, and these acids could give some.
    ["manganese-dioxide", "phosphoric-acid", "nothing", ""],
    ["manganese-dioxide", "ethanoic-acid", "unknown", ""],
  ])("%s and %s: %s %s", (a, b, result, record) => {
    const meeting = meet(coverage, a, b);
    expect([meeting.result, meeting.result === "reacts" ? meeting.by : ""]).toEqual([
      result,
      record,
    ]);
  });

  it.each([
    ["sulfuric-acid", "copper-sulfate", "nothing", "the bottle holds dilute acid"],
    ["phosphoric-acid", "calcium-hydroxide", "reacts", "even weak limewater is an alkali"],
    ["citric-acid", "calcium-hydroxide", "reacts", "even weak limewater is an alkali"],
    ["air", "calcium-hydroxide", "reacts", "a skin forms on limewater"],
    ["air", "sodium-hydroxide", "nothing", "it takes up carbon dioxide unseen"],
    ["iron-iii-chloride", "sodium-sulfite", "reacts", "it turns red"],
  ])("%s and %s: %s, because %s", (a, b, result) => {
    expect(meet(coverage, a, b).result).toBe(result);
  });

  it.each(["iodine", "bromine-water", "chlorine-water", "chlorine"])(
    "%s never seems harmless with ammonia",
    (halogen) => {
      for (const id of ["ammonia-solution", "ammonia", "ammonium-chloride", "ammonium-nitrate"]) {
        const { result, by } = meet(coverage, halogen, id);
        expect([id, result, by]).toEqual([id, "unknown", "danger of explosive compounds"]);
      }
    },
  );
});
