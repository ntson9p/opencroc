import type { Activity, Check, Lab, Scene, Step, Value } from "@lab/model";

/** An activity with one empty step, whose text will be written in this language first. */
export const newActivity = (language: string): Activity => ({
  licence: "CC BY-SA 4.0",
  steps: [{ text: { [language]: "" } }],
});

/**
 * The scene to which a step belongs: its own, or that of the nearest step before it that
 * has one. Before all of them, that is the first scene. If no step has one, it is
 * whichever scene the student has chosen.
 */
export function sceneOfStep({ activity, scenes }: Lab, step: number): Scene | undefined {
  const steps = activity?.steps ?? [];
  const sceneAt = ({ scene }: Step) => scenes.find(({ id }) => id === scene);
  const own = steps.slice(0, step + 1).findLast(sceneAt);
  return own ? sceneAt(own) : steps.some(sceneAt) ? scenes[0] : undefined;
}

export const withStep = (activity: Activity, index: number, step: Step): Activity => ({
  ...activity,
  steps: activity.steps.map((one, at) => (at === index ? step : one)),
});

/** Adds an empty step after this one. */
export function insertStep(activity: Activity, after: number, language: string): Activity {
  const steps = [...activity.steps];
  steps.splice(after + 1, 0, { text: { [language]: "" } });
  return { ...activity, steps };
}

export const removeStep = (activity: Activity, index: number): Activity => ({
  ...activity,
  steps: activity.steps.filter((_, at) => at !== index),
});

/** Moves a step to an earlier (-1) or later (1) place. */
export function moveStep(activity: Activity, index: number, by: number): Activity {
  const steps = [...activity.steps];
  const [step] = steps.splice(index, 1);
  if (!step) return activity;
  steps.splice(Math.min(Math.max(index + by, 0), steps.length), 0, step);
  return { ...activity, steps };
}

/** Leaves a field out if it is empty, so that files stay small. */
export function setField<Kind extends object, Name extends keyof Kind>(
  target: Kind,
  name: Name,
  value: Kind[Name] | undefined,
): Kind {
  const { [name]: _old, ...rest } = target;
  return (value === undefined ? rest : { ...rest, [name]: value }) as Kind;
}

/** A text in one language more or less. Nothing is left if it was the last one. */
export function setText(
  old: Readonly<Record<string, string>> | undefined,
  language: string,
  text: string,
): Record<string, string> | undefined {
  const next = Object.fromEntries(Object.entries(old ?? {}).filter(([key]) => key !== language));
  if (text.trim() !== "") next[language] = text;
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Numbers stay on one line with their units. Short words such as "3 and" do so as well,
 * which does no harm.
 */
export const withUnits = (text: string): string =>
  text.replace(/(?<=\d) (?=[^\s\d]{1,3}(?![\p{L}\d]))/gu, "\u00a0");

/** Limits around a value that was just measured, so that a teacher only has to show it once. */
export function around(value: number, share: number): { min: number; max: number } {
  const room = Math.abs(value) * share || share;
  const round = (one: number) => Number(one.toPrecision(3));
  return { min: round(value - room), max: round(value + room) };
}

/** A check of this kind, with whatever fits best to begin with. */
export function newCheck(
  type: string,
  first: {
    quantity?: string | undefined;
    ends: readonly string[];
    /** With the value that it has at first. */
    property?: { readonly name: string; readonly value: Value } | undefined;
    part?: string | undefined;
    /** Parts with two connection points. */
    links: readonly string[];
    table?: string | undefined;
  },
): Check | undefined {
  const [from, to] = first.ends;
  switch (type) {
    case "value":
      return first.quantity === undefined ? undefined : { type, quantity: first.quantity, min: 0 };
    case "connected":
      return from === undefined || to === undefined ? undefined : { type, from, to };
    case "property":
      return first.property === undefined
        ? undefined
        : { type, property: first.property.name, value: first.property.value };
    case "parts":
      return first.part === undefined ? undefined : { type, part: first.part, count: 1 };
    case "loop":
      return first.links.length < 2 ? undefined : { type, parts: first.links.slice(0, 2) };
    case "whole":
      return { type };
    case "rows":
      return first.table === undefined ? undefined : { type, table: first.table, count: 1 };
    default:
      return undefined;
  }
}
