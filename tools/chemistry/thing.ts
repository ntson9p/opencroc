/** A chemical as it meets another one, for the table of pairs. */

export type Kind = "solution" | "solid" | "metal" | "gas" | "indicator";

export interface Thing {
  readonly id: string;
  readonly kind: Kind;
  /** Amounts of what dissolves, in mol per litre. */
  readonly amounts: ReadonlyMap<string, number>;
  /**
   * All that is there, such as "Cu(s)" or "Cl-(aq)", and how much of it, in mol per litre.
   * Solids and gases are always there in plenty.
   */
  readonly species: ReadonlyMap<string, number>;
  /** The solids that it can also be before it is put into water, with or without crystal water. */
  readonly solids: ReadonlySet<string>;
  /** Whether water dissolves enough of it to be seen. */
  readonly dissolves: boolean;
  /** Strength of the strongest solution, in mol per litre. */
  readonly most: number;
}

/** Strength of the solutions, in mol/L, before they are mixed. */
export const STRENGTH = 0.1;
/** Weaker acids and bases do not attack metals and oxides fast enough to be seen. */
export const ATTACKS = 0.0005;
/** Nitrogen compounds of these explode, some of them at a touch. */
export const HALOGENS = ["Cl2", "Br2", "I2"];

export const bare = (species: string) => species.replace(/\((s|l|g|aq)\)$/, "");
export const isWater = ({ kind, species }: Thing) => kind === "solution" && species.size === 0;
/** Whether there is water around it. */
export const isWet = ({ kind }: Thing) => kind === "solution" || kind === "indicator";
