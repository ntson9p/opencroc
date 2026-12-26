import type { Explanation } from "@lab/engine-client";
import { hasErrors, type Lab, type Registry, readingOf, type Scene, splitEnd } from "@lab/model";
import { fail } from "./problem.ts";
import { rounded, roundedUp } from "./values.ts";

/** Something that can be measured, such as "l1.current". */
export interface Quantity {
  readonly name: string;
  readonly unit: string;
}

const listed = (names: readonly string[]) => names.join(", ");

/** Checks names before anything is calculated, because these messages help more. */
export function quantitiesCalled(
  names: readonly string[],
  scene: Scene,
  parts: Registry,
): Quantity[] {
  return [...new Set(names)].map((name) => {
    const [id, key] = name.includes(".") ? splitEnd(name) : [name, ""];
    const shown = JSON.stringify(name.slice(0, 130));
    const part = scene.parts.find((one) => one.id === id);
    if (!part) {
      const examples = scene.parts.flatMap((one) =>
        Object.hasOwn(parts.find(one.type)?.quantities ?? {}, name) ? `${one.id}.${name}` : [],
      );
      if (examples.length > 0) {
        return fail(`${shown} needs the name of a part, such as ${listed(examples.slice(0, 5))}.`);
      }
      const known = scene.parts.map((one) => one.id);
      return fail(
        known.length === 0
          ? `There is nothing to measure ${shown}, because this scene has no parts. Add some with edit_lab.`
          : `There is no part for ${shown}. Quantities are named "part.quantity". Parts: ${listed(known)}.`,
      );
    }
    const definition = parts.find(part.type);
    const quantities = definition?.quantities ?? {};
    const own = Object.hasOwn(quantities, key) ? quantities[key] : undefined;
    if (own) return { name, unit: own.unit };
    const ports = Object.keys(definition?.ports ?? {});
    for (const [ending, unit] of [
      ["Potential", "V"],
      ["Current", "A"],
    ] as const) {
      if (key.endsWith(ending) && ports.includes(key.slice(0, -ending.length))) {
        return { name, unit };
      }
    }
    const setting = definition && Object.hasOwn(definition.props, key) ? key : undefined;
    const known = Object.keys(quantities);
    const [first] = ports;
    return fail(
      [
        `${id} does not measure "${key.slice(0, 64)}".`,
        setting === undefined ? "" : "That is a setting. draw_lab describes it.",
        known.length > 0 ? `It measures: ${listed(known)}.` : `It measures nothing itself.`,
        first === undefined
          ? ""
          : `Every point also has a potential and a current, such as ${id}.${first}Potential and ${id}.${first}Current.`,
      ]
        .filter(Boolean)
        .join(" "),
    );
  });
}

/** Makes numbers that an agent can use out of those of the engine. */
export class Reader {
  readonly #lab: Lab;
  readonly #scene: Scene;
  readonly #hasErrors: boolean;

  constructor(lab: Lab, scene: Scene) {
    this.#lab = lab;
    this.#scene = scene;
    this.#hasErrors = hasErrors(scene);
  }

  /** What a student reads, with the errors that the author of the lab asked for. */
  read({ name, unit }: Quantity, value: number, nanos: number): number {
    if (!this.#hasErrors) return value;
    return readingOf(value, this.#scene, this.#lab.seed, name, nanos, unit);
  }

  get notes(): string[] {
    return this.#hasErrors
      ? [
          "The instruments of this scene have errors on purpose (systematicError, randomError). The values are what a student reads. The tolerances do not include these errors.",
        ]
      : [];
  }
}

export interface Certainty {
  readonly grade: Explanation["grade"];
  readonly tolerance: number | null;
}

export const certaintyOf = ({ grade, tolerance }: Explanation): Certainty => ({
  grade,
  // What is counted, or only yes or no, is exact.
  tolerance: tolerance === null ? (grade === "checked" ? 0 : null) : roundedUp(tolerance),
});

/** Rounds in the same way for all values of one quantity. */
export const rounder =
  ({ unit }: Quantity, { tolerance }: Pick<Explanation, "tolerance">) =>
  (value: number): number =>
    rounded(value, unit, tolerance);

/** Temperatures are compared with this one, because 0 K is far away from everything. */
const ROOM = 293.15;

/** Whether two values differ by more than a person would call "the same". */
export function differ(
  one: number,
  other: number,
  { unit }: Quantity,
  tolerance: number | null,
): boolean {
  const isTemperature = unit === "K";
  const zero = isTemperature ? ROOM : 0;
  const largest = Math.max(Math.abs(one - zero), Math.abs(other - zero));
  // The tolerance of a temperature is a share of its kelvins, which hides slow heating.
  const least = isTemperature ? 0.5 : (tolerance ?? 0);
  return Math.abs(one - other) > Math.max(largest / 100, least, 1e-12);
}
