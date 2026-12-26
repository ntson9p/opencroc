/** A number with a unit, as it stands in a text. */
export interface Quantity {
  /** As in English, such as "0.2 A". */
  readonly text: string;
  /** In SI units. Temperatures are in °C. */
  readonly value: number;
  readonly unit: string;
  /** Half of the last digit. */
  readonly tolerance: number;
}

const PREFIXES: Readonly<Record<string, number>> = {
  "": 1,
  n: 1e-9,
  m: 1e-3,
  µ: 1e-6,
  k: 1e3,
  M: 1e6,
};
const UNITS: Readonly<Record<string, readonly [string, number]>> = {
  "%": ["%", 0.01],
  "°C": ["°C", 1],
  min: ["s", 60],
  h: ["s", 3600],
  kWh: ["J", 3.6e6],
  lx: ["lx", 1],
  ...Object.fromEntries(
    ["V", "A", "Ω", "W", "J", "F", "C", "s", "Hz", "J/K"].flatMap((unit) =>
      Object.entries(PREFIXES).map(([prefix, factor]) => [prefix + unit, [unit, factor]]),
    ),
  ),
};
const NAMES = Object.keys(UNITS).sort((a, b) => b.length - a.length);
const NUMBER = new RegExp(
  `(?<![\\p{L}\\d.,₀-₉^/])([−-]?)(\\d+(?:[.,]\\d+)?)(?:[ \u00a0]?(${NAMES.join("|")})(?![\\p{L}\\d²³]))?`,
  "gu",
);

/** Without formulas for the computer, such as 6*exp(-t/1). */
const plain = (text: string): string => text.replace(/\S*\*\S*/g, "");

/** All numbers in a text, with and without a unit, in the English way of writing. */
export function numbersIn(text: string): string[] {
  return [...plain(text).matchAll(NUMBER)].map(([, sign = "", digits = "", unit]) =>
    [`${sign && "−"}${digits.replace(",", ".")}`, unit]
      .filter(Boolean)
      .join(unit === "%" ? "" : " "),
  );
}

export function quantitiesIn(text: string): Quantity[] {
  return numbersIn(text).flatMap((one) => {
    const [digits = "", name] = one.replace("%", " %").split(" ");
    const [unit, factor] = UNITS[name ?? ""] ?? [];
    if (unit === undefined || factor === undefined) return [];
    const decimals = digits.split(".")[1]?.length ?? 0;
    return [
      {
        text: one,
        value: Number(digits.replace("−", "-")) * factor,
        unit,
        tolerance: 0.5 * 10 ** -decimals * factor,
      },
    ];
  });
}

/** Texts in quotation marks, which are always words of the app. */
export const quotesIn = (text: string): string[] =>
  [...text.matchAll(/“([^”]*)”/g)].map(([, words = ""]) => words);
