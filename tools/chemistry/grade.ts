import type { ChemistryValue, Property, Solubility, Sources } from "./schema.ts";

/** How far apart two sources may be and still agree. The larger limit counts. */
const LIMITS: Record<Property, { readonly share: number; readonly least: number }> = {
  density: { share: 0.02, least: 0.01 },
  // Shares of the absolute temperature.
  melting: { share: 0.01, least: 2 },
  boiling: { share: 0.01, least: 2 },
  sublimation: { share: 0.02, least: 5 },
  // Depends on how long one waits, so books differ more.
  decomposition: { share: 0.03, least: 10 },
  formationEnthalpy: { share: 0.005, least: 1 },
  formationGibbs: { share: 0.005, least: 1 },
  entropy: { share: 0.02, least: 1 },
  heatCapacity: { share: 0.03, least: 1 },
  meltingEnthalpy: { share: 0.05, least: 0.2 },
  boilingEnthalpy: { share: 0.03, least: 0.3 },
  logK: { share: 0, least: 0.1 },
  reactionEnthalpy: { share: 0.03, least: 1 },
};
/** Measured solubilities of good quality differ by a few hundredths. */
const SOLUBILITY = { share: 0.05, least: 0.0005 };
/** Mass of 0.01 mol of water in grams, for amounts per 100 g. */
const WATER = 0.18015;
const CALORIE = 4.184;
const ZERO_CELSIUS = 273.15;

type From = ChemistryValue["from"][number];

/** Value in the unit of the property. Density from a molar volume needs the molar mass. */
export function converted({ value, unit }: From, property: Property, molarMass?: number): number {
  switch (unit) {
    case "kg/m3":
    case "g/L":
      return value / 1000;
    case "cm3/mol":
      if (molarMass === undefined) throw new Error("A molar volume needs a molar mass.");
      return molarMass / value;
    case "K":
      return value - ZERO_CELSIUS;
    case "°F":
      return ((value - 32) * 5) / 9;
    case "J/mol":
      return value / 1000;
    case "kcal/mol":
      return value * CALORIE;
    case "cal/mol":
      return (value * CALORIE) / 1000;
    case "cal/(mol·K)":
      return value * CALORIE;
    default:
      if (unit === "" && property !== "logK") throw new Error(`${property} needs a unit.`);
      return value;
  }
}

/** Where a value was first published, as far as we know. */
export const originOf = ({ source, origin }: { source: string; origin?: string | undefined }) =>
  origin ?? source;

export interface Grade {
  readonly value: number;
  /** A: independent sources agree. B: only one source, or they differ. */
  readonly grade: "A" | "B";
  /** Largest difference to a source that agrees. */
  readonly spread: number;
}

export function gradeOf(
  { property, from }: Pick<ChemistryValue, "property" | "from">,
  molarMass?: number,
): Grade {
  const [first, ...others] = from as [From, ...From[]];
  const value = converted(first, property, molarMass);
  const { share, least } = LIMITS[property];
  const temperature =
    LIMITS[property].share > 0 && /melting$|boiling$|sublim|decomp/.test(property);
  const size = temperature ? value + ZERO_CELSIUS : Math.abs(value);
  const limit = Math.max(share * size, least);
  const independent = others
    .filter((other) => originOf(other) !== originOf(first))
    .map((other) => Math.abs(converted(other, property, molarMass) - value));
  const agree = independent.length > 0 && independent.every((distance) => distance <= limit);
  return { value, grade: agree ? "A" : "B", spread: Math.max(0, ...independent) };
}

/** Molar masses of the solid, without its crystal water and as it is. */
export interface SolidMass {
  readonly dry: number;
  readonly crystals: number;
}

/** Grams without crystal water, in 100 g of water. */
export function perWater(
  value: number,
  { unit, counts }: Pick<Solubility["from"][number], "unit" | "counts">,
  mass: SolidMass,
): number {
  const counted = mass[counts];
  const grams = (() => {
    switch (unit) {
      case "g/100 g solution":
        return (100 * value) / (100 - value);
      case "g/L solution":
        // Good enough for weak solutions only. The check refuses it for others.
        return value / 9.97;
      case "g/100 cm3 water":
        return value / 0.997;
      case "mol/kg water":
        return (value * counted) / 10;
      case "mole fraction":
        return ((value / (1 - value)) * counted) / WATER;
      default:
        return value;
    }
  })();
  const dry = (grams * mass.dry) / counted;
  // Crystal water becomes part of the solvent.
  return (100 * dry) / (100 + grams - dry);
}

export interface SolubilityPoint extends Grade {
  readonly celsius: number;
}

/** The curve of the first source. Each point is compared with all other sources. */
export function solubilityCurve(
  { from }: Pick<Solubility, "from">,
  mass: SolidMass,
): SolubilityPoint[] {
  const [first, ...others] = from as [(typeof from)[number], ...typeof from];
  const curves = others
    .filter((other) => originOf(other) !== originOf(first))
    .map((other) => other.points.map(([t, value]) => [t, perWater(value, other, mass)] as const));
  return first.points.map(([celsius, raw]) => {
    const value = perWater(raw, first, mass);
    const distances = curves.flatMap((curve) => {
      const other = between(curve, celsius);
      return other === undefined ? [] : [Math.abs(other - value)];
    });
    const limit = Math.max(SOLUBILITY.share * value, SOLUBILITY.least);
    const agree = distances.length > 0 && distances.every((distance) => distance <= limit);
    return { celsius, value, grade: agree ? "A" : "B", spread: Math.max(0, ...distances) };
  });
}

/** Value at `t` on a straight line between the neighbours. Never outside of the curve. */
function between(curve: readonly (readonly [number, number])[], t: number): number | undefined {
  const near = curve.find(([other]) => Math.abs(other - t) <= 1);
  const low = curve.findLast(([other]) => other <= t);
  const high = curve.find(([other]) => other >= t);
  if (!low || !high) return near?.[1];
  if (low[0] === high[0]) return low[1];
  return low[1] + ((high[1] - low[1]) * (t - low[0])) / (high[0] - low[0]);
}

/** Colours that people use for the same thing: a white powder is made of colourless crystals. */
const SAME: Readonly<Record<string, string>> = {
  colourless: "white",
  "pale yellow": "yellow",
  "pale green": "green",
  "pale blue": "blue",
  "pale pink": "pink",
  violet: "purple",
  silver: "grey",
};
const family = (colour: string) => SAME[colour] ?? colour;

export function coloursAgree(
  from: readonly { source: string; origin?: string | undefined; colour: string }[],
): boolean {
  const [first, ...others] = from;
  if (!first) return false;
  const independent = others.filter((other) => originOf(other) !== originOf(first));
  return (
    independent.length > 0 &&
    independent.every(({ colour }) => family(colour) === family(first.colour))
  );
}

/** Sources that may give a value, not only confirm one. */
export function mayLead(from: { source: string; origin?: string | undefined }, sources: Sources) {
  const origin = from.origin === undefined ? undefined : sources.origins[from.origin];
  return origin?.confirmOnly !== true;
}
