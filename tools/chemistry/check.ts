import { imbalance, parseEquation, parseFormula } from "./formula.ts";
import { coloursAgree, confirmed, gradeOf, mayLead, solubilityCurve, WEAK } from "./grade.ts";
import { numbersIn } from "./numbers.ts";
import {
  type ChemistryValue,
  elementsSchema,
  equilibriumSchema,
  indicatorSchema,
  ionSchema,
  mixtureSchema,
  type Shelf,
  type Substance,
  shelfSchema,
  sourcesSchema,
  substanceSchema,
} from "./schema.ts";

/** The files of `data/chemistry`, read but not checked. Records by folder and file name. */
export interface RawChemistry {
  readonly sources: unknown;
  readonly elements: unknown;
  readonly shelf: unknown;
  readonly folders: Readonly<Record<Folder, ReadonlyMap<string, unknown>>>;
}

const SCHEMAS = {
  substances: substanceSchema,
  ions: ionSchema,
  indicators: indicatorSchema,
  mixtures: mixtureSchema,
  equilibria: equilibriumSchema,
} as const;
export type Folder = keyof typeof SCHEMAS;
export const FOLDERS = Object.keys(SCHEMAS) as Folder[];

export interface Report {
  readonly problems: readonly string[];
  /** Values confirmed by independent sources, and all values. */
  readonly graded: { readonly a: number; readonly all: number };
  /** Things on the shelf that have no record yet. */
  readonly waiting: readonly string[];
  /** What records say that nobody could find. */
  readonly missing: readonly string[];
  /** Values with grade B, with the reason. */
  readonly unconfirmed: readonly string[];
}

/** What a complete record of a substance has (spec 08). One of each group is enough. */
function wanted({ roomState, formula }: Substance): string[][] {
  const melting = ["melting", "decomposition", "sublimation"];
  const boiling = ["boiling", "decomposition", "sublimation"];
  const groups = [["look"], ["hazards"], ["solubility"]];
  // Our own calculation gives the density of a gas.
  if (roomState === "gas") return [...groups, ["boiling", "sublimation"], ["formationEnthalpy"]];
  groups.push(["density"], melting, ["formationEnthalpy"]);
  // Crystals with water lose it long before anything could boil.
  if (!formula.includes("·")) groups.push(boiling);
  return groups;
}

export function checkChemistry(raw: RawChemistry): Report {
  const problems: string[] = [];
  const waiting: string[] = [];
  const missing: string[] = [];
  const unconfirmed: string[] = [];
  let [a, all] = [0, 0];

  const { sources, origins } = sourcesSchema.parse(raw.sources);
  const { elements, source: massSource } = elementsSchema.parse(raw.elements);
  const shelf: Shelf = shelfSchema.parse(raw.shelf);
  if (!sources[massSource]) problems.push(`elements.json: unknown source "${massSource}".`);

  const massOf = (formula: string, where: string): number | undefined => {
    let mass = 0;
    for (const [element, count] of parseFormula(formula).atoms) {
      const known = elements[element];
      if (!known) {
        problems.push(`${where}: elements.json has no "${element}".`);
        return undefined;
      }
      mass += count * known.mass;
    }
    return mass;
  };
  const checkFrom = (
    from: readonly { source: string; origin?: string | undefined; place: string; text: string }[],
    where: string,
    /** Everybody may say that copper sulfate is blue. Numbers follow stricter rules. */
    word = false,
  ) => {
    from.forEach((item, index) => {
      if (!sources[item.source]) problems.push(`${where}: unknown source "${item.source}".`);
      if (item.origin !== undefined && !origins[item.origin] && !sources[item.origin]) {
        problems.push(`${where}: unknown origin "${item.origin}".`);
      }
      if (index === 0 && !word && !mayLead(item, { sources, origins })) {
        problems.push(
          `${where}: "${item.origin}" may only confirm a value. Put another one first.`,
        );
      }
    });
  };
  const count = (good: boolean, where: string, why: string) => {
    all += 1;
    if (good) a += 1;
    else unconfirmed.push(`${where}: ${why}`);
  };
  const oneSource = (from: readonly unknown[]) =>
    from.length > 1 ? "sources differ or have the same origin" : "only one source";
  const checkValues = (values: readonly ChemistryValue[], where: string, mass?: number) => {
    const seen = new Set<string>();
    for (const value of values) {
      const { property, state = "", celsius = "" } = value;
      const place = `${where} ${[property, state, celsius].filter((x) => x !== "").join(" ")}`;
      if (seen.has(place)) problems.push(`${place}: given twice.`);
      seen.add(place);
      checkFrom(value.from, place);
      // The value must be in the quoted text, so that a person or program can find it.
      for (const { text, value: number, note } of value.from) {
        const read = numbersIn(text).filter((printed) => printed.value === Math.abs(number));
        if (read.length === 0) {
          problems.push(`${place}: the text "${text}" does not contain ${number}.`);
        } else if (number !== 0 && !note && read.every(({ negative }) => negative !== number < 0)) {
          problems.push(`${place}: ${number} has another sign than "${text}". Say why in a note.`);
        }
      }
      count(gradeOf(value, mass).grade === "A", place, oneSource(value.from));
    }
  };

  const checkHazards = (
    { hazards, warnings }: Pick<Substance, "hazards" | "warnings">,
    where: string,
  ) => {
    for (const { from } of hazards ?? []) checkFrom(from, `${where} hazards`);
    checkFrom(warnings, `${where} warnings`, true);
  };

  const records = new Map<string, Folder>();
  const parsed = <Name extends Folder>(folder: Name) => {
    const good: ReturnType<(typeof SCHEMAS)[Name]["parse"]>[] = [];
    for (const [file, content] of raw.folders[folder]) {
      const where = `${folder}/${file}`;
      const result = SCHEMAS[folder].safeParse(content);
      if (!result.success) {
        for (const { path, message } of result.error.issues) {
          problems.push(`${where} ${path.join(".")}: ${message}`);
        }
        continue;
      }
      const { id } = result.data;
      if (file !== `${id}.json`) problems.push(`${where}: the id is "${id}".`);
      if (records.has(id)) problems.push(`${where}: "${id}" exists twice.`);
      records.set(id, folder);
      good.push(result.data as (typeof good)[number]);
    }
    return good;
  };

  const formulas = new Map<string, string>();
  for (const substance of parsed("substances")) {
    const where = `substances/${substance.id}`;
    const { formula, solubility, hazards, looks, values } = substance;
    if (parseFormula(formula).charge !== 0) problems.push(`${where}: has a charge.`);
    const twin = formulas.get(formula);
    if (twin) problems.push(`${where}: same formula as ${twin}.`);
    formulas.set(formula, where);
    const mass = massOf(formula, where);
    checkValues(values, where, mass);
    for (const curve of solubility) {
      const place = `${where} solubility of ${curve.solid}`;
      const crystals = massOf(curve.solid, place);
      const dry = massOf(curve.solid.split("·")[0] ?? "", place);
      if (crystals === undefined || dry === undefined) continue;
      checkFrom(curve.from, place);
      for (const { unit, points, text } of curve.from) {
        const strong = points.some(([, value]) => value > (WEAK[unit] ?? Number.POSITIVE_INFINITY));
        if (strong) problems.push(`${place}: "${unit}" needs the density of the solution.`);
        const printed = new Set(numbersIn(text).map(({ value }) => value));
        if (!points.some(([, value]) => printed.has(value))) {
          problems.push(`${place}: the text "${text}" contains none of the values.`);
        }
        const rising = points.every(([t], i) => i === 0 || t > (points[i - 1]?.[0] ?? t));
        if (!rising) problems.push(`${place}: sort the points by temperature.`);
      }
      for (const point of solubilityCurve(curve, { dry, crystals })) {
        count(point.grade === "A", `${place} at ${point.celsius} °C`, oneSource(curve.from));
      }
    }
    for (const { state, from } of looks) {
      checkFrom(from, `${where} look ${state}`, true);
      count(coloursAgree(from), `${where} look ${state}`, oneSource(from));
    }
    if (substance.smell) checkFrom(substance.smell.from, `${where} smell`, true);
    checkHazards(substance, where);

    const has = new Set<string>(values.map(({ property }) => property));
    if (solubility.length > 0) has.add("solubility");
    if (hazards) has.add("hazards");
    if (looks.length > 0) has.add("look");
    const declared = new Set(substance.missing.map(({ what }) => what));
    for (const group of wanted(substance)) {
      const found = group.some((one) => has.has(one));
      const open = group.some((one) => declared.has(one));
      if (!found && !open) problems.push(`${where}: has no ${group.join(" or ")}.`);
    }
    for (const { what, why } of substance.missing) {
      if (has.has(what)) problems.push(`${where}: "${what}" is there, and is not missing.`);
      missing.push(`${where} ${what}: ${why}`);
    }
  }
  for (const ion of parsed("ions")) {
    const where = `ions/${ion.id}`;
    if (parseFormula(ion.formula).charge === 0) problems.push(`${where}: has no charge.`);
    checkValues(ion.values, where, massOf(ion.formula, where));
    for (const { state, from } of ion.looks) {
      checkFrom(from, `${where} look ${state}`, true);
      count(coloursAgree(from), `${where} look ${state}`, oneSource(from));
    }
    for (const { what, why } of ion.missing) missing.push(`${where} ${what}: ${why}`);
  }
  for (const indicator of parsed("indicators")) {
    const where = `indicators/${indicator.id}`;
    checkValues(indicator.values, where);
    let last = Number.NEGATIVE_INFINITY;
    for (const { from, below, above } of indicator.changes) {
      const place = `${where} ${below} to ${above}`;
      checkFrom(from, place);
      const [first] = from;
      if (!first) continue;
      for (const { text, low, high } of from) {
        const printed = new Set(numbersIn(text).map(({ value }) => value));
        for (const number of [low, high]) {
          if (printed.has(number)) continue;
          problems.push(`${place}: the text "${text}" does not contain ${number}.`);
        }
      }
      if (first.low >= first.high || first.low < last) problems.push(`${place}: wrong order.`);
      last = first.low;
      const close = confirmed(
        from,
        (one, other) =>
          Math.abs(one.low - other.low) <= 0.3 && Math.abs(one.high - other.high) <= 0.3,
      );
      count(close, place, oneSource(from));
    }
    for (const { state, from } of indicator.looks) {
      checkFrom(from, `${where} look ${state}`, true);
      count(coloursAgree(from), `${where} look ${state}`, oneSource(from));
    }
    checkHazards(indicator, where);
    for (const { what, why } of indicator.missing) missing.push(`${where} ${what}: ${why}`);
  }
  for (const mixture of parsed("mixtures")) {
    const where = `mixtures/${mixture.id}`;
    const sum = mixture.parts.reduce((total, { from }) => total + (from[0]?.share ?? 0), 0);
    if (Math.abs(sum - 1) > 0.002) problems.push(`${where}: the shares add up to ${sum}.`);
    for (const { substance, from } of mixture.parts) {
      if (records.get(substance) !== "substances") {
        problems.push(`${where}: no substance "${substance}".`);
      }
      checkFrom(from, `${where} ${substance}`);
      for (const { text, share } of from) {
        // Printed as a share, in % or in parts per million.
        const printed = numbersIn(text).some(({ value }) =>
          [1, 1e2, 1e6].some((parts) => Math.abs(value / parts / share - 1) < 1e-9),
        );
        if (!printed) {
          problems.push(`${where} ${substance}: the text "${text}" does not contain ${share}.`);
        }
      }
      const agree = confirmed(from, (one, other) => Math.abs(other.share / one.share - 1) < 0.03);
      count(agree, `${where} ${substance}`, oneSource(from));
    }
  }
  for (const equilibrium of parsed("equilibria")) {
    const where = `equilibria/${equilibrium.id}`;
    const wrong = imbalance(parseEquation(equilibrium.equation));
    if (wrong) problems.push(`${where}: not balanced (${wrong}).`);
    if (!equilibrium.values.some(({ property }) => property === "logK")) {
      problems.push(`${where}: has no logK.`);
    }
    checkValues(equilibrium.values, where);
  }

  const items = new Set<string>();
  for (const [name, { atLeast, items: list }] of Object.entries(shelf)) {
    if (list.length < atLeast) problems.push(`shelf ${name}: has fewer than ${atLeast}.`);
    for (const { id, record, also } of list) {
      // Ammonia and hydrogen chloride are on the shelf as a gas and as a solution.
      if (items.has(id)) problems.push(`shelf ${name}: "${id}" is there twice.`);
      items.add(id);
      for (const needed of [record, ...also]) if (!records.has(needed)) waiting.push(needed);
    }
  }
  return {
    problems,
    graded: { a, all },
    waiting: [...new Set(waiting)],
    missing,
    unconfirmed,
  };
}
