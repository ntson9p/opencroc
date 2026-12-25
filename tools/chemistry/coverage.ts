import { type Equation, parseEquation, parseFormula } from "./formula.ts";
import { converted, perWater } from "./grade.ts";
import type {
  Equilibrium,
  Indicator,
  Ion,
  Quiet,
  Reaction,
  Salts,
  Shelf,
  Substance,
} from "./schema.ts";
import { type Balance, balance, type Constants, constantsOf, excess } from "./solution.ts";

/** Everything that says what two chemicals do together. */
export interface Knowledge {
  readonly shelf: Shelf;
  /** Atomic masses. */
  readonly elements: ReadonlyMap<string, number>;
  readonly substances: ReadonlyMap<string, Substance>;
  readonly ions: readonly Ion[];
  readonly indicators: ReadonlyMap<string, Indicator>;
  readonly equilibria: readonly Equilibrium[];
  readonly reactions: readonly Reaction[];
  readonly quiet: readonly Quiet[];
  readonly salts: Salts;
}

/** "nothing": no visible change. "unknown": the app says that it has no data. */
export interface Meeting {
  readonly result: "reacts" | "nothing" | "unknown";
  /** The record or rule that says so, or what is missing. */
  readonly by: string;
  /** Such as "heat". Empty if it happens at room temperature. */
  readonly needs?: readonly string[];
}

type Kind = "solution" | "solid" | "metal" | "gas" | "indicator";

/** A chemical as it is when it meets another one, in a little water if anything dissolves. */
export interface Thing {
  readonly id: string;
  readonly kind: Kind;
  /** Amounts of what dissolves, in mol per litre. */
  readonly amounts: ReadonlyMap<string, number>;
  /** All that is there, such as "Cu(s)" or "Cl-(aq)". */
  readonly species: ReadonlySet<string>;
}

/** Strength of the solutions, in mol/L, before they are mixed. */
const STRENGTH = 0.1;
/** What dissolves less than this, in grams per 100 g of water, counts as insoluble. */
const DISSOLVES = 0.1;
/** Weaker acids and bases do not attack metals and oxides fast enough to be seen. */
const ATTACKS = 0.0005;
/** Precipitates must be this far beyond their limit, as a logarithm: a factor of 2. */
const MARGIN = 0.3;

const AS_MOLECULES: Readonly<Record<string, string>> = {
  CH3COOH: "CH3COOH",
  H3PO4: "H3PO4",
  C6H8O7: "C6H8O7",
  NH3: "NH3",
  H2O2: "H2O2",
  Br2: "Br2",
  Cl2: "Cl2",
  I2: "I2",
  SO2: "SO2",
  CO2: "CO2",
};

/** Can take electrons from something else in a school laboratory. */
const TAKERS = [
  ...["MnO4-", "MnO2", "Cr2O7-2", "IO3-", "H2O2", "Cl2", "Br2", "I2"],
  ...["O2", "NO2", "Fe+3", "Cu+2", "Ag+", "S", "SO2"],
];
const STRONG = ["MnO4-", "MnO2", "Cr2O7-2"];

/**
 * Can give electrons, and to which of these. If two of them meet, only a record may say what
 * happens. The list is longer than what really reacts: that only makes us say "no data" more often.
 */
const GIVERS: Readonly<Record<string, readonly string[]>> = {
  "Cl-": STRONG,
  "Br-": [...STRONG, "IO3-", "H2O2", "Cl2"],
  "I-": TAKERS,
  "SO3-2": TAKERS,
  "HSO3-": TAKERS,
  SO2: TAKERS,
  "S2O3-2": TAKERS,
  "Fe+2": TAKERS,
  "Sn+2": TAKERS,
  "Mn+2": [...STRONG, "IO3-", "H2O2", "Cl2", "Br2", "O2"],
  H2O2: TAKERS,
  NO2: TAKERS,
  NH3: [...STRONG, "IO3-", "H2O2", "Cl2", "Br2", "I2", "O2", "NO2"],
  "NH4+": [...STRONG, "Cl2", "Br2"],
  H2: TAKERS,
  S: TAKERS,
  C: TAKERS,
  C6H8O7: [...STRONG, "IO3-", "H2O2", "Cl2", "Br2", "Ag+", "Fe+3"],
  CH3COOH: STRONG,
};

/** Oxides that behave like their hydroxides. Burnt aluminium and iron oxide hardly react at all. */
const OXIDES = ["MgO", "CaO", "CuO", "ZnO", "PbO"];

/** Their acids are so strong that these ions never take up protons. */
const STRONG_ACIDS = ["Cl-", "Br-", "I-", "NO3-", "SO4-2"];
/** Never form a solid at the strength of our solutions, and are neither acids nor bases. */
const SPECTATORS = ["Li+", "Na+", "K+", "NO3-", "CH3COO-", ...STRONG_ACIDS];

const bare = (species: string) => species.replace(/\((s|l|g|aq)\)$/, "");
const chargeOf = (species: string) => parseFormula(species).charge;

export class Coverage {
  readonly #knowledge: Knowledge;
  readonly #constants: Constants;
  readonly #reactions: readonly { readonly record: Reaction; readonly equation: Equation }[];
  readonly #things = new Map<string, Thing>();
  /** Volts against hydrogen, from the free energies of the ions. */
  readonly #volts = new Map<string, number>();

  constructor(knowledge: Knowledge) {
    this.#knowledge = knowledge;
    this.#constants = constantsOf(knowledge.equilibria);
    this.#reactions = knowledge.reactions.map((record) => ({
      record,
      equation: parseEquation(record.equation),
    }));
    for (const { formula, values } of knowledge.ions) {
      const { atoms, charge } = parseFormula(formula);
      const gibbs = values.find(({ property }) => property === "formationGibbs")?.from[0];
      if (charge <= 0 || atoms.size !== 1 || !gibbs || atoms.has("H")) continue;
      const kilojoules = converted(gibbs, "formationGibbs");
      this.#volts.set(formula, (kilojoules * 1000) / (charge * 96_485));
    }
    for (const { items } of Object.values(knowledge.shelf)) {
      for (const { id, record, forms } of items)
        this.#things.set(id, this.#thing(id, record, forms));
    }
  }

  get things(): readonly Thing[] {
    return [...this.#things.values()];
  }

  /** Every pair once. */
  pairs(): { a: Thing; b: Thing; meeting: Meeting }[] {
    const { things } = this;
    return things.flatMap((a, index) =>
      things.slice(index + 1).map((b) => ({ a, b, meeting: this.meet(a, b) })),
    );
  }

  meet(a: Thing, b: Thing): Meeting {
    const listed = this.#listed(a, b);
    if (listed && !listed.needs) return listed;
    const calculated = this.#calculated(a, b);
    if (calculated?.result === "reacts") return calculated;
    // One that needs heat still counts, but only if nothing happens before.
    if (listed) return listed;
    if (calculated?.result === "unknown") return calculated;
    const open = this.#open(a, b);
    if (open) return { result: "unknown", by: open };
    return { result: "nothing", by: calculated?.by ?? "quiet" };
  }

  // ---- What a chemical is made of ----

  #thing(id: string, record: string, forms: readonly string[]): Thing {
    const { substances, indicators } = this.#knowledge;
    const amounts = new Map<string, number>();
    if (indicators.has(record)) {
      return { id, kind: "indicator", amounts, species: new Set([`${record}(aq)`]) };
    }
    const substance = substances.get(record);
    if (!substance) return { id, kind: "gas", amounts, species: new Set([`${record}(g)`]) };
    const formula = substance.formula.split("·")[0] ?? "";
    const asGas = forms.includes("gas");
    const dissolved = AS_MOLECULES[formula];
    const species = new Set<string>();
    if (asGas) species.add(`${formula}(g)`);
    if (forms.includes("solution") || asGas) {
      if (dissolved) amounts.set(dissolved, STRENGTH);
      else for (const [ion, count] of this.#split(formula)) amounts.set(ion, STRENGTH * count);
      for (const ion of this.#dissolved(amounts)) species.add(`${ion}(aq)`);
      // These attack metals in their own way, so they need their own records.
      if (formula === "HNO3") species.add("HNO3(aq)");
      if (formula === "H2SO4") species.add("H2SO4(l)");
      return { id, kind: asGas ? "gas" : "solution", amounts, species };
    }
    if (formula === "H2O") return { id, kind: "solution", amounts, species: new Set() };
    species.add(`${formula}(s)`);
    if (parseFormula(formula).atoms.size === 1 && !["C", "S"].includes(formula)) {
      return { id, kind: "metal", amounts, species };
    }
    // Some solids dissolve a little, and what is dissolved can react.
    const strength = this.#strength(substance);
    if (strength > 0) {
      for (const [ion, count] of this.#split(formula)) amounts.set(ion, strength * count);
    }
    for (const ion of this.#dissolved(amounts)) species.add(`${ion}(aq)`);
    return { id, kind: "solid", amounts, species };
  }

  /** How much of a solid dissolves at room temperature, in mol/L, or 0 if that is next to nothing. */
  #strength({ formula, solubility }: Substance): number {
    const grams = this.#solubility(solubility);
    if (grams === undefined || grams < DISSOLVES) return 0;
    const { elements } = this.#knowledge;
    const [dry = ""] = formula.split("·");
    let mass = 0;
    for (const [element, count] of parseFormula(dry).atoms) {
      mass += (elements.get(element) ?? Number.NaN) * count;
    }
    return Math.min(STRENGTH, (10 * grams) / mass);
  }

  /** Grams in 100 g of water, at 15 to 30 °C. */
  #solubility(solubility: Substance["solubility"]): number | undefined {
    for (const { from } of solubility) {
      const [first] = from;
      const point = first?.points.find(([celsius]) => celsius >= 15 && celsius <= 30);
      // The mass of crystal water does not matter here: soluble or not is a rough question.
      if (first && point) return perWater(point[1], first, { dry: 100, crystals: 100 });
    }
    return undefined;
  }

  /** Forms that make up at least a thousandth of what is dissolved. */
  #dissolved(amounts: ReadonlyMap<string, number>): string[] {
    if (amounts.size === 0) return [];
    const { species } = balance(amounts, this.#constants);
    return [...species]
      .filter(([name, amount]) => amount > (/^(H\+|OH-)$/.test(name) ? ATTACKS : STRENGTH / 1000))
      .map(([name]) => name);
  }

  /** "(NH4)2Fe(SO4)2" into its ions. */
  #split(formula: string): [string, number][] {
    const { atoms } = parseFormula(formula);
    const ions = this.#knowledge.ions.map(({ formula: name }) => ({ name, ...parseFormula(name) }));
    const fits = (parts: readonly (readonly [string, number])[]) => {
      const sum = new Map<string, number>();
      let charge = 0;
      for (const [name, count] of parts) {
        const ion = parseFormula(name);
        charge += ion.charge * count;
        for (const [element, n] of ion.atoms) sum.set(element, (sum.get(element) ?? 0) + n * count);
      }
      return (
        charge === 0 && sum.size === atoms.size && [...sum].every(([e, n]) => atoms.get(e) === n)
      );
    };
    const inside = ions.filter((ion) => [...ion.atoms].every(([e, n]) => (atoms.get(e) ?? 0) >= n));
    const cations = inside.filter(({ charge }) => charge > 0);
    const anions = inside.filter(({ charge }) => charge < 0);
    for (const anion of anions) {
      for (let count = 1; count <= 3; count += 1) {
        for (const cation of cations) {
          for (let n = 1; n <= 3; n += 1) {
            const two = [
              [cation.name, n],
              [anion.name, count],
            ] as const;
            if (fits(two)) return two.map(([name, number]) => [name, number]);
            for (const second of cations) {
              const three = [...two, [second.name, 1]] as const;
              if (second !== cation && fits(three)) return three.map(([x, y]) => [x, y]);
            }
          }
        }
      }
    }
    return [];
  }

  // ---- What the records say ----

  #listed(a: Thing, b: Thing): Meeting | undefined {
    const both = new Set([...a.species, ...b.species, "H2O(l)", "H2O(g)"]);
    // With a metal, nitric acid gives no hydrogen.
    const metal = a.kind === "metal" || b.kind === "metal";
    if (metal && both.has("HNO3(aq)")) both.delete("H+(aq)");
    const wet = ({ kind }: Thing) => kind === "solution" || kind === "indicator";
    const water = new Set(["H2O(l)", "H2O(g)"]);
    const found = this.#reactions.filter(({ record, equation }) => {
      const needed = equation.left.map(({ formula, state }) => `${formula}(${state})`);
      const air = record.needs.some(({ what }) => what === "air");
      const there = (name: string, set: ReadonlySet<string>) =>
        set.has(name) || (air && name === "O2(g)");
      if (!needed.every((name) => there(name, both))) return false;
      const others = needed.filter((name) => !water.has(name) && !(air && name === "O2(g)"));
      const alone = (one: Thing) => others.every((name) => one.species.has(name));
      // With the water of a solution, a metal such as sodium reacts whatever else is dissolved.
      if (alone(a) && alone(b)) return false;
      if (alone(a)) return needed.includes("H2O(l)") && wet(b);
      if (alone(b)) return needed.includes("H2O(l)") && wet(a);
      return true;
    });
    const needsOf = ({ record }: (typeof found)[number]) =>
      record.needs.map(({ what }) => what).filter((what) => what !== "air");
    const [best] = found.sort((one, other) => needsOf(one).length - needsOf(other).length);
    if (!best) return undefined;
    const needs = needsOf(best);
    const { id } = best.record;
    return { result: "reacts", by: id, ...(needs.length > 0 && { needs }) };
  }

  #isQuiet(one: string, other: string): boolean {
    // "*(s)" stands for every solid.
    const has = (list: readonly string[], name: string) =>
      list.includes(name) || list.includes(`*${/\((s|l|g|aq)\)$/.exec(name)?.[0]}`);
    return this.#knowledge.quiet.some(
      ({ between, and }) =>
        (has(between, one) && has(and, other)) || (has(between, other) && has(and, one)),
    );
  }

  // ---- What follows from constants ----

  #mixed(a: Thing, b: Thing): { mix: Balance; alone: readonly [Balance, Balance] } | undefined {
    const amounts = new Map<string, number>();
    for (const thing of [a, b]) {
      for (const [name, amount] of thing.amounts) {
        amounts.set(name, (amounts.get(name) ?? 0) + amount / 2);
      }
    }
    if (amounts.size === 0) return undefined;
    const constants = this.#constants;
    return {
      mix: balance(amounts, constants),
      alone: [balance(a.amounts, constants), balance(b.amounts, constants)],
    };
  }

  #calculated(a: Thing, b: Thing): Meeting | undefined {
    if (a.kind === "metal" || b.kind === "metal") return this.#displaced(a, b);
    const indicator = a.kind === "indicator" ? a : b.kind === "indicator" ? b : undefined;
    if (indicator) return this.#coloured(indicator, indicator === a ? b : a);
    if (a.amounts.size === 0 || b.amounts.size === 0) return undefined;
    const mixed = this.#mixed(a, b);
    if (!mixed) return undefined;
    const { mix, alone } = mixed;
    let close: string | undefined;
    for (const solid of this.#constants.solids) {
      const before = Math.max(...alone.map((one) => excess(one, solid)));
      const now = excess(mix, solid);
      if (now > MARGIN && before < MARGIN) return { result: "reacts", by: solid.record };
      // The constants are not good enough to say on which side of the limit it is.
      if (now > 0 && before < 0) close = solid.record;
    }
    for (const [cation, anion] of this.#combinations(a, b)) {
      if (this.#salt(cation, anion) === "insoluble") {
        return { result: "reacts", by: `salts: ${cation} ${anion}` };
      }
    }
    // Protons that move from one chemical to the other. That of hydrogensulfate shows nothing.
    for (const [first, lost] of mix.lost) {
      if (first === "HSO4-") continue;
      const was = alone.find((one) => one.lost.has(first))?.lost.get(first) ?? lost;
      if (Math.abs(lost - was) > 0.1) return { result: "reacts", by: `protons: ${first}` };
    }
    const acid = [...a.amounts.keys(), ...b.amounts.keys()];
    if (acid.includes("H+") && acid.includes("OH-"))
      return { result: "reacts", by: "water-dissociation" };
    if (close) return { result: "unknown", by: `close to the limit: ${close}` };
    return { result: "nothing", by: "calculated" };
  }

  /** Metals push nobler ones out of their solutions. */
  #displaced(a: Thing, b: Thing): Meeting | undefined {
    const [metal, other] = a.kind === "metal" ? [a, b] : [b, a];
    const mine = [...metal.species].map(bare)[0] ?? "";
    const own = this.#own(mine);
    for (const ion of other.amounts.keys()) {
      const its = this.#volts.get(ion);
      // Aluminium and more active metals never form in water.
      if (its === undefined || its < -0.8 || ion.startsWith(`${mine}+`)) continue;
      if (ion === "Fe+3" || own === undefined) continue;
      if (its - own > 0.1 && !this.#isQuiet(`${mine}(s)`, `${ion}(aq)`)) {
        return { result: "reacts", by: `displacement: ${mine} ${ion}` };
      }
    }
    return undefined;
  }

  #coloured(indicator: Thing, other: Thing): Meeting | undefined {
    const record = this.#knowledge.indicators.get(bare([...indicator.species][0] ?? ""));
    if (!record) return undefined;
    const { id, changes } = record;
    if (record.with.some(({ species }) => other.species.has(species))) {
      return { result: "reacts", by: `colour of ${id}` };
    }
    const pH = this.#pH(other);
    if (changes.length === 0 || pH === undefined) return undefined;
    // From water, which is neutral, to the other end of a colour step.
    const crossed = changes.some(({ from: [first] }) => {
      if (!first) return false;
      const { low, high } = first;
      return high <= 7 ? pH < high : low >= 7 ? pH > low : pH < 6 || pH > 8;
    });
    return { result: crossed ? "reacts" : "nothing", by: `colour of ${id}` };
  }

  /** pH of a chemical in water, if we know it. */
  #pH(thing: Thing): number | undefined {
    if (thing.amounts.size > 0) return balance(thing.amounts, this.#constants).pH;
    const name = [...thing.species].find((species) => species.endsWith("(s)"));
    const hydroxide = name === undefined ? undefined : this.#solidOf(bare(name));
    // A saturated solution of a hydroxide with two OH-: [OH-]³ / 2 = K.
    const count = hydroxide?.ions.find(({ species }) => species === "OH-")?.count;
    if (!hydroxide || count !== 2) return undefined;
    return 14 + (hydroxide.logK + Math.log10(2)) / 3;
  }

  #combinations(a: Thing, b: Thing): [string, string][] {
    const ions = (thing: Thing, sign: 1 | -1) =>
      [...thing.amounts.keys()].filter((name) => Math.sign(chargeOf(name)) === sign);
    const pairs = (one: Thing, other: Thing) =>
      ions(one, 1).flatMap((cation) =>
        ions(other, -1).map((anion): [string, string] => [cation, anion]),
      );
    return [...pairs(a, b), ...pairs(b, a)].filter(
      ([cation, anion]) => cation !== "H+" && anion !== "OH-",
    );
  }

  /** Whether a salt dissolves: from its solubility, a constant, or a source that says so. */
  #salt(cation: string, anion: string): "soluble" | "insoluble" | "constant" | undefined {
    const { substances, salts } = this.#knowledge;
    const has = (ions: readonly { species: string }[]) =>
      ions.some(({ species }) => species === cation) &&
      ions.some(({ species }) => species === anion);
    if (this.#constants.solids.some(({ ions }) => has(ions))) return "constant";
    for (const { formula, solubility } of substances.values()) {
      const [dry = ""] = formula.split("·");
      const parts = this.#split(dry).map(([species]) => ({ species }));
      if (parts.length !== 2 || !has(parts)) continue;
      const grams = this.#solubility(solubility);
      if (grams !== undefined) return grams > 10 * DISSOLVES ? "soluble" : undefined;
    }
    const entry =
      salts.find((one) => one.cation === cation && one.anion === anion) ??
      salts.find(
        (one) =>
          (one.cation === cation && one.anion === "*") ||
          (one.cation === "*" && one.anion === anion),
      );
    return entry?.kind === "insoluble" ? "insoluble" : entry ? "soluble" : undefined;
  }

  // ---- What nobody has said ----

  /** The first gap that keeps us from saying "no visible change". */
  #open(a: Thing, b: Thing): string | undefined {
    const wet = a.kind === "solution" || b.kind === "solution" || a.kind === b.kind;
    for (const one of this.#facing(a, b, wet)) {
      for (const other of this.#facing(b, a, wet)) {
        if (this.#isQuiet(one, other)) continue;
        const gap = this.#gap(one, other);
        if (gap) return gap;
      }
    }
    return undefined;
  }

  /** What of a chemical meets the other one. A gas meets a solution dissolved, if it can. */
  #facing(thing: Thing, other: Thing, wet: boolean): string[] {
    const all = [...thing.species];
    if (all.length === 0) return ["H2O(l)"];
    if (thing.kind !== "gas" || thing.amounts.size === 0) return all;
    const dissolves = wet && other.kind === "solution";
    return all.filter((name) => name.endsWith("(g)") !== dissolves);
  }

  #gap(one: string, other: string): string | undefined {
    const [x, y] = [bare(one), bare(other)];
    if (x === y) return undefined;
    const gap = `${one} with ${other}`;
    const dissolved = (name: string) => name.endsWith("(aq)");
    const indicators = this.#knowledge.indicators;
    if (indicators.has(x) || indicators.has(y)) {
      // Acids and bases are calculated. What bleaches or dyes needs a record.
      const name = indicators.has(x) ? other : one;
      const special = [...TAKERS, "HSO3-", "HNO3"].includes(bare(name));
      return (dissolved(name) || name === "H2O(l)") && !special ? undefined : gap;
    }
    if (GIVERS[x]?.includes(y) || GIVERS[y]?.includes(x)) return gap;
    if (one === "H2O(l)" || other === "H2O(l)") {
      const name = one === "H2O(l)" ? other : one;
      return dissolved(name) ? undefined : gap;
    }
    // A gas can act as an acid, as a base, or by moving electrons. All of that is looked at above.
    const gas = one.endsWith("(g)") ? x : other.endsWith("(g)") ? y : undefined;
    if (gas && (dissolved(one) || dissolved(other)) && gas !== "HCl") return undefined;
    if (dissolved(one) && dissolved(other)) {
      const [p, q] = [chargeOf(x), chargeOf(y)];
      if (p * q >= 0) return undefined;
      const [cation, anion] = p > 0 ? [x, y] : [y, x];
      if (cation === "H+" || anion === "OH-") return undefined;
      return this.#known(cation, anion) ? undefined : `salt ${cation} ${anion}`;
    }
    if (dissolved(one) !== dissolved(other)) {
      const [solid, ion] = dissolved(one) ? [other, x] : [one, y];
      if (solid.endsWith("(s)") && this.#stays(bare(solid), ion)) return undefined;
    }
    return gap;
  }

  /** Whether a solid keeps its form next to an ion, because the ion can make nothing better. */
  #stays(solid: string, ion: string): boolean {
    const main = this.#knowledge.ions.some(({ formula }) => formula === ion);
    const own = this.#own(solid);
    if (own !== undefined) {
      if (parseFormula(ion).atoms.has(solid) && ion !== "Fe+3") return true;
      const its = this.#volts.get(ion);
      // A nobler ion has been looked at before. Close neighbours need a record.
      if (its !== undefined) return its < own - 0.1 && ion !== "Fe+3";
      if (["H+", "HNO3", "H2SO4", "NH4+", "OH-", "NH3", ...TAKERS].includes(ion)) return false;
      // Everything else leaves the metal alone, if water does.
      return this.#isQuiet(`${solid}(s)`, "H2O(l)");
    }
    // Acids only attack what can take up protons.
    const salty = this.#split(solid).some(([part]) => STRONG_ACIDS.includes(part));
    if (["H+", "HNO3", "H2SO4", "NH4+"].includes(ion)) return salty;
    if (["OH-", "NH3"].includes(ion)) return false;
    // Forms such as FeOH+2 stand for an acid solution, which has its own records.
    if (!main || SPECTATORS.includes(ion)) return true;
    const salt = this.#solidOf(solid);
    // Sand, soot and the like leave everything else alone, if they leave water alone.
    if (!salt) return !/CO3|OH/.test(solid) && this.#isQuiet(`${solid}(s)`, "H2O(l)");
    const [cation, anion] = salt.ions.map(({ species }) => species);
    if (!cation || !anion) return false;
    const sign = chargeOf(ion);
    if (sign === 0) return true;
    const kept = sign > 0 ? anion : cation;
    if (ion === cation || ion === anion) return true;
    const rival = sign > 0 ? [ion, kept] : [kept, ion];
    if (this.#salt(rival[0] ?? "", rival[1] ?? "") === "soluble") return true;
    const other = this.#constants.solids.find(({ ions }) =>
      rival.every((name) => ions.some(({ species }) => species === name)),
    );
    const per = (one: typeof salt) =>
      one.logK / (one.ions.find(({ species }) => species === kept)?.count ?? 1);
    return other !== undefined && per(other) > per(salt);
  }

  /** Volts of a metal, or `undefined` for anything else. */
  #own(element: string): number | undefined {
    const { atoms } = parseFormula(element);
    if (atoms.size !== 1) return undefined;
    const all = [...this.#volts].filter(([ion]) => parseFormula(ion).atoms.has(element));
    return all.length > 0 ? Math.min(...all.map(([, volts]) => volts)) : undefined;
  }

  /** An oxide counts as its hydroxide, which it turns into in water, if at all. */
  #solidOf(formula: string) {
    const { atoms } = parseFormula(formula);
    const metal = [...atoms.keys()].find((element) => element !== "O") ?? "";
    const oxide = atoms.size === 2 && atoms.has("O");
    return this.#constants.solids.find((solid) =>
      oxide
        ? solid.ions.some(({ species }) => species === "OH-") &&
          solid.ions.some(({ species }) => parseFormula(species).atoms.has(metal)) &&
          OXIDES.includes(formula)
        : solid.formula.split("·")[0] === formula,
    );
  }

  #known(cation: string, anion: string): boolean {
    // Forms that only exist next to others, such as FeOH+2, bring no salts of their own.
    const main = (name: string) => this.#knowledge.ions.some(({ formula }) => formula === name);
    return !main(cation) || !main(anion) || this.#salt(cation, anion) !== undefined;
  }
}
