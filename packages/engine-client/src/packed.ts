import type { Explanation } from "./wasm.ts";

type Numbers = Float64Array<ArrayBuffer>;

/** What meters show, in the order of the averages. */
export interface Meters {
  /** Values at this moment. */
  readonly present: Numbers;
  /** Whether a supply has a period that the means cover. */
  readonly rhythm: boolean;
  /** Empty until enough time has passed since the last change. */
  readonly means: Numbers;
  /** Not a number, unless the direction changes all the time. */
  readonly effective: Numbers;
}

/** Reads the values behind the averages, see `lab_advance` in `crates/wasm`. */
export function metersOf(packed: Numbers, count: number): Meters {
  const part = (from: number) => packed.subarray(from, from + count);
  return {
    present: part(0),
    rhythm: packed[count] === 1,
    means: part(count + 1),
    effective: part(2 * count + 1),
  };
}

/**
 * The accuracy of many quantities. It is asked for again and again, and thousands of
 * texts would take the screen as long as drawing a picture.
 */
export interface Explanations {
  readonly kinds: readonly Omit<Explanation, "tolerance">[];
  /** For each quantity its place in `kinds`, or -1 if it does not exist now. */
  readonly places: Int32Array<ArrayBuffer>;
  /** Not a number where nothing is promised. */
  readonly tolerances: Numbers;
}

export function pack(explanations: readonly (Explanation | null)[]): Explanations {
  const kinds: Explanations["kinds"][number][] = [];
  const known = new Map<string, number>();
  const places = Int32Array.from(explanations, (explanation) => {
    if (!explanation) return -1;
    const { tolerance: _, ...kind } = explanation;
    const text = JSON.stringify(kind);
    const place = known.get(text) ?? kinds.push(kind) - 1;
    known.set(text, place);
    return place;
  });
  const tolerances = Float64Array.from(explanations, (one) => one?.tolerance ?? Number.NaN);
  return { kinds, places, tolerances };
}

export function explanationAt(
  { kinds, places, tolerances }: Explanations,
  index: number,
): Explanation | undefined {
  const kind = kinds[places[index] ?? -1];
  const tolerance = tolerances[index] ?? Number.NaN;
  return kind && { ...kind, tolerance: Number.isNaN(tolerance) ? null : tolerance };
}
