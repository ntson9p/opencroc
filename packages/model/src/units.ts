/** Units of which people use a thousandth or a thousand. */
const WITH_PREFIX = new Set(["V", "A", "W", "Ω", "F", "H", "J", "C", "Hz", "s", "m", "T", "lx"]);

const PREFIXES: readonly (readonly [string, number])[] = [
  ["p", 1e-12],
  ["n", 1e-9],
  ["µ", 1e-6],
  ["m", 1e-3],
  ["", 1],
  ["k", 1e3],
  ["M", 1e6],
  ["G", 1e9],
];
const FACTORS = new Map([...PREFIXES, ["u", 1e-6], ["K", 1e3]]);

/** Other ways to write a unit. */
const SPELLINGS: Readonly<Record<string, readonly string[]>> = {
  Ω: ["ohm", "ohms", "r"],
  V: ["volt", "volts"],
  A: ["amp", "amps"],
  "°": ["deg"],
};

/** Units that already have a prefix, or with which nobody uses one. */
const WITHOUT_PREFIX = new Set(["K", "°C", "ΔK", "°", "mm"]);

const ZERO_CELSIUS = 273.15;

/**
 * The unit of a constant or a difference in kelvin, which is not a temperature.
 * It is shown as "K", and never converted.
 */
export const KELVINS = "ΔK";

/** The unit that people see. Files and engines always use kelvin for temperatures. */
export const shownUnit = (unit: string): string =>
  unit === "K" ? "°C" : unit === KELVINS ? "K" : unit;

/** The unit of a value that `toShown` has converted. */
export const unitAfter = (unit: string): string => (unit === "K" ? "°C" : unit);

/** From the stored value to the one that people see, without a prefix. */
export const toShown = (value: number, unit: string): number =>
  unit === "K" ? tidy(value - ZERO_CELSIUS) : value;

export const fromShown = (value: number, unit: string): number =>
  unit === "K" ? tidy(value + ZERO_CELSIUS) : value;

/** 0.1 + 0.2 is 0.3, not 0.30000000000000004. */
const tidy = (value: number): number => Number(value.toPrecision(15));

/**
 * Splits a value into a number that is easy to read and a unit with a prefix:
 * 0.0047 A becomes 4.7 mA.
 */
export function scaled(value: number, unit: string): { value: number; unit: string } {
  const shown = toShown(value, unit);
  if (!WITH_PREFIX.has(unit) || shown === 0 || !Number.isFinite(shown)) {
    return { value: shown, unit: shownUnit(unit) };
  }
  // A value that would be rounded up to 1000 already belongs to the next prefix.
  const size = Math.abs(shown) * 1.0000001;
  const [prefix, factor] = PREFIXES.filter(([, least]) => size >= least).at(-1) ?? ["p", 1e-12];
  // Dividing by a power of ten is exact more often than multiplying.
  const number = factor < 1 ? shown * Math.round(1 / factor) : shown / factor;
  return { value: tidy(number), unit: `${prefix}${unit}` };
}

const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?`;

/**
 * Reads what a person types into a field with this unit: "4k7", "10 µF",
 * "0.1 M", "25 °C", "0,5". A prefix may stand before every unit, and before none.
 * Returns the value in the stored unit, or `undefined`
 * for anything unclear, such as another unit.
 */
export function parseQuantity(text: string, unit: string): number | undefined {
  const plain = text
    .trim()
    // Both characters for micro look the same, and so do both for ohm.
    .replaceAll("μ", "µ")
    .replaceAll("\u2126", "Ω")
    .replaceAll("−", "-")
    .replace(/\s+/g, "")
    .replace(",", ".");
  if (plain === "" || plain.includes(",")) return undefined;

  // "4k7": the prefix stands for the decimal sign. "4R7" and "4V7" too.
  const inside = /^([+-]?\d+)([a-zA-ZµΩ])(\d+)([^\d].*)?$/.exec(plain);
  if (inside && !/^e$/i.test(inside[2] ?? "")) {
    const [, whole, letter = "", rest, after = ""] = inside;
    const factor = factorOf(letter, unit);
    // "4k7 Ω" is fine, but "4k7k" and "4V7 V" are not.
    const isWhole = after === "" || (factor !== 1 && isUnit(after, unit));
    return factor === undefined || !isWhole
      ? undefined
      : finish(Number(`${whole}.${rest}`), factor, unit);
  }

  const match = new RegExp(`^(${NUMBER})(.*)$`, "i").exec(plain);
  if (!match) return undefined;
  const [, digits, rest = ""] = match;
  if (unit === "K" && rest === "K") return finish(Number(digits), 1, KELVINS);
  const factor = factorOf(rest, unit);
  return factor === undefined ? undefined : finish(Number(digits), factor, unit);
}

const nameOf = (unit: string) => shownUnit(unit).replace(/\s+/g, "");

/** Whether these letters are the unit of the field. Capital letters do not matter. */
const isUnit = (letters: string, unit: string): boolean =>
  letters !== "" &&
  [nameOf(unit), ...(SPELLINGS[unit] ?? [])].some(
    (one) => one.toLowerCase() === letters.toLowerCase(),
  );

/** What the letters after a number mean in this field. */
function factorOf(letters: string, unit: string): number | undefined {
  if (letters === "" || letters === nameOf(unit)) return 1;
  if (unit === "" && letters === "%") return 0.01;
  const factor = WITHOUT_PREFIX.has(unit) ? undefined : FACTORS.get(letters[0] ?? "");
  // First the prefixes: "5 M" in a field in metres is not 5 m.
  if (factor !== undefined) {
    const name = letters.slice(1);
    if (name === "" || isUnit(name, unit)) return factor;
  }
  return isUnit(letters, unit) ? 1 : undefined;
}

function finish(number: number, factor: number, unit: string): number | undefined {
  // 4.7 × 1e-6 has a rounding error that 4.7 / 1e6 does not have.
  const value = factor < 1 ? number / Math.round(1 / factor) : number * factor;
  return Number.isFinite(value) ? fromShown(tidy(value), unit) : undefined;
}
