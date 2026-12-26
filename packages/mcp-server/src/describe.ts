import {
  COMMON,
  JUNCTION,
  type Lab,
  type Part,
  type PartDefinition,
  portsOf,
  problemWith,
  type Scene,
  settingsOf,
  splitEnd,
  type Value,
} from "@lab/model";
import type { Ahead } from "./looking.ts";
import { type Job, judge } from "./measuring.ts";
import { type Quantity, Reader } from "./readings.ts";
import { rounded, shown, shownValue } from "./values.ts";
import { joinedTo, type Wiring, wiringOf } from "./warnings.ts";

/** With more parts, measured values would make the text too long. */
const MOST_MEASURED = 60;
/** More lines than this do not help anybody. */
const MOST_LINES = 200;
/** These say most about a part. The others can be measured. */
const TOLD = ["voltage", "current"];
/** Yes/no quantities that are worth telling, and how to say it. */
const STATES: Readonly<Record<string, string>> = {
  broken: "broken",
  closed: "closed",
  attracted: "attracted",
  pulled: "pulled in",
  tripped: "tripped",
  lit: "lit",
  overRange: "over range",
  out: "output high",
};

/** The value of a property in words. Texts that nobody has checked are not repeated. */
function settingText(value: Value, definition: PartDefinition, name: string): string | undefined {
  const prop = Object.hasOwn(definition.props, name) ? definition.props[name] : undefined;
  if (!prop) return undefined;
  const isFree = prop.kind === "value" && typeof value === "string";
  if (problemWith(prop, value) !== undefined || (isFree && !/^[\w.-]{0,64}$/.test(value))) {
    return `${name}: not a possible value`;
  }
  return `${name} ${shownValue(value, prop.kind === "number" ? prop.unit : "") || '""'}`;
}

function settingsText(part: Part, definition: PartDefinition | undefined): string {
  if (!definition) return "unknown type";
  const labels = (definition.labels ?? []).filter((name) => Object.hasOwn(definition.props, name));
  const names = new Set([...labels, ...Object.keys(part.props)]);
  return [...names]
    .map((name) => {
      const value = part.props[name] ?? definition.props[name]?.default;
      return value === undefined ? undefined : settingText(value, definition, name);
    })
    .filter((text) => text !== undefined)
    .join(", ");
}

const few = (ends: readonly string[]) =>
  (ends.length > 12 ? [...ends.slice(0, 12), "others"] : ends).join(", ");

/** First what a point has a wire to, because only that can be removed. */
function wiresText(part: Part, definition: PartDefinition, scene: Scene, wiring: Wiring): string {
  return portsOf(part, definition, scene)
    .map((name) => {
      const end = `${part.id}.${name}`;
      const wires = wiring.wires.get(end) ?? [];
      const further = joinedTo(wiring, end).filter((other) => !wires.includes(other));
      const more = further.length > 0 ? ` (and through them ${few(further)})` : "";
      return `${name} → ${few(wires) || "nothing"}${more}`;
    })
    .join("; ");
}

/** What to measure for a description. Nothing if it would make the text too long. */
export function toldQuantities({ scene, parts }: Pick<Job, "scene" | "parts">): Quantity[] {
  if (scene.parts.filter(({ type }) => type !== JUNCTION).length > MOST_MEASURED) return [];
  return scene.parts.flatMap(({ id, type }) =>
    Object.entries(parts.find(type)?.quantities ?? {})
      .filter(([name, { unit }]) => TOLD.includes(name) || (unit === "" && name in STATES))
      .map(([name, { unit }]) => ({ name: `${id}.${name}`, unit })),
  );
}

/** What was measured for a description, and when. */
export interface Told {
  readonly quantities: readonly Quantity[];
  readonly ahead: Ahead;
  /** Simulated nanoseconds. */
  readonly time: number;
}

/** Everything that is known about each part at this moment. */
function measuredTexts(lab: Lab, scene: Scene, { quantities, ahead, time }: Told) {
  const reader = new Reader(lab, scene);
  const texts = new Map<string, string[]>();
  for (const [i, one] of judge(ahead, quantities).entries()) {
    const quantity = quantities[i] as Quantity;
    const { unit } = quantity;
    const [id, name] = splitEnd(quantity.name);
    const list = texts.get(id) ?? [];
    texts.set(id, list);
    const word = STATES[name];
    if (word !== undefined && unit === "") {
      const isSo = one.now > 0.5;
      if (name === "closed") list.push(isSo ? "closed" : "open");
      else if (isSo) list.push(word);
      continue;
    }
    const show = (value: number) => {
      const read = reader.read(quantity, value, time);
      return shown(rounded(read, unit, one.explanation.tolerance), unit);
    };
    const [next] = one.next;
    list.push(
      [
        `${name} ${show(one.value)}`,
        one.shows === "effective" ? " (effective)" : "",
        // After something has broken, everything is different.
        next && !ahead.breaking ? ` (${shown(next.after, "s")} later ${show(next.value)})` : "",
        one.range ? ` (goes up and down between ${one.range.map(show).join(" and ")})` : "",
      ].join(""),
    );
  }
  return new Map([...texts].map(([id, list]) => [id, list.join(", ")]));
}

/** One line for each part, for somebody who does not see the picture. */
export function describeScene(
  { lab, scene, parts }: Pick<Job, "lab" | "scene" | "parts">,
  told?: Told,
): string {
  const wiring = wiringOf(scene);
  const shownParts = scene.parts.filter(({ type }) => type !== JUNCTION);
  const measured = told ? measuredTexts(lab, scene, told) : new Map<string, string>();
  const lines = shownParts.slice(0, MOST_LINES).map((part) => {
    const definition = parts.find(part.type);
    const isNote = definition?.subject === COMMON;
    const pieces = [
      settingsText(part, definition),
      definition && !isNote ? wiresText(part, definition, scene, wiring) : "",
      measured.get(part.id) ?? "",
    ];
    return `${part.id} (${part.type}): ${pieces.filter(Boolean).join(" | ")}`.replace(/: $/, "");
  });
  if (shownParts.length > MOST_LINES) {
    lines.push(`… and ${shownParts.length - MOST_LINES} more parts. export_lab has them all.`);
  }
  for (const { id, type, x, y = [], columns = [] } of scene.displays) {
    const sources = [...y, ...columns.flatMap(({ from }) => from ?? [])];
    lines.push(`${id} (${type}): ${sources.join(", ")}${x === undefined ? "" : ` against ${x}`}`);
  }
  const known = settingsOf(scene.subject);
  const settings = Object.entries(scene.settings).flatMap(([name, value]) => {
    const prop = Object.hasOwn(known, name) ? known[name]?.prop : undefined;
    if (!prop || problemWith(prop, value) !== undefined || value === prop.default) return [];
    return `${name} ${shownValue(value, prop.kind === "number" ? prop.unit : "")}`;
  });
  const time = (told?.time ?? 0) / 1e9;
  const heading = [
    `Scene ${scene.id} (${scene.subject}, level ${lab.level}) at ${time} s`,
    settings.length > 0 ? `, settings: ${settings.join(", ")}` : "",
    told?.ahead.averages ? ". Values are averages or effective values" : "",
    measured.size === 0 && shownParts.length > MOST_MEASURED
      ? ". So many parts that measured values are left out"
      : "",
  ].join("");
  return [`${heading}.`, ...(lines.length > 0 ? lines : ["It is empty."])].join("\n");
}
