import { parseEquation, parseFormula } from "./formula.ts";
import { converted, perWater } from "./grade.ts";
import {
  isAcidIon,
  isAcidOrBase,
  isAcidSalt,
  isExplosive,
  type Match,
  Records,
  STRONG_ALKALI,
  TRACE,
} from "./match.ts";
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
import {
  type Amounts,
  type Balance,
  balance,
  type Constants,
  constantsOf,
  excess,
  formed,
} from "./solution.ts";
import { ATTACKS, bare, HALOGENS, isWater, isWet, STRENGTH, type Thing } from "./thing.ts";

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

/**
 * "reacts": something happens, even if a gas or a solid only dissolves.
 * "nothing": no visible change. "unknown": the app says that it has no data.
 */
export interface Meeting {
  readonly result: "reacts" | "nothing" | "unknown";
  /** The record or rule that says so, or what is missing. */
  readonly by: string;
  /** Such as "heat". Empty if it happens at room temperature. */
  readonly needs?: readonly string[];
}

/** What dissolves less than this, in grams per 100 g of water, counts as insoluble. */
const DISSOLVES = 0.1;
/** Precipitates must be this far beyond their limit, as a logarithm: a factor of 2. */
const MARGIN = 0.3;
/** The same for hydroxides, for each OH-: metals also form basic salts, which dissolve less. */
const BASIC = 1;
/** In stronger solutions, in mol/L, the forces between ions are not known: a factor of 8. */
const TOO_STRONG = 0.5;
/**
 * An acid and a base react if this many protons change sides, in mol/L. Less moves in every
 * mixture, such as between two acids, and nobody sees or feels it.
 */
const MOVED = STRENGTH / 4;
/**
 * Metals closer than this, in volts, need a record to say that one pushes the other out: a thin
 * layer of oxide can stop it. For the other direction, half of it is enough.
 */
const VOLTS = 0.2;
/** Next to weaker bases, the carbon dioxide from the air decides about the pH of water. */
const CLEARLY_ALKALINE = 9;
/** Less of a solid than this, in mol/L, cannot be seen. */
const SEEN = 0.001;
/** So close to the start of a colour step, the pH is not known well enough to say what people see. */
const PH_MARGIN = 0.2;
/** Slower reactions with the water must not hide what is dissolved in it. */
const SLOW = ["minutes", "hours", "days"];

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
  ...["O2", "NO2", "HNO3", "Fe+3", "Cu+2", "Ag+", "S", "SO2"],
];
const STRONG = ["MnO4-", "MnO2", "Cr2O7-2"];

/**
 * Can give electrons, and to which of these. If two of them meet, only a record may say what
 * happens. The list is longer than what really reacts: that only makes us say "no data" more often.
 */
const GIVERS: Readonly<Record<string, readonly string[]>> = {
  "Cl-": ["MnO4-", "Cr2O7-2"],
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
  Br2: [...STRONG, "IO3-", "H2O2", "Cl2"],
  I2: [...STRONG, "IO3-", "H2O2", "Cl2", "Br2"],
  NH3: [...STRONG, "IO3-", "H2O2", "Cl2", "Br2", "I2", "O2", "NO2"],
  "NH4+": [...STRONG, "Cl2", "Br2"],
  H2: TAKERS,
  S: TAKERS,
  C: TAKERS,
  C6H8O7: [...STRONG, "IO3-", "H2O2", "Cl2", "Br2", "Ag+", "Fe+3"],
  CH3COOH: STRONG,
};

/** React with water a little, which gives acids. Bases and silver use those up. */
const TAKES_FROM_HALOGENS = ["OH-", "CO3-2", "HCO3-", "Ag+"];
/** Do nothing to what is dissolved, unless they give or take electrons. */
const IDLE_GASES = ["H2", "O2", "N2", "air"];

/** Oxides that behave like their hydroxides. Burnt aluminium and iron oxide hardly react at all. */
const OXIDES = ["MgO", "CaO", "CuO", "ZnO", "PbO"];

/** Their acids are so strong that these ions never take up protons. */
const STRONG_ACIDS = ["Cl-", "Br-", "I-", "NO3-", "SO4-2"];
/** What is left of weaker acids in water. */
const ACIDS = ["CH3COOH(aq)", "C6H8O7(aq)", "H3PO4(aq)", "HSO4-(aq)"];
/** Bleach dyes, or are not known to leave them alone. */
const BLEACHES = [...STRONG, "IO3-", "H2O2", "Cl2", "Br2", "I2", "O2", "NO2", "SO2", "HSO3-"];
/** Dissolved metals that neither take nor give electrons easily. */
const CALM_METALS = ["Mg+2", "Ca+2", "Ba+2", "Zn+2", "Al+3", "Ni+2", "Co+2", "Pb+2"];
/** Never form a solid at the strength of our solutions, and are neither acids nor bases. */
const SPECTATORS = ["Li+", "Na+", "K+", "NO3-", "CH3COO-", ...STRONG_ACIDS];

const chargeOf = (species: string) => parseFormula(species).charge;
const together = (...names: readonly string[]) => [...names].sort().join(" ");

export class Coverage {
  readonly #knowledge: Knowledge;
  readonly #constants: Constants;
  readonly #records: Records;
  readonly #things = new Map<string, Thing>();
  /** Pairs of ions that are what is left after a reaction that needs nothing. */
  readonly #ends = new Set<string>();
  /** Volts against hydrogen, from the free energies of the ions. */
  readonly #volts = new Map<string, number>();

  constructor(knowledge: Knowledge) {
    this.#knowledge = knowledge;
    this.#constants = constantsOf(knowledge.equilibria);
    this.#records = new Records(knowledge.reactions);
    for (const { equation, needs } of knowledge.reactions) {
      const ends = parseEquation(equation).right.filter(({ formula }) => formula !== "H2O");
      const isDissolved = ends.every(({ state }) => state === "aq");
      if (needs.length > 0 || ends.length !== 2 || !isDissolved) continue;
      this.#ends.add(together(...ends.map(({ formula }) => formula)));
    }
    for (const { formula, values } of knowledge.ions) {
      const { atoms, charge } = parseFormula(formula);
      const gibbs = values.find(({ property }) => property === "formationGibbs")?.from[0];
      if (charge <= 0 || atoms.size !== 1 || !gibbs || atoms.has("H")) continue;
      const kilojoules = converted(gibbs, "formationGibbs");
      this.#volts.set(formula, (kilojoules * 1000) / (charge * 96_485));
    }
    for (const { items } of Object.values(knowledge.shelf)) {
      for (const { id, record, also, forms } of items)
        this.#things.set(id, this.#thing(id, record, also, forms));
    }
  }

  get things(): readonly Thing[] {
    return [...this.#things.values()];
  }

  get reactions(): readonly Reaction[] {
    return this.#knowledge.reactions;
  }

  /** Every pair once. */
  pairs(): { a: Thing; b: Thing; meeting: Meeting }[] {
    const { things } = this;
    return things.flatMap((a, index) =>
      things.slice(index + 1).map((b) => ({ a, b, meeting: this.meet(a, b) })),
    );
  }

  meet(a: Thing, b: Thing): Meeting {
    if (isExplosive(a, b)) return { result: "unknown", by: "danger of explosive compounds" };
    const matches = this.#records.matching(a, b);
    const reacts = (match: Match): Meeting => ({
      result: "reacts",
      by: match.id,
      ...(match.needs.length > 0 && { needs: match.needs }),
    });
    const now = matches.find(({ by, needs }) => by !== "slow" && needs.length === 0);
    // That a gas dissolves in the water must not hide what it does with the rest.
    const isGas = [a, b].some(({ kind }) => kind === "gas");
    const isWeak = now?.by === "water" && (isGas || SLOW.includes(this.#speed(now.id) ?? ""));
    if (now && (!isWeak || [a, b].some(isWater))) return reacts(now);
    const calculated = this.#dissolving(a, b) ?? this.#calculated(a, b);
    // One that needs heat still counts, but only if nothing happens before. If only protons
    // move, the record knows better what people notice. In pure water, the mildest comes first.
    const later = [a, b].some(isWater)
      ? matches.toSorted((one, two) => one.needs.length - two.needs.length)[0]
      : matches.find(({ by }) => by === "both");
    if (calculated?.result === "reacts" && !(later && calculated.by.startsWith("protons")))
      return calculated;
    if (later) return reacts(later);
    if (calculated?.result === "unknown") return calculated;
    const open = this.#open(a, b);
    if (open) return { result: "unknown", by: open };
    if (now) return reacts(now);
    const slow = matches.find(({ by }) => by === "slow");
    if (slow && !this.#isKept(a, b)) return reacts(slow);
    const except = this.#excepted(a, b);
    if (except) return { result: "unknown", by: `except: ${except}` };
    return { result: "nothing", by: calculated?.by ?? "quiet" };
  }

  /**
   * A record that would apply if something else were not there. It does not say what happens
   * instead. That is fine if a source says "nothing", if it is what forms, or if a constant
   * has already told us how much of a solid can form.
   */
  #excepted(a: Thing, b: Thing): string | undefined {
    const all = [...a.species.keys(), ...b.species.keys()];
    return this.#records.excepted(a, b).find(({ equation: { left, right }, found }) => {
      const made = right.map(({ formula }) => formula);
      const isSalt = left.every(({ state }) => state === "aq");
      if (isSalt && this.#constants.solids.some(({ formula }) => made.includes(formula)))
        return false;
      return !found.some(
        (name) => made.includes(bare(name)) || all.some((other) => this.#isQuiet(name, other)),
      );
    })?.id;
  }

  /** Whether a source says that a metal ion forms no such solid with the other chemical. */
  #isKnown(a: Thing, b: Thing, { ions }: { ions: readonly { species: string }[] }): boolean {
    const metal = ions.find(({ species }) => chargeOf(species) > 0)?.species ?? "";
    const rest = ions.find(({ species }) => chargeOf(species) < 0)?.species ?? "";
    const elements = [...parseFormula(rest).atoms.keys()].filter(
      (one) => !["O", "H"].includes(one),
    );
    // Carbon dioxide can bring carbonate, for example. Mixtures such as air have no formula.
    const atomsOf = (name: string) => (/^[A-Z]/.test(name) ? parseFormula(bare(name)).atoms : null);
    const brings = (name: string) =>
      name === `${rest}(aq)` || elements.some((element) => atomsOf(name)?.has(element));
    return [
      { one: a, other: b },
      { one: b, other: a },
    ].some(
      ({ one, other }) =>
        one.species.has(`${metal}(aq)`) &&
        [...other.species.keys()].some(
          (name) => brings(name) && this.#isQuiet(`${metal}(aq)`, name),
        ),
    );
  }

  #speed(id: string): string | undefined {
    return this.#knowledge.reactions.find((one) => one.id === id)?.speed?.word;
  }

  /** Whether something in the water, such as an alkali, keeps a metal from rusting. */
  #isKept(a: Thing, b: Thing): boolean {
    return [...a.species.keys()].some((one) =>
      [...b.species.keys()].some((other) => this.#isQuiet(one, other)),
    );
  }

  // ---- What a chemical is made of ----

  #thing(id: string, record: string, also: readonly string[], forms: readonly string[]): Thing {
    const { substances, indicators } = this.#knowledge;
    const amounts = new Map<string, number>();
    const powders = forms.some((form) => !["solution", "liquid", "gas"].includes(form));
    const solids = new Set(
      [record, ...also]
        .map((name) => substances.get(name))
        .filter((one) => powders && one?.roomState === "solid")
        .map((one) => `${one?.formula}(s)`),
    );
    const species = new Map<string, number>();
    const rest = { id, amounts, species, solids, dissolves: false, most: 0 };
    if (indicators.has(record)) {
      species.set(`${record}(aq)`, STRENGTH);
      return { ...rest, kind: "indicator" };
    }
    const substance = substances.get(record);
    if (!substance) {
      species.set(`${record}(g)`, 1);
      return { ...rest, kind: "gas" };
    }
    const formula = substance.formula.split("·")[0] ?? "";
    const asGas = forms.includes("gas");
    const dissolved = AS_MOLECULES[formula];
    const known = this.#most(substance);
    // What is sold as a solution dissolves at least that much, even without a value.
    const isSolution = known === undefined && forms.includes("solution");
    const most = known ?? (isSolution ? STRENGTH : 0);
    if (asGas) species.set(`${formula}(g)`, 1);
    if (forms.includes("solution") || asGas) {
      // So little calcium hydroxide dissolves that limewater is always weaker.
      const strength = most > 0 ? Math.min(STRENGTH, most) : STRENGTH;
      if (dissolved) amounts.set(dissolved, asGas ? strength : STRENGTH);
      else for (const [ion, count] of this.#split(formula)) amounts.set(ion, strength * count);
      for (const [ion, amount] of this.#dissolved(amounts)) species.set(`${ion}(aq)`, amount);
      // These acids act in their own ways, so they need their own records.
      if (["HNO3", "HCl"].includes(formula)) species.set(`${formula}(aq)`, STRENGTH);
      if (formula === "H2SO4") species.set("H2SO4(l)", 1);
      const dissolves = asGas ? amounts.size > 0 : solids.size > 0;
      return { ...rest, kind: asGas ? "gas" : "solution", dissolves, most };
    }
    if (formula === "H2O") return { ...rest, kind: "solution" };
    species.set(`${formula}(s)`, 1);
    if (parseFormula(formula).atoms.size === 1 && !["C", "S"].includes(formula)) {
      return { ...rest, kind: "metal" };
    }
    // Some solids dissolve a little, and what is dissolved can react.
    const strength = Math.min(STRENGTH, most);
    if (strength > 0) {
      for (const [ion, count] of this.#split(formula)) amounts.set(ion, strength * count);
    }
    for (const [ion, amount] of this.#dissolved(amounts)) species.set(`${ion}(aq)`, amount);
    return { ...rest, kind: "solid", dissolves: strength > 0, most };
  }

  /**
   * Strength of the strongest solution at room temperature, in mol/L. 0 means next to
   * nothing. Liquids and gases without a value mix with water as much as one likes.
   */
  #most({ formula, solubility, roomState }: Substance): number | undefined {
    const grams = this.#solubility(solubility);
    if (grams === undefined) return roomState === "solid" ? undefined : Number.POSITIVE_INFINITY;
    if (grams < DISSOLVES) return 0;
    const { elements } = this.#knowledge;
    const [dry = ""] = formula.split("·");
    let mass = 0;
    for (const [element, count] of parseFormula(dry).atoms) {
      mass += (elements.get(element) ?? Number.NaN) * count;
    }
    return (10 * grams) / mass;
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
  #dissolved(amounts: ReadonlyMap<string, number>): [string, number][] {
    if (amounts.size === 0) return [];
    const { species } = balance(amounts, this.#constants);
    // Metal ions that make water acidic go on doing so while the acid is used up.
    const acid = [...amounts.keys()].some(isAcidIon) ? ATTACKS / 4 : ATTACKS;
    return [...species].filter(
      ([name, amount]) => amount > (/^(H\+|OH-)$/.test(name) ? acid : STRENGTH / 1000),
    );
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

  /** Whether a source warns that this is not as quiet as it seems, such as starch in limewater. */
  #isExcept(one: string, other: string, things: readonly [Thing, Thing]): boolean {
    const [mine, yours] = things;
    return this.#knowledge.quiet.some(({ between, and, except }) => {
      const has = (name: string, thing: Thing, partner: string) =>
        between.includes(name) &&
        except.includes(partner) &&
        and.some((species) => thing.species.has(species));
      return has(one, yours, other) || has(other, mine, one);
    });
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

  /** Equal volumes of both, each before the other comes, and each with as much pure water. */
  #mixed(
    a: Thing,
    b: Thing,
  ): { amounts: Amounts; mix: Balance; alone: Balance[]; thinner: Balance[] } | undefined {
    const amounts = new Map<string, number>();
    const both = [a, b].map((thing) => thing.amounts);
    const halves = both.map((one) => new Map([...one].map(([name, n]) => [name, n / 2])));
    for (const half of halves) {
      for (const [name, amount] of half) amounts.set(name, (amounts.get(name) ?? 0) + amount);
    }
    if (amounts.size === 0) return undefined;
    const constants = this.#constants;
    return {
      amounts,
      mix: balance(amounts, constants),
      alone: both.map((one) => balance(one, constants)),
      thinner: halves.map((one) => balance(one, constants)),
    };
  }

  #dissolving(a: Thing, b: Thing): Meeting | undefined {
    const other = isWater(a) ? b : isWater(b) ? a : undefined;
    return other?.dissolves ? { result: "reacts", by: "dissolving" } : undefined;
  }

  #calculated(a: Thing, b: Thing): Meeting | undefined {
    if (a.kind === "metal" || b.kind === "metal") return this.#displaced(a, b);
    const indicator = a.kind === "indicator" ? a : b.kind === "indicator" ? b : undefined;
    if (indicator) return this.#coloured(indicator, indicator === a ? b : a);
    if (a.amounts.size === 0 || b.amounts.size === 0 || !(isWet(a) || isWet(b))) return undefined;
    const mixed = this.#mixed(a, b);
    if (!mixed) return undefined;
    const { amounts, mix, alone, thinner } = mixed;
    // Protons that each family gives away because the two have met. Limewater is weak, but
    // whatever it takes up counts.
    const alkali = Math.max(a.amounts.get("OH-") ?? 0, b.amounts.get("OH-") ?? 0);
    const enough = alkali > 0 ? Math.min(MOVED, alkali / 4) : MOVED;
    const moved = [...mix.lost].map(([first, lost]) => {
      const before = thinner.map(
        (one) => (one.totals.get(first) ?? 0) * (one.lost.get(first) ?? 0),
      );
      const amount = lost * (mix.totals.get(first) ?? 0) - before.reduce((sum, n) => sum + n, 0);
      return { first, amount, isMetal: chargeOf(first) > 0 && first !== "NH4+" };
    });
    const usedUp = thinner.reduce((sum, one) => sum + (one.species.get("OH-") ?? 0), 0);
    if (alkali > 0) {
      const amount = usedUp - (mix.species.get("OH-") ?? 0);
      moved.push({ first: "OH-", amount, isMetal: false });
    }
    // Without anything that takes up protons, only a trace of a hydroxide could form.
    const taken = moved.reduce(
      (sum, { amount, isMetal }) => (isMetal ? sum : sum + Math.max(0, -amount)),
      (a.amounts.get("OH-") ?? 0) + (b.amounts.get("OH-") ?? 0),
    );
    const salts = this.#combinations(a, b).filter(
      ([cation, anion]) => this.#salt(cation, anion) === "insoluble",
    );
    const named = ([cation, anion]: readonly [string, string]): Meeting => ({
      result: "reacts",
      by: `salts: ${cation} ${anion}`,
    });
    // Metals such as iron(III) take OH- from water, so there a hydroxide forms instead.
    const usual = salts.find(([cation]) => chargeOf(cation) < 3);
    if (usual) return named(usual);
    let close: string | undefined;
    for (const solid of this.#constants.solids) {
      if (taken < SEEN && solid.ions.some(({ species }) => species === "OH-")) continue;
      const before = Math.max(...alone.map((one) => excess(one, solid)));
      const now = excess(mix, solid);
      const enough = mix.strength > TOO_STRONG ? 3 * MARGIN : MARGIN;
      const forms = now > enough && before < enough;
      if (forms && formed(amounts, this.#constants, solid) > SEEN)
        return { result: "reacts", by: solid.record };
      // The constants are not good enough to say on which side of the limit it is.
      if (now > -MARGIN && before < -MARGIN && !this.#isKnown(a, b, solid)) close = solid.record;
    }
    if (salts[0]) return named(salts[0]);
    const all = [...a.amounts.keys(), ...b.amounts.keys()];
    if (all.includes("H+") && all.includes("OH-"))
      return { result: "reacts", by: "water-dissociation" };
    for (const { first, amount, isMetal } of moved) {
      // Those of dissolved metals only matter if a solid forms. But acids make iron(III) paler.
      if (first === "Fe+3" && amount < -MOVED / 5) close = "colour of Fe+3";
      // The proton of hydrogensulfate shows nothing.
      if (!isMetal && first !== "HSO4-" && Math.abs(amount) > enough)
        return { result: "reacts", by: `protons: ${first}` };
    }
    if (close) return { result: "unknown", by: `close to the limit: ${close}` };
    return { result: "nothing", by: "calculated" };
  }

  /** Metals push nobler ones out of their solutions. */
  #displaced(a: Thing, b: Thing): Meeting | undefined {
    const [metal, other] = a.kind === "metal" ? [a, b] : [b, a];
    if (!isWet(other)) return undefined;
    const mine = [...metal.species.keys()].map(bare)[0] ?? "";
    const own = this.#own(mine);
    for (const ion of other.amounts.keys()) {
      const its = this.#volts.get(ion);
      // Aluminium and more active metals never form in water.
      if (its === undefined || its < -0.8 || ion.startsWith(`${mine}+`)) continue;
      // The oxide on aluminium can keep it from reacting for hours, so it needs records.
      if (ion === "Fe+3" || own === undefined || mine === "Al") continue;
      if (its - own > VOLTS && !this.#isQuiet(`${mine}(s)`, `${ion}(aq)`)) {
        return { result: "reacts", by: `displacement: ${mine} ${ion}` };
      }
    }
    return undefined;
  }

  #coloured(indicator: Thing, other: Thing): Meeting | undefined {
    const record = this.#knowledge.indicators.get(bare([...indicator.species.keys()][0] ?? ""));
    if (!record) return undefined;
    const { id, mixes } = record;
    const parts = mixes.map((name) => this.#knowledge.indicators.get(name)?.changes ?? []);
    const changes = [...record.changes, ...parts.flat()];
    if (record.with.some(({ species }) => other.species.has(species))) {
      return { result: "reacts", by: `colour of ${id}` };
    }
    const pH = this.#pH(other);
    if (changes.length === 0 || pH === undefined) return undefined;
    // How far it is on the way from water, which is neutral, to the other end of a colour step:
    // half of the step is needed to be sure.
    const ways = changes.flatMap(({ from: [first] }) => {
      if (!first) return [];
      const { low, high } = first;
      const middle = (low + high) / 2;
      if (high <= 7) return [{ past: high - pH, enough: high - middle }];
      if (low >= 7) return [{ past: pH - low, enough: middle - low }];
      // Water is in the middle of the others. At the end of the step, all of it has changed.
      const isOver = isWet(other) && (pH < low || pH > high);
      return [{ past: Math.abs(pH - 7) - 1, enough: isOver ? -1 : PH_MARGIN }];
    });
    const isClose = ways.some(({ past }) => past > -PH_MARGIN);
    const crossed = ways.some(({ past, enough }) => past > enough);
    const isWeak = other.kind === "solid" && pH > 7 && pH < CLEARLY_ALKALINE;
    // That close to it, a source may know better.
    const isQuiet = [...other.species.keys()].some((name) => this.#isQuiet(`${id}(aq)`, name));
    if (isClose && !crossed && isQuiet) return { result: "nothing", by: "quiet" };
    if (isClose && (!crossed || isWeak))
      return { result: "unknown", by: `close to the limit: colour of ${id}` };
    return { result: crossed ? "reacts" : "nothing", by: `colour of ${id}` };
  }

  /** pH of a chemical in water, if we know it. */
  #pH(thing: Thing): number | undefined {
    if (thing.amounts.size > 0) return balance(thing.amounts, this.#constants).pH;
    const name = [...thing.species.keys()].find((species) => species.endsWith("(s)"));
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
    // The pH next to a solid has been calculated, and nothing else gives colours.
    const pairs = [
      [a, b],
      [b, a],
    ] as const;
    for (const [one, other] of pairs) {
      const { changes, mixes } = this.#knowledge.indicators.get(one.id) ?? { mixes: [] };
      const hasScale = (changes?.length ?? 0) + mixes.length > 0;
      if (hasScale && other.kind === "solid" && this.#pH(other) !== undefined) return undefined;
    }
    // Next to chloride, dissolved copper attacks even these two, but only a little.
    for (const [one, other] of pairs) {
      const isNoble = ["Cu(s)", "Ag(s)"].some((name) => one.species.has(name));
      if (isNoble && ["Cu+2(aq)", "Cl-(aq)"].every((name) => other.species.has(name)))
        return `Cu+2(aq) and Cl-(aq) with ${[...one.species.keys()][0]}`;
    }
    const wet = a.kind === "solution" || b.kind === "solution" || a.kind === b.kind;
    for (const one of this.#facing(a, b, wet)) {
      for (const other of this.#facing(b, a, wet)) {
        if (this.#isQuiet(one, other)) continue;
        const isExcept = this.#isExcept(one, other, [a, b]);
        const gap = isExcept ? `${one} with ${other}` : this.#gap(one, other);
        if (gap) return gap;
      }
    }
    return undefined;
  }

  /** What of a chemical meets the other one. A gas meets a solution dissolved, if it can. */
  #facing(thing: Thing, other: Thing, wet: boolean): string[] {
    if (thing.species.size === 0) return ["H2O(l)"];
    // With a metal, nitric acid gives no hydrogen. Some records are only about one acid.
    const isSpecial =
      (thing.species.has("HNO3(aq)") && other.kind === "metal") ||
      ACIDS.some(
        (acid) =>
          thing.species.has(acid) &&
          [...other.species.keys()].every((name) => this.#isQuiet(name, acid)),
      );
    // Solids that dissolve only in hot acid leave the little acid of metal salts alone.
    const isSlow = [...other.species.keys()].some(
      (name) => this.#records.withAcid(bare(name)) === "slow",
    );
    const isLeft = isAcidSalt(thing) && other.kind === "solid" && isSlow;
    const all = [...thing.species]
      .filter(([name, amount]) => {
        if (name === "H+(aq)" && isLeft) return false;
        // Hydrochloric acid is what its ions are.
        if (name === "HCl(aq)" || (isSpecial && name === "H+(aq)")) return false;
        if (amount < TRACE && !isAcidOrBase(name)) return false;
        // Two dry chemicals have no water to dissolve in.
        if (name.endsWith("(aq)") && !isWet(thing) && !isWet(other)) return false;
        // Solids other than metals only dissolve in strong alkalis, if at all.
        return !(name === "OH-(aq)" && other.kind === "solid" && amount < STRONG_ALKALI);
      })
      .map(([name]) => name);
    if (thing.kind !== "gas" || thing.amounts.size === 0) return all;
    const dissolves = wet && other.kind === "solution";
    return all.filter((name) => name.endsWith("(g)") !== dissolves);
  }

  #gap(one: string, other: string): string | undefined {
    const [x, y] = [bare(one), bare(other)];
    if (x === y) return undefined;
    const gap = `${one} with ${other}`;
    const dissolved = (name: string) => name.endsWith("(aq)");
    // Otherwise, these are like any other acid in water.
    const isAcid = (name: string) => ["HNO3(aq)", "H2SO4(l)"].includes(name);
    const indicators = this.#knowledge.indicators;
    if (indicators.has(x) || indicators.has(y)) {
      // Acids and bases are calculated. What bleaches or dyes needs a record.
      const name = indicators.has(x) ? other : one;
      if (isAcid(name) || name === "H2O(l)") return undefined;
      const { changes, mixes } = indicators.get(indicators.has(x) ? x : y) ?? {};
      const known = (changes?.length ?? 0) + (mixes?.length ?? 0) > 0;
      if (name.endsWith("(s)")) return known && this.#keepsNeutral(bare(name)) ? undefined : gap;
      const isCalm = [...SPECTATORS, ...CALM_METALS, "Cu+2", "NH4+"].includes(bare(name));
      return dissolved(name) && (known || isCalm) && !BLEACHES.includes(bare(name))
        ? undefined
        : gap;
    }
    // Two ions of one metal, such as iron(II) and iron(III), can only trade places.
    const isIon = [one, other].every((name) => /^[A-Z][a-z]?\+\d?\(aq\)$/.test(name));
    if (isIon && x.split("+")[0] === y.split("+")[0]) return undefined;
    // What a reaction leaves behind does not react back.
    const isEnd = dissolved(one) && dissolved(other) && this.#ends.has(together(x, y));
    if (!isEnd && (GIVERS[x]?.includes(y) || GIVERS[y]?.includes(x))) return gap;
    // Dichromate is a weak acid.
    if ([x, y].includes("Cr2O7-2") && ["HCO3-", "CO3-2"].some((name) => [x, y].includes(name)))
      return gap;
    if (isAcid(one) && (dissolved(other) || isAcid(other))) return undefined;
    if (isAcid(other) && dissolved(one)) return undefined;
    if (one === "H2O(l)" || other === "H2O(l)") {
      const name = one === "H2O(l)" ? other : one;
      return dissolved(name) ? undefined : gap;
    }
    if (dissolved(one) !== dissolved(other)) {
      const gas = dissolved(one) ? other : one;
      // Nitrogen dioxide turns into nitric acid. Ordinary salts and acids only watch that.
      const watches = [...SPECTATORS, ...CALM_METALS, "Cu+2", "H+", "HSO4-"].filter(
        (name) => name !== "CH3COO-",
      );
      if (gas === "NO2(g)" && watches.includes(gas === one ? y : x)) return undefined;
      if (gas.endsWith("(g)")) return IDLE_GASES.includes(bare(gas)) ? undefined : gap;
    }
    if (dissolved(one) && dissolved(other)) {
      for (const [base, rest] of [
        [x, y],
        [y, x],
      ] as const) {
        if (HALOGENS.includes(base) && TAKES_FROM_HALOGENS.includes(rest)) return gap;
        // Acids and bases are calculated, but only what the constants know.
        if (base === "H+" && !this.#takes(rest)) return gap;
        if (base === "OH-" && !this.#gives(rest)) return gap;
      }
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

  /** Whether water stays neutral next to a solid. Charcoal takes up dyes. */
  #keepsNeutral(solid: string): boolean {
    const isBase = /CO3|OH/.test(solid) || OXIDES.includes(solid) || ["Mg", "C"].includes(solid);
    return !isBase && this.#isQuiet(`${solid}(s)`, "H2O(l)");
  }

  #inFamily(species: string): boolean {
    return this.#constants.families.some((forms) => forms.some((one) => one.species === species));
  }

  /** Whether we know what this does with an acid. */
  #takes(species: string): boolean {
    const known = [...STRONG_ACIDS, "OH-", "Cl2", "Br2", "I2"].includes(species);
    return known || chargeOf(species) > 0 || this.#inFamily(species);
  }

  /** Whether we know what this does with an alkali. */
  #gives(species: string): boolean {
    const known = [...STRONG_ACIDS, "Li+", "Na+", "K+", "H+"].includes(species);
    const makesSolid = this.#constants.solids.some(({ ions }) =>
      ["OH-", species].every((name) => ions.some((ion) => ion.species === name)),
    );
    return known || makesSolid || this.#inFamily(species);
  }

  /** Whether a solid keeps its form next to an ion, because the ion can make nothing better. */
  #stays(solid: string, ion: string): boolean {
    const main = this.#knowledge.ions.some(({ formula }) => formula === ion);
    const own = this.#own(solid);
    if (own !== undefined) {
      if (parseFormula(ion).atoms.has(solid) && ion !== "Fe+3") return true;
      const its = this.#volts.get(ion);
      // A nobler ion has been looked at before. Close neighbours need a record.
      if (its !== undefined) return its < own - VOLTS / 2 && ion !== "Fe+3";
      if (ion === "NH4+") return this.#isQuiet(`${solid}(s)`, "H+(aq)");
      if (["H+", "HNO3", "H2SO4", "OH-", "NH3", ...TAKERS].includes(ion)) return false;
      // Everything else leaves the metal alone, if water does.
      return this.#isQuiet(`${solid}(s)`, "H2O(l)");
    }
    // Solids can make it fall apart. Halogens attack all bases, and noble metals.
    const isMetal = parseFormula(solid).atoms.size === 1 && !["C", "S"].includes(solid);
    if (ion === "H2O2" || HALOGENS.includes(ion)) return false;
    if (isMetal && TAKERS.includes(ion)) return false;
    // Acids only attack what can take up protons.
    const salty = this.#split(solid).some(([part]) => STRONG_ACIDS.includes(part));
    if (ion === "NH4+" && this.#isQuiet(`${solid}(s)`, "H+(aq)")) return true;
    if (ion === "NH4+" && this.#records.withAcid(solid) === "slow") return true;
    if (["H+", "HNO3", "H2SO4", "NH4+"].includes(ion)) return salty;
    if (["OH-", "NH3"].includes(ion)) return false;
    const isBase = /CO3|OH/.test(solid) || OXIDES.includes(solid);
    if (isBase && ion === "Cr2O7-2") return false;
    // This oxide can turn into other salts of lead that hardly dissolve.
    if (solid === "PbO" && ["Cl-", "Br-", "I-", "SO4-2"].includes(ion)) return false;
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
    const enough = kept === "OH-" ? BASIC : MARGIN;
    return other !== undefined && per(other) > per(salt) + enough;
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
