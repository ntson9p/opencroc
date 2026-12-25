import { type Equation, parseEquation } from "./formula.ts";
import type { Equilibrium } from "./schema.ts";

/**
 * A rough picture of a mixture in water at 25 °C: which form acids and bases take, the pH, and
 * which solids would form. It ignores the forces between ions, so it can only say *whether*
 * something happens. The app itself calculates far more exactly (docs/spec/08-chemistry.md).
 */
export interface Constants {
  /** Forms of one acid, from the one with the most protons. log K for losing all protons so far. */
  readonly families: readonly (readonly Form[])[];
  readonly solids: readonly Solid[];
}

interface Form {
  readonly species: string;
  readonly charge: number;
  /** Protons that the first form has lost. */
  readonly lost: number;
  readonly logK: number;
}

export interface Solid {
  readonly formula: string;
  readonly record: string;
  /** What it falls into, with OH- in place of H+ on the other side. */
  readonly ions: readonly { readonly species: string; readonly count: number }[];
  readonly logK: number;
}

const WATER = -13.997;

const single = ({ left, right }: Equation, side: "left" | "right") =>
  (side === "left" ? left : right).filter(({ formula }) => formula !== "H2O");
const chargeOf = (species: string) => {
  const [, sign = ""] = /([+-]\d*)$/.exec(species) ?? [];
  return sign === "" ? 0 : Number(sign.length === 1 ? `${sign}1` : sign);
};

export function constantsOf(equilibria: readonly Equilibrium[]): Constants {
  /** The form with one proton less, or several. */
  const steps = new Map<string, { to: string; protons: number; logK: number }[]>();
  const solids: Solid[] = [];
  for (const { id, equation, values } of equilibria) {
    const logK = values.find(({ property }) => property === "logK")?.from[0]?.value;
    if (logK === undefined) continue;
    const parsed = parseEquation(equation);
    const [left, right] = [single(parsed, "left"), single(parsed, "right")];
    const solid = left.find(({ state }) => state === "s");
    const others = left.filter((term) => term !== solid);
    if (solid) {
      // Acid on the left is the same as hydroxide on the right.
      const acid = others.find(({ formula }) => formula === "H+")?.count ?? 0;
      if (others.some(({ formula }) => formula !== "H+") || solid.count !== 1) continue;
      const ions = right.map(({ formula, count }) => ({ species: formula, count }));
      if (acid > 0) ions.push({ species: "OH-", count: acid });
      // Sulfides and mixed carbonates give other ions, and are left to the listed reactions.
      if (ions.length === 2)
        solids.push({ formula: solid.formula, record: id, ions, logK: logK + acid * WATER });
      continue;
    }
    const [from] = left;
    const protons = right.find(({ formula }) => formula === "H+")?.count;
    const to = right.find(({ formula }) => formula !== "H+");
    if (left.length !== 1 || right.length !== 2 || !from || !to || !protons) continue;
    if (from.count !== 1 || to.count !== 1 || from.state !== "aq" || to.formula === "OH-") continue;
    const list = steps.get(from.formula) ?? [];
    list.push({ to: to.formula, protons, logK });
    steps.set(from.formula, list);
  }
  const families: Form[][] = [];
  const visit = (forms: Map<string, Form>, species: string, lost: number, logK: number) => {
    if (forms.has(species)) return;
    forms.set(species, { species, charge: chargeOf(species), lost, logK });
    // Single steps first: they are measured better than sums.
    const next = [...(steps.get(species) ?? [])].sort((one, other) => one.protons - other.protons);
    for (const step of next) visit(forms, step.to, lost + step.protons, logK + step.logK);
  };
  const reached = new Set([...steps.values()].flat().map(({ to }) => to));
  for (const species of steps.keys()) {
    if (reached.has(species)) continue;
    const forms = new Map<string, Form>();
    visit(forms, species, 0, 0);
    // Some acids are known only by their first and last step. Both end in the same form.
    const other = families.find((family) => family.some((form) => forms.has(form.species)));
    const shared = other?.find((form) => forms.has(form.species));
    const mine = shared && forms.get(shared.species);
    if (!other || !shared || !mine) families.push([...forms.values()]);
    else {
      for (const form of forms.values()) {
        if (other.some((known) => known.species === form.species)) continue;
        const lost = form.lost + shared.lost - mine.lost;
        other.push({ ...form, lost, logK: form.logK + shared.logK - mine.logK });
      }
    }
  }
  for (const forms of families) forms.sort((one, other) => one.lost - other.lost);
  // Of several forms of a solid, the one that dissolves best is what forms first.
  const fresh = new Map<string, Solid>();
  for (const solid of solids) {
    const key = solid.ions
      .map(({ species, count }) => `${species}${count}`)
      .sort()
      .join();
    const known = fresh.get(key);
    if (!known || known.logK < solid.logK) fresh.set(key, solid);
  }
  return { families, solids: [...fresh.values()] };
}

/** Amounts in mol per litre, by any form of each substance. */
export type Amounts = ReadonlyMap<string, number>;

export interface Balance {
  readonly pH: number;
  /** Every form, in mol per litre. */
  readonly species: ReadonlyMap<string, number>;
  /** Protons that each family has lost on average, by its first form. */
  readonly lost: ReadonlyMap<string, number>;
}

export function balance(amounts: Amounts, { families }: Constants): Balance {
  const totals = new Map<readonly Form[], number>();
  const fixed: [string, number][] = [];
  for (const [species, amount] of amounts) {
    if (species === "H+" || species === "OH-") continue;
    const family = families.find((forms) => forms.some((form) => form.species === species));
    if (family) totals.set(family, (totals.get(family) ?? 0) + amount);
    else fixed.push([species, amount]);
  }
  // Charge of what has been added decides the pH, whichever form it takes afterwards.
  let added = 0;
  for (const [species, amount] of amounts) added += chargeOf(species) * amount;
  if (Math.abs(added) > 1e-9) throw new Error("A solution has no charge.");
  const sharesAt = (forms: readonly Form[], pH: number) => {
    const weights = forms.map(({ logK, lost }) => 10 ** (logK + lost * pH));
    const sum = weights.reduce((a, b) => a + b, 0);
    return weights.map((weight) => weight / sum);
  };
  const chargeAt = (pH: number) => {
    let charge = 10 ** -pH - 10 ** (WATER + pH);
    for (const [species, amount] of fixed) charge += chargeOf(species) * amount;
    for (const [forms, total] of totals) {
      const shares = sharesAt(forms, pH);
      forms.forEach((form, i) => {
        charge += form.charge * total * (shares[i] ?? 0);
      });
    }
    return charge;
  };
  let [low, high] = [-2, 16];
  for (let i = 0; i < 60; i += 1) {
    const middle = (low + high) / 2;
    if (chargeAt(middle) > 0) low = middle;
    else high = middle;
  }
  const pH = (low + high) / 2;
  const species = new Map<string, number>([
    ...fixed,
    ["H+", 10 ** -pH],
    ["OH-", 10 ** (WATER + pH)],
  ]);
  const lost = new Map<string, number>();
  for (const [forms, total] of totals) {
    const shares = sharesAt(forms, pH);
    forms.forEach((form, i) => {
      species.set(form.species, total * (shares[i] ?? 0));
    });
    const [first] = forms;
    if (first)
      lost.set(
        first.species,
        forms.reduce((sum, f, i) => sum + f.lost * (shares[i] ?? 0), 0),
      );
  }
  return { pH, species, lost };
}

/** How far a solution is above the limit for a solid: more than 0 means that it forms. */
export function excess({ species }: Balance, { ions, logK }: Solid): number {
  let log = -logK;
  for (const { species: ion, count } of ions) {
    const amount = species.get(ion);
    if (!amount) return Number.NEGATIVE_INFINITY;
    log += count * Math.log10(amount);
  }
  return log;
}
