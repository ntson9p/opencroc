/** Atoms of one unit of a substance, and its charge. */
export interface Composition {
  readonly atoms: ReadonlyMap<string, number>;
  readonly charge: number;
}

/** Reads "Ca(OH)2", "CuSO4·5H2O", "SO4-2", "NH4+" and "e-". */
export function parseFormula(text: string): Composition {
  const match = /^(.*?)([+-]\d*)?$/.exec(text);
  const [, body = "", sign = ""] = match ?? [];
  const charge = sign === "" ? 0 : Number(sign.length === 1 ? `${sign}1` : sign);
  const atoms = new Map<string, number>();
  if (body === "e") return { atoms, charge };
  for (const piece of body.split("·")) {
    const [, count = "", rest = ""] = /^(\d*)(.*)$/.exec(piece) ?? [];
    addAtoms(atoms, rest, Number(count || 1), text);
  }
  if (atoms.size === 0) throw new Error(`"${text}" is not a formula.`);
  return { atoms, charge };
}

function addAtoms(atoms: Map<string, number>, text: string, times: number, whole: string): void {
  const token = /\(([^()]*(?:\([^()]*\)[^()]*)*)\)(\d*)|([A-Z][a-z]?)(\d*)/y;
  let at = 0;
  while (at < text.length) {
    token.lastIndex = at;
    const match = token.exec(text);
    if (!match) throw new Error(`"${whole}" is not a formula.`);
    at = token.lastIndex;
    const [, group, groupCount, element = "", count] = match;
    if (group !== undefined) addAtoms(atoms, group, times * Number(groupCount || 1), whole);
    else atoms.set(element, (atoms.get(element) ?? 0) + times * Number(count || 1));
  }
}

export const STATES = ["s", "l", "g", "aq"] as const;
export type State = (typeof STATES)[number];

export interface Term {
  readonly count: number;
  readonly formula: string;
  readonly state: State;
}

export interface Equation {
  readonly left: readonly Term[];
  readonly right: readonly Term[];
}

/** Reads "Zn(s) + 2 H+(aq) = Zn+2(aq) + H2(g)". */
export function parseEquation(text: string): Equation {
  const sides = text.split(" = ");
  if (sides.length !== 2) throw new Error(`"${text}" needs one " = ".`);
  const [left = [], right = []] = sides.map((side) =>
    side.split(" + ").map((term): Term => {
      const match = /^(?:(\d+(?:\.\d+)?) )?(\S+)\((s|l|g|aq)\)$/.exec(term);
      if (!match) throw new Error(`"${term}" in "${text}" needs a formula and a state.`);
      const [, count = "1", formula = "", state] = match;
      return { count: Number(count), formula, state: state as State };
    }),
  );
  return { left, right };
}

/** Says what is not equal on both sides, or returns `undefined` if all is. */
export function imbalance({ left, right }: Equation): string | undefined {
  const sum = new Map<string, number>([["charge", 0]]);
  const add = (name: string, count: number) => sum.set(name, (sum.get(name) ?? 0) + count);
  for (const [terms, sign] of [
    [left, 1],
    [right, -1],
  ] as const) {
    for (const { count, formula } of terms) {
      const { atoms, charge } = parseFormula(formula);
      for (const [element, number] of atoms) add(element, sign * count * number);
      add("charge", sign * count * charge);
    }
  }
  const wrong = [...sum].filter(([, count]) => Math.abs(count) > 1e-9).map(([name]) => name);
  return wrong.length > 0 ? wrong.join(", ") : undefined;
}
