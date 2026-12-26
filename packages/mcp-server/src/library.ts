import {
  COMMON,
  findParts,
  type LocalText,
  type PartDefinition,
  type PropDefinition,
  type Registry,
} from "@lab/model";
import { fail } from "./problem.ts";
import { signsText } from "./signs.ts";

const LEVELS = ["starter", "standard", "advanced"] as const;
/** More results than this do not help anybody. */
const MOST_FOUND = 20;

const inLanguage = (text: LocalText, language: string): string =>
  text[language] ?? text.en ?? Object.values(text)[0] ?? "";

/** Parts that people can use. A few others only exist for the app itself. */
const listed = (parts: Registry) => parts.all.filter(({ group }) => group !== undefined);

export interface FindInput {
  readonly text?: string | undefined;
  readonly subject?: string | undefined;
  readonly level?: (typeof LEVELS)[number] | undefined;
  readonly language: string;
}

export function find({ text = "", subject, level, language }: FindInput, parts: Registry) {
  const all = listed(parts);
  const subjects = [...new Set(all.map((one) => one.subject))].filter((one) => one !== COMMON);
  if (subject !== undefined && !subjects.includes(subject)) {
    fail(`There are no parts for "${subject.slice(0, 40)}" yet. Subjects: ${subjects.join(", ")}.`);
  }
  const levels = level === undefined ? LEVELS : LEVELS.slice(0, LEVELS.indexOf(level) + 1);
  const fitting = all.filter(
    (one) =>
      (subject === undefined || one.subject === subject || one.subject === COMMON) &&
      (levels as readonly string[]).includes(one.level),
  );
  if (text.trim() === "") {
    const brief = fitting
      .map(({ type, name, group = "" }) => ({ type, name: inLanguage(name, language), group }))
      .sort((a, b) => a.group.localeCompare(b.group, "en"));
    return { parts: brief };
  }
  // In all languages at the same time, first in that of the names.
  const languages = [language, "en", "vi"];
  const found = [...new Set(languages.flatMap((one) => findParts(fitting, text, one)))];
  const notes =
    found.length === 0
      ? [
          `Nothing was found. Try a more common word, such as "lamp", "switch" or "meter", or call find_parts without "text" to see all parts.`,
        ]
      : found.length > MOST_FOUND
        ? [`There are ${found.length - MOST_FOUND} more. Use a more exact word to see them.`]
        : [];
  return {
    parts: found.slice(0, MOST_FOUND).map((one) => ({
      type: one.type,
      name: inLanguage(one.name, language),
      level: one.level,
      group: one.group,
      points: Object.keys(one.ports),
      measures: Object.keys(one.quantities),
    })),
    ...(notes.length > 0 ? { notes } : {}),
  };
}

/** How many letters must change to get from one word to the other. */
function distance(from: string, to: string): number {
  let row = Array.from({ length: to.length + 1 }, (_, i) => i);
  for (const [i, letter] of [...from].entries()) {
    const next = [i + 1];
    for (let k = 0; k < to.length; k += 1) {
      const change = (row[k] ?? 0) + (letter === to[k] ? 0 : 1);
      next.push(Math.min(change, (row[k + 1] ?? 0) + 1, (next[k] ?? 0) + 1));
    }
    row = next;
  }
  return row.at(-1) ?? 0;
}

function closest(type: string, parts: Registry): string[] {
  const word = (type.split(".").at(-1) ?? "").slice(0, 60);
  const all = listed(parts);
  const near = all
    .map((one) => ({
      one,
      far: distance(word.toLowerCase(), one.type.split(".")[1]?.toLowerCase() ?? ""),
    }))
    .filter(({ far }) => far <= Math.max(2, word.length / 3))
    .sort((a, b) => a.far - b.far)
    .map(({ one }) => one);
  const words = word.replace(/([a-z])([A-Z])/g, "$1 $2");
  const found = findParts(all, words, "en");
  return [...new Set([...near, ...found])].slice(0, 5).map((one) => one.type);
}

/** Finds a part also without the name of the subject: "lamp" is "circuit.lamp". */
function typeCalled(name: string, parts: Registry): PartDefinition | undefined {
  return parts.find(name) ?? parts.find(`circuit.${name}`) ?? parts.find(`common.${name}`);
}

/** Finds a part, or says which ones have a similar name. */
export function partCalled(name: string, parts: Registry): PartDefinition {
  const definition = typeCalled(name, parts);
  if (definition) return definition;
  const near = closest(name, parts);
  const guess = near.length > 0 ? ` Did you mean ${near.join(" or ")}?` : "";
  return fail(`There is no part "${name.slice(0, 100)}".${guess} find_parts lists all types.`);
}

function settingOf(name: string, prop: PropDefinition, language: string) {
  const label = inLanguage(prop.name, language);
  switch (prop.kind) {
    case "number": {
      const { unit, min, max } = prop;
      return { name, label, kind: prop.kind, unit, min, max, default: prop.default };
    }
    case "choice":
      return {
        name,
        label,
        kind: prop.kind,
        choices: Object.keys(prop.choices),
        default: prop.default,
      };
    default:
      return { name, label, kind: prop.kind, default: prop.default };
  }
}

function describe(definition: PartDefinition, language: string) {
  const { type, name, symbol, level, group, ports, props, quantities } = definition;
  return {
    type,
    name: inLanguage(name, language),
    ...(symbol === undefined ? {} : { symbol }),
    level,
    ...(group === undefined ? {} : { group }),
    points: Object.entries(ports).map(([one, at]) => ({ name: one, at })),
    settings: Object.entries(props).map(([one, prop]) => settingOf(one, prop, language)),
    measures: Object.entries(quantities).map(([one, about]) => ({
      name: one,
      label: inLanguage(about.name, language),
      unit: about.unit,
    })),
    signs: signsText(definition),
  };
}

export function describeAll(types: readonly string[], language: string, parts: Registry) {
  return {
    parts: types.map((type) => describe(partCalled(type, parts), language)),
  };
}
