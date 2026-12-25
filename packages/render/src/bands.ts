import type { Part, PartDefinition } from "@lab/model";

/** Colours of the digits 0 to 9 in the colour code of resistors (IEC 60062). */
const DIGITS = [
  "#1a1a1a",
  "#7a4a21",
  "#d13a30",
  "#e8821c",
  "#f0c419",
  "#2f9e4f",
  "#2f6fd0",
  "#8a4fb0",
  "#8b9296",
  "#ffffff",
] as const;
const GOLD = "#c79a2e";
const SILVER = "#c4ccd0";

/**
 * The first three rings of a resistor: two digits and the number of zeros. A
 * value with more digits has no such rings, and then none are drawn.
 */
export function bandsOf(part: Part, { type, props }: PartDefinition): Record<string, string> {
  const prop = type === "circuit.resistor" ? props.resistance : undefined;
  const value = part.props.resistance ?? prop?.default;
  if (typeof value !== "number" || !(value > 0)) return { bands: "" };
  const [digits = "", power = "0"] = value.toExponential(1).split("e");
  if (Math.abs(Number(`${digits}e${power}`) / value - 1) > 1e-9) return { bands: "" };
  const zeros = Number(power) - 1;
  const zerosColour = zeros === -1 ? GOLD : zeros === -2 ? SILVER : DIGITS[zeros];
  if (zerosColour === undefined) return { bands: "" };
  const colour = (digit: string | undefined) => DIGITS[Number(digit)] ?? DIGITS[0];
  return {
    bands: "yes",
    band1: colour(digits[0]),
    band2: colour(digits[2]),
    band3: zerosColour,
    gold: GOLD,
  };
}
