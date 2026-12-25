import { parseFormula } from "./formula.ts";
import type { Display } from "./schema.ts";
import { toShown } from "./units.ts";

/**
 * All cells of a table, with the calculated ones filled in. A cell without a
 * result is `undefined`. A column may only use columns before it, so that no
 * column can depend on itself.
 *
 * `units` are those in which the columns are stored. Temperatures come out in °C, and
 * formulas use them like that, because these are the numbers that people see.
 */
export function cellsOf(
  { columns = [], rows = [] }: Display,
  units: readonly string[] = [],
): (number | undefined)[][] {
  const formulas = columns.map(({ formula }, index) =>
    formula === undefined
      ? undefined
      : (parseFormula(
          formula,
          columns.slice(0, index).map(({ id }) => id),
        ) ?? (() => Number.NaN)),
  );
  return rows.map((row) => {
    const known: Record<string, number> = {};
    return columns.map(({ id }, index) => {
      const formula = formulas[index];
      const value = formula
        ? formula(known)
        : toShown(row[index] ?? Number.NaN, units[index] ?? "");
      known[id] = value;
      return Number.isFinite(value) ? value : undefined;
    });
  });
}
