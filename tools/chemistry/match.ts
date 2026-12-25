import { type Equation, parseEquation } from "./formula.ts";
import type { Reaction } from "./schema.ts";
import { ATTACKS, bare, HALOGENS, isWater, isWet, STRENGTH, type Thing } from "./thing.ts";

/** A record that fits two chemicals. */
export interface Match {
  readonly id: string;
  /** Such as "heat". Empty if it happens at room temperature. "acid" means a third chemical. */
  readonly needs: readonly string[];
  /**
   * "both": the two react with each other. "water": one of them reacts with the water of the
   * other, whatever is dissolved in it. "slow": the same, but only with air or heat.
   */
  readonly by: "both" | "water" | "slow";
}

/** Less than this share of a solution is a by-product that does nothing people could see. */
export const TRACE = STRENGTH / 20;
/**
 * Alkalis weaker than this, in mol/L, do not attack solids, gases and halogens. The same
 * holds for acids where heat is needed.
 */
export const STRONG_ALKALI = 0.01;
/** Weaker solutions, in mol/L, are never called concentrated. */
const CONCENTRATED = 2;
const PLENTY = 1;
/** Of air, oxygen reacts first. There is little carbon dioxide, but enough for limewater. */
const AIR = [
  ["O2(g)", 0.2],
  ["N2(g)", 0.01],
  ["CO2(g)", 0.0004],
] as const;

const WATER = ["H2O(l)", "H2O(g)"];
const CONCENTRATED_ACID = "H2SO4(l)";
export const isAcidOrBase = (name: string) => ["H+(aq)", "OH-(aq)"].includes(name);
const isMetalIon = (name: string) => /^[A-Z][a-z]?\+\d?\(aq\)$/.test(name) && name !== "H+(aq)";

/** Metal ions that take OH- from water and leave H+. */
export const isAcidIon = (name: string) => /^(Fe|Al|Cr)\+3$/.test(name);
/** Whether its H+ only comes from metal ions. */
export const isAcidSalt = ({ amounts }: Thing) =>
  !amounts.has("H+") && [...amounts.keys()].some(isAcidIon);

/** Whether so little dissolves that some of the solid is always left. */
const hasRest = ({ most }: Thing) => most < STRENGTH;

/** What one chemical brings to another, and how much of it. */
function brings(thing: Thing, other: Thing, dry: boolean): Map<string, number> {
  const found = new Map<string, number>();
  if (thing.id === "air") for (const [name, amount] of AIR) found.set(name, amount);
  for (const [name, amount] of thing.species) {
    const isDissolved = name.endsWith("(aq)");
    // A gas only dissolves if the other one brings water.
    if (isDissolved && (dry || (thing.kind === "gas" && !isWet(other)))) continue;
    if (isDissolved && amount < (isAcidOrBase(name) ? ATTACKS : TRACE)) continue;
    // With a metal, nitric acid gives no hydrogen.
    const isNitric = other.kind === "metal" && thing.species.has("HNO3(aq)");
    if (isNitric && name === "H+(aq)") continue;
    // What such salts do needs records of its own. A hydroxide may cover the solid.
    if (isAcidSalt(thing) && name === "H+(aq)") continue;
    found.set(name, isDissolved ? amount : PLENTY);
  }
  // Pure water, air and concentrated sulfuric acid meet a solid before it has dissolved. If
  // little dissolves, there is always some solid left.
  const isLeft = isWater(other) || other.id === "air" || hasRest(thing);
  if (dry || isLeft || other.species.has(CONCENTRATED_ACID)) {
    for (const solid of thing.solids) found.set(solid, PLENTY);
  }
  // Iodine crystals give vapour when they are heated.
  if (thing.solids.has("I2(s)") && !isWet(other)) found.set("I2(g)", PLENTY);
  return found;
}

export class Records {
  readonly #reactions: readonly { readonly record: Reaction; readonly equation: Equation }[];

  constructor(reactions: readonly Reaction[]) {
    this.#reactions = reactions.map((record) => ({
      record,
      equation: parseEquation(record.equation),
    }));
  }

  /** Whether even a strong acid needs heat to dissolve a solid. */
  withAcid(solid: string): "slow" | "fast" | undefined {
    const all = this.#reactions.filter(({ equation }) => {
      const left = equation.left.map(({ formula, state }) => `${formula}(${state})`);
      return left.length === 2 && left.includes(`${solid}(s)`) && left.includes("H+(aq)");
    });
    if (all.length === 0) return undefined;
    return all.every(({ record }) => record.needs.length > 0) ? "slow" : "fast";
  }

  /** The record that fits best of each kind: without needs, with needs, with water. */
  matching(a: Thing, b: Thing): Match[] {
    return this.#matching(a, b, isUsual);
  }

  /** Records that would fit if they had no exceptions, and the exceptions that are there. */
  excepted(a: Thing, b: Thing): { equation: Equation; id: string; found: string[] }[] {
    const isException = (record: Reaction, things: Two<Thing>) => !isUsual(record, things);
    const ids = new Set(this.#matching(a, b, isException).map(({ id }) => id));
    return this.#reactions
      .filter(({ record }) => ids.has(record.id))
      .map(({ record, equation }) => ({
        equation,
        id: record.id,
        found: record.except.filter((name) => [a, b].some(({ species }) => species.has(name))),
      }));
  }

  #matching(a: Thing, b: Thing, counts: typeof isUsual): Match[] {
    const fits = [false, true].flatMap((dry) => {
      // Two solids can also be ground together. That matters if they usually are solutions.
      if (dry && !(a.solids.size > 0 && b.solids.size > 0)) return [];
      const sides = [brings(a, b, dry), brings(b, a, dry)] as const;
      return this.#reactions.flatMap(({ record, equation }) => {
        if (!counts(record, [a, b])) return [];
        const fit = fitOf(record, equation, [a, b], sides, dry);
        return fit ? [{ ...fit, dry }] : [];
      });
    });
    const order = { both: 0, water: 1, slow: 2 };
    return fits.sort(
      (one, two) =>
        order[one.by] - order[two.by] ||
        one.needs.length - two.needs.length ||
        Number(one.dry) - Number(two.dry) ||
        // A record that names more of what is there says more. Of the others, what there is
        // most of reacts first. Then, a solid is what people see first.
        two.names - one.names ||
        Math.round(Math.log10(two.amount)) - Math.round(Math.log10(one.amount)) ||
        Number(two.makesSolid) - Number(one.makesSolid) ||
        one.id.localeCompare(two.id),
    );
  }
}

type Two<T> = readonly [T, T];

/** Whether none of the exceptions of a record is there. */
const isUsual = ({ except }: Reaction, things: Two<Thing>): boolean =>
  !except.some((name) => things.some(({ species }) => species.has(name)));

function fitOf(
  record: Reaction,
  { left, right }: Equation,
  things: Two<Thing>,
  sides: Two<ReadonlyMap<string, number>>,
  dry: boolean,
): (Match & { amount: number; names: number; makesSolid: boolean }) | undefined {
  const all = left.map(({ formula, state }) => `${formula}(${state})`);
  const makesSolid = right.some(({ state }) => state === "s");
  // Nobody sees what so little carbon dioxide does, unless a solid forms.
  if (all.includes("CO2(g)") && things.some(({ id }) => id === "air") && !makesSolid) {
    return undefined;
  }
  const what = record.needs.map((need) => need.what);
  const needs = new Set<string>(what.filter((need) => need !== "air"));
  const hasWater = !dry && things.some(isWet);
  // Only what is boiled alone, and air and other gases as they usually are, give steam.
  const hasSteam =
    things.some((one) => isWater(one) || one.id === "air") ||
    things.every(({ kind }) => kind === "gas");
  if (all.includes("H2O(l)") && !hasWater) return undefined;
  if (all.includes("H2O(g)") && !hasSteam) return undefined;

  const [mine, yours] = sides;
  const most = (name: string) => Math.max(mine.get(name) ?? 0, yours.get(name) ?? 0);
  const isAround = (name: string) =>
    what.includes("air") && name === "O2(g)" && most("O2(g)") === 0;
  const named = all.filter((name) => !WATER.includes(name) && !isAround(name));
  // Between dissolved chemicals, only an acid may be missing. People can add one.
  const lacks = named.filter((name) => most(name) === 0);
  const isAcidMissing = lacks.length === 1 && lacks[0] === "H+(aq)";
  // Taking OH- back from metal ions only changes their colour a little.
  if (isAcidMissing && named.every((name) => name.endsWith("(aq)") && !/OH\+/.test(name))) {
    needs.add("acid");
    named.splice(named.indexOf("H+(aq)"), 1);
  } else if (lacks.length > 0) return undefined;

  if (needs.size > 0 && named.includes("H+(aq)") && most("H+(aq)") < STRONG_ALKALI)
    return undefined;
  const takesLittle = named.some(isMetalIon);
  if (named.includes("OH-(aq)") && !takesLittle && most("OH-(aq)") < STRONG_ALKALI)
    return undefined;
  if ([...needs].some((need) => need.includes("concentrated"))) {
    const dissolved = named.filter((name) => name.endsWith("(aq)"));
    const canBe = things.some(
      (one, i) =>
        one.most >= CONCENTRATED && dissolved.some((name) => (sides[i]?.get(name) ?? 0) > 0),
    );
    if (dissolved.length > 0 && !canBe) return undefined;
  } else if (named.includes(CONCENTRATED_ACID)) needs.add("concentrated");
  else if (!dry && !things.some((one) => isWater(one) || one.id === "air")) {
    // Next to a solution, everything that dissolves has done so.
    const usuallyDissolved = things.some(
      (one) =>
        one.kind === "solution" && !hasRest(one) && named.some((name) => one.solids.has(name)),
    );
    if (usuallyDissolved) return undefined;
  }

  const alone = sides.map((side) => named.every((name) => side.has(name)));
  let by: Match["by"] = "both";
  if (alone.some(Boolean)) {
    if (alone.every(Boolean)) return undefined;
    const i = alone[0] ? 1 : 0;
    const [other, side] = [things[i], sides[i]];
    const catalyst = record.needs.find((need) => need.what === "catalyst")?.detail ?? "";
    if ([...side.keys()].some((name) => catalyst.split(/, | or /).includes(name))) {
      needs.delete("catalyst");
    } else if (needs.has("concentrated") && named.some((name) => side.has(name))) {
      // More of what is there already, such as chloride, is what it takes.
    } else if (all.includes("H2O(l)") && isWet(other)) {
      // Something that makes it faster in cold water only matters if it is there.
      if (needs.has("catalyst")) return undefined;
      by = record.needs.length > 0 ? "slow" : "water";
    } else if (
      !(all.includes("H2O(g)") && (needs.has("steam") ? isWater(other) : other.id === "air"))
    ) {
      return undefined;
    }
  }
  return {
    id: record.id,
    needs: [...needs],
    by,
    amount: Math.min(PLENTY, ...named.map(most)),
    names: named.length,
    makesSolid,
  };
}

/**
 * Bromine, chlorine and iodine can make explosive compounds with ammonia. What happens depends
 * on which of them there is more of, so the app must never show this as an ordinary reaction.
 */
export function isExplosive(a: Thing, b: Thing): boolean {
  const has = (thing: Thing, names: readonly string[]) =>
    [...thing.species].some(([name, amount]) => amount >= TRACE && names.includes(bare(name)));
  return [
    [a, b],
    [b, a],
  ].some(([one, other]) => one && other && has(one, HALOGENS) && has(other, ["NH3", "NH4+"]));
}
