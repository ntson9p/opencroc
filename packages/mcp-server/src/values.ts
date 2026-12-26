import { parseQuantity, scaled, shownUnit, type Value } from "@lab/model";
import { fail } from "./problem.ts";

/** Below this, voltages and currents are only rounding of the calculation, as in the app. */
const NOTHING: Readonly<Record<string, number>> = { V: 1e-9, A: 1e-9 };

/** Six digits, because more would only be noise. Values far below their tolerance are 0. */
export function rounded(value: number, unit = "", tolerance?: number | null): number {
  const size = Math.abs(value);
  if (size < (NOTHING[unit] ?? 0) || size < (tolerance ?? 0) / 1000) return 0;
  return Number(value.toPrecision(6));
}

/** A tolerance is rounded up, so that it never promises too much. */
export function roundedUp(tolerance: number): number {
  if (tolerance === 0) return 0;
  const step = 10 ** (Math.floor(Math.log10(tolerance)) - 1);
  return Number((Math.ceil(tolerance / step - 1e-9) * step).toPrecision(2));
}

/** A value for people, such as "4.7 kΩ". Temperatures stay in kelvin, as everywhere here. */
export function shown(value: number, unit: string): string {
  if (unit === "K") return `${Number(value.toPrecision(5))} K`;
  const { value: number, unit: name } = scaled(value, unit);
  const text = String(Number(number.toPrecision(4)));
  return name === "" ? text : `${text} ${name}`;
}

/** Temperatures are typed in °C, or in K with the unit. */
const unitsFor = (unit: string) =>
  unit === "K" ? '°C or K, such as "25 °C"' : unit === "" ? "no unit" : shownUnit(unit);

/** Reads a number in SI units or a text with a unit. */
export function quantity(value: number | string, unit: string, what: string): number {
  if (typeof value === "number") return value;
  // "298 K" and "25 °C" are clear. "25" alone would be °C in the app, but SI here.
  if (/^\s*[+-]?[1-9]\d{0,2}(,\d{3})+(?![\d.])/.test(value)) {
    fail(
      `${what}: "${value.slice(0, 50)}" has two meanings, because a comma stands for the decimal sign in some countries. Write it without a comma, such as ${value.replaceAll(",", "").trim().slice(0, 50)} or ${value.replace(",", ".").trim().slice(0, 50)}.`,
    );
  }
  const number = /^\s*[+-]?[\d.]+(e[+-]?\d+)?\s*$/i.test(value) ? Number(value) : Number.NaN;
  const read = Number.isNaN(number) ? parseQuantity(value, unit) : number;
  return (
    read ?? fail(`${what}: "${value.slice(0, 50)}" cannot be read. Its unit is ${unitsFor(unit)}.`)
  );
}

/** A property as a text for people: "4.7 kΩ", "true", "red". */
export function shownValue(value: Value, unit: string): string {
  return typeof value === "number" ? shown(value, unit) : String(value);
}
